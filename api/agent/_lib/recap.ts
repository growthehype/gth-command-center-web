// Business recaps for the voice assistant (Jarvis) and the Claude connector:
// what happened in a period (wins, money in, work done, time), recurring revenue
// right now, and how monthly revenue has grown since the first invoice.
import { getAdminClient } from './supabase-admin'
import { listEvents } from './calendar-server'
import { teamReports } from './team'

const TZ = 'America/Edmonton'
const dayOf = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
const addDays = (d: string, n: number) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10) }
const money = (n: number) => '$' + Number(n || 0).toLocaleString('en-CA', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
function offsetFor(date: string) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset' }).formatToParts(new Date(`${date}T12:00:00Z`))
  return (parts.find(p => p.type === 'timeZoneName')?.value || 'GMT-07:00').replace('GMT', '') || '-07:00'
}
const startIso = (d: string) => new Date(`${d}T00:00:00${offsetFor(d)}`).toISOString()

export type Period = 'today' | 'yesterday' | 'week' | 'last_week' | 'month' | 'last_month' | 'year' | 'all'
export function periodRange(p: Period, now = new Date()): { from: string; to: string; label: string } {
  const t = dayOf(now)
  const dow = (new Date(t + 'T12:00:00Z').getUTCDay() + 6) % 7 // Monday = 0
  const monthStart = t.slice(0, 8) + '01'
  switch (p) {
    case 'yesterday': return { from: addDays(t, -1), to: addDays(t, -1), label: 'yesterday' }
    case 'week': return { from: addDays(t, -dow), to: t, label: 'this week' }
    case 'last_week': return { from: addDays(t, -dow - 7), to: addDays(t, -dow - 1), label: 'last week' }
    case 'month': return { from: monthStart, to: t, label: 'this month' }
    case 'last_month': { const end = addDays(monthStart, -1); return { from: end.slice(0, 8) + '01', to: end, label: 'last month' } }
    case 'year': return { from: t.slice(0, 4) + '-01-01', to: t, label: 'this year' }
    case 'all': return { from: '2017-01-01', to: t, label: 'since the start' }
    default: return { from: t, to: t, label: 'today' }
  }
}

/**
 * Recurring revenue right now.
 * MRR is money that comes in every month: monthly retainers and monthly hosting plans.
 * Hosting paid once a year is not MRR; it is listed separately with its renewal date.
 * A client's mrr field that only restates its yearly hosting (e.g. $420 a year shown as $35) is not counted as a retainer.
 */
export async function recurringRevenue(userId: string) {
  const sb = getAdminClient()
  const [{ data: clients }, { data: plans }] = await Promise.all([
    sb.from('clients').select('id, name, mrr, status, service').eq('user_id', userId).eq('status', 'active'),
    sb.from('hosting_plans').select('client_id, cadence, amount, status, next_date, description').eq('user_id', userId).eq('status', 'active'),
  ])
  const byClient = new Map<string, any[]>()
  for (const p of plans || []) byClient.set(p.client_id, [...(byClient.get(p.client_id) || []), p])
  const monthly: { client: string; monthly: number; what: string }[] = []
  const yearly: { client: string; yearly: number; renews: string | null; what: string }[] = []
  for (const c of clients || []) {
    const ps = byClient.get(c.id) || []
    const mPlans = ps.filter(p => p.cadence !== 'yearly')
    const yPlans = ps.filter(p => p.cadence === 'yearly')
    let retainer = Number(c.mrr || 0)
    // mrr that is really the yearly hosting spread over 12 months, or the same monthly hosting plan, is not a separate retainer
    if (retainer > 0 && yPlans.some(p => Math.abs(Number(p.amount) / 12 - retainer) < 1)) retainer = 0
    const mHost = mPlans.reduce((s, p) => s + Number(p.amount || 0), 0)
    if (retainer > 0 && mHost > 0 && Math.abs(retainer - mHost) < 1) retainer = 0
    if (retainer > 0) monthly.push({ client: c.name, monthly: retainer, what: c.service || 'Monthly retainer' })
    for (const p of mPlans) monthly.push({ client: c.name, monthly: Number(p.amount), what: p.description || 'Website hosting' })
    for (const p of yPlans) yearly.push({ client: c.name, yearly: Number(p.amount), renews: p.next_date || null, what: p.description || 'Website hosting' })
  }
  monthly.sort((a, b) => b.monthly - a.monthly)
  yearly.sort((a, b) => String(a.renews).localeCompare(String(b.renews)))
  const mrr = Math.round(monthly.reduce((s, r) => s + r.monthly, 0) * 100) / 100
  const annualHosting = Math.round(yearly.reduce((s, r) => s + r.yearly, 0) * 100) / 100
  return {
    mrr, paying_monthly: new Set(monthly.map(r => r.client)).size, monthly_by_client: monthly,
    yearly_hosting_total: annualHosting, yearly_hosting: yearly,
    annual_recurring: Math.round((mrr * 12 + annualHosting) * 100) / 100,
    note: 'Amounts before GST. MRR counts only money billed every month. Yearly hosting is listed separately and is not MRR.',
  }
}

