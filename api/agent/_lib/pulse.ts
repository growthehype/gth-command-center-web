// Jarvis's pulse: every few minutes the server looks for things Omar would want
// to hear about right away (a payment, a website lead, a client reply, a call
// from the ads, a meeting about to start), writes each one as an event the
// Jarvis screen speaks, and pushes it to his phone. It also writes the morning
// briefing and end-of-day wrap, and has Leads Zeppelin draft follow-ups for Omar to approve.
import webpush from 'web-push'
import { getAdminClient } from './supabase-admin'
import { searchMessageMeta, sendEmail } from './gmail-server'
import { listEvents } from './calendar-server'
import { askClaude } from './claude'
import { callTool } from './crm-tools'
import { hudData } from './recap'
import { growthStatus } from './growth'
import { clientHealth } from './health'

const TZ = 'America/Edmonton'
const money = (n: number) => '$' + Number(n || 0).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const localNow = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false }).formatToParts(new Date()).map(x => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, mins: (Number(p.hour) % 24) * 60 + Number(p.minute), weekday: String(p.weekday) }
}
const decode = (t: string) => String(t || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim()
const firstName = (s: string) => (String(s || '').replace(/\(.*?\)/g, '').trim().split(/\s+/)[0] || '').replace(/[^A-Za-z'-]/g, '')

// ── Events and push ────────────────────────────────────────────────

let vapid: { publicKey: string; privateKey: string } | null = null
async function vapidKeys() {
  if (vapid) return vapid
  const { data } = await getAdminClient().rpc('vapid_get')
  if (typeof data === 'string' && data) { vapid = JSON.parse(data); webpush.setVapidDetails('mailto:omar@growthehype.ca', vapid!.publicKey, vapid!.privateKey) }
  return vapid
}
export async function pushPublicKey() { return (await vapidKeys())?.publicKey || null }

async function pushAll(userId: string, title: string, body: string, tag: string) {
  if (!(await vapidKeys())) return
  const sb = getAdminClient()
  const { data: subs } = await sb.from('push_subscriptions').select('id, endpoint, p256dh, auth').eq('user_id', userId)
  await Promise.all((subs || []).map(async s => {
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title, body: body.slice(0, 180), tag, url: '/#jarvis' }), { TTL: 3600 }) }
    catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) await sb.from('push_subscriptions').delete().eq('id', s.id) }
  }))
}

export type JEvent = { kind: string; title: string; body?: string; data?: any; source_id: string; client_id?: string | null; push?: boolean }
/** Store an event once (source_id makes it idempotent) and push it to Omar's phone. */
export async function addEvent(userId: string, ev: JEvent) {
  const sb = getAdminClient()
  const { data, error } = await sb.from('jarvis_events').insert({ user_id: userId, kind: ev.kind, title: ev.title.slice(0, 200), body: ev.body?.slice(0, 4000) || null, data: ev.data || {}, source_id: ev.source_id, client_id: ev.client_id || null }).select('id').maybeSingle()
  if (error || !data) return false // already known
  // Game time: only money, new business, a site down and his fantasy lineup reach his phone; the rest waits in the bell
  let push = ev.push !== false
  if (push && !['payment', 'lead', 'ads', 'site_down', 'fantasy'].includes(ev.kind)) {
    const { nflLiveNow } = await import('./gameday')
    if (await nflLiveNow()) push = false
  }
  if (push) await pushAll(userId, ev.title, ev.body || '', ev.kind).catch(() => {})
  return true
}

// ── Payments (Interac e-Transfers) ────────────────────────────────

