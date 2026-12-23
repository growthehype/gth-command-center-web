// The GTH agent team. Each agent is a named owner for one part of the work the
// CRM and Claude already do; its report is built from real CRM records for the
// period (nothing is made up). Jarvis answers "what has Fatima done this week?"
// with agent_report, and the Jarvis screen shows the team with live counts.
import { getAdminClient } from './supabase-admin'
import { periodRange, type Period } from './recap'
import { listEvents } from './calendar-server'
import { irisReport } from './quality'

export type AgentId = 'fatima' | 'amara' | 'carlos' | 'leo' | 'nia' | 'kenji' | 'zara' | 'iris'
// The crew is Ocean's Nine; Jarvis is The Hypefather. Nicknames sit under the real names, they never replace them.
export const CREW_NAME = "Ocean's Nine"
export const NICK: Record<AgentId, string> = { fatima: 'Booker T.', amara: 'Penny Lane', carlos: 'Brandsy', leo: 'Leads Zeppelin', nia: 'Reply Charles', kenji: 'Uptime Funk', zara: 'Client Eastwood', iris: 'Notorious Q.C.' }
export const TEAM: { id: AgentId; name: string; first: string; role: string; owns: string }[] = [
  { id: 'fatima', name: 'Booker T.', first: 'Fatima', role: 'Executive Assistant', owns: 'Google Calendar, meetings, bookings, and logging client meeting time' },
  { id: 'amara', name: 'Penny Lane', first: 'Amara', role: 'Director of Finance', owns: 'Invoices, hosting billing, payments and revenue' },
  { id: 'carlos', name: 'Brandsy', first: 'Carlos', role: 'Creative Director', owns: 'Design, ad creative, video, social content and copy' },
  { id: 'leo', name: 'Leads Zeppelin', first: 'Leo', role: 'Director of Business Development', owns: 'Finding leads, outreach emails and follow-ups, homepage concepts' },
  { id: 'nia', name: 'Reply Charles', first: 'Nia', role: 'Communications Manager', owns: 'Reading the inbox, turning emails into tasks, client and prospect emails' },
  { id: 'kenji', name: 'Uptime Funk', first: 'Kenji', role: 'Technical Director', owns: 'Website and app development, launches, tracking and hosting setup' },
  { id: 'zara', name: 'Client Eastwood', first: 'Zara', role: 'Account Director', owns: 'Client accounts: tasks, projects, agreements, strategy and keeping the CRM current' },
  { id: 'iris', name: 'Notorious Q.C.', first: 'Iris', role: 'Director of Quality', owns: "Checks the team's work before it reaches Omar or a client (invoices, documents, emails), holds anything wrong, and turns every catch into a lesson for the agent responsible" },
]

const TZ = 'America/Edmonton'
function offsetFor(date: string) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset' }).formatToParts(new Date(`${date}T12:00:00Z`))
  return (parts.find(p => p.type === 'timeZoneName')?.value || 'GMT-07:00').replace('GMT', '') || '-07:00'
}
const startIso = (d: string) => new Date(`${d}T00:00:00${offsetFor(d)}`).toISOString()
const nextDay = (d: string) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10) }
const money = (n: number) => '$' + Number(n || 0).toLocaleString('en-CA', { maximumFractionDigits: 2 })
const hrs = (min: number) => Math.round((min / 60) * 10) / 10

const WORK: Record<string, AgentId> = { design: 'carlos', video: 'carlos', copywriting: 'carlos', ads: 'carlos', development: 'kenji', email: 'nia', strategy: 'zara', admin: 'zara' }
const ACT: [RegExp, AgentId][] = [
  [/agreement|proposal|contract/i, 'zara'],
  [/tracking|pixel|analytics|conversion/i, 'kenji'],
  [/^Calendar:|meeting|booked|rescheduled/i, 'fatima'],
  [/invoice|paid|payment|hosting plan|e-transfer|deposit/i, 'amara'],
  [/ replied:|inbox|email to|reply to/i, 'nia'],
  [/lead|outreach|concept|prospect/i, 'leo'],
  [/deploy|launch|website|netlify|dns|site live|build/i, 'kenji'],
  [/ad creative|carousel|video|post|reel|design|logo|brand|deck|slide|photo/i, 'carlos'],
]