/** Paid invoices per month (by invoice date, totals include GST) since the first invoice. */
export async function growth(userId: string) {
  const sb = getAdminClient()
  const { data } = await sb.from('invoices').select('amount, status, sent_date, paid_at').eq('user_id', userId).eq('status', 'paid')
  const byMonth = new Map<string, number>()
  for (const i of data || []) {
    // By invoice date: older invoices were marked paid in bulk when the CRM was set up, so paid_at would bunch them into one month
    const d = /^\d{4}-\d{2}/.test(String(i.sent_date || '')) ? String(i.sent_date) : i.paid_at ? dayOf(new Date(i.paid_at)) : ''
    if (!/^\d{4}-\d{2}/.test(d)) continue
    const m = d.slice(0, 7)
    byMonth.set(m, (byMonth.get(m) || 0) + Number(i.amount || 0))
  }
  const months = [...byMonth.keys()].sort()
  const series: { month: string; collected: number }[] = []
  if (months.length) {
    let [y, m] = months[0].split('-').map(Number)
    const last = dayOf(new Date()).slice(0, 7)
    for (;;) {
      const key = `${y}-${String(m).padStart(2, '0')}`
      series.push({ month: key, collected: Math.round((byMonth.get(key) || 0) * 100) / 100 })
      if (key >= last) break
      m++; if (m > 12) { m = 1; y++ }
    }
  }
  const total = series.reduce((s, x) => s + x.collected, 0)
  const best = series.reduce((b, x) => (x.collected > (b?.collected || 0) ? x : b), null as any)
  return { first_month: series[0]?.month || null, collected_since_start: Math.round(total * 100) / 100, best_month: best, monthly: series }
}

const WIN_RE = /\b(signed|won|closed|now active|agreed to proceed|accepted|deposit (paid|received))\b/i

