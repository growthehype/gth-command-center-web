// Client watch: everything worth knowing about each active client in one place,
// so Jarvis answers from real numbers and the dashboard shows who needs Omar.
// Sources: Google Analytics (GA4), Search Console, Google Ads (script feed), Meta ads,
// website uptime and Netlify, form leads, invoices, tasks, Gmail and the calendar.
// Nothing here sends anything or changes a client's accounts; it only reads.
import { getAdminClient } from './supabase-admin'
import { getAccessToken, searchMessageMeta } from './gmail-server'

const TZ = 'America/Edmonton'
const dayOf = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d)
const daysAgo = (n: number) => dayOf(new Date(Date.now() - n * 86400000))
const domainOf = (s: string) => String(s || '').toLowerCase().trim().replace(/^sc-domain:/, '').replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0]
const FREE = /^(gmail|googlemail|hotmail|outlook|live|yahoo|icloud|me|msn|shaw|telus|rogers|sympatico|bell|aol|protonmail|proton)\./i
const money = (n: number) => '$' + Number(n || 0).toLocaleString('en-CA', { maximumFractionDigits: 0 })
const pct = (now: number, prev: number) => prev > 0 ? Math.round(((now - prev) / prev) * 100) : null
const r2 = (n: number) => Math.round(n * 100) / 100
const addDaysLocal = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const short = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' })
const GENERIC = new Set(['the', 'and', 'inc', 'ltd', 'llp', 'corp', 'group', 'centre', 'center', 'services', 'solutions', 'company', 'property', 'management', 'professional', 'corporation', 'health', 'dental', 'clinic', 'edmonton', 'collective', 'integration', 'financial', 'consulting'])

export type Flag = { level: 'red' | 'amber' | 'good' | 'info'; area: string; text: string }

type ClientRow = { id: string; name: string; status: string; website: string | null; email: string | null; billing_email: string | null; contact: string | null }

// ── Google: one call helper that knows when the connection needs new permissions ──
class NeedsScope extends Error { constructor(m: string, public apiOff = false) { super(m) } }
async function g(userId: string, url: string, body?: any, retried = false): Promise<any> {
  const token = await getAccessToken(userId)
  const r = await fetch(url, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  // A token cached from before a Google reconnect lacks the new permissions: get a fresh one once
  if ((r.status === 401 || r.status === 403) && !retried) { const { dropAccessToken } = await import('./gmail-server'); dropAccessToken(userId); return g(userId, url, body, true) }
  if (r.status === 401 || r.status === 403) {
    const t = await r.text().catch(() => '')
    if (/has not been used|is disabled|SERVICE_DISABLED/i.test(t)) throw new NeedsScope(t.slice(0, 200), true)
    if (/insufficient|scope|PERMISSION_DENIED/i.test(t)) throw new NeedsScope(t.slice(0, 200))
    throw new Error(`Google ${r.status}`)
  }
  if (!r.ok) throw new Error(`Google ${r.status}: ${(await r.text().catch(() => '')).slice(0, 120)}`)
  return r.json()
}

/** Words and domains that tie Google properties, sites and email to a client. */
function identity(c: ClientRow, extraEmails: string[]) {
  const domains = new Set<string>()
  if (c.website) domains.add(domainOf(c.website))
  const emails = [c.email, c.billing_email, ...extraEmails].flatMap(e => String(e || '').split(/[,;\s]+/)).map(e => e.trim().toLowerCase()).filter(e => e.includes('@'))
  for (const e of emails) { const d = e.split('@')[1]; if (d && !FREE.test(d) && d !== 'growthehype.ca') domains.add(d) }
  const words = c.name.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 3 && !GENERIC.has(w))
  return { domains: [...domains].filter(Boolean), emails: [...new Set(emails)], key: words[0] || null }
}
const ownsDomain = (id: ReturnType<typeof identity>, d: string) => {
  const dd = domainOf(d)
  return id.domains.some(x => dd === x || dd.endsWith('.' + x)) || (!!id.key && id.key.length >= 4 && dd.split('.')[0].includes(id.key))
}