/** Which agent a piece of Claude work belongs to, from what it is and its type of work. */
export function ownerOf(text: string, workType?: string | null): AgentId {
  const d = String(text || '')
  return /concept|outreach|lead|cold email|prospect/i.test(d) ? 'leo'
    : /agreement|proposal|contract|scope|onboard/i.test(d) ? 'zara'
    : /invoice|billing|payment/i.test(d) ? 'amara'
    : /tracking|pixel|analytics|deploy|netlify|dns|launch|hosting setup/i.test(d) ? 'kenji'
    : (!workType || workType === 'admin') && /\breels?\b|video|caption|carousel|photo|graphic|design|logo/i.test(d) ? 'carlos'
    : WORK[workType || ''] || 'zara'
}

export type Job = { agent: AgentId; state: 'working' | 'done'; client: string; text: string; since: string }
const OPEN_MIN = 60 // a clock left open longer than this was forgotten (98% of replies finish inside 32 minutes)
const DONE_MIN = 10 // how long a finished job stays up as "just finished"

/** What each agent is doing right now: Claude's running work clocks, lead searches in progress and
 *  Notorious Q.C.'s latest reviews. Only real records; nobody listed means nobody is on a job. */
export async function workingNow(userId: string): Promise<Job[]> {
  const sb = getAdminClient(), ago = (m: number) => new Date(Date.now() - m * 60000).toISOString()
  const [{ data: time, error }, { data: runs }, { data: qa }] = await Promise.all([
    sb.from('time_entries').select('client_id, description, work_type, open_since, ended_at, segments, doing').eq('user_id', userId).eq('source', 'claude').not('work_id', 'is', null).or(`open_since.gte.${ago(OPEN_MIN)},ended_at.gte.${ago(DONE_MIN)}`).limit(30),
    sb.from('agent_runs').select('started_at').eq('user_id', userId).eq('agent_type', 'lead_gen').eq('status', 'running').gte('started_at', ago(10)).order('started_at', { ascending: false }).limit(1),
    sb.from('qa_reviews').select('ref, passed, created_at').eq('user_id', userId).eq('agent', 'team').gte('created_at', ago(DONE_MIN)).order('created_at', { ascending: false }).limit(1),
  ])
  if (error) throw new Error(error.message)
  const ids = [...new Set((time || []).map(t => t.client_id).filter(Boolean))]
  const { data: clients } = ids.length ? await sb.from('clients').select('id, name').in('id', ids) : { data: [] as { id: string; name: string }[] }
  const nm = new Map((clients || []).map(c => [c.id, c.name]))
  const jobs: Job[] = []
  for (const t of time || []) {
    if (t.description === 'Clock self-test') continue
    const open = !!t.open_since && t.open_since >= ago(OPEN_MIN)
    const last = Array.isArray(t.segments) ? t.segments[t.segments.length - 1] : null
    const text = String((open ? t.doing?.text : last?.note) || t.description || 'Client work').slice(0, 160)
    jobs.push({ agent: ownerOf(text, (open && t.doing?.type) || t.work_type), state: open ? 'working' : 'done', client: nm.get(t.client_id) || 'GTH', text, since: open ? t.open_since : t.ended_at })
  }
  if (runs?.[0]) jobs.push({ agent: 'leo', state: 'working', client: 'GTH', text: 'Searching for new leads', since: runs[0].started_at })
  if (qa?.[0]) {
    const [client, ...what] = String(qa[0].ref || '').split(': ')
    jobs.push({ agent: 'iris', state: 'done', client: what.length ? client : 'GTH', text: `Checked ${what.join(': ') || 'the work'}: ${qa[0].passed ? 'passed' : 'sent back with fixes'}`, since: qa[0].created_at })
  }
  return jobs.sort((a, b) => (a.state === b.state ? b.since.localeCompare(a.since) : a.state === 'working' ? -1 : 1))
}

type Report = { agent: AgentId; name: string; role: string; period: string; count: number; headline: string; done: string[]; stats: Record<string, string | number> }

