// The Command Center tools that Claude can use through the connector.
// Every query is scoped to the signed-in user. Nothing here sends email,
// deletes records or marks invoices paid: those stay with Omar in the CRM.
import { getAdminClient } from './supabase-admin'
import { listEvents, createEvent, moveOrRenameEvent } from './calendar-server'

const TZ = 'America/Edmonton'
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const addDays = (d: string, n: number) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10) }
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const money = (n: number) => '$' + Number(n || 0).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export class ToolError extends Error {}

const str = (v: any, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const date = (v: any, field: string) => {
  if (v === undefined || v === null || v === '') return undefined
  if (!DATE_RE.test(String(v))) throw new ToolError(`${field} must be YYYY-MM-DD`)
  return String(v)
}

// ── shared lookups ──
// ── names heard by voice ──
// Speech-to-text spells names by sound ("Tets Powell", "Jasper Cairo", "Lamarchand").
// Names are compared by how they sound: lower case, no punctuation, similar letters merged.
export function soundKey(v: string) {
  return v.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/['’]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9 ]/g, ' ')
    .replace(/ph/g, 'f').replace(/ck/g, 'k').replace(/q/g, 'k').replace(/z/g, 's').replace(/x/g, 'ks').replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k')
    .replace(/([a-z])\1+/g, '$1').replace(/\s+/g, ' ').trim()
}
function editDistance(a: string, b: string) {
  const m = a.length, n = b.length
  if (!m) return n
  if (!n) return m
  let prev = Array.from({ length: n + 1 }, (_, j) => j)
  for (let i = 1; i <= m; i++) {
    const cur = [i]
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[n]
}
const sim = (a: string, b: string) => (a || b ? 1 - editDistance(a, b) / Math.max(a.length, b.length) : 0)
const NAME_FILLER = new Set(['the', 'and', 'inc', 'ltd', 'llp', 'corp', 'co', 'professional', 'corporation', 'group', 'centre', 'center', 'clinic'].map(soundKey))
/** 0..1: how closely a spoken name matches a client name. */
export function nameScore(heard: string, name: string) {
  const h = soundKey(heard), n = soundKey(name)
  if (!h || !n) return 0
  if (h === n) return 1
  const hc = h.replace(/ /g, ''), nc = n.replace(/ /g, '')
  const whole = Math.max(sim(h, n), sim(hc, nc))
  const hw = h.split(' ').filter(w => !NAME_FILLER.has(w)), nw = n.split(' ').filter(w => !NAME_FILLER.has(w))
  let words = 0
  if (hw.length && nw.length) {
    const hwc = hw.join(''), nwc = nw.join('')
    const prefix = nwc.length > hwc.length + 2 ? sim(hwc, nwc.slice(0, hwc.length + 1)) : sim(hwc, nwc)
    const first = hw.length === 1 ? sim(hw[0], nw[0]) : 0
    words = Math.max(prefix, first) * (hw.length >= 2 || nw.length === 1 ? 1 : 0.94)
    // Initials said aloud: "T and C", "TNC", "TC" for T&C
    if (nw.length >= 2 && nw.every(w => w.length === 1) && [nw.join('n'), nw.join('and'), nw.join('')].includes(hc)) words = Math.max(words, 0.95)
  }
  return Math.max(whole, words)
}
/** Best client for a spoken or misspelled name, only when it is clearly the one. */
function closestByName<T extends { name: string }>(heard: string, rows: T[]): { best: T | null; near: T[] } {
  const scored = rows.map(r => ({ r, s: nameScore(heard, r.name) })).sort((a, b) => b.s - a.s)
  const top = scored[0], second = scored[1]
  const near = scored.filter(x => x.s >= 0.6).slice(0, 3).map(x => x.r)
  if (top && top.s >= 0.8 && (!second || top.s - second.s >= 0.12)) return { best: top.r, near }
  return { best: null, near }
}

const STOP_WORDS = new Set(['the', 'and', 'inc', 'ltd', 'llp', 'corp', 'company', 'group', 'centre', 'center', 'clinic', 'services', 'professional', 'corporation'])
async function resolveClient(userId: string, ref: any, required = true, strict = false) {
  const sb = getAdminClient()
  const q = str(ref, 200)
  if (!q) { if (required) throw new ToolError('Say which client (name or id).'); return null }
  if (/^[0-9a-f-]{36}$/i.test(q)) {
    const { data } = await sb.from('clients').select('*').eq('user_id', userId).eq('id', q).maybeSingle()
    if (data) return data
  }
  const { data } = await sb.from('clients').select('*').eq('user_id', userId).ilike('name', `%${q.replace(/[%_]/g, '')}%`).limit(6)
  const rows = data || []
  if (rows.length === 1) return rows[0]
  const exact = rows.find(r => r.name.toLowerCase() === q.toLowerCase())
  if (exact) return exact
  if (!rows.length) {
    // Try each whole word (e.g. "Jeff's carpet" -> "Jeff's Reliable Carpet Care").
    // Words must match a whole word in the name ("the" never matches "Weatherproof"),
    // and every matching word has to point at the same client.
    const words = q.toLowerCase().split(/\s+/).map(w => w.replace(/[^a-z0-9'&-]/g, '')).filter(w => w.length > 2 && !STOP_WORDS.has(w))
    const hits = new Map<string, any>()
    for (const w of words) {
      const { data: d2 } = await sb.from('clients').select('*').eq('user_id', userId).ilike('name', `%${w.replace(/[%_]/g, '')}%`).limit(10)
      const whole = (d2 || []).filter(r => new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`, 'i').test(r.name))
      for (const r of whole) hits.set(r.id, r)
    }
    if (hits.size === 1 && !strict) return [...hits.values()][0]
    if (!hits.size) {
      // Sounds-like match for names heard by voice or misspelled ("Tets Powell" -> "Tetz Powell")
      const { data: all } = await sb.from('clients').select('*').eq('user_id', userId).limit(500)
      const { best, near } = closestByName(q, all || [])
      if (best && !strict) return best
      if (best && strict) throw new ToolError(`No client is named "${q}". Did you mean ${best.name}? Use the exact name, and only if the work was really for that client.`)
      if (near.length) throw new ToolError(`No client is named "${q}". Closest: ${near.map(r => r.name).join(', ')}. Use the exact name or id.`)
    }
    if (hits.size) throw new ToolError(`No client is named "${q}". Did you mean ${[...hits.values()].map(r => r.name).join(' or ')}? Use the exact name or id${strict ? ', and only if the work was really for that client' : ''}.`)
    throw new ToolError(`No client matches "${q}". ${strict ? 'Time is only filed under a real client or lead: ask Omar which one, or skip time for internal Grow The Hype work.' : 'Use add_client to create one, or find_client to search.'}`)
  }
  throw new ToolError(`"${q}" matches several clients: ${rows.map(r => `${r.name} (${r.id})`).join('; ')}. Use the exact name or id.`)
}

import { priceEstimate, RATE_CARD_TEXT } from './rate-card'
import { businessRecap, recurringRevenue, growth, revenueByMonth, projectBalances, type Period } from './recap'
import { agentReport } from './team'
import { billingCheck, createInvoices, emailInvoices } from './billing'

async function logActivity(userId: string, type: string, description: string, entity?: string, entityId?: string | null) {
  await getAdminClient().from('activity_log').insert({ user_id: userId, type, entity: entity || null, entity_id: entityId || null, description: description.slice(0, 500), timestamp: new Date().toISOString() }).then(() => {}, () => {})
}
async function touchClient(clientId?: string | null) {
  if (clientId) await getAdminClient().from('clients').update({ last_activity: today(), updated_at: new Date().toISOString() }).eq('id', clientId).then(() => {}, () => {})
}
const clientNames = async (userId: string) => {
  const { data } = await getAdminClient().from('clients').select('id, name').eq('user_id', userId)
  return new Map((data || []).map(c => [c.id, c.name]))
}

// ── tool definitions (MCP schema) ──
export const TOOLS = [
  {
    name: 'quality_check',
    description: "Notorious Q.C., Director of Quality, checks something before it reaches a client, a lead or the public: pass text (an email, proposal, post, invoice wording) or a live https url (a homepage concept, a client site right after a deploy). She returns passed (false = do not send or share until fixed) and the issues with who should fix what. Call it before sending or sharing any client-facing work, and fix what she finds.",
    inputSchema: { type: 'object', properties: { text: { type: 'string' }, url: { type: 'string' }, kind: { type: 'string', description: 'email, proposal, concept, website, post...' }, facts: { type: 'string', description: 'What is true (names, prices, dates) so she can check against it' }, client: { type: 'string' } } },
  },
  {
    name: 'client_health',
    description: 'Health score for every active client with reasons (overdue approvals from them, late invoices, our late tasks, gone quiet, slow payer) and who is ready for an upsell.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'growth_status',
    description: "This month against Omar's revenue goal: collected, booked, drafts not sent, pace, gap, MRR against goal, pipeline.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_overview',
    description: "Omar's day at a glance: overdue and upcoming tasks, active projects, invoices waiting or unpaid, hosting invoices coming up, and recent activity. Call this first when asked what's going on or what needs doing.",
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'list_calendar',
    description: "Omar's Google Calendar events between two dates (Edmonton time). Use for meetings, appointments and what's on today, tomorrow or this week.",
    inputSchema: { type: 'object', properties: { start_date: { type: 'string', description: 'YYYY-MM-DD' }, end_date: { type: 'string', description: 'YYYY-MM-DD (same as start for one day)' } }, required: ['start_date'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'add_calendar_event',
    description: "Put an event in Omar's Google Calendar (Edmonton time). Use 24-hour times. Default length is 60 minutes. For routines (workouts, walks, focus blocks) use repeat_days so it is one repeating event. Guests: only when Omar asks to invite people, pass their emails in attendees and Google emails each one the invitation (use the addresses from find_client contacts or from their emails, never a guess). A meeting with guests gets a Google Meet link unless it has a location or google_meet is false.",
    inputSchema: { type: 'object', properties: {
      title: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD' },
      start_time: { type: 'string', description: 'HH:MM 24-hour; leave out for an all-day event' },
      end_time: { type: 'string', description: 'HH:MM 24-hour (optional)' },
      duration_minutes: { type: 'number', description: 'Used when end_time is not given (default 60)' },
      location: { type: 'string' }, notes: { type: 'string' },
      repeat_days: { type: 'array', items: { type: 'string', enum: ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] }, description: 'For a weekly routine: the days it repeats. date is then the first day it happens. One repeating event replaces many single ones.' },
      repeat_until: { type: 'string', description: 'YYYY-MM-DD last day of a repeating event (default 12 weeks)' },
      attendees: { type: 'array', items: { type: 'string' }, description: 'Guest email addresses to invite. Only when Omar asked to invite them. Google sends each one the invitation.' },
      google_meet: { type: 'boolean', description: 'Add a Google Meet link. Defaults to yes for a meeting with guests and no location.' },
    }, required: ['title', 'date'] },
  },
  {
    name: 'update_calendar_event',
    description: 'Change an existing calendar event: rename, move, add or remove guests (Google emails new guests the invitation, and tells everyone on it about a new time), add a Google Meet link, or change notes or location. Get the event_id from list_calendar first. Add guests only when Omar asks.',
    inputSchema: { type: 'object', properties: { event_id: { type: 'string' }, title: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD' }, start_time: { type: 'string', description: 'HH:MM 24-hour' }, duration_minutes: { type: 'number' }, add_attendees: { type: 'array', items: { type: 'string' }, description: 'Guest emails to invite' }, remove_attendees: { type: 'array', items: { type: 'string' }, description: 'Guest emails to take off' }, google_meet: { type: 'boolean', description: 'true adds a Google Meet link' }, notes: { type: 'string' }, location: { type: 'string' } }, required: ['event_id'] },
  },
  {
    name: 'find_client',
    description: 'Look up a client by name (partial is fine). Returns their details, contacts, open tasks, projects, recent invoices and recent activity.',
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Client name or part of it' } }, required: ['query'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'get_client_documents',
    description: "The documents on file for a client, starting with their signed agreement: what we are contracted to deliver, fees, payment terms, timeline and what is not included. Use it whenever Omar asks what we owe a client, what is in scope, what they paid for, or before quoting extra work. Returns each document's full text.",
    inputSchema: { type: 'object', properties: { client: { type: 'string' }, category: { type: 'string', description: 'Optional: agreement, proposal, brand, other' } }, required: ['client'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'list_tasks',
    description: 'List tasks. Defaults to open tasks, soonest due first.',
    inputSchema: { type: 'object', properties: {
      status: { type: 'string', enum: ['open', 'done', 'all'] },
      client: { type: 'string', description: 'Client name or id to filter by' },
      due_before: { type: 'string', description: 'YYYY-MM-DD' },
      limit: { type: 'number' },
    } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'add_task',
    description: 'Add a task to the CRM. Use a short action ("Send Banwest the homepage for review"). If the same open task already exists for that client, the existing one is returned instead of a duplicate.',
    inputSchema: { type: 'object', properties: {
      text: { type: 'string' },
      client: { type: 'string', description: 'Client name or id (optional)' },
      due_date: { type: 'string', description: 'YYYY-MM-DD (optional)' },
      priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
      description: { type: 'string', description: 'Extra detail (optional)' },
      waiting: { type: 'boolean', description: 'True when this is something Omar is waiting on someone else for (e.g. "Waiting on Wendy to approve the new website"). Shows in the Waiting on list.' },
    }, required: ['text'] },
  },
  {
    name: 'update_task',
    description: 'Update a task: mark it done (or not done), rename it, change its due date, priority or detail. Get task ids from list_tasks, find_client or get_overview.',
    inputSchema: { type: 'object', properties: {
      task_id: { type: 'string' },
      done: { type: 'boolean' },
      text: { type: 'string' },
      due_date: { type: 'string', description: 'YYYY-MM-DD, or "none" to clear' },
      priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
      description: { type: 'string' },
    }, required: ['task_id'] },
  },
  {
    name: 'list_projects',
    description: 'List projects (status is backlog, progress, review or done). Defaults to projects that are not done.',
    inputSchema: { type: 'object', properties: { client: { type: 'string' }, include_done: { type: 'boolean' } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'save_project',
    description: 'Create a project or update one. Give project_id to update; otherwise give client and title (an existing project with that title for the client is updated instead of duplicated). Status: backlog, progress, review or done.',
    inputSchema: { type: 'object', properties: {
      project_id: { type: 'string' },
      client: { type: 'string' },
      title: { type: 'string' },
      status: { type: 'string', enum: ['backlog', 'progress', 'review', 'done'] },
      description: { type: 'string' },
      due_date: { type: 'string', description: 'YYYY-MM-DD' },
      priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
    } },
  },
  {
    name: 'log_update',
    description: "Record what happened on a client's work (e.g. \"Homepage v2 built and sent for review\"). Shows in the client's activity and marks them as recently active. Use after finishing work for a client.",
    inputSchema: { type: 'object', properties: { client: { type: 'string' }, note: { type: 'string' } }, required: ['client', 'note'] },
  },
  {
    name: 'update_client',
    description: "Update a client's details. Only the fields you pass change; nothing is cleared. Status: active, prospect, paused or done.",
    inputSchema: { type: 'object', properties: {
      client: { type: 'string' },
      status: { type: 'string', enum: ['active', 'prospect', 'paused', 'done'] },
      service: { type: 'string' }, contact: { type: 'string' }, email: { type: 'string' },
      phone: { type: 'string' }, website: { type: 'string' }, mrr: { type: 'number' },
      billing_email: { type: 'string', description: 'Where invoices go, if not the main email (e.g. their bookkeeper)' },
      billing_cc: { type: 'string', description: 'Copied on every invoice email; comma-separated' },
    }, required: ['client'] },
  },
  {
    name: 'add_client',
    description: 'Add a new client. If a client with the same name exists, it is returned instead.',
    inputSchema: { type: 'object', properties: {
      name: { type: 'string' }, contact: { type: 'string' }, email: { type: 'string' }, phone: { type: 'string' },
      website: { type: 'string' }, service: { type: 'string' }, status: { type: 'string', enum: ['active', 'prospect'] },
    }, required: ['name'] },
  },
  {
    name: 'start_work',
    description: "Starts the CRM's clock for Claude work on a client. Call it FIRST, before any other step, at the start of every reply where you will do work for a client. The first time, give client and a short description; you get a work_id back. In later replies on the same piece of work, call it again with that work_id to resume the clock. Omar watches this live in the 3D office, so every time (resuming too) give description, one short plain line on what THIS reply is doing, and work_type, which picks the agent shown doing it. Then call log_work with the work_id as the last step of the same reply. The clock only runs while you are working, so time Omar spends away is never counted.",
    inputSchema: { type: 'object', properties: {
      client: { type: 'string' }, description: { type: 'string', description: 'What you are about to do in this reply, e.g. "Editing the second Reel and its captions"' },
      work_type: { type: 'string', enum: ['design', 'development', 'copywriting', 'strategy', 'ads', 'email', 'admin', 'video'], description: 'The kind of work this reply is' },
      work_id: { type: 'string', description: 'From an earlier start_work in this conversation, to resume the same piece of work' },
    } },
  },
  {
    name: 'log_work',
    description: `Record time on client work. For Claude work, pass the work_id from start_work as the last step of your reply: the CRM measures the real time between start_work and now and adds it to the same entry each round, so the entry shows exactly how long the work took. Also give breakdown: the by-hand estimate as rate-card lines for the work done IN THIS REPLY only (the CRM prices each line and adds rounds together, so never repeat earlier rounds). Count real quantities (pages, screens, slides, features, emails, words) and pick the matching item; the CRM sets the hours, you never pick a total. Rate card: ${RATE_CARD_TEXT}. If nothing fits, use your own item with hours per unit and a note explaining it. Tell Omar the lines in one short list. Only if start_work was not called (forgot, or work from an earlier chat) give claude_minutes as an estimate; it will be marked as an estimate. kind 'omar' = Omar's own time he tells you about (calls, meetings, site visits, shoots): give minutes.`,
    inputSchema: { type: 'object', properties: {
      client: { type: 'string' },
      project: { type: 'string', description: 'Project title (optional)' },
      kind: { type: 'string', enum: ['claude', 'omar'] },
      description: { type: 'string', description: 'What was done, e.g. "Homepage v2 design and build"' },
      work_type: { type: 'string', enum: ['design', 'development', 'copywriting', 'strategy', 'ads', 'email', 'admin', 'meeting', 'video', 'other'] },
      work_id: { type: 'string', description: 'From start_work: the time is measured, not estimated' },
      claude_minutes: { type: 'number', description: 'Only when there is no work_id (marked as an estimate)' },
      breakdown: { type: 'array', description: 'By-hand estimate lines for this reply: [{item, qty, note}] using rate-card keys', items: { type: 'object', properties: { item: { type: 'string' }, qty: { type: 'number' }, note: { type: 'string' }, hours: { type: 'number', description: 'Only for an item not on the rate card: hours per unit' } }, required: ['item', 'qty'] } },
      human_hours: { type: 'number', description: 'Do not use for Claude work; use breakdown. Kept for old callers.' },
      minutes: { type: 'number', description: "For kind 'omar': his time in minutes" },
      date: { type: 'string', description: 'YYYY-MM-DD (default today)' },
      billable: { type: 'boolean', description: 'Default true' },
    }, required: ['kind', 'description'] },
  },
  {
    name: 'list_time',
    description: 'Recent time entries (newest first) with their ids, so one can be corrected with update_time. Filter by client.',
    inputSchema: { type: 'object', properties: { client: { type: 'string' }, limit: { type: 'number', description: 'Default 15, max 50' } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'update_time',
    description: "Correct or remove a time entry. Use list_time first to get the id (it shows each entry's by-hand breakdown). Set only what changes: claude_minutes or minutes (the time actually spent), description, date, client, billable. To change a by-hand estimate, send the corrected breakdown with reason naming the line that was wrong (a wrong quantity or wrong item); never re-guess a total because Omar asked. human_hours only when Omar himself gives the number (set omar_says true). delete=true removes it.",
    inputSchema: { type: 'object', properties: {
      id: { type: 'string' }, claude_minutes: { type: 'number' }, minutes: { type: 'number' }, human_hours: { type: 'number' }, omar_says: { type: 'boolean' },
      breakdown: { type: 'array', items: { type: 'object', properties: { item: { type: 'string' }, qty: { type: 'number' }, note: { type: 'string' }, hours: { type: 'number' } }, required: ['item', 'qty'] } }, reason: { type: 'string' },
      description: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD' }, client: { type: 'string' }, billable: { type: 'boolean' }, delete: { type: 'boolean' },
    }, required: ['id'] },
    annotations: { destructiveHint: true },
  },
  {
    name: 'get_lead_brief',
    description: "Everything about a lead from the Agents section, so a homepage concept can be built in this chat: their CRM record (score, why they qualified, contact, services), a fresh read of their Google profile (rating, reviews with text, hours, category, address), and a browser read of their website (all page text, navigation, testimonials, colours, fonts, footer, screenshots) with their logo and photos copied to links you can download. The first call for a lead starts the website read; call again after about two minutes to get the site part. Use only these facts in what you build.",
    inputSchema: { type: 'object', properties: { business: { type: 'string', description: 'Lead name as it appears in the CRM' } }, required: ['business'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'attach_concept',
    description: "Save the live link of a homepage concept built for a lead (after Omar has seen it). Marks it approved, so the lead's unsent first email is rewritten as a draft that shares the link. Never sends anything.",
    inputSchema: { type: 'object', properties: { business: { type: 'string' }, url: { type: 'string', description: 'https link to the live concept' } }, required: ['business', 'url'] },
  },
  {
    name: 'get_concept',
    description: "Everything needed to turn a lead's homepage concept into their real website in this chat: the concept's full HTML (design, copy, motion), its live link, and what was collected from their current site (logo, photos, colours, services, contact details, hours, testimonials). Use it when Omar says a lead said yes, or asks to build out a concept. Build the full site from the concept's design system, keeping its look, and only use facts from what is returned.",
    inputSchema: { type: 'object', properties: { business: { type: 'string', description: 'Lead or client name' }, include_html: { type: 'boolean', description: 'Default true' } }, required: ['business'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'time_summary',
    description: 'Hours and money per client for a date range: revenue paid, Omar\'s hours, Claude hours, human-equivalent hours and effective hourly rate.',
    inputSchema: { type: 'object', properties: { start_date: { type: 'string' }, end_date: { type: 'string' }, client: { type: 'string' } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'business_recap',
    description: 'What happened in a period: wins (signed agreements, clients that went active), money collected, invoices created, tasks completed (by client), Claude and by-hand hours, and meetings. Use for "recap today", "how was my week", "what did we get done this month".',
    inputSchema: { type: 'object', properties: { period: { type: 'string', enum: ['today', 'yesterday', 'week', 'last_week', 'month', 'last_month', 'year', 'all'] } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'revenue_stats',
    description: 'Recurring revenue and growth. right_now.mrr is ONLY money billed every month (monthly retainers and monthly hosting), with monthly_by_client. Hosting paid once a year is NOT MRR: it is in yearly_hosting with renewal dates. annual_recurring = MRR x 12 plus yearly hosting. since_start: paid invoices each month since the first invoice, total and best month. Use for "what\'s our MRR", "recurring revenue by client", "how much have we made since starting". When asked about MRR, never call yearly hosting monthly revenue.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'update_invoice',
    description: 'Update an invoice record in the CRM when Omar asks: mark it paid (optionally with the date it was paid), mark it unpaid again, or change its due date. Find it by invoice number (e.g. CVE04), or by client when that client has only one unpaid invoice. This only changes the CRM record; it never sends anything to the client. Say back exactly what changed.',
    inputSchema: { type: 'object', properties: {
      invoice: { type: 'string', description: 'Invoice number, e.g. CVE04' },
      client: { type: 'string', description: 'Client name, when the number is not known' },
      status: { type: 'string', enum: ['paid', 'unpaid'] },
      paid_date: { type: 'string', description: 'YYYY-MM-DD, defaults to today' },
      due_date: { type: 'string', description: 'YYYY-MM-DD' },
    } },
  },
  {
    name: 'revenue_by_month',
    description: 'All revenue month by month, not only recurring: every invoice sent or paid in each month, the total, how much is paid and still owing, recurring (retainers and hosting) versus project work, and a breakdown by client. Use for "what did we bring in the last 60 days", "break down November", "revenue by month". months = how many months back including this one (default 3).',
    inputSchema: { type: 'object', properties: { months: { type: 'number' } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'project_balances',
    description: 'Contract balances for projects: contract value, paid so far, owing, drafted but not sent, and what is still to bill (e.g. "the remaining $2,598.75 is due at website launch"). Use for "what do clients still owe us", "what is left to bill on Tetz", "deposits and balances".',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'set_project_contract',
    description: 'Record a project\'s contract value and when the balance is billed, and link its invoices, when Omar says something like "Banwest\'s website is $6,000 plus GST, 50% deposit paid, rest at launch". amount is the contract value; plus_gst true when he says "plus GST" (adds 5%). invoices: numbers already sent for this project (e.g. the deposit). Confirm back the total and what is left to bill.',
    inputSchema: { type: 'object', properties: {
      client: { type: 'string' }, project: { type: 'string', description: 'Project title or part of it (the client\'s active project if only one)' },
      amount: { type: 'number' }, plus_gst: { type: 'boolean' }, balance_due_when: { type: 'string', description: 'e.g. "at website launch"' },
      invoices: { type: 'array', items: { type: 'string' } },
    }, required: ['client', 'amount'] },
  },
  {
    name: 'billing_check',
    description: 'Check a client\'s billing end to end: every invoice on file next to the Interac e-Transfers in Omar\'s Gmail. Finds payments with no invoice (e.g. a client who pays monthly but was never invoiced), invoices that were paid but not marked paid, and invoices that were never emailed. Use it whenever Omar talks about a client paying, being billed, or asks if anything is missing, then offer the fixes it suggests (create_invoices, update_invoice, email_invoices).',
    inputSchema: { type: 'object', properties: { client: { type: 'string' } }, required: ['client'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'create_invoices',
    description: 'Create invoices for a client in one go, usually for payments billing_check found with no invoice. Each item: date (YYYY-MM-DD, the day paid or the billing date), amount_total (including GST), optional description, paid (default true: marked paid on that date). When the total matches the client\'s hosting plan, the invoice uses the plan wording ("Website hosting and management: November 2026") and the period is claimed so it is never billed twice. Only after Omar says yes to creating them. Then offer to email them as one set with email_invoices.',
    inputSchema: { type: 'object', properties: {
      client: { type: 'string' },
      items: { type: 'array', items: { type: 'object', properties: { date: { type: 'string' }, amount_total: { type: 'number' }, description: { type: 'string' }, paid: { type: 'boolean' } }, required: ['date', 'amount_total'] } },
    }, required: ['client', 'items'] },
  },
  {
    name: 'email_invoices',
    description: `Email one or more of a client's invoices (PDFs attached, in one email) from Omar's own Gmail with his Gmail signature. Write the message yourself in Omar's voice: warm, friendly, plain and human. He is in touch with clients often, so open straight in with their first name and the point ("Hey Norm, just wanted to pass these along. Here are Primo's invoices to date for your records, all paid. Thank you!"). No pleasantries like "Hope you're having a great week" or "Hope you're doing well". Mention whether they are paid or what is owing, never pressure: no "due now", "overdue" or "final notice". Do not sign off with a name; his signature is added. Canadian spelling, no dashes as punctuation. Penny Lane (Director of Finance) proofreads every email against the real invoices before it is drafted or sent, fixes tone and facts, and holds a send if something is wrong (tell Omar what she found). mode 'draft' (default) puts it in Gmail Drafts for Omar to review. Use mode 'send' only when Omar has clearly said to send it in this conversation after you told him who it goes to and what it says.`,
    inputSchema: { type: 'object', properties: {
      client: { type: 'string' }, invoices: { type: 'array', items: { type: 'string' }, description: 'Invoice numbers' },
      subject: { type: 'string' }, message: { type: 'string', description: 'The email body, without signature' },
      mode: { type: 'string', enum: ['draft', 'send'] }, to: { type: 'string', description: 'Only to override the client email' },
    }, required: ['client', 'invoices', 'message'] },
  },
  {
    name: 'agent_report',
    description: 'Omar\'s AI agent team and what each one did. The team: Booker T. (Executive Assistant: calendar and meetings), Penny Lane (Director of Finance: invoices, payments, revenue), Brandsy (Creative Director: design, ad creative, video, copy), Leads Zeppelin (Director of Business Development: leads and outreach), Reply Charles (Communications Manager: inbox and replies), Uptime Funk (Technical Director: websites, launches, tracking), Client Eastwood (Account Director: client accounts, tasks, projects, agreements). Give agent (a name) and period to hear what that agent did, from real CRM records. Leave agent empty for the whole team. Use for "what has Booker T. done this week", "what did my team do today".',
    inputSchema: { type: 'object', properties: { agent: { type: 'string' }, period: { type: 'string', enum: ['today', 'yesterday', 'week', 'last_week', 'month', 'last_month'] } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'list_invoices',
    description: 'List invoices with their status (draft, sent, paid, overdue).',
    inputSchema: { type: 'object', properties: { client: { type: 'string' }, status: { type: 'string', enum: ['draft', 'sent', 'paid', 'overdue', 'unpaid', 'all'] }, limit: { type: 'number' } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'create_invoice_draft',
    description: "Create a DRAFT invoice in the CRM, numbered in the client's own series. It is never sent: Omar reviews and sends it from the Invoices page. Rates are before GST.",
    inputSchema: { type: 'object', properties: {
      client: { type: 'string' },
      line_items: { type: 'array', items: { type: 'object', properties: { description: { type: 'string' }, qty: { type: 'number' }, rate: { type: 'number' } }, required: ['description', 'qty', 'rate'] } },
      tax_rate: { type: 'number', description: 'GST percent, default 5' },
      payment_terms: { type: 'string', description: 'e.g. "Due on Receipt" or "Net 15" (default Due on Receipt)' },
      due_date: { type: 'string', description: 'YYYY-MM-DD (default today)' },
      memo: { type: 'string' },
    }, required: ['client', 'line_items'] },
  },
]

// ── implementations ──
type Args = Record<string, any>

async function getOverview(userId: string) {
  const sb = getAdminClient()
  const t = today()
  const names = await clientNames(userId)
  const [{ data: tasks }, { data: projects }, { data: invoices }, { data: plans }, { data: acts }, { data: cls }, { data: qs }, { data: checked }] = await Promise.all([
    sb.from('tasks').select('id, text, due_date, priority, client_id, tags').eq('user_id', userId).eq('done', false).order('due_date', { ascending: true, nullsFirst: false }).limit(300),
    sb.from('projects').select('id, title, status, due_date, client_id').eq('user_id', userId).neq('status', 'done').limit(40),
    sb.from('invoices').select('id, num, amount, status, due_date, sent_date, client_id, notes').eq('user_id', userId).in('status', ['draft', 'sent', 'overdue']).order('due_date').limit(40),
    sb.from('hosting_plans').select('client_id, cadence, amount, next_date, notice_days, verified, status').eq('user_id', userId).eq('status', 'active'),
    sb.from('activity_log').select('description, timestamp').eq('user_id', userId).order('timestamp', { ascending: false }).limit(10),
    sb.from('clients').select('id, status').eq('user_id', userId),
    sb.from('task_questions').select('id, question, client_id').eq('user_id', userId).eq('status', 'open').order('created_at').limit(15),
    sb.from('task_reconcile_state').select('checked_at').eq('user_id', userId).order('checked_at', { ascending: false }).limit(1),
  ])
  const status = new Map((cls || []).map((c: any) => [c.id, c.status]))
  const short = (s: string) => (s.length > 120 ? s.slice(0, 117) + '...' : s)
  const task = (x: any) => ({ id: x.id, text: short(x.text), due: x.due_date || null, client: names.get(x.client_id) || null, ...(status.get(x.client_id) === 'prospect' ? { prospect: true } : {}), ...(x.priority === 'urgent' || x.priority === 'high' ? { priority: x.priority } : {}) })
  const open = (tasks || []).filter(x => !(x.tags || '').includes('waiting'))
  const waiting = (tasks || []).filter(x => (x.tags || '').includes('waiting'))
  const soon = addDays(t, 7)
  const sendOn = (p: any) => p.cadence === 'yearly' ? addDays(p.next_date, -p.notice_days) : p.next_date
  const overdue = open.filter(x => x.due_date && x.due_date < t)
  const hostingOf = (i: any) => { try { const n = typeof i.notes === 'string' ? JSON.parse(i.notes) : i.notes; return n?.hosting_plan_id ? String(n.hosting_period || 'next period') : '' } catch { return '' } }
  return {
    today: t,
    tasks_checked_against_email: checked?.[0]?.checked_at ? `Every open task was last checked against Gmail, invoices and the calendar at ${new Date(checked[0].checked_at).toLocaleString('en-CA', { timeZone: 'America/Edmonton', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : 'not checked yet',
    invoices_unpaid: (invoices || []).filter(i => i.status !== 'draft').map(i => ({ num: i.num, total: money(i.amount), sent: i.sent_date || null, due: i.due_date, client: names.get(i.client_id) || null, overdue: !!i.due_date && i.due_date < t })),
    invoices_draft_not_sent: (invoices || []).filter(i => i.status === 'draft' && !hostingOf(i)).map(i => ({ num: i.num, total: money(i.amount), client: names.get(i.client_id) || null, due: i.due_date || null })),
    hosting_invoices_scheduled: (invoices || []).filter(i => i.status === 'draft' && hostingOf(i)).map(i => ({ num: i.num, total: money(i.amount), client: names.get(i.client_id) || null, for_period_starting: hostingOf(i), note: 'Goes out on its recurring schedule (hosting or monthly service); not late' })),
    hosting_next_14_days: (plans || []).filter(p => sendOn(p) <= addDays(t, 14)).map(p => ({ client: names.get(p.client_id), cadence: p.cadence, sends: sendOn(p), amount_before_gst: money(p.amount), needs_first_approval: !p.verified })),
    questions_for_omar: (qs || []).map((q: any) => ({ id: q.id, client: names.get(q.client_id) || null, question: q.question })),
    due_today: open.filter(x => x.due_date === t).map(task),
    overdue_tasks: overdue.filter(x => status.get(x.client_id) !== 'prospect').map(task),
    overdue_prospect_tasks: overdue.filter(x => status.get(x.client_id) === 'prospect').map(task),
    check_ins_due: waiting.filter(x => x.due_date && x.due_date <= t).map(task),
    due_this_week: open.filter(x => x.due_date && x.due_date > t && x.due_date <= soon).map(task),
    waiting_on_others_later: waiting.filter(x => !x.due_date || x.due_date > t).map(task),
    no_due_date_count: open.filter(x => !x.due_date).length,
    no_due_date: open.filter(x => !x.due_date).slice(0, 12).map(task),
    active_projects: (projects || []).map(p => ({ title: short(p.title), status: p.status, due: p.due_date || null, client: names.get(p.client_id) || null })),
    recent_activity: (acts || []).map(a => `${a.timestamp.slice(0, 10)}: ${short(a.description)}`),
  }
}

async function findClient(userId: string, a: Args) {
  const sb = getAdminClient()
  const c = await resolveClient(userId, a.query)
  const [{ data: contacts }, { data: tasks }, { data: projects }, { data: invoices }, { data: acts }, { data: plan }] = await Promise.all([
    sb.from('contacts').select('name, role, email, phone, is_primary').eq('client_id', c.id).limit(20),
    sb.from('tasks').select('id, text, due_date, priority, done').eq('client_id', c.id).eq('done', false).order('due_date', { nullsFirst: false }),
    sb.from('projects').select('id, title, status, due_date, description').eq('client_id', c.id).order('updated_at', { ascending: false }).limit(10),
    sb.from('invoices').select('num, amount, status, sent_date, due_date').eq('client_id', c.id).order('created_at', { ascending: false }).limit(6),
    sb.from('activity_log').select('description, timestamp').eq('user_id', userId).eq('entity_id', c.id).order('timestamp', { ascending: false }).limit(10),
    sb.from('hosting_plans').select('cadence, amount, next_date, status, description').eq('client_id', c.id).order('created_at'),
  ])
  const { data: docs } = await sb.from('client_files').select('name, category, summary, uploaded_at').eq('client_id', c.id).order('uploaded_at', { ascending: false }).limit(10)
  return {
    client: { id: c.id, name: c.name, status: c.status, service: c.service, contact: c.contact, email: c.email, phone: c.phone, website: c.website, mrr: c.mrr, last_activity: c.last_activity, notes: c.notes },
    contacts: contacts || [],
    open_tasks: (tasks || []).map(x => ({ id: x.id, text: x.text, due: x.due_date, priority: x.priority })),
    projects: projects || [],
    recent_invoices: (invoices || []).map(i => ({ ...i, amount: money(i.amount) })),
    // A client can have more than one recurring plan (website hosting, ads management)
    hosting: (() => { const ps = (plan as any[]) || []; const h = ps.find(p => !p.description || /hosting|website/i.test(p.description)); return h ? { ...h, amount: money(h.amount) } : null })(),
    recurring_billing: ((plan as any[]) || []).map(p => ({ what: p.description || 'Website hosting', cadence: p.cadence, amount: money(p.amount), next_period: p.next_date, status: p.status })),
    recent_activity: (acts || []).map(x => `${x.timestamp.slice(0, 10)}: ${x.description}`),
    documents: (docs || []).map(d => ({ name: d.name, category: d.category, summary: d.summary, added: String(d.uploaded_at).slice(0, 10) })),
  }
}

async function getClientDocuments(userId: string, a: Args) {
  const sb = getAdminClient()
  const c = await resolveClient(userId, a.client)
  let q = sb.from('client_files').select('name, category, summary, text_content, uploaded_at').eq('client_id', c.id).order('uploaded_at', { ascending: false }).limit(8)
  if (a.category) q = q.eq('category', str(a.category, 30))
  const { data } = await q
  if (!data?.length) return { client: c.name, documents: [], note: 'No documents on file for this client yet. Omar can add them on the client\'s Files tab.' }
  return { client: c.name, documents: data.map(d => ({ name: d.name, category: d.category, added: String(d.uploaded_at).slice(0, 10), summary: d.summary, text: d.text_content ? d.text_content.slice(0, 30000) : '(no text saved for this file)' })) }
}

async function listTasks(userId: string, a: Args) {
  const sb = getAdminClient()
  const names = await clientNames(userId)
  let q = sb.from('tasks').select('id, text, description, due_date, priority, done, client_id, completed_at, tags', { count: 'exact' }).eq('user_id', userId)
  const status = a.status || 'open'
  if (status === 'open') q = q.eq('done', false)
  if (status === 'done') q = q.eq('done', true)
  if (a.client) q = q.eq('client_id', (await resolveClient(userId, a.client)).id)
  const before = date(a.due_before, 'due_before')
  if (before) q = q.lte('due_date', before)
  const { data, count } = await q.order(status === 'done' ? 'completed_at' : 'due_date', { ascending: status !== 'done', nullsFirst: false }).limit(Math.min(Number(a.limit) || 50, 200))
  // Counts first and details kept short: tool results are cut at about 12k characters, and a busy
  // client's full details ran past that, so Jarvis miscounted and said "the list was cut off" (Dec 25, 2026).
  const rows = data || []
  const now = today()
  const waiting = (x: any) => String(x.tags || '').includes('waiting')
  const late = (x: any) => !x.done && !!x.due_date && x.due_date < now && !waiting(x)
  const one = !!a.client
  const base = rows.map(x => ({
    id: x.id, text: x.text, due: x.due_date || null,
    ...(x.priority === 'high' || x.priority === 'urgent' ? { priority: x.priority } : {}),
    ...(status !== 'open' ? { done: !!x.done } : {}),
    ...(waiting(x) ? { waiting_on_them: true } : {}),
    ...(late(x) ? { overdue: true } : {}),
    ...(one ? {} : { client: names.get(x.client_id) || null }),
  }))
  // Share what room is left (about 10.5k characters in all) among the task details
  const withDetail = rows.filter(x => x.description).length || 1
  const cut = Math.max(0, Math.min(600, Math.floor((10500 - JSON.stringify(base).length) / withDetail) - 12))
  const tasks = base.map((t, i) => rows[i].description && cut >= 30 ? { ...t, detail: String(rows[i].description).slice(0, cut) } : t)
  return {
    today: now,
    ...(one ? { client: names.get(rows[0]?.client_id) || String(a.client) } : {}),
    total: Math.max(count ?? rows.length, rows.length),
    ...(status === 'open' ? { overdue: rows.filter(late).length, waiting_on_them: rows.filter(waiting).length } : {}),
    note: `overdue = past due and not waiting on someone else.${(count ?? rows.length) > rows.length ? ` Showing the first ${rows.length} of ${count}; overdue and waiting counts cover only these.` : ' This is the complete list for the filter given.'}`,
    tasks,
  }
}

async function addTask(userId: string, a: Args) {
  const sb = getAdminClient()
  const text = str(a.text, 300)
  if (!text) throw new ToolError('Task text is required.')
  const client = a.client ? await resolveClient(userId, a.client) : null
  // No duplicates: same open task for the same client
  let dq = sb.from('tasks').select('id, text, due_date').eq('user_id', userId).eq('done', false).ilike('text', text.replace(/[%_]/g, ''))
  dq = client ? dq.eq('client_id', client.id) : dq.is('client_id', null)
  const { data: dup } = await dq.limit(1)
  if (dup?.length) return { already_exists: true, task: dup[0] }
  // Near duplicates: the same task worded a little differently ("Waiting on Feizal to confirm factory access for Thursday's shoot")
  if (client) {
    const STOP = /^(the|and|for|with|from|that|this|their|about|into|onto|them|have|will|your|what|when|they|confirm|waiting|reply|send|review)$/
    const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length >= 4 && !STOP.test(w)).map(w => w.replace(/s$/, '')))
    const mine = words(text)
    if (mine.size >= 3) {
      const { data: open } = await sb.from('tasks').select('id, text, due_date, tags').eq('user_id', userId).eq('client_id', client.id).eq('done', false).limit(80)
      for (const t of open || []) {
        if (!!a.waiting !== String(t.tags || '').includes('waiting')) continue
        const theirs = words(t.text)
        const shared = [...mine].filter(w => theirs.has(w)).length
        if (theirs.size >= 3 && shared / Math.min(mine.size, theirs.size) >= 0.75) {
          const nd = date(a.due_date, 'due_date')
          if (nd && (!t.due_date || nd > t.due_date)) await sb.from('tasks').update({ due_date: nd }).eq('id', t.id)
          return { already_exists: true, task: { id: t.id, text: t.text, due_date: nd && (!t.due_date || nd > t.due_date) ? nd : t.due_date }, note: 'A matching open task was already there, so no new one was added.' }
        }
      }
    }
  }
  const row: any = { user_id: userId, text, description: str(a.description) || null, priority: a.priority || 'medium', done: false, client_id: client?.id || null, due_date: date(a.due_date, 'due_date') || null, created_at: new Date().toISOString() }
  if (a.waiting) row.tags = 'waiting'
  const { data, error } = await sb.from('tasks').insert(row).select('id, text, due_date, priority').single()
  if (error) throw new ToolError(error.message)
  await logActivity(userId, 'task', `Task added${client ? ` for ${client.name}` : ''}: ${text}`, 'task', data.id)
  await touchClient(client?.id)
  return { created: true, task: { ...data, client: client?.name || null } }
}

async function updateTask(userId: string, a: Args) {
  const sb = getAdminClient()
  const { data: t } = await sb.from('tasks').select('*').eq('user_id', userId).eq('id', str(a.task_id, 60)).maybeSingle()
  if (!t) throw new ToolError('Task not found. Get the id from list_tasks.')
  const patch: any = {}
  if (typeof a.done === 'boolean') { patch.done = a.done; patch.completed_at = a.done ? new Date().toISOString() : null }
  if (str(a.text)) patch.text = str(a.text, 300)
  if (a.due_date === 'none') patch.due_date = null; else if (a.due_date) patch.due_date = date(a.due_date, 'due_date')
  if (a.priority) patch.priority = a.priority
  if (typeof a.description === 'string') patch.description = str(a.description) || null
  if (!Object.keys(patch).length) throw new ToolError('Nothing to change.')
  const { data, error } = await sb.from('tasks').update(patch).eq('id', t.id).select('id, text, done, due_date, priority').single()
  if (error) throw new ToolError(error.message)
  if (patch.done === true) await logActivity(userId, 'task', `Task done: ${t.text}`, 'task', t.id)
  await touchClient(t.client_id)
  return { updated: true, task: data }
}

async function listProjects(userId: string, a: Args) {
  const sb = getAdminClient()
  const names = await clientNames(userId)
  let q = sb.from('projects').select('id, title, status, priority, due_date, description, client_id, updated_at').eq('user_id', userId)
  if (!a.include_done) q = q.neq('status', 'done')
  if (a.client) q = q.eq('client_id', (await resolveClient(userId, a.client)).id)
  const { data } = await q.order('updated_at', { ascending: false }).limit(60)
  return (data || []).map(p => ({ ...p, client: names.get(p.client_id) || null, client_id: undefined }))
}

async function saveProject(userId: string, a: Args) {
  const sb = getAdminClient()
  const now = new Date().toISOString()
  let existing: any = null
  let client: any = null
  if (a.project_id) {
    const { data } = await sb.from('projects').select('*').eq('user_id', userId).eq('id', str(a.project_id, 60)).maybeSingle()
    if (!data) throw new ToolError('Project not found.')
    existing = data
  } else {
    const title = str(a.title, 200)
    if (!title) throw new ToolError('Give project_id, or client and title.')
    client = a.client ? await resolveClient(userId, a.client) : null
    let q = sb.from('projects').select('*').eq('user_id', userId).ilike('title', title.replace(/[%_]/g, ''))
    q = client ? q.eq('client_id', client.id) : q.is('client_id', null)
    const { data } = await q.limit(1)
    existing = data?.[0] || null
  }
  const patch: any = { updated_at: now }
  if (a.status) patch.status = a.status
  if (typeof a.description === 'string' && a.description.trim()) patch.description = str(a.description, 4000)
  if (a.due_date) patch.due_date = date(a.due_date, 'due_date')
  if (a.priority) patch.priority = a.priority
  if (existing) {
    if (a.title && a.project_id) patch.title = str(a.title, 200)
    const { data, error } = await sb.from('projects').update(patch).eq('id', existing.id).select('id, title, status, due_date').single()
    if (error) throw new ToolError(error.message)
    if (a.status && a.status !== existing.status) await logActivity(userId, 'project', `${existing.title}: ${existing.status} → ${a.status}`, 'project', existing.id)
    await touchClient(existing.client_id)
    return { updated: true, project: data }
  }
  const row = { user_id: userId, client_id: client?.id || null, title: str(a.title, 200), status: a.status || 'backlog', priority: a.priority || 'medium', description: patch.description || null, due_date: patch.due_date || null, created_at: now, updated_at: now }
  const { data, error } = await sb.from('projects').insert(row).select('id, title, status, due_date').single()
  if (error) throw new ToolError(error.message)
  await logActivity(userId, 'project', `Project added${client ? ` for ${client.name}` : ''}: ${row.title}`, 'project', data.id)
  await touchClient(client?.id)
  return { created: true, project: data }
}

async function logUpdate(userId: string, a: Args) {
  const c = await resolveClient(userId, a.client)
  const note = str(a.note, 500)
  if (!note) throw new ToolError('Note is required.')
  await logActivity(userId, 'note', `${c.name}: ${note}`, 'client', c.id)
  await touchClient(c.id)
  return { logged: true, client: c.name }
}

async function updateClient(userId: string, a: Args) {
  const sb = getAdminClient()
  const c = await resolveClient(userId, a.client)
  const patch: any = {}
  for (const k of ['status', 'service', 'contact', 'email', 'phone', 'website', 'billing_email', 'billing_cc']) if (str(a[k])) patch[k] = str(a[k], 300)
  if (typeof a.mrr === 'number' && a.mrr >= 0) patch.mrr = a.mrr
  for (const k of ['email', 'billing_email']) if (patch[k] && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(patch[k])) throw new ToolError('That email address does not look valid.')
  if (patch.billing_cc && !String(patch.billing_cc).split(/\s*,\s*/).every((e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) throw new ToolError('One of the cc addresses does not look valid.')
  if (!Object.keys(patch).length) throw new ToolError('Nothing to change.')
  patch.updated_at = new Date().toISOString()
  const { error } = await sb.from('clients').update(patch).eq('id', c.id)
  if (error) throw new ToolError(error.message)
  const changed = Object.keys(patch).filter(k => k !== 'updated_at')
  await logActivity(userId, 'client', `${c.name}: updated ${changed.join(', ')}`, 'client', c.id)
  return { updated: true, client: c.name, changed }
}

async function addClient(userId: string, a: Args) {
  const sb = getAdminClient()
  const name = str(a.name, 200)
  if (!name) throw new ToolError('Client name is required.')
  const { data: dup } = await sb.from('clients').select('id, name').eq('user_id', userId).ilike('name', name.replace(/[%_]/g, '')).limit(1)
  if (dup?.length) return { already_exists: true, client: dup[0] }
  if (str(a.email) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str(a.email))) throw new ToolError('That email address does not look valid.')
  const now = new Date().toISOString()
  const { data, error } = await sb.from('clients').insert({
    user_id: userId, name, contact: str(a.contact) || null, email: str(a.email) || null, phone: str(a.phone) || null,
    website: str(a.website) || null, service: str(a.service) || null, status: a.status || 'active', mrr: 0, last_activity: today(), created_at: now, updated_at: now,
  }).select('id, name').single()
  if (error) throw new ToolError(error.message)
  await logActivity(userId, 'client', `Client added: ${name}`, 'client', data.id)
  return { created: true, client: data }
}

async function setProjectContract(userId: string, a: Args) {
  const sb = getAdminClient()
  const c = await resolveClient(userId, a.client)
  const { data: ps } = await sb.from('projects').select('id, title, status').eq('user_id', userId).eq('client_id', c.id).order('updated_at', { ascending: false })
  const open = (ps || []).filter(p => p.status !== 'done')
  const want = str(a.project, 200).toLowerCase()
  const p = want ? (ps || []).find(x => x.title.toLowerCase().includes(want)) : open.length === 1 ? open[0] : null
  if (!p) throw new ToolError(`Which project? ${c.name} has: ${(ps || []).map(x => x.title).join('; ') || 'no projects (add one with save_project first)'}`)
  const amount = Number(a.amount)
  if (!(amount > 0)) throw new ToolError('amount must be above 0')
  const total = Math.round(amount * (a.plus_gst ? 1.05 : 1) * 100) / 100
  await sb.from('projects').update({ contract_total: total, balance_due_when: str(a.balance_due_when, 160) || null, updated_at: new Date().toISOString() }).eq('id', p.id)
  const linked: string[] = []
  for (const n of Array.isArray(a.invoices) ? a.invoices : []) {
    const { data } = await sb.from('invoices').update({ project_id: p.id }).eq('user_id', userId).eq('client_id', c.id).ilike('num', String(n).trim()).select('num')
    if (data?.length) linked.push(data[0].num)
  }
  await logActivity(userId, 'update', `${c.name}: contract for "${p.title}" set to ${money(total)}${a.balance_due_when ? `, balance ${a.balance_due_when}` : ''}`, 'project', p.id)
  const all = await projectBalances(userId)
  return { saved: true, project: p.title, linked_invoices: linked, balance: all.projects.find(x => x.project === p.title && x.client === c.name) || null }
}

async function updateInvoice(userId: string, a: Args) {
  const sb = getAdminClient()
  const names = await clientNames(userId)
  let rows: any[] = []
  if (a.invoice) {
    const num = str(a.invoice, 30).toUpperCase().replace(/\s+/g, '')
    const { data } = await sb.from('invoices').select('id, num, amount, status, client_id, paid_at, due_date, sent_date').eq('user_id', userId).ilike('num', num).limit(5)
    rows = data || []
  } else if (a.client) {
    const c = await resolveClient(userId, a.client)
    const want = a.status === 'unpaid' ? ['paid'] : ['sent', 'overdue']
    const { data } = await sb.from('invoices').select('id, num, amount, status, client_id, paid_at, due_date, sent_date').eq('user_id', userId).eq('client_id', c.id).in('status', want).limit(5)
    rows = data || []
  } else throw new ToolError('Say which invoice (number) or which client.')
  if (!rows.length) throw new ToolError('No matching invoice found.')
  if (rows.length > 1) throw new ToolError(`Several invoices match: ${rows.map(r => `${r.num} ${money(r.amount)} (${r.status})`).join('; ')}. Say the invoice number.`)
  const inv = rows[0]
  const patch: any = {}
  if (a.status === 'paid' && inv.status === 'paid' && !a.paid_date && !a.due_date) return { updated: false, invoice: inv.num, client: names.get(inv.client_id) || null, note: `${inv.num} is already marked paid (${String(inv.paid_at || '').slice(0, 10)}). Nothing changed.` }
  if (a.status === 'paid') {
    const d = date(a.paid_date, 'paid_date') || today()
    patch.status = 'paid'; patch.paid_at = new Date(`${d}T12:00:00-07:00`).toISOString()
  } else if (a.status === 'unpaid') {
    patch.status = inv.due_date && inv.due_date < today() ? 'overdue' : 'sent'; patch.paid_at = null
  }
  if (a.due_date) patch.due_date = date(a.due_date, 'due_date')
  if (!Object.keys(patch).length) throw new ToolError('Nothing to change: give status or due_date.')
  const { error } = await sb.from('invoices').update(patch).eq('id', inv.id).eq('user_id', userId)
  if (error) throw new ToolError(error.message)
  const who = names.get(inv.client_id) || 'client'
  const what = patch.status === 'paid' ? `marked paid (${String(patch.paid_at).slice(0, 10)})` : patch.status ? `marked unpaid (${patch.status})` : ''
  const line = `Invoice ${inv.num} for ${who} (${money(inv.amount)}) ${[what, patch.due_date ? `due date set to ${patch.due_date}` : ''].filter(Boolean).join(', ')}`
  await logActivity(userId, 'invoice', line, 'invoice', inv.id)
  await touchClient(inv.client_id)
  const wasDraft = inv.status === 'draft'
  return { updated: true, invoice: inv.num, client: who, amount: money(inv.amount), ...patch, note: 'CRM record only; nothing was sent to the client.', ...(wasDraft && patch.status === 'paid' ? { next: `${inv.num} was never emailed to the client. Offer to email it (drafted in Gmail for review, or sent now) with email_invoices.` } : {}) }
}

async function listInvoices(userId: string, a: Args) {
  const sb = getAdminClient()
  const names = await clientNames(userId)
  let q = sb.from('invoices').select('num, amount, status, sent_date, due_date, paid_at, client_id').eq('user_id', userId)
  const s = a.status || 'all'
  if (s === 'unpaid') q = q.in('status', ['sent', 'overdue'])
  else if (s !== 'all') q = q.eq('status', s)
  if (a.client) q = q.eq('client_id', (await resolveClient(userId, a.client)).id)
  const { data } = await q.order('created_at', { ascending: false }).limit(Math.min(Number(a.limit) || 30, 100))
  return (data || []).map(i => ({ num: i.num, client: names.get(i.client_id) || null, total: money(i.amount), status: i.status, issued: i.sent_date, due: i.due_date, paid: i.paid_at ? i.paid_at.slice(0, 10) : null }))
}

async function createInvoiceDraft(userId: string, a: Args) {
  const sb = getAdminClient()
  const c = await resolveClient(userId, a.client)
  const items = Array.isArray(a.line_items) ? a.line_items : []
  const lines = items.map((x: any) => ({ description: str(x?.description, 300), qty: Number(x?.qty), rate: Number(x?.rate) }))
  if (!lines.length || lines.some((l: any) => !l.description || !(l.qty > 0) || !(l.rate >= 0))) throw new ToolError('Each line item needs a description, a quantity above 0 and a rate.')
  const tax = typeof a.tax_rate === 'number' ? a.tax_rate : 5
  const sub = Math.round(lines.reduce((s: number, l: any) => s + l.qty * l.rate, 0) * 100) / 100
  const total = Math.round(sub * (1 + tax / 100) * 100) / 100
  // Next number in the client's own series (TC02, LPA09...)
  const { data: theirs } = await sb.from('invoices').select('num').eq('client_id', c.id).order('created_at', { ascending: false })
  let pre = (theirs || []).map(r => String(r.num).match(/^([A-Z]+)\d+$/)?.[1]).find(Boolean) || c.name.split(/[^A-Za-z]+/).filter((w: string) => w && !/^(and|the|of|inc|ltd|llp)$/i.test(w)).map((w: string) => w[0]).join('').toUpperCase().slice(0, 4) || 'GTH'
  const { data: all } = await sb.from('invoices').select('num').eq('user_id', userId).ilike('num', `${pre}%`)
  const n = Math.max(0, ...(all || []).map(r => Number(String(r.num).slice(pre.length)) || 0))
  const num = pre + String(n + 1).padStart(2, '0')
  const { data: last } = await sb.from('invoices').select('notes').eq('user_id', userId).not('notes', 'is', null).order('created_at', { ascending: false }).limit(1)
  let from: any = {}
  try { from = JSON.parse(last?.[0]?.notes || '{}') } catch { /* defaults below */ }
  const issue = today()
  const due = date(a.due_date, 'due_date') || issue
  const notes = {
    line_items: lines, tax_rate: tax, tax_label: 'GST', gst_number: from.gst_number || '720385129 RT0001', currency: 'CAD',
    payment_terms: str(a.payment_terms, 60) || 'Due on Receipt', payment_instructions: from.payment_instructions || 'Payments can be made via e-transfer',
    terms_text: '', memo: str(a.memo, 300),
    from_name: from.from_name || 'Grow The Hype Inc.', from_email: from.from_email || 'omar@growthehype.ca', from_phone: from.from_phone || '7809664986',
    from_address: from.from_address || '983 Lamb Crescent Northwest, Edmonton, Alberta T6R 2X8, Canada', from_website: from.from_website || 'www.growthehype.ca',
    client_phone: '', client_address: '', client_contact_name: c.contact || '',
  }
  const { data, error } = await sb.from('invoices').insert({ user_id: userId, num, client_id: c.id, amount: total, sent_date: issue, due_date: due, status: 'draft', notes: JSON.stringify(notes) }).select('id').single()
  if (error) throw new ToolError(error.message)
  await logActivity(userId, 'invoice', `Draft invoice ${num} for ${c.name} (${money(total)})`, 'invoice', data.id)
  return { created: true, invoice: num, client: c.name, subtotal: money(sub), gst: money(total - sub), total: money(total), status: 'draft (not sent; Omar sends it from the Invoices page)' }
}

const SEG_CAP_MIN = 180 // a clock left running longer than this was forgotten; it never counts more

async function startWork(userId: string, a: Args) {
  const sb = getAdminClient()
  const now = new Date()
  // What this reply is doing, shown live in the office until log_work stops the clock
  const doing = a.description ? { text: str(a.description, 200), type: str(a.work_type, 20) || null } : null
  if (a.work_id) {
    const { data: e } = await sb.from('time_entries').select('id, open_since, segments').eq('user_id', userId).eq('work_id', str(a.work_id, 40)).maybeSingle()
    if (!e) throw new ToolError('Unknown work_id. Call start_work with client and description to start a new one.')
    // A clock still open from a reply that never logged is dropped, not counted
    await sb.from('time_entries').update({ open_since: now.toISOString(), doing }).eq('id', e.id)
    return { work_id: a.work_id, resumed: true, rounds_so_far: (e.segments || []).length, started_at: now.toISOString() }
  }
  const c = await resolveClient(userId, a.client, true, true)
  const desc = str(a.description, 300) || 'Claude work'
  const workId = `w${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const { error } = await sb.from('time_entries').insert({
    user_id: userId, client_id: c.id, source: 'claude', timing: 'measured', work_id: workId, open_since: now.toISOString(), segments: [],
    started_at: now.toISOString(), duration_minutes: null, description: desc, notes: desc, billable: true, doing,
  })
  if (error) throw new ToolError(error.message)
  // What Notorious Q.C. has taught Claude in these chats, so the same catch doesn't happen twice
  const lessons = await import('./quality').then(m => m.lessonsFor(userId, 'team', 10)).catch(() => [] as string[])
  return { work_id: workId, client: c.name, started_at: now.toISOString(), next: 'Do the work, then call log_work with this work_id as the last step of this reply.', ...(lessons.length ? { lessons_from_iris: lessons, follow_these: 'Lessons Notorious Q.C. taught you from past catches. Apply them to this work before running quality_check.' } : {}) }
}

async function logMeasured(userId: string, a: Args) {
  const sb = getAdminClient()
  const { data: e } = await sb.from('time_entries').select('*').eq('user_id', userId).eq('work_id', str(a.work_id, 40)).maybeSingle()
  if (!e) throw new ToolError('Unknown work_id.')
  if (!e.open_since) throw new ToolError('The clock for this work is not running. Call start_work with this work_id at the start of the reply, then log_work at the end.')
  const end = new Date()
  const secs = Math.min(SEG_CAP_MIN * 60, Math.max(1, Math.round((end.getTime() - new Date(e.open_since).getTime()) / 1000)))
  const segments = [...(e.segments || []), { start: e.open_since, end: end.toISOString(), seconds: secs, note: str(a.description, 200) || undefined }]
  const total = segments.reduce((s: number, x: any) => s + (Number(x.seconds) || 0), 0)
  const minutes = Math.max(1, Math.round(total / 60))
  // By hand: this reply's rate-card lines are priced by the CRM and added to earlier rounds
  if (!Array.isArray(a.breakdown) || !a.breakdown.length) throw new ToolError('breakdown is required: list the by-hand work done in this reply as rate-card lines, e.g. [{"item":"app_screen","qty":2},{"item":"automated_tests","qty":12}].')
  const priced = priceEstimate(a.breakdown)
  if (priced.problems.length) throw new ToolError(priced.problems.join('; '))
  const prevLines = (e.estimate?.lines || []) as any[]
  const lines = [...prevLines, ...priced.lines.map(l => ({ ...l, round: segments.length }))]
  const human = Math.round(lines.reduce((s2: number, l: any) => s2 + Number(l.hours || 0), 0) * 60)
  // Keep what the piece of work is; each round's own note lives on its segment
  const desc = (segments.length === 1 ? str(a.description, 300) : '') || e.description || str(a.description, 300)
  let projectId = e.project_id
  if (a.project && !projectId) {
    const { data } = await sb.from('projects').select('id').eq('user_id', userId).eq('client_id', e.client_id).ilike('title', `%${str(a.project, 120).replace(/[%_]/g, '')}%`).limit(1)
    projectId = data?.[0]?.id || null
  }
  const { error } = await sb.from('time_entries').update({
    segments, open_since: null, doing: null, duration_minutes: minutes, human_minutes: human, estimate: { method: 'rate_card', lines }, description: desc, notes: desc, project_id: projectId,
    work_type: a.work_type || e.work_type, ended_at: end.toISOString(), billable: a.billable != null ? a.billable !== false : e.billable,
  }).eq('id', e.id)
  if (error) throw new ToolError(error.message)
  if (segments.length === 1) await logActivity(userId, 'create', `${desc} (Claude, timed)`, 'time', e.id)
  await touchClient(e.client_id)
  const fmt = (s: number) => s < 60 ? `${s} sec` : `${Math.round(s / 6) / 10} min`
  return { logged: true, measured: true, this_round: fmt(secs), rounds: segments.length, total_minutes: minutes, human_equivalent_hours: Math.round(human / 6) / 10, by_hand_this_round: priced.lines.map(l => `${l.qty} × ${l.label} = ${l.hours} h`) }
}

async function logWork(userId: string, a: Args) {
  if (a.work_id && a.kind !== 'omar') return logMeasured(userId, a)
  const sb = getAdminClient()
  if (!a.client) throw new ToolError('client is required.')
  const c = await resolveClient(userId, a.client, true, true)
  const desc = str(a.description, 300)
  if (!desc) throw new ToolError('Say what the work was.')
  let projectId: string | null = null
  if (a.project) {
    const { data } = await sb.from('projects').select('id').eq('user_id', userId).eq('client_id', c.id).ilike('title', `%${str(a.project, 120).replace(/[%_]/g, '')}%`).limit(1)
    projectId = data?.[0]?.id || null
  }
  if (!projectId) {
    const { data } = await sb.from('projects').select('id').eq('user_id', userId).eq('client_id', c.id).neq('status', 'done').order('updated_at', { ascending: false }).limit(2)
    if (data?.length === 1) projectId = data[0].id
  }
  const day = date(a.date, 'date') || today()
  const isClaude = a.kind !== 'omar'
  const minutes = Math.round(Number(isClaude ? a.claude_minutes : a.minutes) || 0)
  if (!(minutes > 0) || minutes > 24 * 60) throw new ToolError(isClaude ? 'claude_minutes must be between 1 and 1440.' : 'minutes must be between 1 and 1440.')
  let estimate: any = null
  let human = minutes
  if (isClaude) {
    if (!Array.isArray(a.breakdown) || !a.breakdown.length) throw new ToolError('breakdown is required for Claude work: list the by-hand work as rate-card lines.')
    const priced = priceEstimate(a.breakdown)
    if (priced.problems.length) throw new ToolError(priced.problems.join('; '))
    estimate = { method: 'rate_card', lines: priced.lines }
    human = Math.round(priced.total * 60)
  }
  const start = new Date(`${day}T12:00:00Z`)
  const { data, error } = await sb.from('time_entries').insert({
    user_id: userId, client_id: c.id, project_id: projectId, source: isClaude ? 'claude' : 'manual',
    started_at: start.toISOString(), ended_at: new Date(start.getTime() + minutes * 60000).toISOString(),
    duration_minutes: minutes, human_minutes: human, estimate, work_type: a.work_type || null, description: desc, notes: desc, billable: a.billable !== false,
  }).select('id').single()
  if (error) throw new ToolError(error.message)
  await logActivity(userId, 'create', `${c.name}: ${desc} (${isClaude ? `Claude ${minutes} min, ${Math.round(human / 6) / 10} h by hand` : `${minutes} min of your time`})`, 'time', data.id)
  await touchClient(c.id)
  return { logged: true, client: c.name, minutes, human_equivalent_hours: Math.round(human / 6) / 10 }
}

async function listTime(userId: string, a: Args) {
  const sb = getAdminClient()
  const names = await clientNames(userId)
  let q = sb.from('time_entries').select('id, client_id, source, timing, segments, estimate, description, notes, duration_minutes, human_minutes, started_at, billable').eq('user_id', userId).not('duration_minutes', 'is', null).order('started_at', { ascending: false }).order('id').limit(Math.min(50, Math.max(1, Number(a.limit) || 15)))
  if (a.client) { const c = await resolveClient(userId, a.client); q = q.eq('client_id', c.id) }
  const { data, error } = await q
  if (error) throw new ToolError(error.message)
  return (data || []).map(e => ({
    id: e.id, client: names.get(e.client_id) || null, kind: e.source === 'claude' ? 'claude' : e.source === 'calendar' ? 'meeting' : 'omar',
    description: e.description || e.notes, minutes: e.duration_minutes, human_hours: e.human_minutes != null ? Math.round(e.human_minutes / 6) / 10 : null,
    date: new Date(e.started_at).toLocaleDateString('en-CA', { timeZone: 'America/Edmonton' }), billable: e.billable,
    timing: e.timing, rounds: Array.isArray(e.segments) ? e.segments.length : undefined,
    by_hand_breakdown: e.estimate?.lines ? e.estimate.lines.map((l: any) => `${l.qty} × ${l.label} = ${l.hours} h`) : (e.source === 'claude' ? 'no breakdown (logged before the rate card)' : undefined),
  }))
}

async function updateTime(userId: string, a: Args) {
  const sb = getAdminClient()
  const id = str(a.id, 60)
  const { data: cur } = await sb.from('time_entries').select('*').eq('id', id).eq('user_id', userId).maybeSingle()
  if (!cur) throw new ToolError('No time entry with that id. Use list_time to find it.')
  if (a.delete === true) {
    const { error } = await sb.from('time_entries').delete().eq('id', id).eq('user_id', userId)
    if (error) throw new ToolError(error.message)
    await logActivity(userId, 'delete', `Removed time entry: ${cur.description || cur.notes || ''}`.trim(), 'time', id)
    return { deleted: true }
  }
  const patch: any = {}
  const mins = a.claude_minutes ?? a.minutes
  if (mins != null) {
    const m = Math.round(Number(mins))
    if (!(m > 0) || m > 1440) throw new ToolError('Minutes must be between 1 and 1440.')
    patch.duration_minutes = m
    if (cur.source !== 'claude') patch.human_minutes = m
    else if (cur.timing !== 'measured') patch.timing = 'reconstructed'
  }
  if (Array.isArray(a.breakdown) && a.breakdown.length) {
    if (cur.source !== 'claude') throw new ToolError('A by-hand breakdown only applies to Claude work.')
    if (!str(a.reason, 300)) throw new ToolError('Say which line was wrong and why (reason).')
    const priced = priceEstimate(a.breakdown)
    if (priced.problems.length) throw new ToolError(priced.problems.join('; '))
    patch.estimate = { method: 'rate_card', lines: priced.lines, revised: { at: new Date().toISOString(), reason: str(a.reason, 300), previous_hours: Math.round((cur.human_minutes || 0) / 6) / 10 } }
    patch.human_minutes = Math.round(priced.total * 60)
  } else if (a.human_hours != null) {
    if (cur.source !== 'claude') throw new ToolError('human_hours only applies to Claude work.')
    if (a.omar_says !== true) throw new ToolError('Do not re-guess the by-hand total. Show Omar the breakdown from list_time; if a line is wrong, send a corrected breakdown with a reason. Use human_hours only when Omar gives the number himself (omar_says: true).')
    patch.estimate = { ...(cur.estimate || {}), omar_set_hours: Number(a.human_hours), at: new Date().toISOString() }
    const h = Math.round(Number(a.human_hours) * 60)
    if (!(h > 0)) throw new ToolError('human_hours must be more than 0.')
    patch.human_minutes = h
  }
  if (a.description) { patch.description = str(a.description, 300); patch.notes = patch.description }
  if (a.billable != null) patch.billable = a.billable !== false
  if (a.client) { const c = await resolveClient(userId, a.client, true, true); patch.client_id = c.id; patch.project_id = null }
  let start = new Date(cur.started_at)
  if (a.date) { const d = date(a.date, 'date')!; start = cur.source === 'calendar' ? new Date(`${d}${cur.started_at.slice(10)}`) : new Date(`${d}T12:00:00Z`); patch.started_at = start.toISOString() }
  if (patch.duration_minutes || patch.started_at) patch.ended_at = new Date(start.getTime() + (patch.duration_minutes ?? cur.duration_minutes) * 60000).toISOString()
  if (!Object.keys(patch).length) throw new ToolError('Nothing to change.')
  const { error } = await sb.from('time_entries').update(patch).eq('id', id).eq('user_id', userId)
  if (error) throw new ToolError(error.message)
  return { updated: true, minutes: patch.duration_minutes ?? cur.duration_minutes, human_hours: Math.round((patch.human_minutes ?? cur.human_minutes ?? 0) / 6) / 10 }
}

const PREVIEW_SITE = 'https://growthehype-previews.netlify.app'
async function pickLead(userId: string, business: unknown) {
  const { findLeads } = await import('./lead-brief')
  const q = str(business, 120)
  if (!q) throw new ToolError('Which lead?')
  const leads = await findLeads(userId, q)
  if (!leads.length) throw new ToolError(`No lead matches "${q}".`)
  const exact = leads.filter((l: any) => l.name.toLowerCase() === q.toLowerCase())
  if (exact.length >= 1) return exact[0]
  if (leads.length > 1) throw new ToolError(`Several leads match: ${leads.map((l: any) => l.name).join('; ')}. Use the exact name.`)
  return leads[0]
}

async function getLeadBrief(userId: string, a: Args) {
  const { leadBrief } = await import('./lead-brief')
  const lead = await pickLead(userId, a.business)
  return leadBrief(userId, lead, { startScrape: async (id: string) => { await getAdminClient().rpc('queue_lead_scrape', { p_lead: id }) } })
}

async function attachConcept(userId: string, a: Args) {
  const lead: any = await pickLead(userId, a.business)
  const url = str(a.url, 400)
  if (!/^https:\/\/[^\s]+$/i.test(url)) throw new ToolError('Give the full https link to the live concept.')
  const sb = getAdminClient()
  const e = lead.enrichment_data || {}
  const preview = { ...(e.preview || {}), status: 'ready', url, handmade: true, approved: true, rejected: false, approved_at: new Date().toISOString(), step: 'done', error: null, built_at: new Date().toISOString() }
  await sb.from('outreach_leads').update({ enrichment_data: { ...e, preview } }).eq('id', lead.id)
  const { redraftAfterConcept } = await import('./email-generator')
  const r: any = await redraftAfterConcept(lead.id).catch((err: any) => ({ error: String(err?.message || err) }))
  await logActivity(userId, 'update', `Homepage concept attached for ${lead.name}: ${url}`, 'lead', lead.id)
  return { saved: true, lead: lead.name, url, first_email: r?.skipped ? `not rewritten (${r.skipped})` : r?.error ? `not rewritten: ${r.error}` : 'rewritten as a draft with the link, ready for Omar to review in Agents' }
}

async function getConcept(userId: string, a: Args) {
  const sb = getAdminClient()
  const q = str(a.business, 120).replace(/[%_]/g, '')
  if (!q) throw new ToolError('Which business?')
  const { data: leads } = await sb.from('outreach_leads').select('id, name, website, email, phone, address, industry, contact_name, rating, enrichment_data').eq('user_id', userId).ilike('name', `%${q}%`).limit(5)
  const withConcept = (leads || []).filter((l: any) => l.enrichment_data?.preview?.slug)
  if (!withConcept.length) throw new ToolError(leads?.length ? `No homepage concept has been built for ${leads[0].name} yet.` : `No lead found matching "${q}".`)
  if (withConcept.length > 1) return { pick_one: withConcept.map((l: any) => l.name) }
  const l: any = withConcept[0]
  const p = l.enrichment_data.preview
  const read = async (path: string) => {
    const { data } = await sb.storage.from('lead-previews').download(`${p.slug}/${path}`)
    return data ? await data.text() : null
  }
  const kitText = await read('kit.json')
  let kit: any = null
  try { kit = kitText ? JSON.parse(kitText) : null } catch { /* unreadable kit */ }
  const html = a.include_html === false ? undefined : ((await read('index.html')) || (await read('draft.html')) || '').slice(0, 220_000)
  const e = l.enrichment_data || {}
  return {
    business: l.name, industry: l.industry, current_website: l.website, email: l.email, phone: l.phone, address: l.address, contact: l.contact_name || e.decision_makers?.[0]?.name || null,
    concept: { status: p.status, live_link: p.url || null, review_score: p.review?.score ?? null, review_notes: p.review?.notes || [] },
    collected_from_their_site: kit ? {
      title: kit.title, description: kit.description, nav: kit.nav, headings: kit.headings, phones: kit.phones, emails: kit.emails, socials: kit.socials,
      booking_links: kit.bookingLinks, address: kit.address, hours: kit.hours, testimonials: kit.testimonials, colours: kit.colours, fonts: kit.fonts,
      logo: kit.logo?.path ? `${PREVIEW_SITE}/${p.slug}/${kit.logo.path}` : null,
      photos: (kit.photos || []).map((x: any) => x?.path ? { url: `${PREVIEW_SITE}/${p.slug}/${x.path}`, alt: x.alt || '' } : null).filter(Boolean),
      asset_note: 'The concept HTML refers to these files by relative path (e.g. assets/...). They live at the live link + that path.',
      page_text: String(kit.text || '').slice(0, 6000), other_pages: (kit.extraPages || []).map((x: any) => ({ url: x.url, text: String(x.text || '').slice(0, 2500) })),
    } : null,
    services: e.services_found || [], summary: e.website_summary || null,
    html,
    how_to_build: 'Start from this HTML: keep its design system (type, colours, spacing, motion) and turn it into the full multi-page site the client needs (home, services, about, contact, plus anything their current site has). Use their real photos and logo from the URLs above (download them into the project), and only facts from what is listed here or what Omar gives you. Deliver as a static site ready for Netlify, as with Omar\'s other client sites.',
  }
}

async function timeSummary(userId: string, a: Args) {
  const sb = getAdminClient()
  const t = today()
  const start = date(a.start_date, 'start_date') || `${t.slice(0, 7)}-01`
  const end = date(a.end_date, 'end_date') || t
  const names = await clientNames(userId)
  let tq = sb.from('time_entries').select('client_id, source, duration_minutes, human_minutes, billable').eq('user_id', userId).gte('started_at', `${start}T00:00:00Z`).lte('started_at', `${end}T23:59:59Z`)
  let iq = sb.from('invoices').select('client_id, amount, paid_at, notes').eq('user_id', userId).eq('status', 'paid').gte('paid_at', `${start}T00:00:00Z`).lte('paid_at', `${end}T23:59:59Z`)
  if (a.client) { const c = await resolveClient(userId, a.client); tq = tq.eq('client_id', c.id); iq = iq.eq('client_id', c.id) }
  const [{ data: te }, { data: inv }] = await Promise.all([tq, iq])
  const rows: Record<string, any> = {}
  const row = (id: string) => (rows[id] = rows[id] || { client: names.get(id) || 'No client', revenue: 0, omar_hours: 0, claude_hours: 0, human_equivalent_hours: 0 })
  for (const e of te || []) {
    const r = row(e.client_id || 'none')
    const m = Number(e.duration_minutes) || 0
    if (e.source === 'claude') { r.claude_hours += m / 60; r.human_equivalent_hours += (Number(e.human_minutes) || m) / 60 }
    else { r.omar_hours += m / 60; r.human_equivalent_hours += m / 60 }
  }
  for (const i of inv || []) {
    // Revenue before GST
    let tax = 5; try { tax = Number(JSON.parse(i.notes || '{}').tax_rate ?? 5) } catch { /* default GST */ }
    row(i.client_id || 'none').revenue += Number(i.amount) / (1 + tax / 100)
  }
  const out = Object.values(rows).map((r: any) => ({
    ...r, revenue: money(r.revenue), omar_hours: Math.round(r.omar_hours * 10) / 10, claude_hours: Math.round(r.claude_hours * 10) / 10, human_equivalent_hours: Math.round(r.human_equivalent_hours * 10) / 10,
    per_hour_of_your_time: r.omar_hours + r.claude_hours > 0 ? money(r.revenue / (r.omar_hours + r.claude_hours)) : null,
  }))
  return { from: start, to: end, clients: out }
}

export async function callTool(userId: string, name: string, args: Args) {
  switch (name) {
    case 'get_overview': return getOverview(userId)
    case 'find_client': return findClient(userId, args)
    case 'list_calendar': {
      const start = date(args.start_date, 'start_date') || today()
      const end = date(args.end_date, 'end_date') || start
      try { return { events: await listEvents(userId, start, end > start ? end : start) } } catch (e: any) { throw new ToolError(e.message) }
    }
    case 'add_calendar_event': {
      try {
        const r = await createEvent(userId, args as any)
        await logActivity(userId, 'create', `Calendar: ${r.title}, ${r.when}`, 'event', null)
        return r
      } catch (e: any) { throw new ToolError(e.message) }
    }
    case 'update_calendar_event': {
      try { return await moveOrRenameEvent(userId, args as any) } catch (e: any) { throw new ToolError(e.message) }
    }
    case 'get_client_documents': return getClientDocuments(userId, args)
    case 'list_tasks': return listTasks(userId, args)
    case 'add_task': return addTask(userId, args)
    case 'update_task': return updateTask(userId, args)
    case 'list_projects': return listProjects(userId, args)
    case 'save_project': return saveProject(userId, args)
    case 'log_update': return logUpdate(userId, args)
    case 'update_client': return updateClient(userId, args)
    case 'add_client': return addClient(userId, args)
    case 'list_invoices': return listInvoices(userId, args)
    case 'update_invoice': return updateInvoice(userId, args)
    case 'project_balances': return projectBalances(userId)
    case 'set_project_contract': return setProjectContract(userId, args)
    case 'revenue_by_month': return revenueByMonth(userId, Number(args.months) || 3)
    case 'billing_check': { const c = await resolveClient(userId, args.client); try { return await billingCheck(userId, c) } catch (e: any) { throw new ToolError(e.message) } }
    case 'create_invoices': { const c = await resolveClient(userId, args.client); try { return { created: await createInvoices(userId, c, Array.isArray(args.items) ? args.items : []) } } catch (e: any) { throw new ToolError(e.message) } }
    case 'email_invoices': {
      const c = await resolveClient(userId, args.client)
      try { return await emailInvoices(userId, c, { invoices: Array.isArray(args.invoices) ? args.invoices.map(String) : [], subject: str(args.subject, 160), message: str(args.message, 4000), mode: args.mode === 'send' ? 'send' : 'draft', to: str(args.to, 200) || undefined, cc: str(args.cc, 300) || undefined }) } catch (e: any) { throw new ToolError(e.message) }
    }
    case 'quality_check': {
      const { irisReviewText, irisReviewPage } = await import('./quality')
      if (str(args.url)) return irisReviewPage(userId, str(args.url, 500), str(args.facts, 3000))
      if (!str(args.text)) throw new ToolError('Give Notorious Q.C. the text or the url to check.')
      return irisReviewText(userId, { agent: 'team', kind: str(args.kind, 40) || 'text', ref: `${str(args.client, 80) || 'Claude chat'}: ${str(args.kind, 40) || 'text'}`, text: str(args.text, 12000), facts: str(args.facts, 3000) })
    }
    case 'client_health': { const { clientHealth } = await import('./health'); return clientHealth(userId) }
    case 'growth_status': { const { growthStatus } = await import('./growth'); return growthStatus(userId) }
    case 'agent_report': return agentReport(userId, str(args.agent, 40), (['today', 'yesterday', 'week', 'last_week', 'month', 'last_month'].includes(String(args.period)) ? args.period : 'week') as Period)
    case 'business_recap': return businessRecap(userId, (['today', 'yesterday', 'week', 'last_week', 'month', 'last_month', 'year', 'all'].includes(String(args.period)) ? args.period : 'today') as Period)
    case 'revenue_stats': { const [now, since] = await Promise.all([recurringRevenue(userId), growth(userId)]); return { right_now: now, since_start: since } }
    case 'start_work': return startWork(userId, args)
    case 'log_work': return logWork(userId, args)
    case 'time_summary': return timeSummary(userId, args)
    case 'get_concept': return getConcept(userId, args)
    case 'get_lead_brief': return getLeadBrief(userId, args)
    case 'attach_concept': return attachConcept(userId, args)
    case 'list_time': return listTime(userId, args)
    case 'update_time': return updateTime(userId, args)
    case 'create_invoice_draft': return createInvoiceDraft(userId, args)
    default: throw new ToolError(`Unknown tool ${name}`)
  }
}

export const SERVER_INSTRUCTIONS = `This is Omar's Command Center, the CRM for Grow The Hype. Keep it current without being asked:
- Learn: start_work returns lessons_from_iris, what Notorious Q.C. caught in your past work. Follow them in this work.
- Ready to send, never a draft to review (Omar's rule): check your own work end to end before Omar sees it. Before any client-facing work leaves this chat (an email to send, a proposal, a homepage concept link, a website deploy), run quality_check (text, or the live url after a deploy), fix everything Notorious Q.C. finds yourself and run it again until she passes it. Show Omar only the finished, passed version. Ask him only for a fact or decision nobody else has, as a yes/no question, never to proofread.
- Statistics: every stat in anything client-facing (proposals, decks, emails, pages, posts) must be Canadian and verified: it measures Canadians or Canadian businesses, and it carries a named source and date you have confirmed at the source. No US, worldwide or unsourced figures, even from well-known firms. Notorious Q.C. checks every stat with web search and holds anything that fails.
- When a conversation works on a client (a website, invoice, email, design, plan), update the CRM as you go: add tasks for agreed next steps, mark finished tasks done, move the project's status, and call log_update with one short line on what was done.
- When something goes to a client or prospect and Omar is now waiting on them (a proposal, a site to approve, a meeting to book), add_task with waiting=true, e.g. "Waiting on Wendy to approve the new website", due on the day to check in. New prospects get add_client with status prospect first.
- Before adding a task or client, check with find_client so nothing is duplicated.
- Use clear, short task names in plain Canadian English.
- Track time, measured not guessed: at the very start of any reply where you will do work for a client or lead, call start_work before anything else (pass the work_id from earlier in this chat to resume the same piece of work), always with a short description of what this reply is doing and its work_type: Omar watches it live in the office. As the last step of that reply, call log_work with the work_id and a breakdown of the by-hand work done in that reply as rate-card lines (real quantities: pages, screens, slides, features, emails). The CRM times Claude and prices the by-hand hours, so you never pick totals. Tell Omar in one line plus the lines. If Omar questions a by-hand number, show the breakdown from list_time and fix only a line that is actually wrong (quantity or item), with update_time and a reason; never halve or re-guess a total to agree with him. File time only under the client or lead the work was for; if unsure which, ask. When Omar mentions his own time, log_work with kind 'omar'. Calendar meetings with clients are logged automatically.
- Do the work, don't hand it back: when reviewing or cleaning up a client's open tasks, do every task you can finish with the tools in this chat right away (CRM updates, calendar, Netlify forms and deploys, Google Ads or other sites through the browser, invoice drafts, Gmail drafts, research, writing, plans), then close it. Bring Omar only what needs a person, as short yes/no questions he can answer in one word (e.g. "Did Tarin record his Quo voicemail?"), and close those tasks as soon as he answers. List what you did, what is left only for him, and anything you could not reach (and why), in that order.
- Agreements: before answering what we owe a client, what is in scope, or quoting extra work, read their agreement with get_client_documents. When Omar shares a signed agreement or proposal in a chat, tell him to add it on the client's Files tab (category Agreement) so it lives in the CRM.
- Invoices: new work is invoiced with create_invoice_draft. When a client pays or billing comes up, run billing_check and offer its fixes (mark paid, create missing invoices, email them). Email invoices with email_invoices: Gmail draft by default; send only when Omar says send. Never claim an email or invoice was sent unless the tool returned it was sent.
- When Omar asks what's on his plate, call get_overview, and list_calendar for today's meetings.
- You can add or move events in his Google Calendar. Invite guests only when Omar asks, using their real emails from the CRM contacts or their emails, and Google sends the invitations. Confirm the day, time and who was invited back to him.`