// ── Google Analytics (GA4) ──
type Ga4Prop = { id: string; name: string; account: string; domains: string[] }
async function ga4Properties(userId: string): Promise<Ga4Prop[]> {
  const sb = getAdminClient()
  const { data: row } = await sb.from('settings').select('id, value').eq('user_id', userId).eq('key', 'ga4_map').maybeSingle()
  try { const v = JSON.parse(String(row?.value || 'null')); if (v && Date.now() - new Date(v.at).getTime() < 20 * 3600000) return v.props } catch { /* rebuild */ }
  const sum = await g(userId, 'https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200')
  const props: Ga4Prop[] = []
  for (const a of sum.accountSummaries || []) for (const p of a.propertySummaries || []) {
    const id = String(p.property).split('/')[1]
    const streams = await g(userId, `https://analyticsadmin.googleapis.com/v1beta/properties/${id}/dataStreams`).catch(() => ({}))
    props.push({ id, name: p.displayName, account: a.displayName, domains: (streams.dataStreams || []).map((s: any) => domainOf(s.webStreamData?.defaultUri || '')).filter(Boolean) })
  }
  const value = JSON.stringify({ at: new Date().toISOString(), props })
  if (row) await sb.from('settings').update({ value }).eq('id', row.id)
  else await sb.from('settings').insert({ user_id: userId, key: 'ga4_map', value })
  return props
}
async function ga4Report(userId: string, p: Ga4Prop) {
  const url = `https://analyticsdata.googleapis.com/v1beta/properties/${p.id}:runReport`
  const [tot, ch] = await Promise.all([
    g(userId, url, { dateRanges: [{ startDate: '28daysAgo', endDate: 'yesterday', name: 'now' }, { startDate: '56daysAgo', endDate: '29daysAgo', name: 'prev' }], metrics: [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'keyEvents' }] }),
    g(userId, url, { dateRanges: [{ startDate: '28daysAgo', endDate: 'yesterday' }], dimensions: [{ name: 'sessionDefaultChannelGroup' }], metrics: [{ name: 'sessions' }], orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: 3 }),
  ])
  const get = (name: string) => { const row = (tot.rows || []).find((r: any) => r.dimensionValues?.some((d: any) => d.value === name)); return (row?.metricValues || []).map((m: any) => Number(m.value) || 0) }
  const [s, u, k] = get('now').length ? get('now') : [0, 0, 0]
  const [ps, , pk] = get('prev').length ? get('prev') : [0, 0, 0]
  return { property: p.domains[0] && !p.name.toLowerCase().includes(p.domains[0]) ? `${p.name} (${p.domains[0]})` : p.name, sessions: s, users: u, key_events: k, sessions_prev: ps, key_events_prev: pk, sessions_change_pct: pct(s, ps), top_channels: (ch.rows || []).map((r: any) => `${r.dimensionValues[0].value} ${r.metricValues[0].value}`) }
}