async function scanPayments(userId: string) {
  const sb = getAdminClient()
  const msgs = await searchMessageMeta(userId, 'from:notify@payments.interac.ca newer_than:2d', 20).catch(() => [])
  if (!msgs.length) return 0
  const [{ data: clients }, { data: open }] = await Promise.all([
    sb.from('clients').select('id, name, contact, email, billing_email').eq('user_id', userId),
    sb.from('invoices').select('num, amount, status, client_id, paid_at').eq('user_id', userId).or(`status.in.(sent,overdue,draft),paid_at.gte.${new Date(Date.now() - 10 * 86400000).toISOString()}`),
  ])
  let n = 0
  for (const m of msgs) {
    const text = `${m.subject} ${m.snippet}`
    const amt = text.match(/\$\s?([\d,]+\.\d{2})/)
    if (!amt || !/deposit|sent you|received|accepted/i.test(text)) continue
    const amount = Number(amt[1].replace(/,/g, ''))
    const from = (text.match(/received \$[\d,.]+ from (.+?)(?: and|\.|$)/i)?.[1] || text.match(/:\s*(.+?) sent you/i)?.[1] || text.match(/from (.+?) (?:has|and)\b/i)?.[1] || 'someone').trim().slice(0, 80)
    const words = from.toLowerCase().split(/\s+/).filter(w => w.length > 2)
    const { payerKeys, payerMatches } = await import('./billing')
    const client = (clients || []).find(c => words.some(w => `${c.name} ${c.contact || ''}`.toLowerCase().includes(w)))
      || (clients || []).find(c => payerMatches(from, payerKeys(c).slice(1)))
    const same = (open || []).filter(i => Math.abs(Number(i.amount) - amount) < 0.01 && (!client || i.client_id === client.id))
    const already = same.find(i => i.status === 'paid')
    const matches = same.filter(i => i.status !== 'paid')
    const inv = matches.length === 1 ? matches[0] : null
    const who = client?.name || from
    const ok = await addEvent(userId, {
      kind: 'payment', source_id: `pay:${m.id}`, client_id: client?.id || inv?.client_id || null,
      title: `Payment in: ${money(amount)} from ${who}`,
      body: inv ? `It matches invoice ${inv.num}. Say "mark it paid" and I'll update it.` : already ? `That's ${already.num}, already marked paid.` : `I couldn't match it to one open invoice${client ? ` for ${client.name}` : ''}. Want me to run a billing check?`,
      data: { amount, from, invoice: inv?.num || null, client: client?.name || null },
    })
    if (ok) n++
  }
  return n
}

// ── Website leads (form notifications) ────────────────────────────

async function scanForms(userId: string) {
  const msgs = await searchMessageMeta(userId, '(from:formresponses@netlify.com OR from:no-reply@netlify.com OR subject:"form submission" OR subject:"new submission") newer_than:2d -from:me', 20).catch(() => [])
  if (!msgs.length) return 0
  const { data: clients } = await getAdminClient().from('clients').select('id, name, website').eq('user_id', userId)
  // A client's site belongs to it when the site name holds the client's first word ("NAKH Institute" -> NAKH Collective) or its domain
  const clientFor = (site: string) => {
    const s = site.toLowerCase()
    if (!s) return null
    return (clients || []).find(c => {
      const first = String(c.name || '').toLowerCase().split(/\s+/).find((w: string) => w.length >= 3 && w !== 'the') || ''
      const dom = String(c.website || '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').split('/')[0]
      return (first && s.split(/[^a-z0-9]+/).includes(first)) || (dom && s.includes(dom))
    }) || null
  }
  let n = 0
  for (const m of msgs) {
    const snip = decode(m.snippet)
    // GTH-set Netlify subjects read "NAKH Institute: new form submission from school-contact"
    const tagged = m.subject.match(/^(.+?):\s*new form submission from\s+(.+)$/i)
    // Which site and who: Webflow and Netlify both name them in the notice
    const site = (tagged?.[1] || snip.match(/(?:your website|Site)\s+(.+?)(?:\.|\s+(?:Parent|Name|Full|Email|Phone|Submitted|Form)\b)/i)?.[1] || m.subject.match(/from (.+?)(?:\s*$|\s*-|\s*\|)/i)?.[1] || '').replace(/\[Netlify\]\s*/i, '').trim().slice(0, 60)
    const person = (snip.match(/(?:Full Name|Your name|First name|Name)\s*:\s*([A-Za-z'.-]+(?:\s+[A-Za-z'.-]+){0,2})/i)?.[1] || '').trim()
    const form = (tagged?.[2] || m.subject.match(/(?:for|Webflow)\s+(.+?)$/i)?.[1] || '').replace(/^for\s+/i, '').trim()
    // Where they came from, when the page passed campaign tags (e.g. Meta ads, january-intake)
    const camp = snip.match(/Utm Campaign:\s*([\w-]+)/i)?.[1] || ''
    const src = snip.match(/Utm Source:\s*([\w-]+)/i)?.[1] || ''
    const from = camp ? ` (${/^(facebook|instagram|meta)$/i.test(src) ? 'Meta ads' : src || 'campaign'}, ${camp})` : ''
    const client = clientFor(site)
    const title = `New lead${site ? ` on ${site}` : ''}${person ? `: ${person}` : ''}${from}`
    const ok = await addEvent(userId, { kind: 'lead', source_id: `form:${m.id}`, client_id: client?.id || null, title, body: `${form ? `${form}. ` : ''}${snip}`.slice(0, 300), data: { subject: m.subject, thread: m.threadId, site, person, form, campaign: camp || null, source: src || null, client: client?.name || null } })
    if (ok) n++
  }
  return n
}

// ── Client replies ────────────────────────────────────────────────

