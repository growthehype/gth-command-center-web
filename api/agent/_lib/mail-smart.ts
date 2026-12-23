// Jarvis's email desk: find the right person's address, write in Omar's voice,
// draft (never send), and edit drafts he already has. Reply Charles writes, Notorious Q.C. checks.
import { getAdminClient } from './supabase-admin'
import { askClaude } from './claude'
import { irisReviewText, lessonsFor } from './quality'
import { searchMessageMeta, getThreadMeta, getMessageContent, createDraft, updateDraft, getDraftFull, listDraftsMeta } from './gmail-server'

export type Addr = { name: string; email: string }
const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[a-z]{2,}$/i
const OWN = /@growthehype\.ca$/i

/** "Sylvie David <Sylvied@araaminc.com>, feizal@araaminc.com" → [{name, email}] */
export function parseAddresses(h: string): Addr[] {
  const out: Addr[] = []
  const re = /(?:"?([^"<>,]*?)"?\s*)?<([^<>\s]+@[^<>\s]+)>|([^\s,;<>"]+@[^\s,;<>"]+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(String(h || '')))) {
    const email = (m[2] || m[3] || '').trim().replace(/[.,;]+$/, '')
    if (EMAIL_RE.test(email)) out.push({ name: (m[1] || '').trim(), email })
  }
  return out
}
const fmt = (a: Addr) => (a.name ? `"${a.name.replace(/"/g, '')}" <${a.email}>` : a.email)
const uniq = (list: Addr[]) => { const seen = new Set<string>(); return list.filter(a => { const k = a.email.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true }) }

function lev(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  return d[a.length][b.length]
}
const domainOf = (s: string) => String(s || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[\/@]/).pop()!.split('/')[0]

