// Keeps Omar's task list true. For each client it gathers what actually
// happened (Gmail sent and received, drafts, invoices, the calendar, recent CRM
// activity, finished tasks, whether concept links are live) and asks Claude to
// check every open task against it. A task is closed only when a specific,
// dated piece of evidence shows it is done; duplicates are merged into the
// better copy; anything unclear becomes a yes/no question for Omar. Nothing is
// deleted, and every change is logged in task_reconcile_log so it can be undone.
import { createHash } from 'crypto'
import { getAdminClient } from './supabase-admin'
import { searchMessageMeta, getMessageContent, listDraftsMeta, type MessageMeta } from './gmail-server'
import { listEvents } from './calendar-server'
import { askClaude, extractToolUse } from './claude'

const TZ = 'America/Edmonton'
const FREE_MAIL = /(^|\.)(gmail|googlemail|outlook|hotmail|live|yahoo|icloud|me|shaw|telus|aol|proton|protonmail|msn)\.(com|ca|net|me)$/i
const dayOf = (iso: string | Date) => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ })
const whenOf = (iso: string) => new Date(iso).toLocaleString('en-CA', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const todayLocal = () => dayOf(new Date())
const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const domainOf = (s?: string | null) => (String(s || '').toLowerCase().match(/@([a-z0-9.-]+\.[a-z]{2,})/) || [])[1] || ''
const siteDomain = (s?: string | null) => String(s || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0]
const isOmar = (from: string) => /growthehype\.(ca|com)/i.test(from)
const nameOf = (from: string) => (String(from).replace(/<.*>/, '').replace(/"/g, '').trim() || String(from)).slice(0, 40)
const clean = (s: string) => String(s || '').replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim()

type Ev = { id: string; date: string; text: string }
type Task = { id: string; text: string; description: string | null; due_date: string | null; tags: string | null; created_at: string; recurring: any }

const TOOL = {
  name: 'reconcile',
  description: 'Your decision for every open task.',
  input_schema: {
    type: 'object',
    properties: {
      decisions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            task: { type: 'string', description: 'Task label, e.g. T3' },
            action: { type: 'string', enum: ['keep', 'done', 'duplicate', 'update', 'ask'] },
            evidence: { type: 'array', items: { type: 'string' }, description: 'Evidence labels (E4, E9) that prove it. Required for done.' },
            reason: { type: 'string', description: 'One short plain sentence.' },
            duplicate_of: { type: 'string', description: 'For duplicate: the task label to keep (the clearer or more complete one).' },
            new_text: { type: 'string', description: 'For update: the corrected task name, verb first, plain Canadian English.' },
            new_due: { type: 'string', description: 'For update: corrected due date YYYY-MM-DD.' },
            question: { type: 'string', description: 'For ask: one yes/no question Omar can answer in one word. A yes means the task is done (or should be dropped).' },
          },
          required: ['task', 'action', 'reason'],
        },
      },
    },
    required: ['decisions'],
  },
}