async function scanReplies(userId: string) {
  const sb = getAdminClient()
  const { data: clients } = await sb.from('clients').select('id, name, contact, email, billing_email, status').eq('user_id', userId).in('status', ['active', 'prospect'])
  const byEmail = new Map<string, any>()
  for (const c of clients || []) for (const e of [c.email, c.billing_email]) if (e && /@/.test(e)) byEmail.set(String(e).toLowerCase().trim(), c)
  const emails = [...byEmail.keys()].slice(0, 45)
  if (!emails.length) return 0
  const msgs = await searchMessageMeta(userId, `in:inbox newer_than:1d from:(${emails.join(' OR ')})`, 20).catch(() => [])
  let n = 0
  for (const m of msgs) {
    const addr = (m.from.match(/<([^>]+)>/)?.[1] || m.from).toLowerCase().trim()
    const c = byEmail.get(addr)
    if (!c) continue
    const who = firstName(m.from.replace(/<.*>/, '').replace(/"/g, '')) || firstName(c.contact) || c.name
    const ok = await addEvent(userId, { kind: 'reply', source_id: `reply:${m.id}`, client_id: c.id, title: `${who} from ${c.name} replied`, body: decode(`${m.subject}: ${m.snippet}`).replace(/\s*From:\s.*$/i, '').slice(0, 300), data: { thread: m.threadId, subject: m.subject } })
    if (ok) n++
  }
  return n
}

// ── Meeting prep ──────────────────────────────────────────────────

export type PrepPeople = { clients: any[]; people: any[] }
export async function prepPeople(userId: string): Promise<PrepPeople> {
  const sb = getAdminClient()
  const [{ data: clients }, { data: people }] = await Promise.all([
    sb.from('clients').select('id, name, email, billing_email, website, status').eq('user_id', userId),
    sb.from('contacts').select('name, email, client_id').eq('user_id', userId).not('email', 'is', null).limit(800),
  ])
  return { clients: clients || [], people: people || [] }
}

/** Which client a calendar event is with: a guest who is one of their contacts wins, then the name in the title. */
export function prepClient(e: any, { clients, people }: PrepPeople) {
  const t = String(e.title).toLowerCase()
  const guests: string[] = (e.attendees || []).map((a: string) => String(a).toLowerCase())
  const byGuest = people.find(p => guests.includes(String(p.email).toLowerCase()))
  const c = (byGuest && clients.find(c => c.id === byGuest.client_id)) || clients.find(c => {
    const nm = c.name.toLowerCase()
    const key = nm.split(/\s+/).filter((w: string) => w.length >= 4 && !/^(the|and|centre|center|group|inc|ltd|llp)$/.test(w))
    const dom = String(c.email || c.website || '').toLowerCase().replace(/^https?:\/\//, '').split(/[@/]/).pop() || ''
    return t.includes(nm) || key.some((w: string) => t.includes(w)) || guests.some((a: string) => a === String(c.email || '').toLowerCase() || (dom.includes('.') && a.endsWith('@' + dom.replace(/^www\./, ''))))
  })
  const who = people.filter(p => guests.includes(String(p.email).toLowerCase())).map(p => p.name)
  return c ? { c, who } : null
}

/** About 20 seconds, spoken: who, the one thing that matters, money, their last email, what to get out of it. */
async function prepBrief(userId: string, e: any, c: any, who: string[], pp: PrepPeople) {
  const theirs = [...new Set([c.email, c.billing_email, ...pp.people.filter(p => p.client_id === c.id).map(p => p.email)].filter(Boolean).map(x => String(x).toLowerCase()))].slice(0, 6)
  const q = theirs.length ? `(${theirs.map(x => `from:${x} OR to:${x}`).join(' OR ')}) newer_than:60d` : ''
  const day = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', timeZone: TZ })
  const [snap, info, docs, mail] = await Promise.all([
    import('./watch').then(w => w.clientSnapshot(userId, c.name, true)).catch(() => null),
    callTool(userId, 'find_client', { query: c.name }).catch(() => null),
    callTool(userId, 'get_client_documents', { client: c.name }).catch(() => null),
    q ? searchMessageMeta(userId, q, 6).catch(() => []) : Promise.resolve([]),
  ])
  const r = await askClaude({
    systemPrompt: `You are Jarvis, Omar's chief of staff at Grow The Hype. Write the spoken brief he hears about 10 minutes before a client meeting. It must take about 20 seconds to say: 50 to 65 words, four or five short sentences, no lists or headings. In this order: who it's with and what we do for them; the one thing that matters most right now (what's open, late or waiting, with the real number or date); money only if something is owed either way; the last thing they emailed about; and one thing to get out of this meeting. Use only the facts given, never guess. Say amounts and dates the way a person would. Canadian spelling.`,
    messages: [{ role: 'user', content: `TODAY: ${localNow().date}\nMEETING: ${e.title} at ${e.when}${who.length ? ` with ${who.join(', ')}` : ''}${c.status && c.status !== 'active' ? ` (they are a ${c.status})` : ''}\nLIVE SNAPSHOT: ${JSON.stringify(snap).slice(0, 5000)}\nCLIENT RECORD: ${JSON.stringify(info).slice(0, 3500)}\nAGREEMENT/FILES: ${JSON.stringify(docs).slice(0, 2500)}\nRECENT EMAILS (both ways, newest first): ${mail.map((m: any) => `${day(m.internalDate)} ${/grow ?the ?hype|omar/i.test(m.from) ? 'Omar' : m.from}: ${m.subject}: ${m.snippet}`).join(' | ').slice(0, 1600)}` }],
    maxTokens: 400, tier: 'write',
  }).catch((e: any) => { console.error('meeting brief failed', e?.message || e); return { content: [], error: String(e?.message || e).slice(0, 200) } as any })
  const text = (r?.content || []).filter((x: any) => x.type === 'text').map((x: any) => x.text).join('').trim()
  return text || (r?.error ? `ERROR: ${r.error}` : `ERROR: no text (stop ${r?.stop_reason}, blocks ${(r?.content || []).map((x: any) => x.type).join(',')})`)
}

async function meetingPrep(userId: string) {
  const { date } = localNow()
  const evs = await listEvents(userId, date, date).catch(() => [] as any[])
  const now = Date.now()
  // The pulse runs every five minutes, so this catches each meeting once, about 10 minutes out
  const soon = evs.filter((e: any) => e.start && new Date(e.start).getTime() - now > 5 * 60000 && new Date(e.start).getTime() - now < 16 * 60000 && !/^(snax|opie)\b/i.test(e.title))
  if (!soon.length) return 0
  const sb = getAdminClient()
  const pp = await prepPeople(userId)
  let n = 0
  for (const e of soon) {
    const m = prepClient(e, pp)
    if (!m) continue
    const { data: known } = await sb.from('jarvis_events').select('id').eq('user_id', userId).eq('source_id', `prep:${e.id}`).maybeSingle()
    if (known) continue
    const brief = await prepBrief(userId, e, m.c, m.who, pp)
    if (!brief || brief.startsWith('ERROR:')) continue
    const time = String(e.when || '').match(/\d{1,2}:\d{2}\s*[ap]\.?m\.?/i)?.[0] || ''
    if (await addEvent(userId, { kind: 'meeting_prep', source_id: `prep:${e.id}`, client_id: m.c.id, title: `Before your ${time ? time + ' ' : ''}meeting: ${m.c.name}`.slice(0, 120), body: brief, data: { when: e.when, client: m.c.name, with: m.who, event: e.title } })) n++
  }
  return n
}

/** The brief for the next client meeting in the coming week, without saving or pushing (for testing and "prep me"). */
export async function previewMeetingPrep(userId: string, days = 7) {
  const { date } = localNow()
  const end = new Date(Date.now() + days * 86400000).toLocaleDateString('en-CA', { timeZone: TZ })
  const evs = await listEvents(userId, date, end).catch(() => [] as any[])
  const pp = await prepPeople(userId)
  for (const e of evs.filter((e: any) => e.start && new Date(e.start).getTime() > Date.now())) {
    const m = prepClient(e, pp)
    if (!m) continue
    const t0 = Date.now()
    const brief = await prepBrief(userId, e, m.c, m.who, pp)
    return { event: e.title, when: e.when, client: m.c.name, with: m.who, brief, words: brief.split(/\s+/).length, took_ms: Date.now() - t0 }
  }
  return { none: true, looked_at: evs.length }
}

// ── Briefings ─────────────────────────────────────────────────────

export async function composeBriefing(userId: string, kind: 'morning' | 'evening') {
  return (await composeBriefingFull(userId, kind)).text
}

/** The briefing text, plus the yes/no task questions it ends with (so a spoken yes can close them). */
export async function composeBriefingFull(userId: string, kind: 'morning' | 'evening') {
  const sb = getAdminClient()
  const { date } = localNow()
  const since = new Date(Date.now() - (kind === 'morning' ? 16 : 10) * 3600000).toISOString()
  const [hud, goal, health, { data: recent }, { data: fu }, { data: done }] = await Promise.all([
    hudData(userId), growthStatus(userId).catch(() => null), clientHealth(userId).catch(() => null),
    sb.from('jarvis_events').select('kind, title').eq('user_id', userId).gte('created_at', since).not('kind', 'in', '(briefing_morning,briefing_evening)').order('created_at', { ascending: false }).limit(15),
    sb.from('pending_messages').select('id').eq('user_id', userId).eq('status', 'pending'),
    sb.from('tasks').select('text').eq('user_id', userId).eq('done', true).gte('completed_at', `${date}T00:00:00`).limit(20),
  ])
  const { data: qs } = await sb.from('task_questions').select('id, question').eq('user_id', userId).eq('status', 'open').order('created_at').limit(kind === 'morning' ? 2 : 0)
  let tomorrow: any[] = []
  if (kind === 'evening') { const t = new Date(Date.now() + 86400000).toLocaleDateString('en-CA', { timeZone: TZ }); tomorrow = await listEvents(userId, t, t).catch(() => []) }
  const facts = {
    meetings_today: hud.events.filter((e: any) => !/^(snax|opie)\b/i.test(e.title)), needs_you: hud.needs_you.slice(0, 5), needs_you_count: hud.needs_you_count,
    waiting_on_others: hud.waiting.slice(0, 3), money: { owed_to_you: hud.unpaid, drafts_not_sent: hud.drafts, collected_this_month: hud.collected_this_month, finance_alerts: hud.finance_alerts?.slice?.(0, 3) },
    goal, at_risk_clients: health?.at_risk?.slice(0, 3), follow_ups_ready: (fu || []).length, emails_to_approve: hud.emails_to_approve,
    since_last_time: (recent || []).map(r => r.title), finished_today: (done || []).map(t => t.text), tomorrow: tomorrow.filter((e: any) => !/^(snax|opie)\b/i.test(e.title)).map((e: any) => `${e.title} (${e.when})`),
    quick_questions_for_omar: (qs || []).map(q => q.question),
  }
  const r = await askClaude({
    systemPrompt: kind === 'morning'
      ? `You are Jarvis, Omar's chief of staff. Write his spoken morning briefing: about 110 words, warm and sharp, no lists or headings. Today's meetings, what came in overnight, money (who owes, what's ready to send), where he stands against his monthly goal, any client at risk, follow-ups waiting for his yes, then the ONE thing that matters most today. If quick_questions_for_omar has any, finish with them word for word as yes/no questions ("Two quick ones: did you ...? And did ...?"), nothing after them. Only use the facts. Amounts the way a person says them.`
      : `You are Jarvis, Omar's chief of staff. Write his spoken end-of-day wrap: about 80 words, no lists. What got done today, what came in, anything still open that matters, and tomorrow's first move (first meeting or most important task). Only use the facts. Amounts the way a person says them.`,
    messages: [{ role: 'user', content: JSON.stringify(facts).slice(0, 9000) }], maxTokens: 700, tier: 'write',
  })
  const text = (r.content || []).filter((x: any) => x.type === 'text').map((x: any) => x.text).join('').trim()
  return { text, questions: (qs || []).map(q => ({ id: q.id, question: q.question })) }
}

async function briefings(userId: string) {
  const { date, mins, weekday } = localNow()
  if (/Sat|Sun/.test(weekday)) return 0
  let n = 0
  const has = async (id: string) => !!(await getAdminClient().from('jarvis_events').select('id').eq('user_id', userId).eq('source_id', id).maybeSingle()).data
  if (mins >= 7 * 60 + 45 && mins < 11 * 60 && !(await has(`brief:morning:${date}`))) {
    const b = await composeBriefingFull(userId, 'morning').catch(() => ({ text: '', questions: [] as any[] }))
    if (b.text && await addEvent(userId, { kind: 'briefing_morning', source_id: `brief:morning:${date}`, title: 'Your morning briefing is ready', body: b.text, data: { questions: b.questions } })) n++
  }
  if (mins >= 17 * 60 + 15 && mins < 21 * 60 && !(await has(`brief:evening:${date}`))) {
    const text = await composeBriefing(userId, 'evening').catch(() => '')
    if (text && await addEvent(userId, { kind: 'briefing_evening', source_id: `brief:evening:${date}`, title: 'Your end-of-day wrap is ready', body: text })) n++
  }
  return n
}

// ── Follow-ups Leads Zeppelin drafts for Omar to approve ─────────────────────

export async function draftFollowUps(userId: string, max = 5) {
  const sb = getAdminClient()
  const { date } = localNow()
  const [{ data: waiting }, { data: pend }] = await Promise.all([
    sb.from('tasks').select('id, text, due_date, client_id, description').eq('user_id', userId).eq('done', false).ilike('tags', '%waiting%').lte('due_date', date).order('due_date').limit(20),
    // A draft that didn't come out right stays internal; the task gets a fresh try after 3 days
    sb.from('pending_messages').select('task_id, status, created_at').eq('user_id', userId).in('status', ['pending', 'held']),
  ])
  const taken = new Set((pend || []).filter(p => p.status === 'pending' || Date.now() - new Date(p.created_at).getTime() < 3 * 86400000).map(p => p.task_id))
  const todo = (waiting || []).filter(t => t.client_id && !taken.has(t.id)).slice(0, max)
  if (!todo.length) return 0
  const { data: clients } = await sb.from('clients').select('id, name, contact, email').in('id', todo.map(t => t.client_id))
  const cm = new Map((clients || []).map(c => [c.id, c]))
  let n = 0
  for (const t of todo) {
    const c = cm.get(t.client_id)
    if (!c?.email) continue
    // Recently in touch? Then no nudge yet
    const recent = await searchMessageMeta(userId, `(to:${c.email} OR from:${c.email}) newer_than:3d`, 2).catch(() => [])
    if (recent.length) continue
    const last = (await searchMessageMeta(userId, `(to:${c.email} OR from:${c.email}) newer_than:60d`, 1).catch(() => []))[0]
    const name = firstName(c.contact) || 'there'
    // The whole picture on file (projects, prices, recent activity), so Leads Zeppelin writes and Notorious Q.C. checks against the same facts
    const onFile = await import('./ready').then(m => m.clientFacts(userId, c.id)).catch(() => '')
    const facts = `${onFile}\nGreet ${name}. Waiting on: ${t.text}${t.description ? ` (${t.description})` : ''}. Waiting since ${t.due_date}. Last email: ${last ? `${last.subject}: ${last.snippet}` : 'none'}.`
    const r = await askClaude({
      systemPrompt: `You are Leads Zeppelin, writing a short follow-up email in Omar's voice to an existing client. Omar is in touch with clients often, so open straight with "Hey ${name}," and the point, no "hope you're having a great week". Warm, caring, never pushy, no guilt, no "just following up again". 2 to 4 short sentences that make it easy to reply. Use only what's in the FACTS: offer nothing (calls, walkthroughs, summaries, changes) and state no price, date or detail that isn't there. Canadian spelling, no dashes as punctuation, no sign-off name (his signature is added). Return JSON {"subject": string, "body": string}.`,
      messages: [{ role: 'user', content: `FACTS:\n${facts}\n\nCLIENT: ${c.name}\nWHAT WE'RE WAITING ON: ${t.text}${t.description ? `\nDETAILS: ${t.description}` : ''}\nWAITING SINCE: ${t.due_date}\nLAST EMAIL IN THE THREAD: ${last ? `${last.subject}: ${last.snippet}` : 'none found'}` }],
      maxTokens: 500, tier: 'write', temperature: 0.3,
    }).catch(() => null)
    const txt = (r?.content || []).filter((x: any) => x.type === 'text').map((x: any) => x.text).join('')
    let j: any = null; try { j = JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1)) } catch { continue }
    const subject = String(last?.subject ? (/^re:/i.test(last.subject) ? last.subject : `Re: ${last.subject}`) : j.subject || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160)
    let body = String(j.body || '').trim()
    if (!subject || body.length < 20) continue
    // Leads Zeppelin checks it end to end and fixes what Notorious Q.C. finds; only a ready one reaches Omar
    const rd = await import('./ready').then(m => m.makeReady(userId, { agent: 'leo', kind: 'client_follow_up', ref: `${c.name}: ${t.text}`.slice(0, 160), to: c.email, subject, text: body, facts }))
    await sb.from('pending_messages').insert({ user_id: userId, client_id: c.id, task_id: t.id, to_email: c.email, subject, body: rd.text, thread_id: last?.threadId || null, reason: t.text, status: rd.ready ? 'pending' : 'held', qa: { ...rd.qa, self_fixed: rd.fixed } })
    if (rd.ready) n++
  }
  if (n) await addEvent(userId, { kind: 'follow_ups', source_id: `fu:${date}:${n}`, title: `${n} follow-up${n === 1 ? '' : 's'} ready to send`, body: 'Leads Zeppelin wrote and checked them, Notorious Q.C. passed them. Say "read me the follow-ups", or send them from the Jarvis screen.' })
  return n
}

export async function listFollowUps(userId: string) {
  const sb = getAdminClient()
  const [{ data: msgs }, { data: steps }] = await Promise.all([
    sb.from('pending_messages').select('id, kind, client_id, to_email, cc, subject, body, reason, status, qa, created_at, clients(name)').eq('user_id', userId).eq('status', 'pending').order('created_at').limit(20),
    sb.from('outreach_steps').select('id, subject, body, step_number, outreach_sequences!inner(lead_id, outreach_leads(name, email))').eq('user_id', userId).eq('status', 'pending').eq('approval_status', 'pending').order('created_at').limit(20),
  ])
  return {
    clients: (msgs || []).map((m: any) => ({ id: m.id, kind: m.kind === 'invoice_reminder' ? 'invoice_reminder' : 'client', client: m.clients?.name, to: m.to_email, cc: m.cc || undefined, subject: m.subject, body: m.body, about: m.reason, held: m.status === 'held', iris: m.qa?.issues?.filter((i: any) => i.severity !== 'note').map((i: any) => i.what) || [] })),
    leads: (steps || []).map((s: any) => ({ id: s.id, kind: 'lead', lead: s.outreach_sequences?.outreach_leads?.name, to: s.outreach_sequences?.outreach_leads?.email, subject: s.subject, body: s.body, step: s.step_number })),
    note: 'Client follow-ups send straight from Gmail when approved. Lead emails go into Gmail Drafts when approved, as before.',
  }
}

/** Omar said yes (or no). Client follow-ups send from his Gmail; lead emails go to Gmail Drafts. */
export async function decideFollowUps(userId: string, ids: string[] | 'all', decision: 'send' | 'skip') {
  const sb = getAdminClient()
  const list = await listFollowUps(userId)
  const pick = <T extends { id: string }>(xs: T[]) => ids === 'all' ? xs : xs.filter(x => ids.includes(x.id))
  const out: string[] = []
  for (const m of pick(list.clients)) {
    if (decision === 'skip') { await sb.from('pending_messages').update({ status: 'skipped', decided_at: new Date().toISOString() }).eq('id', m.id); out.push(`Skipped ${m.client}`); continue }
    if (m.held) { out.push(`Held by Notorious Q.C., not sent: ${m.client} (${m.iris.join('; ')})`); continue }
    const { data: row } = await sb.from('pending_messages').select('thread_id').eq('id', m.id).single()
    try {
      // Invoice reminders go from the accounting address, with the billing cc, in the invoice's thread
      await sendEmail(userId, { to: m.to, cc: (m as any).cc, subject: m.subject, body: m.body, threadId: row?.thread_id || undefined, ...(m.kind === 'invoice_reminder' ? { from: 'Grow The Hype Accounting <accounting@growthehype.ca>' } : {}) })
      await sb.from('pending_messages').update({ status: 'sent', decided_at: new Date().toISOString() }).eq('id', m.id)
      out.push(`Sent to ${m.client}`)
    } catch (e: any) { out.push(`Could not send to ${m.client}: ${String(e?.message || e).slice(0, 100)}`) }
  }
  for (const s of pick(list.leads)) {
    if (decision === 'skip') { await sb.from('outreach_steps').update({ status: 'rejected', approval_status: 'rejected', updated_at: new Date().toISOString() }).eq('id', s.id); out.push(`Skipped ${s.lead}`); continue }
    const rd = await import('./ready').then(m => m.makeReady(userId, { agent: 'leo', kind: 'lead_email', ref: `${s.lead}: ${s.subject}`.slice(0, 160), to: s.to, subject: s.subject, text: s.body, facts: `Lead: ${s.lead}. Cold outreach from Grow The Hype (Omar). Step ${s.step} of the sequence. Omar's standing offer to leads: happy to chat if they're interested.`, selfCheck: false }))
    if (!rd.ready) { out.push(`Not ready, left out: ${s.lead}`); continue }
    if (rd.text !== s.body) await sb.from('outreach_steps').update({ body: rd.text, updated_at: new Date().toISOString() }).eq('id', s.id)
    try { const { draftStepToGmail } = await import('./sender'); await draftStepToGmail({ userId, stepId: s.id }); out.push(`In Gmail Drafts: ${s.lead}`) }
    catch (e: any) { out.push(`Could not draft ${s.lead}: ${String(e?.message || e).slice(0, 100)}`) }
  }
  return { done: out, note: decision === 'send' ? 'Client follow-ups were sent from Omar\'s Gmail. Lead emails are in Gmail Drafts for him to send.' : 'Skipped.' }
}

// ── The pulse ─────────────────────────────────────────────────────

export async function runPulse(userId: string) {
  const { mins, weekday } = localNow()
  const results: Record<string, number | string> = {}
  const step = async (k: string, f: () => Promise<number>) => { try { results[k] = await f() } catch (e: any) { results[k] = `error: ${String(e?.message || e).slice(0, 80)}` } }
  await Promise.all([step('payments', () => scanPayments(userId)), step('leads', () => scanForms(userId)), step('replies', () => scanReplies(userId)), step('meetings', () => meetingPrep(userId)), step('snapshot', async () => { const { buildSnapshot } = await import('./jarvis-snapshot'); return (await buildSnapshot(userId)).took_ms })])
  await step('briefings', () => briefings(userId))
  if (!/Sat|Sun/.test(weekday) && mins >= 9 * 60 && mins < 9 * 60 + 30) {
    await step('follow_ups', () => draftFollowUps(userId))
    await step('invoice_reminders', async () => {
      const { draftInvoiceReminders } = await import('./reminders')
      const k = await draftInvoiceReminders(userId)
      if (k) await addEvent(userId, { kind: 'follow_ups', source_id: `inv-rem:${localNow().date}`, title: `${k} invoice reminder${k === 1 ? '' : 's'} ready for your OK`, body: 'Penny Lane drafted friendly reminders for invoices past due and Notorious Q.C. checked them. Nothing is sent until you say so.', push: false })
      return k
    })
  }
  // Meta ads, hourly (only once a token is saved)
  if (mins % 60 < 5) await step('meta', async () => {
    const { syncMeta } = await import('./meta')
    try { return await syncMeta(userId) } catch (e: any) {
      // Say so once a day instead of quietly serving old numbers
      await addEvent(userId, { kind: 'meta_token', source_id: `meta-err:${localNow().date}`, title: 'Meta ads stopped updating', body: `${String(e?.message || e).slice(0, 200)} Until then Jarvis's Meta numbers are from the last good update.`, push: false })
      throw e
    }
  })
  // Fantasy: lineup check before kickoff (Sunday 9:30 and Thursday 4:30) and waiver ideas Tuesday morning
  const fantasyStep = async (what: 'lineup' | 'waivers') => {
    const f = await import('./fantasy')
    const m = await import('./fantasy-manual')
    const manual = await m.hasManual(userId)
    if (!manual && !(await f.yahooStatus()).connected) return 0
    if (what === 'lineup') {
      const { nflBoard } = await import('./gameday')
      const b = await nflBoard(userId).catch(() => null)
      const r: any = manual ? await m.manualLineupCheck(userId, b?.byes || []) : await f.lineupCheck(b?.byes || [])
      if (r.error || r.all_clear) return 0
      await addEvent(userId, { kind: 'fantasy', source_id: `lineup:${localNow().date}:${r.issues.map((i: any) => i.player).join(',')}`.slice(0, 200), title: `Fantasy lineup: ${r.issues.length} starter${r.issues.length === 1 ? '' : 's'} to look at`, body: r.issues.map((i: any) => `${i.player} (${i.slot}) is ${i.problem}${i.bench_options.length ? `. Bench option: ${i.bench_options.slice(0, 2).join(' or ')}` : ''}`).join('\n') })
      return r.issues.length
    }
    if (manual && !(await f.yahooStatus()).connected) return 0
    const w = await f.waiverIdeas()
    const top = w.available.slice(0, 5).map(p => `${p.name} (${p.pos}, ${p.team}, ${p.owned_pct}% owned)`)
    if (top.length) await addEvent(userId, { kind: 'fantasy', source_id: `waivers:${localNow().date}`, title: 'Waiver ideas for this week', body: top.join('\n'), push: false })
    return top.length
  }
  if (/Sun/.test(weekday) && mins >= 9 * 60 + 30 && mins < 9 * 60 + 35) await step('fantasy_lineup', () => fantasyStep('lineup'))
  if (/Thu/.test(weekday) && mins >= 16 * 60 + 30 && mins < 16 * 60 + 35) await step('fantasy_lineup', () => fantasyStep('lineup'))
  if (/Mon/.test(weekday) && mins >= 15 * 60 && mins < 15 * 60 + 5) await step('fantasy_lineup', () => fantasyStep('lineup'))
  if (/Tue/.test(weekday) && mins >= 9 * 60 && mins < 9 * 60 + 5) await step('fantasy_waivers', () => fantasyStep('waivers'))
  // Client watch: Analytics, Search Console, ads, money, email and calendar per client, every two hours
  if (mins % 120 < 5 || (mins >= 6 * 60 + 40 && mins < 6 * 60 + 45)) await step('watch', async () => { const { refreshWatch } = await import('./watch'); return refreshWatch(userId) })
  // Client websites: up and answering
  await step('sites', async () => { const { monitorSites } = await import('./sites'); return monitorSites(userId, addEvent) })
  // Every morning Jarvis checks his own tools; a problem goes in the bell (no sound, no push)
  if (mins >= 6 * 60 + 30 && mins < 6 * 60 + 35) await step('self_check', async () => {
    const { runSelfTest } = await import('./selftest')
    const r = await runSelfTest(userId)
    if (!r.passed) await addEvent(userId, { kind: 'health', title: `Jarvis self-check: ${r.failed.length} problem${r.failed.length === 1 ? '' : 's'}`, body: r.failed.join('\n'), source_id: `selftest-${new Date().toISOString().slice(0, 10)}`, push: false })
    return r.failed.length
  })
  return results
}