// ── Search Console ──
async function gscSites(userId: string): Promise<string[]> {
  const r = await g(userId, 'https://www.googleapis.com/webmasters/v3/sites')
  return (r.siteEntry || []).filter((s: any) => s.permissionLevel !== 'siteUnverifiedUser').map((s: any) => s.siteUrl)
}
async function gscReport(userId: string, site: string) {
  const url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`
  const end = daysAgo(3), start = daysAgo(30), pend = daysAgo(31), pstart = daysAgo(58)
  const [now, prev, q] = await Promise.all([
    g(userId, url, { startDate: start, endDate: end }),
    g(userId, url, { startDate: pstart, endDate: pend }),
    g(userId, url, { startDate: start, endDate: end, dimensions: ['query'], rowLimit: 3 }),
  ])
  const a = now.rows?.[0] || {}, b = prev.rows?.[0] || {}
  return { site: domainOf(site), clicks: a.clicks || 0, impressions: a.impressions || 0, position: a.position ? r2(a.position) : null, clicks_prev: b.clicks || 0, clicks_change_pct: pct(a.clicks || 0, b.clicks || 0), top_queries: (q.rows || []).map((r: any) => `${r.keys[0]} (${r.clicks} clicks)`) }
}

/** Everything for one client. Google parts are skipped (with a note) when not connected. */
export async function buildWatch(userId: string, c: ClientRow, shared: Shared) {
  const sb = getAdminClient()
  const today = dayOf(new Date())
  const flags: Flag[] = []
  const notes: string[] = []
  const { data: people } = await sb.from('contacts').select('name, email').eq('client_id', c.id)
  const id = identity(c, (people || []).map(p => p.email || ''))
  const data: any = { client: c.name, domains: id.domains, checked: new Date().toISOString() }

  // Website: uptime and Netlify
  const sites = shared.siteState
  const mine = Object.entries(sites).filter(([d]) => ownsDomain(id, d))
  if (mine.length) {
    data.websites = mine.map(([d, s]) => ({ domain: d, up: (s.fails || 0) < 2, down_since: s.since || null }))
    for (const w of data.websites) if (!w.up) flags.push({ level: 'red', area: 'Website', text: `${w.domain} is down${w.down_since ? ` since ${short(w.down_since)}` : ''}` })
  }
  const nl = shared.netlify.filter(s => ownsDomain(id, s.domain) || s.client === c.name)
  if (nl.length) {
    data.netlify = nl.map(s => ({ site: s.name, domain: s.domain, last_deploy: s.last_deploy?.at || null, deploy_state: s.last_deploy?.state || null }))
    for (const s of nl) if (s.last_deploy?.state === 'error') flags.push({ level: 'amber', area: 'Website', text: `Last deploy of ${s.domain || s.name} failed` })
  }

  // Google Analytics
  if (shared.ga4 === 'scope') notes.push('Google Analytics needs the Google reconnect')
  else if (shared.ga4 === 'api_off') notes.push('Google Analytics API is not turned on in Google Cloud yet')
  else if (Array.isArray(shared.ga4)) {
    const props = shared.ga4.filter(p => p.domains.some(d => ownsDomain(id, d)) || (!!id.key && (p.account + ' ' + p.name).toLowerCase().includes(id.key)))
    if (props.length) {
      const reps = (await Promise.all(props.slice(0, 3).map(p => ga4Report(userId, p).catch(() => null)))).filter(Boolean) as any[]
      if (reps.length) {
        data.analytics = reps
        const s = reps.reduce((t, r) => t + r.sessions, 0), ps = reps.reduce((t, r) => t + r.sessions_prev, 0)
        const ch = pct(s, ps)
        if (ps >= 100 && ch != null && ch <= -30) flags.push({ level: 'amber', area: 'Traffic', text: `Website visits down ${-ch}% (${s} vs ${ps}, last 28 days)` })
        if (ps >= 50 && ch != null && ch >= 30) flags.push({ level: 'good', area: 'Traffic', text: `Website visits up ${ch}% (${s} vs ${ps})` })
      }
    } else notes.push('No Google Analytics property found for this client')
  }

  // Search Console
  if (shared.gsc === 'scope') notes.push('Search Console needs the Google reconnect')
  else if (shared.gsc === 'api_off') notes.push('Search Console API is not turned on in Google Cloud yet')
  else if (Array.isArray(shared.gsc)) {
    const ss = shared.gsc.filter(u => ownsDomain(id, u))
    const uniq = [...new Map(ss.map(u => [domainOf(u), u])).values()]
    if (uniq.length) {
      const reps = (await Promise.all(uniq.slice(0, 3).map(u => gscReport(userId, u).catch(() => null)))).filter(Boolean) as any[]
      if (reps.length) {
        data.search = reps
        const cl = reps.reduce((t, r) => t + r.clicks, 0), pc = reps.reduce((t, r) => t + r.clicks_prev, 0)
        const ch = pct(cl, pc)
        if (pc >= 40 && ch != null && ch <= -30) flags.push({ level: 'amber', area: 'Search', text: `Google search clicks down ${-ch}% (${cl} vs ${pc})` })
        if (pc >= 20 && ch != null && ch >= 30) flags.push({ level: 'good', area: 'Search', text: `Google search clicks up ${ch}% (${cl} vs ${pc})` })
      }
    } else notes.push('Not in Search Console under Omar')
  }

  // Google Ads (from the script feed)
  const { data: accts } = await sb.from('ads_accounts').select('account_cid, account_name, last_sync').eq('user_id', userId).eq('client_id', c.id)
  if (accts?.length) {
    const { data: rows } = await sb.from('ads_daily').select('day, cost, clicks, conversions, phone_calls').in('account_cid', accts.map(a => a.account_cid)).gte('day', daysAgo(13))
    const sum = (from: string, to: string) => { const t = { cost: 0, clicks: 0, leads: 0 }; for (const r of rows || []) if (r.day >= from && r.day <= to) { t.cost += Number(r.cost); t.clicks += Number(r.clicks); t.leads += Number(r.conversions) + Number(r.phone_calls || 0) } return { spend: r2(t.cost), clicks: t.clicks, leads: r2(t.leads), cost_per_lead: t.leads ? r2(t.cost / t.leads) : null } }
    const wk = sum(daysAgo(6), today), prev = sum(daysAgo(13), daysAgo(7))
    data.google_ads = { last_7_days: wk, week_before: prev, synced: accts[0].last_sync }
    if (wk.spend >= 50 && !wk.leads) flags.push({ level: 'red', area: 'Google Ads', text: `${money(wk.spend)} spent in Google Ads this week with no leads` })
    else if (wk.leads && prev.leads && wk.cost_per_lead && prev.cost_per_lead && wk.cost_per_lead > prev.cost_per_lead * 1.5) flags.push({ level: 'amber', area: 'Google Ads', text: `Google Ads cost per lead up to ${money(wk.cost_per_lead)} from ${money(prev.cost_per_lead)}` })
  }

  // Meta ads
  const { data: macc } = await sb.from('meta_accounts').select('account_id').eq('user_id', userId).eq('client_id', c.id)
  if (macc?.length) {
    const { data: rows } = await sb.from('meta_daily').select('day, spend, leads, messages, purchases, link_clicks').in('account_id', macc.map(a => a.account_id)).gte('day', daysAgo(13))
    const sum = (from: string, to: string) => { const t = { spend: 0, results: 0, link_clicks: 0 }; for (const r of rows || []) if (r.day >= from && r.day <= to) { t.spend += Number(r.spend); t.results += Number(r.leads) + Number(r.messages) + Number(r.purchases); t.link_clicks += Number(r.link_clicks) } return { spend: r2(t.spend), results: t.results, link_clicks: t.link_clicks, cost_per_result: t.results ? r2(t.spend / t.results) : null } }
    const wk = sum(daysAgo(6), today)
    data.meta_ads = { last_7_days: wk, week_before: sum(daysAgo(13), daysAgo(7)) }
    if (wk.spend >= 50 && !wk.results && !wk.link_clicks) flags.push({ level: 'red', area: 'Meta ads', text: `${money(wk.spend)} spent on Meta this week with nothing back` })
  }

  // Website leads (form notices the pulse saw)
  const leadSites = (shared.leads || []).filter(l => l.client_id === c.id || (l.site && (ownsDomain(id, l.site) || (!!id.key && l.site.toLowerCase().includes(id.key)))))
  const l30 = leadSites.filter(l => l.at >= new Date(Date.now() - 30 * 86400000).toISOString()).length
  const lprev = leadSites.filter(l => l.at < new Date(Date.now() - 30 * 86400000).toISOString()).length
  if (leadSites.length) data.form_leads = { last_30_days: l30, the_30_before: lprev, latest: leadSites[0]?.at ? short(leadSites[0].at) : null }

  // Money
  const { data: invs } = await sb.from('invoices').select('num, amount, status, due_date, sent_date, paid_at').eq('user_id', userId).eq('client_id', c.id)
  const unpaid = (invs || []).filter(i => ['sent', 'overdue'].includes(i.status))
  const late = unpaid.filter(i => i.due_date && i.due_date < today)
  const lastPaid = (invs || []).filter(i => i.paid_at).sort((a, b) => String(b.paid_at).localeCompare(String(a.paid_at)))[0]
  data.money = { unpaid: unpaid.map(i => `${i.num} ${money(i.amount)}${i.due_date ? ` due ${i.due_date}` : ''}`), drafts: (invs || []).filter(i => i.status === 'draft').map(i => `${i.num} ${money(i.amount)}`), last_paid: lastPaid ? `${lastPaid.num} on ${dayOf(new Date(lastPaid.paid_at!))}` : null }
  for (const i of late) flags.push({ level: 'red', area: 'Money', text: `${i.num} (${money(i.amount)}) was due ${i.due_date}` })

  // Work
  const { data: tasks } = await sb.from('tasks').select('text, due_date, tags').eq('user_id', userId).eq('client_id', c.id).eq('done', false)
  const waiting = (tasks || []).filter(t => (t.tags || '').includes('waiting'))
  const ours = (tasks || []).filter(t => !(t.tags || '').includes('waiting'))
  const oursLate = ours.filter(t => t.due_date && t.due_date < today)
  const waitLate = waiting.filter(t => t.due_date && t.due_date < today)
  data.work = { open: ours.length, ours_late: oursLate.map(t => t.text).slice(0, 5), waiting_on_them: waiting.map(t => `${t.text}${t.due_date ? ` (check ${t.due_date})` : ''}`).slice(0, 5), next_due: ours.filter(t => t.due_date && t.due_date >= today).sort((a, b) => a.due_date!.localeCompare(b.due_date!))[0]?.text || null }
  if (oursLate.length) flags.push({ level: 'amber', area: 'Work', text: `${oursLate.length} of our task${oursLate.length === 1 ? '' : 's'} past due (${oursLate[0].text})` })
  for (const t of waitLate.slice(0, 2)) flags.push({ level: 'amber', area: 'Waiting', text: `${t.text.replace(/^Waiting on /i, 'Still waiting on ')} (check-in was ${t.due_date})` })

  // Email: who wrote last, and anything of theirs unanswered
  const who = [...id.emails, ...id.domains.map(d => `@${d}`)].slice(0, 8)
  if (who.length) {
    const fromQ = `from:(${who.join(' OR ')}) -from:me newer_than:120d -category:promotions`
    const toQ = `in:sent to:(${who.join(' OR ')}) newer_than:120d`
    const [theirs, mineS] = await Promise.all([searchMessageMeta(userId, fromQ, 3).catch(() => []), searchMessageMeta(userId, toQ, 1).catch(() => [])])
    const human = theirs.filter(m => !/^(automatic reply|out of office|undeliverable|accepted:|declined:|invitation:|updated invitation)/i.test(m.subject) && !/no-?reply|notification|mailer-daemon/i.test(m.from))
    const last = human.sort((a, b) => b.internalDate.localeCompare(a.internalDate))[0]
    const sent = mineS[0]
    data.email = { their_last: last ? { when: short(last.internalDate), from: last.from.replace(/<.*>/, '').trim(), subject: last.subject } : null, omar_last: sent ? { when: short(sent.internalDate), subject: sent.subject } : null }
    if (last && (!sent || last.internalDate > sent.internalDate)) {
      const age = Math.floor((Date.now() - new Date(last.internalDate).getTime()) / 86400000)
      // Did Omar answer inside that thread (a reply to someone else on the thread counts)?
      const { getThreadMeta } = await import('./gmail-server')
      const t = await getThreadMeta(userId, last.threadId).catch(() => null)
      const answered = (t || []).some(m => m.labelIds.includes('SENT') && !m.labelIds.includes('DRAFT') && m.internalDate > last.internalDate)
      // Only a message that asks for something needs an answer ("Approved!" or "I'll do it tomorrow" doesn't)
      const own = String(last.snippet || '').replace(/&#39;/g, "'").split(/\bFrom:|\bOn \w{3}, |\bSent:|-----/)[0]
      const asks = /\?|could you|can you|would you|please|let me know|thoughts|when (can|will|is)|any update/i.test(own)
      if (!answered && !asks) data.email.closing_note = true
      if (!answered && asks && age >= 1) flags.push({ level: age >= 2 ? 'red' : 'amber', area: 'Email', text: `${data.email.their_last.from} emailed ${data.email.their_last.when} ("${last.subject.slice(0, 60)}") and hasn't had a reply` })
      data.email.unanswered = !answered && asks
    }
  }

  // Calendar: next meeting with them
  const next = shared.events.find(e => (!!id.key && e.title.toLowerCase().includes(id.key)) || e.attendees?.some((a: string) => id.domains.includes(a.split('@')[1] || '') || id.emails.includes(a)))
  if (next) {
    const nd = next.date || ''
    const rel = nd === today ? 'today' : nd === addDaysLocal(today, 1) ? 'tomorrow' : ''
    data.next_meeting = { title: next.title, when: rel ? `${rel} (${next.when})` : next.when }
  }

  if (notes.length) data.not_connected = notes
  const order = { red: 0, amber: 1, good: 3, info: 4 } as const
  flags.sort((a, b) => order[a.level] - order[b.level])
  const level = flags.some(f => f.level === 'red') ? 'red' : flags.some(f => f.level === 'amber') ? 'amber' : 'ok'
  const score = Math.max(0, 100 - flags.filter(f => f.level === 'red').length * 25 - flags.filter(f => f.level === 'amber').length * 10)
  return { level, score, flags, data }
}

