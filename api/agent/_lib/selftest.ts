// Jarvis checks himself every morning. Each check runs the real code on real data
// the way Omar would use it, so a broken piece shows up here first instead of in
// front of a client: email formatting, finding people, reading money aloud,
// Notorious Q.C. actually holding a bad email, the drafts sitting in Gmail, follow-ups
// waiting for approval, billing contacts, the calendar and the ads feed.
import { getAdminClient } from './supabase-admin'
import { guardEmail, visibleText } from './guard'
import { renderHtml, getAccessToken, listDraftsMeta, getDraftFull } from './gmail-server'
import { findContact, parseAddresses } from './mail-smart'
import { speakable } from './speech'
import { irisReviewText } from './quality'
import { listEvents } from './calendar-server'

export type Check = { name: string; ok: boolean; detail: string; area: string }

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton' }).format(new Date())

async function run(name: string, area: string, f: () => Promise<string | true>): Promise<Check> {
  try {
    const r = await f()
    return { name, area, ok: r === true, detail: r === true ? 'ok' : r }
  } catch (e: any) {
    return { name, area, ok: false, detail: String(e?.message || e).slice(0, 240) }
  }
}

export async function runSelfTest(userId: string, opts: { iris?: boolean } = {}) {
  const sb = getAdminClient()
  const checks = await Promise.all([
    // ── Code that every email passes through ──
    run('Email formatting', 'email', async () => {
      const html = renderHtml({ to: 'a@b.ca', subject: 'Test', body: 'Hey Sam, line one.\n\nLine two with T&C and a link https://growthehype.ca.' }, '<br><br><div class="gmail_signature">Omar</div>')
      const seen = visibleText(html)
      if (/<br|&lt;|&amp;/.test(seen)) return `Line breaks or symbols would show as code: ${seen.slice(0, 120)}`
      return guardEmail({ to: 'a@b.ca', subject: 'Test', html }).length ? 'A clean email was flagged by the guard.' : true
    }),
    run('Email guard catches mistakes', 'email', async () => {
      const bad = guardEmail({ to: 'feizal@araaminc.com, sy', subject: 'x', html: '<html><body>Hey [First Name], see you Wednesday the 10th of December.&lt;br&gt;</body></html>', now: new Date('2026-12-05T18:00:00Z') })
      const blocks = bad.filter(i => i.level === 'block').length
      return blocks >= 4 ? true : `Only caught ${blocks} of 4 planted problems.`
    }),
    run('Reading recipients', 'email', async () => {
      const p = parseAddresses('"Sylvie David" <Sylvied@araaminc.com>, feizal@araaminc.com')
      return p.length === 2 && p[0].name === 'Sylvie David' ? true : `Parsed ${JSON.stringify(p)}`
    }),
    run('Saying amounts out loud', 'voice', async () => {
      const s = speakable('Invoice HB01 is $1,250.50 and it is -2 degrees, up 12%')
      const want = ['one thousand two hundred fifty dollars and fifty cents', 'minus two', 'twelve percent']
      const miss = want.filter(w => !s.includes(w))
      return miss.length ? `Said "${s}"` : true
    }),

    // ── Live: Gmail, people, drafts, follow-ups ──
    run('Gmail connection', 'email', async () => { await getAccessToken(userId); return true }),
    run('Finding the right person', 'email', async () => {
      const { data } = await sb.from('clients').select('name, contact, email').eq('user_id', userId).eq('status', 'active').not('email', 'is', null).not('contact', 'is', null).order('last_activity', { ascending: false, nullsFirst: false }).limit(3)
      const misses: string[] = []
      for (const c of data || []) {
        const first = String(c.contact || '').split(/\s+/)[0]
        if (!first || first.length < 3 || !c.email?.includes('@')) continue
        const r = await findContact(userId, { name: first, client: c.name })
        const hit = r.best?.email.toLowerCase() === c.email.toLowerCase() || r.candidates.some(x => x.email.toLowerCase() === c.email.toLowerCase())
        if (!hit) misses.push(`${first} at ${c.name}`)
      }
      return misses.length ? `Couldn't find: ${misses.join(', ')}` : true
    }),
    run('Drafts in Gmail look right', 'email', async () => {
      const list = await listDraftsMeta(userId, 'newer_than:14d', 25)
      const bad: string[] = []
      for (const d of list) {
        if (!d.to) continue // still being written by Omar
        const full = await getDraftFull(userId, d.draftId, false)
        if (!full) continue
        const issues = guardEmail({ to: full.to, cc: full.cc, subject: full.subject || '(no subject)', html: full.html || full.text.replace(/\n/g, '<br>') }).filter(i => i.level === 'block')
        if (issues.length) bad.push(`"${full.subject}": ${issues.map(i => i.what).join(' ')}`)
      }
      return bad.length ? bad.join(' | ').slice(0, 600) : true
    }),
    run('Follow-ups waiting for OK', 'email', async () => {
      const { data } = await sb.from('pending_messages').select('subject, to_email, cc, body').eq('user_id', userId).eq('status', 'pending').limit(20)
      const bad: string[] = []
      for (const m of data || []) {
        const issues = guardEmail({ to: m.to_email || '', cc: m.cc || '', subject: m.subject || '', body: m.body, html: renderHtml({ to: m.to_email || '', subject: m.subject || '', body: m.body || '' }, '') }).filter(i => i.level === 'block')
        if (issues.length) bad.push(`"${m.subject}": ${issues.map(i => i.what).join(' ')}`)
      }
      return bad.length ? bad.join(' | ').slice(0, 600) : true
    }),

    // ── Money and clients ──
    run('Billing contacts', 'billing', async () => {
      const { data } = await sb.from('hosting_plans').select('send_to, clients(name, email, billing_email)').eq('user_id', userId).eq('status', 'active')
      const missing = (data || []).filter((p: any) => !p.send_to && !p.clients?.billing_email && !p.clients?.email).map((p: any) => p.clients?.name || 'a plan')
      return missing.length ? `No address to send invoices to for: ${missing.join(', ')}` : true
    }),
    run('Calendar connection', 'calendar', async () => { const d = today(); await listEvents(userId, d, d); return true }),
    run('Google Ads feed', 'ads', async () => {
      const { data } = await sb.from('ads_accounts').select('account_name, account_cid, last_sync').eq('user_id', userId)
      const stale = (data || []).filter(a => a.last_sync && Date.now() - new Date(a.last_sync).getTime() > 30 * 3600000).map(a => `${a.account_name || a.account_cid} (last ${String(a.last_sync).slice(0, 10)})`)
      return stale.length ? `Stopped updating: ${stale.join(', ')}` : true
    }),
    run('Client websites up', 'sites', async () => {
      const { checkSites } = await import('./sites')
      const r = await checkSites(userId)
      return r.down.length ? `Down: ${r.down.map(p => `${p.client || p.domain} (${p.issue})`).join(', ')}` : true
    }),
    run('Netlify connection', 'sites', async () => {
      const { netlifyToken, listSites } = await import('./sites')
      if (!(await netlifyToken())) return true // not connected yet is not a failure
      const r = await listSites(userId)
      const failed = r.sites.filter(s => s.last_deploy?.state === 'error')
      return failed.length ? `Failed deploys: ${failed.map(s => s.client || s.domain).join(', ')}` : true
    }),
    run('Meta ads feed', 'ads', async () => {
      const { metaToken } = await import('./meta')
      if (!(await metaToken())) return true
      const { data } = await sb.from('meta_accounts').select('account_name, last_sync').eq('user_id', userId)
      const stale = (data || []).filter(a => !a.last_sync || Date.now() - new Date(a.last_sync).getTime() > 6 * 3600000).map(a => a.account_name)
      return stale.length ? `Not syncing: ${stale.join(', ')}` : true
    }),
    run('NFL and UFC feeds', 'life', async () => {
      const { nflBoard, ufcCard } = await import('./gameday')
      const [n, u] = await Promise.all([nflBoard(userId), ufcCard(userId)])
      return n.games.length && u.event ? true : `NFL games: ${n.games.length}, UFC card: ${u.event ? 'yes' : 'none found'}`
    }),
    run('Yahoo Fantasy', 'life', async () => {
      const f = await import('./fantasy')
      if (!(await f.yahooStatus()).connected) return true // not connected yet is not a failure
      await f.lineupCheck()
      return true
    }),
    run('Planning the day', 'tasks', async () => {
      const { planDay } = await import('./planday')
      const r = await planDay(userId)
      return Array.isArray(r.plan) && Array.isArray(r.free_time) ? true : 'plan_day returned nothing usable'
    }),
    run('Ads insights', 'ads', async () => {
      const { adsInsights } = await import('./ads')
      const r: any = await adsInsights(userId)
      return r.accounts ? true : String(r.error || 'no result')
    }),
    ...(opts.iris !== false ? [run('Notorious Q.C. holds a wrong email', 'quality', async () => {
      const r = await irisReviewText(userId, { agent: 'selftest', kind: 'client_email', ref: 'Self-check (planted mistake)', to: 'feizal@araaminc.com', subject: 'Your invoice', text: 'Hey Sylvie, your invoice HB02 for $4,500 is attached. Thanks for the payment of $3,000 last week.', facts: 'Email is to Feizal (not Sylvie). Invoice HB02 is $2,520.00 including GST. No payment has been received.' })
      // Her test catches are not lessons for anyone
      if (r.review_id) await sb.from('qa_lessons').delete().eq('source_review', r.review_id)
      return r.passed ? 'Notorious Q.C. passed an email with the wrong name and wrong amount.' : true
    })] : []),
  ])

  const failed = checks.filter(c => !c.ok)
  const result = { at: new Date().toISOString(), passed: !failed.length, failed: failed.map(c => `${c.name}: ${c.detail}`), checks }
  const value = JSON.stringify(result)
  const { data: row } = await sb.from('settings').select('id').eq('user_id', userId).eq('key', 'jarvis_selftest').maybeSingle()
  if (row) await sb.from('settings').update({ value }).eq('id', row.id)
  else await sb.from('settings').insert({ user_id: userId, key: 'jarvis_selftest', value })
  return result
}

export async function lastSelfTest(userId: string) {
  const { data } = await getAdminClient().from('settings').select('value').eq('user_id', userId).eq('key', 'jarvis_selftest').maybeSingle()
  try { return JSON.parse(String(data?.value || 'null')) } catch { return null }
}

/** Run the email guard over recently sent mail to make sure it wouldn't have stopped good emails. Read only. */
export async function probeSent(userId: string, days = 45, max = 60) {
  const { searchMessageMeta, getMessageContent } = await import('./gmail-server')
  const metas = await searchMessageMeta(userId, `in:sent newer_than:${days}d`, max)
  const flagged: { subject: string; to: string; issues: string[] }[] = []
  for (const m of metas) {
    const c = await getMessageContent(userId, m.id).catch(() => null)
    if (!c) continue
    const issues = guardEmail({ to: m.to, cc: m.cc, subject: m.subject, html: c.bodyHtml || (c.bodyText || '').replace(/\n/g, '<br>') }).filter(i => i.level === 'block')
    if (issues.length) flagged.push({ subject: m.subject, to: m.to.slice(0, 120), issues: issues.map(i => i.what) })
  }
  return { checked: metas.length, flagged }
}