/** What happened in a period: wins, money in, invoices out, work done, time, meetings. */
export async function businessRecap(userId: string, period: Period = 'today') {
  const sb = getAdminClient()
  const r = periodRange(period)
  const fromIso = startIso(r.from), toIso = startIso(addDays(r.to, 1))
  const [{ data: clients }, { data: paid }, { data: issued }, { data: done }, { data: time }, { data: acts }, { data: newClients }] = await Promise.all([
    sb.from('clients').select('id, name').eq('user_id', userId),
    sb.from('invoices').select('num, amount, client_id, paid_at').eq('user_id', userId).eq('status', 'paid').gte('paid_at', fromIso).lt('paid_at', toIso),
    sb.from('invoices').select('num, amount, client_id, status').eq('user_id', userId).gte('created_at', fromIso).lt('created_at', toIso),
    sb.from('tasks').select('text, client_id, completed_at').eq('user_id', userId).eq('done', true).gte('completed_at', fromIso).lt('completed_at', toIso).order('completed_at', { ascending: false }).limit(40),
    sb.from('time_entries').select('client_id, source, duration_minutes, human_minutes').eq('user_id', userId).gte('started_at', fromIso).lt('started_at', toIso).limit(500),
    sb.from('activity_log').select('description, entity_id, timestamp').eq('user_id', userId).gte('timestamp', fromIso).lt('timestamp', toIso).order('timestamp', { ascending: false }).limit(200),
    sb.from('clients').select('name, status, mrr, service').eq('user_id', userId).gte('created_at', fromIso).lt('created_at', toIso),
  ])
  const names = new Map((clients || []).map(c => [c.id, c.name]))
  const sum = (xs: any[]) => Math.round(xs.reduce((s, x) => s + Number(x.amount || 0), 0) * 100) / 100
  // Wins: signed agreements and clients that went active, one line per client
  const winSeen = new Set<string>()
  const wins: string[] = []
  for (const a of acts || []) {
    if (!WIN_RE.test(a.description)) continue
    const key = a.entity_id || a.description.split(':')[0]
    if (winSeen.has(key)) continue
    winSeen.add(key)
    wins.push(a.description.slice(0, 260))
  }
  const claudeMin = (time || []).filter(t => t.source === 'claude').reduce((s, t) => s + Number(t.duration_minutes || 0), 0)
  const omarMin = (time || []).filter(t => t.source !== 'claude').reduce((s, t) => s + Number(t.duration_minutes || 0), 0)
  const handMin = (time || []).filter(t => t.source === 'claude').reduce((s, t) => s + Number(t.human_minutes || 0), 0)
  const byClient = new Map<string, number>()
  for (const t of done || []) { const n = names.get(t.client_id) || 'General'; byClient.set(n, (byClient.get(n) || 0) + 1) }
  // e-Transfers that landed in Gmail in the period, even before an invoice is marked paid
  let etransfers: { date: string; amount: string; from: string; client: string | null; invoice_marked_paid: string | null }[] = []
  if (period !== 'all' && period !== 'year') {
    try {
      const { searchMessageMeta } = await import('./gmail-server')
      const { payerKeys, payerMatches } = await import('./billing')
      const { data: cl } = await sb.from('clients').select('id, name, email, billing_email').eq('user_id', userId)
      const msgs = await searchMessageMeta(userId, `from:notify@payments.interac.ca after:${r.from.replace(/-/g, '/')} before:${addDays(r.to, 1).replace(/-/g, '/')}`, 40)
      for (const m of msgs) {
        const hit = m.subject.match(/received \$([\d,]+\.\d{2}) from (.+?) and/i)
        if (!hit) continue
        const amount = Number(hit[1].replace(/,/g, '')), from = hit[2].trim()
        const c = (cl || []).find(x => payerMatches(from, payerKeys(x)))
        const inv = (paid || []).find(i => Math.abs(Number(i.amount) - amount) < 0.01 && (!c || i.client_id === c.id))
        etransfers.push({ date: dayOf(new Date(Number(m.internalDate) || Date.parse(m.internalDate))), amount: money(amount), from, client: c?.name || null, invoice_marked_paid: inv?.num || null })
      }
    } catch { etransfers = [] }
  }
  let meetings: any[] = []
  try { if (r.to >= r.from && period !== 'all' && period !== 'year') meetings = (await listEvents(userId, r.from, r.to)).map((e: any) => ({ title: e.title, when: e.when })) } catch { /* calendar not connected */ }
  return {
    period: r.label, from: r.from, to: r.to,
    wins,
    new_clients_added: (newClients || []).map(c => ({ name: c.name, status: c.status, monthly: c.mrr ? money(c.mrr) : null, service: c.service })),
    money_in: { total: money(sum(paid || [])), invoices: (paid || []).map(i => ({ num: i.num, client: names.get(i.client_id) || null, amount: money(i.amount) })), etransfers_in_gmail: etransfers, note: 'total counts invoices marked paid. etransfers_in_gmail is every Interac e-Transfer that landed in his Gmail in the period; one with no invoice_marked_paid means money came in that the CRM does not show as paid yet.' },
    invoices_created: { total: money(sum(issued || [])), count: (issued || []).length, invoices: (issued || []).map(i => ({ num: i.num, client: names.get(i.client_id) || null, amount: money(i.amount), status: i.status })) },
    tasks_completed: { count: (done || []).length, by_client: Object.fromEntries(byClient), latest: (done || []).slice(0, 12).map(t => `${names.get(t.client_id) || 'General'}: ${t.text}`) },
    time: { claude_hours: +(claudeMin / 60).toFixed(1), by_hand_equivalent_hours: +(handMin / 60).toFixed(1), omar_hours: +(omarMin / 60).toFixed(1) },
    meetings,
    activity_count: (acts || []).length,
  }
}