/** Everything the team did in a period, from CRM records. */
export async function teamReports(userId: string, period: Period = 'week'): Promise<Report[]> {
  const sb = getAdminClient()
  const r = periodRange(period)
  const from = startIso(r.from), to = startIso(nextDay(r.to))
  const [{ data: clients }, { data: time }, { data: invMade }, { data: invPaid }, { data: acts }, { data: done }, { data: runs }, { data: leads }, { data: sent }, { count: scanned }, { data: files }] = await Promise.all([
    sb.from('clients').select('id, name').eq('user_id', userId),
    sb.from('time_entries').select('client_id, source, work_type, description, duration_minutes, human_minutes').eq('user_id', userId).gte('started_at', from).lt('started_at', to).limit(500),
    sb.from('invoices').select('num, amount, status, client_id').eq('user_id', userId).gte('created_at', from).lt('created_at', to),
    sb.from('invoices').select('num, amount, client_id').eq('user_id', userId).eq('status', 'paid').gte('paid_at', from).lt('paid_at', to),
    sb.from('activity_log').select('description, timestamp').eq('user_id', userId).gte('timestamp', from).lt('timestamp', to).order('timestamp', { ascending: false }).limit(300),
    sb.from('tasks').select('text, client_id').eq('user_id', userId).eq('done', true).gte('completed_at', from).lt('completed_at', to).limit(200),
    sb.from('agent_runs').select('status, steps_completed, summary').eq('user_id', userId).eq('agent_type', 'lead_gen').gte('started_at', from).lt('started_at', to).limit(500),
    sb.from('outreach_leads').select('id, name, qualification_score').eq('user_id', userId).gte('created_at', from).lt('created_at', to).order('qualification_score', { ascending: false, nullsFirst: false }).limit(2000),
    sb.from('outreach_steps').select('subject, lead_id').eq('user_id', userId).eq('status', 'sent').gte('executed_at', from).lt('executed_at', to).limit(200),
    sb.from('email_task_log').select('message_id', { count: 'exact', head: true }).eq('user_id', userId).like('outcome', 'seen:%').gte('created_at', from).lt('created_at', to),
    sb.from('client_files').select('name, client_id').eq('user_id', userId).eq('category', 'agreement').gte('uploaded_at', from).lt('uploaded_at', to),
  ])
  const nm = new Map((clients || []).map(c => [c.id, c.name]))
  const out = new Map<AgentId, Report>(TEAM.map(a => [a.id, { agent: a.id, name: a.name, role: a.role, period: r.label, count: 0, headline: '', done: [], stats: {} }]))
  const add = (id: AgentId, line: string, n = 1) => { const x = out.get(id)!; if (line && !x.done.includes(line)) x.done.push(line); x.count += n }

  // Claude work by type of work
  const byAgentMin = new Map<AgentId, { claude: number; hand: number }>()
  for (const t of time || []) {
    if (t.source === 'calendar') continue
    const d = String(t.description || '')
    const id = ownerOf(d, t.work_type)
    const m = byAgentMin.get(id) || { claude: 0, hand: 0 }
    m.claude += Number(t.duration_minutes || 0); m.hand += Number(t.human_minutes || 0)
    byAgentMin.set(id, m)
    if (t.source === 'claude' && t.description) add(id, `${nm.get(t.client_id) || 'Internal'}: ${String(t.description).slice(0, 140)}`)
  }
  for (const [id, m] of byAgentMin) { const x = out.get(id)!; x.stats.claude_hours = hrs(m.claude); x.stats.by_hand_hours = hrs(m.hand) }

  // Fatima: meetings
  const meetings = (time || []).filter(t => t.source === 'calendar')
  const meetMin = meetings.reduce((s, t) => s + Number(t.duration_minutes || 0), 0)
  for (const t of meetings) add('fatima', `Logged meeting time: ${nm.get(t.client_id) || 'client'}, ${String(t.description || 'meeting').slice(0, 100)}`)
  out.get('fatima')!.stats.meetings_logged = meetings.length
  out.get('fatima')!.stats.meeting_hours = hrs(meetMin)
  try {
    const evs = await listEvents(userId, r.from, r.to)
    out.get('fatima')!.stats.calendar_events = evs.length
    out.get('fatima')!.count += evs.length
  } catch { /* calendar not connected */ }

  // Amara: invoices and payments
  for (const i of invMade || []) add('amara', `Prepared invoice ${i.num} for ${nm.get(i.client_id) || 'a client'} (${money(i.amount)}, ${i.status})`)
  for (const i of invPaid || []) add('amara', `Payment in: ${i.num} from ${nm.get(i.client_id) || 'a client'} (${money(i.amount)})`)
  out.get('amara')!.stats.invoices_prepared = (invMade || []).length
  out.get('amara')!.stats.collected = money((invPaid || []).reduce((s, i) => s + Number(i.amount || 0), 0))

  // Leo: lead hunting and outreach
  const found = (leads || []).length
  if (found) add('leo', `Found ${found} new ${found === 1 ? 'lead' : 'leads'}, best: ${(leads || []).slice(0, 4).map((l: any) => `${l.name}${l.qualification_score != null ? ` (${l.qualification_score})` : ''}`).join(', ')}`, found)
  for (const s of sent || []) add('leo', `Outreach sent: ${String(s.subject || 'email').slice(0, 100)}`)
  out.get('leo')!.stats.leads_found = found
  out.get('leo')!.stats.searches_run = (runs || []).length
  out.get('leo')!.stats.emails_sent = (sent || []).length
  if ((runs || []).length) out.get('leo')!.count += (runs || []).length

  // Nia: inbox
  out.get('nia')!.stats.emails_read = scanned || 0
  if (scanned) add('nia', `Read ${scanned} new ${scanned === 1 ? 'email' : 'emails'} and checked each for something to do`, scanned)

  // Zara: tasks and agreements
  for (const t of done || []) add('zara', `Closed: ${nm.get(t.client_id) ? `${nm.get(t.client_id)}, ` : ''}${t.text}`)
  for (const f of files || []) add('zara', `Filed agreement: ${f.name}`)
  out.get('zara')!.stats.tasks_closed = (done || []).length

  // Activity lines that belong to a specialist
  for (const a of acts || []) {
    const d = String(a.description)
    if (/^Task (done|added)/.test(d)) continue
    const hit = ACT.find(([re]) => re.test(d))
    if (hit) add(hit[1], d.slice(0, 160))
  }

  // Iris: reviews, holds and lessons
  try {
    const q = await irisReport(userId, from)
    const iris = out.get('iris')!
    iris.stats = { reviewed: q.reviewed, held: q.held, issues_caught: q.issues_caught, lessons_on_file: q.lessons.length }
    iris.count += q.reviewed
    for (const line of q.recent) add('iris', line, 0)
    if (q.lessons.length) iris.stats.latest_lesson = q.lessons[0]
  } catch { /* quality tables not ready */ }

  for (const x of out.values()) {
    x.done = x.done.slice(0, 14)
    x.headline = x.done[0] || 'Nothing logged yet'
  }
  return [...out.values()]
}