const PROMPT = `You keep Omar's task list true. Omar runs Grow The Hype, a creative and digital agency in Edmonton. You get one client's open tasks and the evidence of what has actually happened (emails sent and received, Gmail drafts, invoices, calendar, CRM activity, tasks already finished, live checks on links). Decide for every task:

- done: the evidence clearly shows it is finished. Cite the exact evidence labels. Examples: an email Omar sent that does the thing; the client's reply that answers what Omar was waiting for; an invoice marked sent or paid; a meeting that already happened; a concept link that is live and was already emailed out. A "send the draft" task is done when a matching email from Omar went out after the task was made. A "waiting on them" task is done when they replied about it after Omar's message. A "reply to them" task is done when Omar replied after their message.
- duplicate: another open task covers the same thing. Keep the clearer, more current one (usually the one with the later due date or more detail) and mark the other as duplicate_of it. Several "waiting on" tasks about the same reply are duplicates.
- update: still open, but the name or date is wrong now (for example the date passed because the meeting moved, and the evidence gives the new date). Only change what the evidence supports.
- ask: only when the answer lives with Omar alone and no evidence could ever show it: something he did off email (a phone call, an in-person talk, a text), a decision only he can make, or something a person outside the CRM told him. One yes/no question he can answer in one word. Never ask about something the team can check or do itself (whether a site, form, setting, tracking, file, email or invoice exists or went out): keep those instead, the team works them. Do not ask about tasks with a future date that are clearly planned work.
- keep: still open, or not enough evidence.

Be thorough: Omar's assistant reads this list aloud, so stale and doubled items make it wrong. Look hard for duplicates: tasks about the same access, the same reply, the same meeting or the same decision are duplicates even when worded differently (for example "Confirm Meta access from Melody" and "Confirm Meta, Google, Shopify and website access items"). A task that is part of a bigger task already finished is done too. A task older than a week with no evidence either way stays open (keep) unless it fits the narrow ask rule above. Omar's rule: the team checks its own work and only brings him what truly needs him, so questions are rare.

Rules: never mark done on a guess or because a task is old. Evidence must be dated after the task was created (or the same day), except an invoice or email that the task itself refers to. Tasks with future due dates for planned reviews or check-ins stay open. Never invent facts. Reasons are one short sentence in plain Canadian English, no dashes.`

async function headStatus(url: string) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 6000)
  try { const r = await fetch(url, { method: 'GET', redirect: 'follow', signal: ctl.signal }); return r.status }
  catch { return 0 } finally { clearTimeout(t) }
}

type Shared = { events: any[] | null }