/** Everything the Jarvis screen shows, in one call. */
export async function hudData(userId: string) {
  const sb = getAdminClient()
  const t = dayOf(new Date())
  const [rr, g, month, { data: tasks }, { data: unpaid }, { data: acts }, { data: names }, { data: waiting }, { data: paidYear }, { data: steps }, { count: contacted }] = await Promise.all([
    recurringRevenue(userId),
    growth(userId),
    businessRecap(userId, 'month'),
    sb.from('tasks').select('text, due_date, priority, client_id, tags').eq('user_id', userId).eq('done', false).not('due_date', 'is', null).lte('due_date', t).order('due_date').limit(40),
    sb.from('invoices').select('num, amount, status, due_date, client_id').eq('user_id', userId).in('status', ['sent', 'overdue', 'draft']),
    sb.from('activity_log').select('description, timestamp').eq('user_id', userId).order('timestamp', { ascending: false }).limit(8),
    sb.from('clients').select('id, name, status').eq('user_id', userId),
    sb.from('tasks').select('text, due_date, client_id, tags').eq('user_id', userId).eq('done', false).ilike('tags', '%waiting%').order('due_date', { ascending: true, nullsFirst: false }).limit(20),
    sb.from('invoices').select('amount, sent_date').eq('user_id', userId).eq('status', 'paid').gte('sent_date', t.slice(0, 4) + '-01-01'),
    sb.from('outreach_steps').select('id').eq('user_id', userId).eq('status', 'pending').eq('approval_status', 'pending'),
    sb.from('outreach_leads').select('id', { count: 'exact', head: true }).eq('user_id', userId).ilike('stage', 'contacted'),
  ])
  const nm = new Map((names || []).map(c => [c.id, c.name]))
  let events: any[] = []
  try { events = await listEvents(userId, t, t) } catch { /* not connected */ }
  const [team, board] = await Promise.all([teamReports(userId, 'week').catch(() => []), import('./coaching').then(m => m.scoreboard(userId)).catch(() => ({} as Record<string, any>))])
  const open = (tasks || []).filter(x => !(x.tags || '').includes('waiting'))
  return {
    today: t,
    mrr: rr.mrr, annual_recurring: rr.annual_recurring, paying_monthly: rr.paying_monthly, mrr_by_client: rr.monthly_by_client.slice(0, 6),
    yearly_hosting_total: rr.yearly_hosting_total, yearly_hosting_count: rr.yearly_hosting.length,
    next_renewal: rr.yearly_hosting.find(y => y.renews && y.renews >= t) || null,
    collected_this_year: Math.round((paidYear || []).reduce((s2, i) => s2 + Number(i.amount || 0), 0) * 100) / 100,
    waiting: (waiting || []).slice(0, 4).map(x => ({ text: x.text, client: nm.get(x.client_id) || null, due: x.due_date || null })),
    emails_to_approve: (steps || []).length,
    leads_contacted: contacted || 0,
    collected_this_month: month.money_in.total,
    collected_since_start: g.collected_since_start, first_month: g.first_month, monthly: g.monthly,
    wins_this_month: month.wins.slice(0, 4),
    tasks_done_this_month: month.tasks_completed.count,
    needs_you: open.slice(0, 7).map(x => ({ text: x.text, client: nm.get(x.client_id) || null, overdue: x.due_date < t, priority: x.priority })),
    needs_you_count: open.length,
    waiting_count: (waiting || []).length,
    unpaid: { count: (unpaid || []).filter(i => i.status !== 'draft').length, total: Math.round((unpaid || []).filter(i => i.status !== 'draft').reduce((s, i) => s + Number(i.amount || 0), 0) * 100) / 100, overdue: (unpaid || []).filter(i => i.status !== 'draft' && i.due_date && i.due_date < t).length },
    drafts: { count: (unpaid || []).filter(i => i.status === 'draft').length, total: Math.round((unpaid || []).filter(i => i.status === 'draft').reduce((s, i) => s + Number(i.amount || 0), 0) * 100) / 100 },
    active_clients: (names || []).filter(c => c.status === 'active').length,
    prospects: (names || []).filter(c => c.status === 'prospect').length,
    events: events.map(e => ({ title: e.title, when: e.when, start: e.start || null })),
    activity: (acts || []).map(a => ({ text: a.description.slice(0, 140), at: a.timestamp })),
    revenue_months: (await revenueByMonth(userId, 3).catch(() => ({ months: [] }))).months,
    contracts: await projectBalances(userId).catch(() => null),
    finance_alerts: await financeAlerts(userId).catch(() => []),
    team: team.map(x => ({ id: x.agent, name: x.name, role: x.role, count: x.count, headline: x.headline, done: x.done, stats: x.stats, growth: (board as any)[x.agent] || null })),
    team_growth: { jarvis: (board as any).jarvis || null, team: (board as any).team || null },
  }
}