/** Every domain the CRM knows, with the client it belongs to. */
async function knownDomains(userId: string): Promise<Map<string, string>> {
  const sb = getAdminClient()
  const [{ data: cl }, { data: ct }] = await Promise.all([
    sb.from('clients').select('id, name, email, billing_email, billing_cc, website').eq('user_id', userId),
    sb.from('contacts').select('email, client_id').not('email', 'is', null).limit(500),
  ])
  const map = new Map<string, string>()
  const byId = new Map<string, string>()
  for (const c of cl || []) {
    byId.set(c.id, c.name)
    for (const v of [c.email, c.billing_email, ...(String(c.billing_cc || '').split(/[,;\s]+/))]) if (v && v.includes('@')) map.set(domainOf(v.split('@')[1]), c.name)
    if (c.website) map.set(domainOf(c.website), c.name)
  }
  for (const x of ct || []) if (x.email?.includes('@') && byId.has(x.client_id)) map.set(domainOf(x.email.split('@')[1]), byId.get(x.client_id)!)
  for (const d of ['gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 'icloud.com', 'shaw.ca', 'telus.net']) map.delete(d)
  return map
}

/** A misheard domain ("aramink.com") → the client domain it was meant to be ("araaminc.com"). */
function fixDomain(domain: string, known: Map<string, string>): string | null {
  const d = domain.toLowerCase()
  if (known.has(d)) return null
  const stem = (x: string) => x.replace(/\.[a-z.]+$/, '')
  let best: [string, number] | null = null
  for (const k of known.keys()) {
    const dist = lev(stem(d), stem(k))
    const limit = stem(k).length >= 8 ? 3 : 2
    if (dist <= limit && (!best || dist < best[1])) best = [k, dist]
  }
  return best ? best[0] : null
}

async function clientDomains(userId: string, client?: string): Promise<{ id: string; name: string; contact: string; email: string; domains: string[] } | null> {
  if (!client) return null
  const sb = getAdminClient()
  const q = String(client).replace(/[%_,()]/g, ' ').trim()
  if (!q) return null
  const { data } = await sb.from('clients').select('id, name, contact, email, billing_email, billing_cc, website').eq('user_id', userId).ilike('name', `%${q}%`).limit(1)
  const c = data?.[0]
  if (!c) return null
  const doms = new Set<string>()
  for (const v of [c.email, c.billing_email, c.billing_cc]) for (const e of String(v || '').split(/[,;\s]+/)) if (e.includes('@')) doms.add(domainOf(e.split('@')[1]))
  if (c.website) doms.add(domainOf(c.website))
  return { id: c.id, name: c.name, contact: c.contact || '', email: c.email || '', domains: [...doms].filter(Boolean) }
}

type Found = { name: string; email: string; source: string; seen: number; last: string; on_client_domain: boolean }

/** Find someone's address by name: Omar's Gmail (who he's emailed with) and the CRM. */
export async function findContact(userId: string, a: { name: string; client?: string; heard_email?: string; domains?: string[] }) {
  const sb = getAdminClient()
  const name = String(a.name || '').trim()
  const words = name.toLowerCase().split(/\s+/).filter(w => w.length >= 2)
  const first = words[0] || ''
  const cl = await clientDomains(userId, a.client)
  const known = await knownDomains(userId)
  let heardDomain = a.heard_email?.includes('@') ? domainOf(a.heard_email.split('@')[1]) : ''
  const fixedHeard = heardDomain ? fixDomain(heardDomain, known) : null
  if (fixedHeard) heardDomain = fixedHeard
  const doms = [...new Set([...(cl?.domains || []), ...(a.domains || []), ...(heardDomain ? [heardDomain] : [])])].filter(d => d && !OWN.test('@' + d))

  const found = new Map<string, Found>()
  const add = (p: Addr, source: string, when = '') => {
    if (!p.email || OWN.test(p.email)) return
    const k = p.email.toLowerCase()
    const prev = found.get(k)
    const d = domainOf(p.email.split('@')[1])
    if (prev) { prev.seen++; if (!prev.name && p.name) prev.name = p.name; if (when > prev.last) prev.last = when; return }
    found.set(k, { name: p.name, email: p.email, source, seen: 1, last: when, on_client_domain: doms.includes(d) })
  }
  const matches = (p: Addr) => {
    if (!first) return true
    const n = p.name.toLowerCase(), local = p.email.toLowerCase().split('@')[0]
    return words.every(w => n.includes(w) || local.includes(w)) || (first.length >= 2 && (n.split(/\s+/).some(x => x.startsWith(first)) || local.startsWith(first)))
  }

  // CRM: the client card and its contacts
  if (first) {
    const { data: cs } = await sb.from('contacts').select('name, email, client_id').ilike('name', `%${first}%`).not('email', 'is', null).limit(10)
    for (const c of cs || []) add({ name: c.name, email: c.email }, 'crm')
    const { data: cls } = await sb.from('clients').select('contact, email').eq('user_id', userId).ilike('contact', `%${first}%`).not('email', 'is', null).limit(5)
    for (const c of cls || []) if (EMAIL_RE.test(c.email)) add({ name: String(c.contact || '').replace(/\s*\(.*\)$/, ''), email: c.email }, 'crm')
  }

  // Gmail: anyone by that name he's emailed with, on the client's domain when we know it
  const terms: string[] = []
  if (first.length >= 3) terms.push(`{from:${first} to:${first} cc:${first}}`)
  if (doms.length) terms.push(`{${doms.map(d => `from:${d} to:${d} cc:${d}`).join(' ')}}`)
  if (terms.length) {
    const metas = await searchMessageMeta(userId, `${terms.join(' ')} newer_than:2y`, 40).catch(() => [])
    for (const m of metas) for (const p of [...parseAddresses(m.from), ...parseAddresses(m.to), ...parseAddresses(m.cc)]) if (matches(p)) add(p, 'gmail', m.internalDate)
  }

  const list = [...found.values()]
    .filter(f => !doms.length || f.on_client_domain || f.source === 'crm' || first.length >= 3)
    .sort((x, y) => Number(y.on_client_domain) - Number(x.on_client_domain) || y.seen - x.seen || (y.last > x.last ? 1 : -1))
    .slice(0, 6)
  const top = list[0]
  const sure = !!top && (list.length === 1 || (top.on_client_domain && !list[1]?.on_client_domain) || top.seen >= (list[1]?.seen || 0) * 2)
  return {
    query: name, client: cl?.name || null,
    best: sure ? { name: top.name, email: top.email } : null,
    candidates: list.map(f => ({ name: f.name, email: f.email, from: f.source, times_seen: f.seen, last_email: f.last ? f.last.slice(0, 10) : null })),
    ...(fixedHeard ? { domain_fixed: `${a.heard_email} is probably @${fixedHeard}` } : {}),
    note: sure ? 'Use best.' : list.length ? 'More than one match: ask Omar which one, by name.' : 'Not in his Gmail or the CRM. Ask Omar to spell it.',
  }
}

/** Turn what Jarvis was given (addresses, names, half-heard addresses) into real addresses. */
async function resolveRecipients(userId: string, raw: unknown, client?: string, domains: string[] = []): Promise<{ list: Addr[]; fixes: string[]; unresolved: string[] }> {
  const items = (Array.isArray(raw) ? raw : String(raw || '').split(/[,;]|\band\b/)).map(x => String(x).trim()).filter(Boolean)
  const list: Addr[] = [], fixes: string[] = [], unresolved: string[] = []
  let known: Map<string, string> | null = null
  for (const item of items) {
    const inAngles = parseAddresses(item)[0]
    if (inAngles) {
      known ||= await knownDomains(userId)
      const dom = domainOf(inAngles.email.split('@')[1])
      const better = fixDomain(dom, known)
      if (better) {
        // Only swap when he has never emailed the address as heard
        const seen = await searchMessageMeta(userId, `{from:${inAngles.email} to:${inAngles.email} cc:${inAngles.email}}`, 1).catch(() => [])
        if (!seen.length) {
          const local = inAngles.email.split('@')[0]
          const look = await findContact(userId, { name: inAngles.name || local, client, heard_email: inAngles.email, domains })
          const pick = look.candidates.find(c => c.email.toLowerCase().startsWith(local.toLowerCase().slice(0, 4)) && c.email.toLowerCase().endsWith('@' + better)) || null
          const email = pick?.email || `${local}@${better}`
          fixes.push(`${inAngles.email} → ${email}`)
          list.push({ name: pick?.name || inAngles.name, email })
          continue
        }
      }
      list.push(inAngles)
      continue
    }
    // A name ("Sylvie", "Lana from Araam")
    const name = item.replace(/\s+(from|at|with)\s+.*$/i, '').trim()
    if (name.length < 2) { unresolved.push(item); continue }
    const look = await findContact(userId, { name, client, domains })
    if (look.best) { list.push(look.best); fixes.push(`${item} → ${look.best.email}`) }
    else unresolved.push(look.candidates.length ? `${item} (could be ${look.candidates.slice(0, 3).map(c => `${c.name || c.email} <${c.email}>`).join(' or ')})` : item)
  }
  return { list: uniq(list), fixes, unresolved }
}

async function rememberDraft(userId: string, d: { id: string; subject: string; to: string }) {
  const sb = getAdminClient()
  const value = JSON.stringify({ ...d, at: new Date().toISOString() })
  const { data: row } = await sb.from('settings').select('id').eq('user_id', userId).eq('key', 'jarvis_last_draft').maybeSingle()
  if (row) await sb.from('settings').update({ value }).eq('id', row.id)
  else await sb.from('settings').insert({ user_id: userId, key: 'jarvis_last_draft', value })
}
async function lastDraftId(userId: string): Promise<string | null> {
  const { data } = await getAdminClient().from('settings').select('value').eq('user_id', userId).eq('key', 'jarvis_last_draft').maybeSingle()
  try { return JSON.parse(String(data?.value || '{}')).id || null } catch { return null }
}

const STYLE = `You write emails as Omar Alladina, founder of Grow The Hype (a small Edmonton-area marketing agency).
How Omar writes to clients:
- Open with their first name and get straight to the point: "Hey Sylvie, just wanted to lock in our shoot dates with CK." Two names if two people: "Hey Sylvie and Feizal,". Never "I hope you're having a great week" or similar.
- Warm, confident, plain. Short paragraphs of one to three sentences with a blank line between them. Usually 60 to 150 words.
- Give the specifics (days, dates, times, prices, links) clearly. If there are options, make them easy to pick from.
- End with one clear next step for them ("Let me know which day works and I'll confirm with CK."). No sign-off line and no name at the bottom: his signature is added automatically.
- Canadian spelling. No double dashes or em dashes. No buzzwords, no "I wanted to reach out", no "please don't hesitate". Don't invent facts, dates, names or prices; use only what is in the brief and the thread.
- Plain text only: no markdown, no bullets unless listing three or more dates or options.`

function textOf(r: any): string {
  return (r?.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('').trim()
}

async function niaWrite(userId: string, a: { brief: string; greet: string; subject: string; thread?: string; client?: string; fix?: string[]; draft?: string }): Promise<string> {
  const lessons = await lessonsFor(userId, 'nia', 8).catch(() => [])
  const prompt = [
    `Write the email body only.`,
    `Greet: ${a.greet}`,
    a.client ? `Client: ${a.client}` : '',
    `Subject: ${a.subject}`,
    `What Omar wants to say (his words, may be rough from voice):\n${a.brief}`,
    a.thread ? `The latest email in this conversation, for context (don't repeat it back):\n${a.thread.slice(0, 3000)}` : '',
    a.draft && a.fix?.length ? `Your previous draft:\n${a.draft}\n\nFix these problems Notorious Q.C. found:\n- ${a.fix.join('\n- ')}` : '',
  ].filter(Boolean).join('\n\n')
  const r = await askClaude({ systemPrompt: STYLE + (lessons.length ? `\nLessons from Notorious Q.C.: ${lessons.join(' | ')}` : ''), messages: [{ role: 'user', content: prompt }], maxTokens: 900, tier: 'write', temperature: 0.4 })
  return textOf(r).replace(/^subject:.*\n+/i, '').replace(/\n*(cheers|thanks|best|talk soon|regards)?,?\s*\n*omar\s*$/i, '').replace(/\s+[—–]\s+/g, ', ').replace(/--/g, ',').trim()
}

const firstNames = (list: Addr[], fallback: string) => {
  const names = list.map(a => (a.name || '').split(/\s+/)[0]).filter(n => n && !n.includes('@')).map(n => n[0].toUpperCase() + n.slice(1))
  const uniqNames = [...new Set(names)]
  if (!uniqNames.length) return fallback || 'there'
  return uniqNames.length === 1 ? uniqNames[0] : `${uniqNames.slice(0, -1).join(', ')} and ${uniqNames[uniqNames.length - 1]}`
}

/** Write and draft an email. Never sends. */
export async function draftEmail(userId: string, input: any, clientInfo?: any) {
  const c = clientInfo?.client || null
  const clientName = c?.name || String(input?.client || '')
  // Recipients: what he said, else the client's main contact
  let to = await resolveRecipients(userId, input?.to, clientName)
  if (!to.list.length && !to.unresolved.length && c?.email && EMAIL_RE.test(c.email)) to.list = [{ name: String(c.contact || '').replace(/\s*\(.*\)$/, ''), email: c.email }]
  const cc = await resolveRecipients(userId, input?.cc, clientName)
  const unresolved = [...to.unresolved, ...cc.unresolved]
  if (unresolved.length) return { drafted: false, need_from_omar: `I couldn't find an address for: ${unresolved.join('; ')}. Ask Omar who he means or to spell it.` }
  if (!to.list.length) return { drafted: false, need_from_omar: `Who should it go to? There's no email on file${clientName ? ` for ${clientName}` : ''}.` }
  const ccList = cc.list.filter(x => !to.list.some(t => t.email.toLowerCase() === x.email.toLowerCase()))

  // Thread: reply in the latest conversation with these people when asked
  let threadId: string | undefined, replyTo: string | undefined, threadText = '', subject = String(input?.subject || '').slice(0, 160)
  if (input?.thread_id || input?.reply_in_thread) {
    let tid = input?.thread_id ? String(input.thread_id) : ''
    if (!tid) {
      const who = to.list.map(t => `{from:${t.email} to:${t.email} cc:${t.email}}`)[0]
      const hits = await searchMessageMeta(userId, `${who} newer_than:60d -in:drafts`, 3).catch(() => [])
      tid = hits[0]?.threadId || ''
    }
    if (tid) {
      const msgs = (await getThreadMeta(userId, tid)) || []
      const last = msgs[msgs.length - 1]
      if (last) {
        threadId = tid; replyTo = last.rfcMessageId || undefined
        if (!subject || input?.reply_in_thread) subject = /^re:/i.test(last.subject) ? last.subject : `Re: ${last.subject}`
        threadText = (await getMessageContent(userId, last.id).catch(() => null))?.bodyText || last.snippet
      }
    }
  }
  if (!subject) return { drafted: false, need_from_omar: 'What should the subject be?' }

  const greet = firstNames(to.list, String(c?.contact || '').split(/\s+/)[0])
  const facts = `To: ${to.list.map(fmt).join(', ')}${ccList.length ? `; cc ${ccList.map(fmt).join(', ')}` : ''}. ${c ? `Client ${c.name}, contact ${c.contact || 'unknown'}.` : ''} What Omar asked for: ${String(input?.brief || input?.body || '').slice(0, 1500)}`
  const exact = !!input?.body && !input?.brief
  let body = exact ? String(input.body).replace(/<br\s*\/?>/gi, '\n').trim() : await niaWrite(userId, { brief: String(input?.brief || input?.body || ''), greet, subject, thread: threadText, client: clientName })
  // Reply Charles checks her own draft end to end and fixes what Notorious Q.C. finds before Omar sees it.
  // Omar's own exact wording is checked but never rewritten.
  let qa
  if (exact) {
    qa = await irisReviewText(userId, { agent: 'nia', kind: 'client_email', ref: `${clientName || to.list[0].email}: ${subject}`, to: to.list.map(fmt).join(', '), subject, text: body, facts })
  } else {
    const rd = await (await import('./ready')).makeReady(userId, { agent: 'nia', kind: 'client_email', ref: `${clientName || to.list[0].email}: ${subject}`, to: to.list.map(fmt).join(', '), subject, text: body, facts,
      rewrite: (draft, problems) => niaWrite(userId, { brief: String(input?.brief || ''), greet, subject, thread: threadText, client: clientName, fix: problems, draft }) })
    body = rd.text; qa = rd.qa
  }
  // Still not right after fixing: only a missing fact can be the cause, so ask Omar for that, not to review a draft
  if (!qa.passed) return { drafted: false, need_from_omar: `Reply Charles couldn't get this right without more from you: ${qa.issues.filter(i => i.severity === 'block').map(i => i.what).join('; ').slice(0, 600)}` }
  const d = await createDraft(userId, { to: to.list.map(fmt).join(', '), cc: ccList.length ? ccList.map(fmt).join(', ') : undefined, subject, body, threadId, replyToMessageId: replyTo })
  await rememberDraft(userId, { id: d.draftId, subject, to: to.list.map(x => x.email).join(', ') }).catch(() => {})
  // If Omar changes it before sending, what he changed becomes a lesson for Reply Charles
  if (!exact) await (await import('./coaching')).logAgentDraft(userId, 'nia', { draftId: d.draftId, threadId: d.threadId, to: to.list.map(x => x.email).join(', '), subject, body }).catch(() => {})
  return {
    drafted: true, draft_id: d.draftId, to: to.list.map(x => x.name || x.email), cc: ccList.map(x => x.name || x.email), subject,
    ...(threadId ? { in_thread: true } : {}), ...([...to.fixes, ...cc.fixes].length ? { addresses_found: [...to.fixes, ...cc.fixes] } : {}),
    body, iris: qa.summary, note: 'In Gmail Drafts with his signature. Not sent.',
  }
}

/** Find drafts by words (subject or a person); one match comes back with its full text. */
export async function listDrafts(userId: string, find = '') {
  const q = String(find || '').trim()
  let list = await listDraftsMeta(userId, q, 8)
  if (!list.length && q) {
    const w = q.split(/\s+/).filter(x => x.length > 2)
    if (w.length) list = await listDraftsMeta(userId, `{${w.map(x => `subject:${x} to:${x}`).join(' ')}}`, 8)
  }
  const last = await lastDraftId(userId)
  const out: any = { drafts: list.map(d => ({ draft_id: d.draftId, to: parseAddresses(d.to).map(a => a.name || a.email), cc: parseAddresses(d.cc).map(a => a.name || a.email), subject: d.subject, preview: d.preview, date: d.date.slice(0, 10), ...(d.draftId === last ? { last_one_jarvis_made: true } : {}) })) }
  if (list.length === 1) {
    const full = await getDraftFull(userId, list[0].draftId)
    if (full) out.text = stripSignature(full.text)
  }
  return out
}

function stripSignature(t: string) {
  return String(t || '').replace(/&lt;br&gt;|<br\s*\/?>/gi, '\n').split(/\n\s*(?:\[image: Grow The Hype\]|--\s*\n|Omar Alladina\s*\n)/)[0].trim()
}

/** Change a draft: who it goes to, the subject or the wording. Keeps the thread and attachments. Never sends. */
export async function editDraft(userId: string, input: any) {
  let id = String(input?.draft_id || '').trim()
  if (!id && input?.find) {
    const found = await listDraftsMeta(userId, String(input.find), 3)
    if (found.length > 1) return { edited: false, need_from_omar: `Which one? ${found.map(f => `"${f.subject}" to ${parseAddresses(f.to).map(a => a.name || a.email).join(', ')}`).join(' or ')}`, drafts: found.map(f => ({ draft_id: f.draftId, subject: f.subject })) }
    id = found[0]?.draftId || ''
  }
  if (!id) id = (await lastDraftId(userId)) || ''
  if (!id) return { edited: false, need_from_omar: 'Which draft? I have no recent one.' }
  const d = await getDraftFull(userId, id)
  if (!d) return { edited: false, need_from_omar: 'That draft is gone (sent or deleted).' }

  const clientName = String(input?.client || '')
  let to = parseAddresses(d.to), cc = parseAddresses(d.cc)
  const fixes: string[] = []
  const unresolved: string[] = []
  const near = [...new Set([...to, ...cc].map(a => domainOf(a.email.split('@')[1])))]
  const take = async (raw: unknown) => { const r = await resolveRecipients(userId, raw, clientName, near); fixes.push(...r.fixes); unresolved.push(...r.unresolved); return r.list }
  if (input?.to !== undefined && input?.to !== null && String(input.to).trim()) to = await take(input.to)
  if (input?.cc !== undefined && input?.cc !== null && String(input.cc).trim()) cc = await take(input.cc)
  if (input?.add_to) to = uniq([...to, ...(await take(input.add_to))])
  if (input?.add_cc) cc = uniq([...cc, ...(await take(input.add_cc))])
  if (input?.remove) {
    const gone = (Array.isArray(input.remove) ? input.remove : String(input.remove).split(/[,;]|\band\b/)).map((x: any) => String(x).trim().toLowerCase()).filter(Boolean)
    const keep = (a: Addr) => !gone.some((g: string) => a.email.toLowerCase().includes(g) || (a.name && a.name.toLowerCase().includes(g)))
    to = to.filter(keep); cc = cc.filter(keep)
  }
  if (unresolved.length) return { edited: false, need_from_omar: `I couldn't find an address for: ${unresolved.join('; ')}.` }
  cc = cc.filter(x => !to.some(t => t.email.toLowerCase() === x.email.toLowerCase()))
  if (!to.length) return { edited: false, need_from_omar: 'That would leave nobody in To. Who should it go to?' }
  const subject = String(input?.subject || d.subject).slice(0, 160)

  let body: string | undefined, rawHtml: string | undefined, iris: string | undefined
  if (input?.body || input?.change) {
    const current = stripSignature(d.text)
    body = input?.body ? String(input.body).replace(/<br\s*\/?>/gi, '\n').trim() : await niaWrite(userId, { brief: `Revise the draft below. Change only this: ${input.change}. Keep everything else as it is.\n\nDRAFT:\n${current}`, greet: firstNames(to, ''), subject, client: clientName })
    const qa = await irisReviewText(userId, { agent: 'nia', kind: 'client_email', ref: `Edit: ${subject}`, to: to.map(fmt).join(', '), subject, text: body, facts: `To: ${to.map(fmt).join(', ')}. Previous version:\n${current.slice(0, 2000)}\nWhat Omar asked to change: ${String(input?.change || 'new wording given')}` })
    if (!qa.passed) return { edited: false, held_by: 'Notorious Q.C.', issues: qa.issues.map(i => i.what), body_preview: body.slice(0, 400) }
    iris = qa.summary
  } else if (d.html) {
    // Same words, new recipients: keep the HTML as it is, only cleaning old escaped line breaks
    rawHtml = d.html.replace(/&lt;br&gt;/g, '<br>')
  } else {
    body = stripSignature(d.text)
  }
  const r = await updateDraft(userId, id, { to: to.map(fmt).join(', '), cc: cc.length ? cc.map(fmt).join(', ') : undefined, subject, body: body || '', rawHtml, threadId: d.threadId, replyToMessageId: d.inReplyTo || undefined, attachments: d.attachments })
  if (!r) return { edited: false, need_from_omar: 'That draft is gone (sent or deleted).' }
  await rememberDraft(userId, { id: r.draftId, subject, to: to.map(x => x.email).join(', ') }).catch(() => {})
  return { edited: true, draft_id: r.draftId, to: to.map(x => x.name || x.email), cc: cc.map(x => x.name || x.email), subject, ...(fixes.length ? { addresses_found: fixes } : {}), ...(body ? { body } : {}), ...(iris ? { iris } : {}), ...(d.attachments.length ? { kept_attachments: d.attachments.map(a => a.filename) } : {}), note: 'Draft updated in Gmail. Not sent.' }
}