async function gather(userId: string, c: any, tasks: Task[], shared: Shared) {
  const sb = getAdminClient()
  const ev: Ev[] = []
  const add = (date: string, text: string) => { ev.push({ id: `E${ev.length + 1}`, date, text }) }
  const since = addDays(todayLocal(), -75)
  const [{ data: contacts }, { data: invoices }, { data: doneTasks }, { data: acts }, { data: watch }] = await Promise.all([
    sb.from('contacts').select('name, email').eq('client_id', c.id),
    sb.from('invoices').select('num, amount, status, sent_date, due_date, paid_at, created_at').eq('client_id', c.id).gte('created_at', addDays(todayLocal(), -150)).order('created_at'),
    sb.from('tasks').select('text, completed_at').eq('client_id', c.id).eq('done', true).gte('completed_at', `${addDays(todayLocal(), -45)}T00:00:00Z`).order('completed_at', { ascending: false }).limit(40),
    sb.from('activity_log').select('description, timestamp').eq('user_id', userId).eq('entity_id', c.id).gte('timestamp', `${since}T00:00:00Z`).order('timestamp', { ascending: false }).limit(40),
    sb.from('client_watch').select('flags, updated_at').eq('user_id', userId).eq('client_id', c.id).maybeSingle(),
  ])

  // Who they are in Gmail
  const emails = new Set<string>()
  for (const e of [c.email, c.billing_email, ...(contacts || []).map((x: any) => x.email)]) if (e) String(e).toLowerCase().split(/[,;\s]+/).filter(x => x.includes('@')).forEach(x => emails.add(x))
  const domains = new Set<string>()
  for (const e of emails) { const d = domainOf(e); if (d && !FREE_MAIL.test(d)) domains.add(d) }
  const site = siteDomain(c.website); if (site && site.includes('.') && !/netlify\.app|webflow\.io|vercel\.app/.test(site)) domains.add(site)
  const terms = [...emails, ...domains].slice(0, 12)
  const queries: string[] = []
  if (terms.length) queries.push(`{${terms.map(t => `from:${t} to:${t} cc:${t}`).join(' ')}} after:${since.replace(/-/g, '/')}`)
  const shortName = c.name.replace(/\b(ltd|inc|llp|corp|centre|center|the)\b\.?/gi, '').trim()
  queries.push(`"${shortName}" after:${since.replace(/-/g, '/')} -category:promotions -category:social`)
  // People named in the tasks (a videographer, an assistant) who may not be in the CRM
  const NOT_PEOPLE = /^(Google|Meta|Shopify|Netlify|Instagram|Facebook|Gmail|Webflow|Square|Kroll|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December|The|Our|Their|Them|His|Her|Healthy|Omar|Netlify|Analytics|Search|Ads|Tag|GTH|AWS|SES|HIA|DNS|GA4|PDF|LLP|Inc|Ltd|Canada|Edmonton|Jan|Feb|Dec|Nov)$/
  const people = new Set<string>()
  for (const t of tasks) for (const m of t.text.matchAll(/\b(?:with|to|from|on|for|by|Ask|ask|Tell|tell|Call|call|Email|email|Text|text|Remind|remind)\s+(?:Dr\.\s+)?([A-Z][a-z]{2,}|[A-Z]{2,3})\b/g)) if (!NOT_PEOPLE.test(m[1]) && !c.name.includes(m[1])) people.add(m[1])
  for (const n of [...people].slice(0, 6)) queries.push(`{from:${n} to:${n}} after:${since.replace(/-/g, '/')}`)
  const seen = new Map<string, MessageMeta>()
  for (const q of queries) {
    const ms = await searchMessageMeta(userId, q, 45).catch(() => [] as MessageMeta[])
    for (const m of ms) if (!seen.has(m.id) && !m.labelIds.includes('DRAFT') && !/notify@payments\.interac|noreply|no-reply|mailer-daemon/i.test(m.from)) seen.set(m.id, m)
  }
  const msgs = [...seen.values()].sort((a, b) => a.internalDate.localeCompare(b.internalDate)).slice(-45)
  // Full text for the newest message in each of the six most recent threads
  const latestByThread = new Map<string, MessageMeta>()
  for (const m of msgs) latestByThread.set(m.threadId, m)
  const readFull = new Set([...latestByThread.values()].sort((a, b) => b.internalDate.localeCompare(a.internalDate)).slice(0, 6).map(m => m.id))
  const bodies = new Map<string, string>()
  await Promise.all([...readFull].map(async id => {
    try {
      const m = await getMessageContent(userId, id)
      bodies.set(id, clean((m.bodyText || m.snippet || '').replace(/\nOn .{10,160}wrote:[\s\S]*$/, '').replace(/\n>.*$/gm, '')).slice(0, 900))
    } catch {}
  }))
  for (const m of msgs) {
    const dir = isOmar(m.from) ? `Omar emailed ${nameOf(m.to)}` : `${nameOf(m.from)} emailed Omar`
    add(m.internalDate, `${whenOf(m.internalDate)}: ${dir}, subject "${clean(m.subject).slice(0, 90)}": ${bodies.get(m.id) || clean(m.snippet).slice(0, 220)}`)
  }

  // Drafts still unsent
  if (terms.length) {
    const drafts = await listDraftsMeta(userId, `{${[...emails].slice(0, 8).map(t => `to:${t}`).join(' ')} ${shortName.split(' ')[0]}}`, 10).catch(() => [])
    for (const d of drafts) add(d.date, `UNSENT DRAFT still in Gmail (saved ${whenOf(d.date)}) to ${d.to}, subject "${clean(d.subject)}": ${clean(d.preview).slice(0, 160)}`)
  }

  for (const i of invoices || []) {
    const bits = [`Invoice ${i.num} $${Number(i.amount).toFixed(2)} is ${i.status}`]
    if (i.sent_date) bits.push(`sent ${i.sent_date}`)
    if (i.paid_at) bits.push(`paid ${dayOf(i.paid_at)}`)
    if (i.due_date) bits.push(`due ${i.due_date}`)
    add(i.paid_at || (i.sent_date ? `${i.sent_date}T12:00:00Z` : i.created_at), `${bits.join(', ')} (created ${dayOf(i.created_at)})`)
  }
  for (const a of acts || []) add(a.timestamp, `${whenOf(a.timestamp)}: CRM activity: ${clean(a.description).slice(0, 200)}`)
  for (const t of doneTasks || []) add(t.completed_at, `${whenOf(t.completed_at)}: task already marked done: ${clean(t.text).slice(0, 160)}`)

  // Calendar: meetings about this client in the last 30 days and next 30
  if (shared.events) {
    const words = [shortName.split(/\s+/)[0], ...(contacts || []).map((x: any) => String(x.name || '').split(/\s+/)[0]), String(c.contact || '').split(/\s+/)[0]].filter(w => w && w.length >= 4).map(w => w.toLowerCase())
    for (const e of shared.events) {
      const hay = `${e.title} ${e.location || ''}`.toLowerCase()
      if (words.some(w => hay.includes(w)) || (e.attendees || []).some((a: string) => emails.has(a) || domains.has(domainOf(a)))) {
        const past = (e.end || e.start || `${e.date}T23:59:00`) < new Date().toISOString()
        add(e.start || `${e.date}T12:00:00Z`, `Calendar ${past ? '(already happened)' : '(upcoming)'}: "${e.title}" ${e.when}`)
      }
    }
  }

  // Concept and preview links named in the tasks: are they live?
  const urls = [...new Set(tasks.flatMap(t => `${t.text} ${t.description || ''}`.match(/https:\/\/[a-z0-9-]+\.netlify\.app\/?/gi) || []))].slice(0, 6)
  for (const u of urls) { const s = await headStatus(u); add(new Date().toISOString(), `Live check now: ${u} answers ${s || 'no response'}${s === 200 ? ' (site is up)' : ''}`) }
  if (watch?.flags?.length) add(watch.updated_at, `Client watch flags (${whenOf(watch.updated_at)}): ${watch.flags.map((f: any) => f.text).join('; ').slice(0, 500)}`)

  const latestMail = msgs.length ? msgs[msgs.length - 1].id : ''
  return { ev, latestMail, invoiceKey: (invoices || []).map((i: any) => `${i.num}:${i.status}`).join(',') }
}