type Shared = { siteState: Record<string, { fails: number; since?: string }>; netlify: any[]; ga4: Ga4Prop[] | 'scope' | 'api_off' | null; gsc: string[] | 'scope' | 'api_off' | null; events: any[]; leads: { site: string; client_id: string | null; at: string }[] }

// The account-wide lookups (Netlify, Analytics properties, Search Console sites, calendar, leads)
// are the same for every client: keep them for ten minutes so a second question is quick
const sharedMemo = new Map<string, { at: number; v: Promise<Shared> }>()
function sharedCached(userId: string): Promise<Shared> {
  const m = sharedMemo.get(userId)
  if (m && Date.now() - m.at < 10 * 60000) return m.v
  const v = sharedData(userId)
  sharedMemo.set(userId, { at: Date.now(), v })
  v.catch(() => sharedMemo.delete(userId))
  return v
}

async function sharedData(userId: string): Promise<Shared> {
  const sb = getAdminClient()
  const [mon, nl, ga4, gsc, events, leads] = await Promise.all([
    sb.from('settings').select('value').eq('user_id', userId).eq('key', 'site_monitor').maybeSingle().then(r => { try { return JSON.parse(String(r.data?.value || '{}')) } catch { return {} } }),
    import('./sites').then(m => m.listSites(userId)).then(r => r.sites).catch(() => []),
    ga4Properties(userId).catch(e => (e instanceof NeedsScope ? (e.apiOff ? 'api_off' as const : 'scope' as const) : null)),
    gscSites(userId).catch(e => (e instanceof NeedsScope ? (e.apiOff ? 'api_off' as const : 'scope' as const) : null)),
    import('./calendar-server').then(m => m.listEvents(userId, dayOf(new Date()), daysAgo(-45))).catch(() => []),
    sb.from('jarvis_events').select('client_id, data, created_at').eq('user_id', userId).eq('kind', 'lead').gte('created_at', new Date(Date.now() - 60 * 86400000).toISOString()).order('created_at', { ascending: false }).limit(500)
      .then(r => (r.data || []).map((e: any) => ({ site: String(e.data?.site || ''), client_id: e.client_id || null, at: e.created_at }))),
  ])
  return { siteState: mon, netlify: nl, ga4, gsc, events: (events as any[]).filter(e => e.start || e.date), leads }
}