export async function agentReport(userId: string, agent: string, period: Period = 'week') {
  const key = String(agent || '').toLowerCase().trim()
  // Names heard by voice: "Fatma", "Carlo", "Kenjie" still find the right agent
  const bare = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, '')
  const who = key ? TEAM.find(a => a.id === key || (bare(key).length >= 4 && (bare(NICK[a.id]).includes(bare(key)) || bare(key).includes(bare(NICK[a.id])))) || a.name.toLowerCase() === key || a.first.toLowerCase() === key || (key.length >= 3 && a.id.startsWith(key.slice(0, 3)))) || TEAM.find(a => a.role.toLowerCase().includes(key)) : undefined
  const [all, jobs] = await Promise.all([teamReports(userId, period), workingNow(userId).catch(() => [] as Job[])])
  const nowFor = (id: AgentId) => jobs.filter(j => j.agent === id && j.state === 'working').map(j => `${j.client}: ${j.text} (started ${Math.max(0, Math.round((Date.now() - Date.parse(j.since)) / 60000))} min ago)`)
  if (!who) return { working_right_now: TEAM.flatMap(a => nowFor(a.id).map(w => `${a.name}: ${w}`)), team: TEAM.map(a => ({ name: a.name, role: a.role, owns: a.owns })), reports: all.map(x => ({ name: x.name, role: x.role, count: x.count, stats: x.stats, done: x.done.slice(0, 6) })) }
  const rep = all.find(x => x.agent === who.id)!
  return { name: who.name, role: who.role, owns: who.owns, working_right_now: nowFor(who.id), period: rep.period, actions: rep.count, stats: rep.stats, done: rep.done }
}