export type ReconcileResult = { client: string; skipped?: string; closed: number; merged: number; updated: number; asked: number; kept: number; decisions: any[] }

/** Check one client's open tasks against the evidence. apply=false only reports. */
export async function reconcileClient(userId: string, clientId: string, opts: { apply: boolean; runId: string; force?: boolean; shared?: Shared }): Promise<ReconcileResult> {
  const sb = getAdminClient()
  const { data: c } = await sb.from('clients').select('id, name, email, billing_email, website, contact, status').eq('id', clientId).single()
  if (!c) throw new Error('Client not found')
  const { data: tasksRaw } = await sb.from('tasks').select('id, text, description, due_date, tags, created_at, recurring').eq('client_id', clientId).eq('done', false).order('created_at')
  const tasks = (tasksRaw || []).filter((t: any) => !t.recurring) as Task[]
  const out: ReconcileResult = { client: c.name, closed: 0, merged: 0, updated: 0, asked: 0, kept: 0, decisions: [] }
  if (!tasks.length) { out.skipped = 'no open tasks'; return out }

  const shared = opts.shared || { events: await listEvents(userId, addDays(todayLocal(), -30), addDays(todayLocal(), 30)).catch(() => null) }
  const { ev, latestMail, invoiceKey } = await gather(userId, c, tasks, shared)
  const fingerprint = createHash('sha1').update([todayLocal(), latestMail, invoiceKey, tasks.map(t => `${t.id}:${t.due_date}:${t.text}`).join('|')].join('#')).digest('hex')
  if (!opts.force && opts.apply) {
    const { data: st } = await sb.from('task_reconcile_state').select('fingerprint').eq('user_id', userId).eq('client_id', clientId).maybeSingle()
    if (st?.fingerprint === fingerprint) { out.skipped = 'nothing new since the last check'; return out }
  }

  // Questions Omar already answered "no" to stay answered
  const { data: answered } = await sb.from('task_questions').select('task_id, status').eq('user_id', userId).in('task_id', tasks.map(t => t.id))
  const saidNo = new Set((answered || []).filter((q: any) => q.status === 'no').map((q: any) => q.task_id))
  const openQ = new Set((answered || []).filter((q: any) => q.status === 'open').map((q: any) => q.task_id))
  const { count: openAll } = await sb.from('task_questions').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('status', 'open')
  let openCount = openAll || 0

  const label = new Map(tasks.map((t, i) => [`T${i + 1}`, t]))
  const evIds = new Map(ev.map(e => [e.id, e]))
  const taskLines = tasks.map((t, i) => `T${i + 1} (made ${dayOf(t.created_at)}${t.due_date ? `, due ${t.due_date}` : ''}${(t.tags || '').includes('waiting') ? ', WAITING ON THEM' : ''}${saidNo.has(t.id) ? ', Omar confirmed still open' : ''}): ${t.text}${t.description ? `\n   detail: ${clean(t.description).slice(0, 320)}` : ''}`).join('\n')
  const r = await askClaude({
    systemPrompt: PROMPT, tier: 'write', maxTokens: 9000, tools: [TOOL],
    messages: [{ role: 'user', content: `Today is ${todayLocal()} (Edmonton).\nClient: ${c.name} (status ${c.status}${c.contact ? `, contact ${c.contact}` : ''})\n\nOPEN TASKS\n${taskLines}\n\nEVIDENCE (oldest first)\n${ev.map(e => `${e.id} ${e.text}`).join('\n') || '(none found)'}` }],
  })
  const decisions: any[] = extractToolUse(r)?.input?.decisions || []
  const closedNow = new Set<string>()
  const now = new Date().toISOString()
  const log = async (t: Task, action: string, reason: string, evidence: string, detail: any, applied: boolean) => {
    await sb.from('task_reconcile_log').insert({ user_id: userId, run_id: opts.runId, client_id: clientId, task_id: t.id, task_text: t.text, action, reason: reason.slice(0, 500), evidence: evidence.slice(0, 2000), detail, applied })
  }

  for (const d of decisions) {
    const t = label.get(String(d.task)); if (!t || closedNow.has(t.id)) continue
    const reason = clean(String(d.reason || '')).slice(0, 300)
    const cites = (Array.isArray(d.evidence) ? d.evidence : []).map(String).filter((x: string) => evIds.has(x))
    const evText = cites.map((x: string) => evIds.get(x)!.text).join(' | ')
    let action = String(d.action)
    if (action === 'done' && saidNo.has(t.id)) action = 'keep'
    if (action === 'done') {
      // Proof must be real and not older than the task (a day's grace)
      const fresh = cites.some((x: string) => evIds.get(x)!.date >= addDays(dayOf(t.created_at), -1))
      // No proof: it stays open (the team keeps working it) rather than becoming a question for Omar
      if (!cites.length || !fresh) action = 'keep'
    }
    const view = { task: t.text, action, reason, evidence: evText, duplicate_of: undefined as string | undefined, new_text: undefined as string | undefined, new_due: undefined as string | undefined, question: undefined as string | undefined }
    if (action === 'done') {
      if (opts.apply) {
        await sb.from('tasks').update({ done: true, completed_at: now }).eq('id', t.id)
        await sb.from('activity_log').insert({ user_id: userId, type: 'task', entity: 'client', entity_id: clientId, description: `Jarvis closed "${t.text}": ${reason}`.slice(0, 500), timestamp: now })
      }
      closedNow.add(t.id); out.closed++
      await log(t, 'done', reason, evText, { cites }, opts.apply)
    } else if (action === 'duplicate') {
      const keep = label.get(String(d.duplicate_of))
      if (!keep || keep.id === t.id || closedNow.has(keep.id)) { out.kept++; continue }
      view.duplicate_of = keep.text
      if (opts.apply) {
        await sb.from('tasks').update({ done: true, completed_at: now }).eq('id', t.id)
        // Carry over any detail the kept task lacks (dates keep the later one)
        const extra = t.description && !(keep.description || '').includes(t.description.slice(0, 60)) ? `\n\nMerged from "${t.text}": ${t.description.slice(0, 600)}` : ''
        const patch: any = {}
        if (extra) patch.description = `${keep.description || ''}${extra}`.trim()
        if (t.due_date && (!keep.due_date || t.due_date > keep.due_date) && t.due_date >= todayLocal()) patch.due_date = t.due_date
        if (Object.keys(patch).length) await sb.from('tasks').update(patch).eq('id', keep.id)
        await sb.from('activity_log').insert({ user_id: userId, type: 'task', entity: 'client', entity_id: clientId, description: `Jarvis merged duplicate task "${t.text}" into "${keep.text}"`.slice(0, 500), timestamp: now })
      }
      closedNow.add(t.id); out.merged++
      await log(t, 'duplicate', reason, '', { keep_id: keep.id, keep_text: keep.text }, opts.apply)
    } else if (action === 'update') {
      const patch: any = {}
      if (d.new_text && String(d.new_text).trim() && String(d.new_text).trim() !== t.text) patch.text = clean(String(d.new_text)).slice(0, 300)
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(d.new_due || '')) && d.new_due !== t.due_date) patch.due_date = d.new_due
      if (!Object.keys(patch).length) { out.kept++; continue }
      view.new_text = patch.text; view.new_due = patch.due_date
      if (opts.apply) await sb.from('tasks').update(patch).eq('id', t.id)
      out.updated++
      await log(t, 'update', reason, evText, { before: { text: t.text, due: t.due_date }, after: patch }, opts.apply)
    } else if (action === 'ask') {
      if (saidNo.has(t.id) || openQ.has(t.id)) { out.kept++; continue }
      // Only a few open questions at a time: past that, the task simply stays open
      if (openCount >= 8) { out.kept++; continue }
      openCount++
      const q = clean(String(d.question || `Is "${t.text}" done?`)).slice(0, 300)
      view.question = q
      if (opts.apply) await sb.from('task_questions').insert({ user_id: userId, client_id: clientId, task_id: t.id, question: q, on_yes: { done: true } })
      out.asked++
      await log(t, 'ask', reason, evText, { question: q }, opts.apply)
    } else { out.kept++; out.decisions.push({ task: t.text, action: 'keep', reason }); continue }
    out.decisions.push(view)
  }
  if (opts.apply) await sb.from('task_reconcile_state').upsert({ user_id: userId, client_id: clientId, fingerprint, checked_at: now })
  return out
}