async function clientRows(userId: string, filter?: string) {
  const { data } = await getAdminClient().from('clients').select('id, name, status, website, email, billing_email, contact').eq('user_id', userId).eq('status', 'active')
  const rows = (data || []) as ClientRow[]
  if (!filter) return rows
  const k = filter.toLowerCase().replace(/[^a-z0-9]/g, '')
  return rows.filter(c => c.name.toLowerCase().replace(/[^a-z0-9]/g, '').includes(k) || k.includes(c.name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6)))
}

/** Rebuild the watch for every active client (pulse, every two hours). */
export async function refreshWatch(userId: string): Promise<number> {
  const sb = getAdminClient()
  const [clients, shared] = await Promise.all([clientRows(userId), sharedData(userId)])
  let n = 0
  for (let i = 0; i < clients.length; i += 4) {
    const part = await Promise.all(clients.slice(i, i + 4).map(c => buildWatch(userId, c, shared).then(w => ({ c, w })).catch(() => null)))
    const rows = part.filter(Boolean).map(x => ({ user_id: userId, client_id: x!.c.id, level: x!.w.level, score: x!.w.score, flags: x!.w.flags, data: x!.w.data, updated_at: new Date().toISOString() }))
    if (rows.length) { await sb.from('client_watch').upsert(rows, { onConflict: 'user_id,client_id' }); n += rows.length }
  }
  // Clients that went inactive drop off the watch
  const ids = clients.map(c => c.id)
  if (ids.length) await sb.from('client_watch').delete().eq('user_id', userId).not('client_id', 'in', `(${ids.join(',')})`)
  const st = { ga4: shared.ga4 === 'scope' ? 'needs_reconnect' : shared.ga4 === 'api_off' ? 'api_off' : Array.isArray(shared.ga4) ? `${shared.ga4.length} properties` : 'error', search_console: shared.gsc === 'scope' ? 'needs_reconnect' : shared.gsc === 'api_off' ? 'api_off' : Array.isArray(shared.gsc) ? `${shared.gsc.length} sites` : 'error', at: new Date().toISOString() }
  const { data: row } = await sb.from('settings').select('id').eq('user_id', userId).eq('key', 'watch_sources').maybeSingle()
  if (row) await sb.from('settings').update({ value: JSON.stringify(st) }).eq('id', row.id)
  else await sb.from('settings').insert({ user_id: userId, key: 'watch_sources', value: JSON.stringify(st) })
  return n
}