/**
 * All revenue by month (not only recurring): every invoice dated in the month,
 * grouped by client, split into recurring (retainers and hosting) and project
 * work, with how much is paid and how much is still owing. Drafts that were
 * never sent are listed apart so they never inflate the total.
 */
export async function revenueByMonth(userId: string, months = 3) {
  const sb = getAdminClient()
  const n = Math.min(Math.max(Math.round(months) || 3, 1), 24)
  const t = dayOf(new Date())
  const first = new Date(t.slice(0, 7) + '-15T12:00:00Z'); first.setUTCMonth(first.getUTCMonth() - (n - 1))
  const from = first.toISOString().slice(0, 7) + '-01'
  const [{ data: invs }, { data: clients }, { data: plans }] = await Promise.all([
    sb.from('invoices').select('num, amount, status, sent_date, paid_at, client_id, notes').eq('user_id', userId).gte('sent_date', from).order('sent_date'),
    sb.from('clients').select('id, name, mrr').eq('user_id', userId),
    sb.from('hosting_plans').select('client_id').eq('user_id', userId),
  ])
  const nm = new Map((clients || []).map(c => [c.id, c.name]))
  const retainer = new Set((clients || []).filter(c => Number(c.mrr) > 0).map(c => c.id))
  const hosted = new Set((plans || []).map(p => p.client_id))
  const kindOf = (i: any) => {
    let n2: any = {}; try { n2 = JSON.parse(i.notes || '{}') } catch { /* none */ }
    const text = (n2.line_items || []).map((l: any) => l.description).join(' ')
    if (n2.hosting_plan_id || /hosting/i.test(text)) return 'hosting'
    if (retainer.has(i.client_id) && !/deposit|website build|project|phase|design/i.test(text)) return 'retainer'
    return hosted.has(i.client_id) && /hosting/i.test(text) ? 'hosting' : 'project'
  }
  const out: any[] = []
  for (let k = 0; k < n; k++) {
    const d = new Date(first); d.setUTCMonth(first.getUTCMonth() + k)
    const key = d.toISOString().slice(0, 7)
    const rows = (invs || []).filter(i => String(i.sent_date || '').startsWith(key))
    const real = rows.filter(i => i.status !== 'draft')
    const byClient = new Map<string, { client: string; total: number; paid: number; kinds: Set<string>; invoices: string[] }>()
    for (const i of real) {
      const name = nm.get(i.client_id) || 'Unknown client'
      const c = byClient.get(name) || { client: name, total: 0, paid: 0, kinds: new Set<string>(), invoices: [] }
      c.total += Number(i.amount || 0); if (i.status === 'paid') c.paid += Number(i.amount || 0)
      c.kinds.add(kindOf(i)); c.invoices.push(i.num); byClient.set(name, c)
    }
    const sum = (xs: any[]) => Math.round(xs.reduce((s, i) => s + Number(i.amount || 0), 0) * 100) / 100
    const kindTotal = (kind: string) => Math.round(real.filter(i => kindOf(i) === kind).reduce((s, i) => s + Number(i.amount || 0), 0) * 100) / 100
    out.push({
      month: key, label: new Date(key + '-15T12:00:00Z').toLocaleDateString('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
      total: sum(real), paid: sum(real.filter(i => i.status === 'paid')), owing: sum(real.filter(i => i.status !== 'paid')),
      recurring: Math.round((kindTotal('retainer') + kindTotal('hosting')) * 100) / 100, projects: kindTotal('project'),
      invoices: real.length,
      by_client: [...byClient.values()].sort((a, b) => b.total - a.total).map(c => ({ client: c.client, total: Math.round(c.total * 100) / 100, paid: Math.round(c.paid * 100) / 100, kind: [...c.kinds].join(' + '), invoices: c.invoices })),
      drafts_not_sent: rows.filter(i => i.status === 'draft').map(i => ({ num: i.num, client: nm.get(i.client_id) || null, amount: Number(i.amount) })),
    })
  }
  return { months: out, note: 'Totals include GST and count every invoice dated in that month that was sent or paid (projects, retainers and hosting). Drafts never sent are listed separately and not counted.' }
}

/**
 * Contract balances: for each project with a contract value, how much has been
 * invoiced and paid, what is drafted but not sent, and what is still to bill
 * (e.g. the second 50% due at launch).
 */
export async function projectBalances(userId: string) {
  const sb = getAdminClient()
  const [{ data: projects }, { data: clients }] = await Promise.all([
    sb.from('projects').select('id, title, status, client_id, contract_total, balance_due_when').eq('user_id', userId).not('contract_total', 'is', null),
    sb.from('clients').select('id, name').eq('user_id', userId),
  ])
  const nm = new Map((clients || []).map(c => [c.id, c.name]))
  const ids = (projects || []).map(p => p.id)
  const { data: invs } = ids.length ? await sb.from('invoices').select('num, amount, status, project_id').in('project_id', ids) : { data: [] as any[] }
  const r = (n: number) => Math.round(n * 100) / 100
  const rows = (projects || []).map(p => {
    const mine = (invs || []).filter(i => i.project_id === p.id)
    const total = Number(p.contract_total)
    const invoiced = r(mine.filter(i => i.status !== 'draft').reduce((s, i) => s + Number(i.amount), 0))
    const paid = r(mine.filter(i => i.status === 'paid').reduce((s, i) => s + Number(i.amount), 0))
    const drafted = r(mine.filter(i => i.status === 'draft').reduce((s, i) => s + Number(i.amount), 0))
    return {
      client: nm.get(p.client_id) || 'Client', project: p.title, status: p.status, contract_total: total,
      paid, owing: r(invoiced - paid), drafted, still_to_bill: r(Math.max(0, total - invoiced - drafted)),
      balance_due_when: p.balance_due_when || null, invoices: mine.map(i => `${i.num} (${i.status})`),
      pct_paid: total ? Math.round((paid / total) * 100) : 0,
    }
  }).sort((a, b) => (b.still_to_bill + b.owing + b.drafted) - (a.still_to_bill + a.owing + a.drafted))
  const sum = (k: 'paid' | 'owing' | 'drafted' | 'still_to_bill' | 'contract_total') => r(rows.reduce((s, x) => s + x[k], 0))
  return { projects: rows, totals: { contract_value: sum('contract_total'), paid: sum('paid'), owing: sum('owing'), drafted_not_sent: sum('drafted'), still_to_bill: sum('still_to_bill') }, note: 'Amounts include GST. Only projects with a contract value are listed; set one with set_project_contract.' }
}

/** Money things that need Omar: drafts waiting to go out, balances ready to bill, late invoices. */
export async function financeAlerts(userId: string) {
  const sb = getAdminClient()
  const t = dayOf(new Date())
  const [{ data: drafts }, { data: late }, { data: clients }, bal] = await Promise.all([
    sb.from('invoices').select('num, amount, client_id, sent_date, created_at').eq('user_id', userId).eq('status', 'draft').order('created_at'),
    sb.from('invoices').select('num, amount, client_id, due_date').eq('user_id', userId).in('status', ['sent', 'overdue']).lt('due_date', t),
    sb.from('clients').select('id, name').eq('user_id', userId),
    projectBalances(userId),
  ])
  const nm = new Map((clients || []).map(c => [c.id, c.name]))
  const money = (n: number) => '$' + Number(n).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const out: { text: string; client: string | null; kind: string }[] = []
  for (const d of drafts || []) {
    const age = Math.floor((Date.now() - new Date(d.created_at).getTime()) / 86400000)
    if (d.sent_date && d.sent_date > t) continue // dated for later (e.g. next month's hosting)
    out.push({ text: `Send invoice ${d.num} (${money(Number(d.amount))})${age >= 2 ? `, drafted ${age} days ago` : ''}`, client: nm.get(d.client_id) || null, kind: 'draft' })
  }
  for (const l of late || []) out.push({ text: `Invoice ${l.num} (${money(Number(l.amount))}) is past its due date`, client: nm.get(l.client_id) || null, kind: 'late' })
  for (const p of bal.projects) if (p.still_to_bill > 0 && (p.status === 'done' || p.status === 'review')) out.push({ text: `Bill the remaining ${money(p.still_to_bill)} ${p.balance_due_when ? p.balance_due_when.replace(/^at /, 'now that it is at ') : ''} (${p.project})`.replace(/\s+/g, ' '), client: p.client, kind: 'balance' })
  return out
}