/** Check every client with open tasks, oldest check first, within the time budget. */
export async function runReconcile(userId: string, opts: { apply: boolean; clientIds?: string[]; force?: boolean; budgetMs?: number; parallel?: number }) {
  const sb = getAdminClient()
  const deadline = Date.now() + (opts.budgetMs || 240_000)
  const runId = `${new Date().toISOString().slice(0, 16)}-${Math.random().toString(36).slice(2, 6)}`
  let ids = opts.clientIds
  if (!ids?.length) {
    const { data } = await sb.from('tasks').select('client_id').eq('user_id', userId).eq('done', false).not('client_id', 'is', null)
    ids = [...new Set((data || []).map((x: any) => x.client_id))]
    const { data: st } = await sb.from('task_reconcile_state').select('client_id, checked_at').eq('user_id', userId)
    const last = new Map((st || []).map((x: any) => [x.client_id, x.checked_at]))
    ids.sort((a, b) => String(last.get(a) || '').localeCompare(String(last.get(b) || '')))
  }
  const shared: Shared = { events: await listEvents(userId, addDays(todayLocal(), -30), addDays(todayLocal(), 30)).catch(() => null) }
  const results: ReconcileResult[] = []
  const errors: string[] = []
  const queue = [...ids]
  const worker = async () => {
    while (queue.length && Date.now() < deadline - 60_000) {
      const id = queue.shift()!
      try { results.push(await reconcileClient(userId, id, { apply: opts.apply, runId, force: opts.force, shared })) }
      catch (e: any) { errors.push(`${id}: ${String(e?.message || e).slice(0, 160)}`) }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, opts.parallel || 4) }, worker))
  const tot = results.reduce((a, r) => ({ closed: a.closed + r.closed, merged: a.merged + r.merged, updated: a.updated + r.updated, asked: a.asked + r.asked }), { closed: 0, merged: 0, updated: 0, asked: 0 })
  return { run_id: runId, applied: opts.apply, checked: results.filter(r => !r.skipped).length, skipped: results.filter(r => r.skipped).length, left_for_next_run: queue.length, ...tot, results, errors }
}