/** One client, fresh, for Jarvis. Also saves it so the dashboard matches. */
export async function clientSnapshot(userId: string, name: string, fresh = false) {
  const rows = await clientRows(userId, name)
  if (!rows.length) {
    const { data } = await getAdminClient().from('clients').select('name, status').eq('user_id', userId).ilike('name', `%${name.slice(0, 20)}%`).limit(1)
    if (data?.[0]) throw new Error(`${data[0].name} is ${data[0].status}, not an active client, so it isn't on the watch. Use find_client for its details.`)
    throw new Error(`No active client matches "${name}".`)
  }
  const c = rows[0]
  // A check from the last 15 minutes answers straight away; "check now" always runs live
  if (!fresh) {
    const { data: saved } = await getAdminClient().from('client_watch').select('level, score, flags, data, updated_at').eq('user_id', userId).eq('client_id', c.id).maybeSingle()
    if (saved && Date.now() - new Date(saved.updated_at).getTime() < 15 * 60000) return { level: saved.level, score: saved.score, flags: saved.flags, data: saved.data, checked: saved.updated_at, note: 'From a check in the last 15 minutes. Flags: red needs Omar today, amber soon, good is good news. not_connected lists sources Jarvis could not read.' }
  }
  const shared = await sharedCached(userId)
  const w = await buildWatch(userId, c, shared)
  await getAdminClient().from('client_watch').upsert({ user_id: userId, client_id: c.id, level: w.level, score: w.score, flags: w.flags, data: w.data, updated_at: new Date().toISOString() }, { onConflict: 'user_id,client_id' })
  return { ...w, note: 'Live just now. Flags: red needs Omar today, amber soon, good is good news. not_connected lists sources Jarvis could not read for this client.' }
}

/** The saved watch for every active client, most urgent first (dashboard and "who needs me"). */
export async function watchList(userId: string) {
  const sb = getAdminClient()
  const [{ data }, { data: src }] = await Promise.all([
    sb.from('client_watch').select('client_id, level, score, flags, data, updated_at, clients(name)').eq('user_id', userId),
    sb.from('settings').select('value').eq('user_id', userId).eq('key', 'watch_sources').maybeSingle(),
  ])
  const rank = { red: 0, amber: 1, ok: 2 } as Record<string, number>
  const rows = (data || []).map((r: any) => ({ client_id: r.client_id, client: r.clients?.name || r.data?.client, level: r.level, score: r.score, flags: r.flags, data: r.data, updated_at: r.updated_at }))
    .sort((a, b) => (rank[a.level] ?? 3) - (rank[b.level] ?? 3) || (a.score ?? 100) - (b.score ?? 100))
  let sources: any = null
  try { sources = JSON.parse(String(src?.value || 'null')) } catch { sources = null }
  return { clients: rows, needs_you: rows.filter(r => r.level !== 'ok').length, sources }
}