/** Open yes/no questions from the task check. */
export async function taskQuestions(userId: string) {
  const sb = getAdminClient()
  const { data } = await sb.from('task_questions').select('id, question, client_id, task_id, created_at').eq('user_id', userId).eq('status', 'open').order('created_at').limit(30)
  if (!data?.length) return []
  const [{ data: cl }, { data: ts }] = await Promise.all([
    sb.from('clients').select('id, name').in('id', [...new Set(data.map(q => q.client_id).filter(Boolean))]),
    sb.from('tasks').select('id, done').in('id', data.map(q => q.task_id).filter(Boolean)),
  ])
  const names = new Map((cl || []).map((c: any) => [c.id, c.name]))
  const doneAlready = new Set((ts || []).filter((t: any) => t.done).map((t: any) => t.id))
  const stale = data.filter(q => doneAlready.has(q.task_id)).map(q => q.id)
  if (stale.length) await sb.from('task_questions').update({ status: 'closed', answered_at: new Date().toISOString() }).in('id', stale)
  return data.filter(q => !doneAlready.has(q.task_id)).map(q => ({ id: q.id, client: names.get(q.client_id) || null, question: q.question }))
}

/** Omar answers one: yes closes the task, no keeps it and stops the question coming back. */
export async function answerTaskQuestion(userId: string, id: string, answer: 'yes' | 'no') {
  const sb = getAdminClient()
  const { data: q } = await sb.from('task_questions').select('*').eq('user_id', userId).eq('id', id).eq('status', 'open').maybeSingle()
  if (!q) throw new Error('That question is already answered or was not found.')
  const now = new Date().toISOString()
  await sb.from('task_questions').update({ status: answer, answered_at: now }).eq('id', q.id)
  if (answer === 'yes' && q.task_id) {
    const { data: t } = await sb.from('tasks').select('text').eq('id', q.task_id).maybeSingle()
    await sb.from('tasks').update({ done: true, completed_at: now }).eq('id', q.task_id)
    await sb.from('activity_log').insert({ user_id: userId, type: 'task', entity: 'client', entity_id: q.client_id, description: `Omar confirmed done: ${t?.text || q.question}`.slice(0, 500), timestamp: now })
  }
  return { answered: answer, question: q.question, task_closed: answer === 'yes' }
}

/** Put back a task the check closed by mistake. */
export async function undoReconcile(userId: string, taskId: string) {
  const sb = getAdminClient()
  const { data: t } = await sb.from('tasks').select('id, text, client_id').eq('user_id', userId).eq('id', taskId).maybeSingle()
  if (!t) throw new Error('Task not found')
  await sb.from('tasks').update({ done: false, completed_at: null }).eq('id', t.id)
  await sb.from('task_reconcile_log').insert({ user_id: userId, run_id: 'undo', client_id: t.client_id, task_id: t.id, task_text: t.text, action: 'reopened', reason: 'Reopened by Omar', applied: true })
  await sb.from('task_questions').update({ status: 'no', answered_at: new Date().toISOString() }).eq('task_id', t.id).eq('status', 'open')
  // Remember that this one is still open so the next check leaves it alone
  await sb.from('task_questions').insert({ user_id: userId, client_id: t.client_id, task_id: t.id, question: `Reopened: ${t.text}`, status: 'no', answered_at: new Date().toISOString() })
  return { reopened: t.text }
}
