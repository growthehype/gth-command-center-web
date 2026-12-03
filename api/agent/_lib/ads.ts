// Google Ads numbers for Jarvis. A small Google Ads script in each client account
// posts its daily campaign numbers here (write-only token); Jarvis reads them back.
import { getAdminClient } from './supabase-admin'

const cidOf = (s: any) => String(s || '').replace(/\D/g, '').slice(0, 12)
const num = (v: any) => { const n = Number(String(v ?? '0').replace(/[,%\s]/g, '')); return isFinite(n) ? n : 0 }

/** Store one account's rows: [{ day, campaign, impressions, clicks, cost, conversions, phone_calls, by_action }] */
export async function ingestAds(body: any) {
  const sb = getAdminClient()
  const cid = cidOf(body?.account_cid)
  if (cid.length !== 10) throw new Error('Bad account id')
  const { data: acct } = await sb.from('ads_accounts').select('account_cid, user_id, client_id').eq('account_cid', cid).maybeSingle()
  if (!acct) throw new Error('This Google Ads account is not linked to a client in the CRM yet.')
  const rows = (Array.isArray(body?.rows) ? body.rows : []).slice(0, 3000).filter((r: any) => /^\d{4}-\d{2}-\d{2}$/.test(String(r?.day || '')))
    .map((r: any) => ({
      user_id: acct.user_id, client_id: acct.client_id, account_cid: cid, account_name: String(body.account_name || '').slice(0, 120) || null,
      day: r.day, campaign: String(r.campaign || '(account)').slice(0, 200),
      impressions: Math.round(num(r.impressions)), clicks: Math.round(num(r.clicks)), cost: Math.round(num(r.cost) * 100) / 100,
      conversions: Math.round(num(r.conversions) * 100) / 100, phone_calls: Math.round(num(r.phone_calls)),
      by_action: r.by_action && typeof r.by_action === 'object' ? Object.fromEntries(Object.entries(r.by_action).slice(0, 30).map(([k, v]) => [String(k).slice(0, 80), num(v)])) : {},
      updated_at: new Date().toISOString(),
    }))
  if (rows.length) {
    const { error } = await sb.from('ads_daily').upsert(rows, { onConflict: 'account_cid,day,campaign' })
    if (error) throw new Error(error.message)
  }
  await sb.from('ads_accounts').update({ last_sync: new Date().toISOString(), account_name: String(body.account_name || '').slice(0, 120) || undefined }).eq('account_cid', cid)
  return { saved: rows.length }
}

/** What the ads did for a client: totals, leads by type, calls, last lead, day by day. */
export async function adsReport(userId: string, clientName: string, days = 7) {
  const sb = getAdminClient()
  const d = Math.max(1, Math.min(90, Math.round(days) || 7))
  const { data: accts } = await sb.from('ads_accounts').select('account_cid, client_id, account_name, last_sync, clients(name)').eq('user_id', userId)
  const want = String(clientName || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  const pick = (accts || []).find((a: any) => { const n = String(a.clients?.name || a.account_name || '').toLowerCase().replace(/[^a-z0-9]/g, ''); return want && (n.includes(want) || want.includes(n.slice(0, 4))) }) || (!want && accts?.length === 1 ? accts[0] : null)
  if (!pick) return { error: `No Google Ads feed for "${clientName}". Linked accounts: ${(accts || []).map((a: any) => a.clients?.name || a.account_name).join(', ') || 'none'}.` }
  if (!pick.last_sync) return { client: (pick as any).clients?.name, error: 'The Google Ads script for this account has not sent any numbers yet.' }
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton' }).format(new Date())
  const from = new Date(Date.now() - (d - 1) * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Edmonton' })
  const [{ data: rows }, { data: lastLead }] = await Promise.all([
    sb.from('ads_daily').select('day, campaign, impressions, clicks, cost, conversions, phone_calls, by_action').eq('account_cid', pick.account_cid).gte('day', from).lte('day', today).order('day'),
    sb.from('ads_daily').select('day, campaign, conversions, phone_calls').eq('account_cid', pick.account_cid).or('conversions.gt.0,phone_calls.gt.0').order('day', { ascending: false }).limit(1),
  ])
  const t = { impressions: 0, clicks: 0, cost: 0, conversions: 0, phone_calls: 0 }
  const actions: Record<string, number> = {}
  const byDay = new Map<string, { clicks: number; cost: number; leads: number; calls: number }>()
  const byCamp = new Map<string, { clicks: number; cost: number; leads: number; calls: number }>()
  for (const r of rows || []) {
    t.impressions += r.impressions; t.clicks += r.clicks; t.cost += Number(r.cost); t.conversions += Number(r.conversions); t.phone_calls += r.phone_calls
    for (const [k, v] of Object.entries(r.by_action || {})) actions[k] = (actions[k] || 0) + Number(v)
    const dd = byDay.get(r.day) || { clicks: 0, cost: 0, leads: 0, calls: 0 }; dd.clicks += r.clicks; dd.cost += Number(r.cost); dd.leads += Number(r.conversions); dd.calls += r.phone_calls; byDay.set(r.day, dd)
    const cc = byCamp.get(r.campaign) || { clicks: 0, cost: 0, leads: 0, calls: 0 }; cc.clicks += r.clicks; cc.cost += Number(r.cost); cc.leads += Number(r.conversions); cc.calls += r.phone_calls; byCamp.set(r.campaign, cc)
  }
  const r2 = (n: number) => Math.round(n * 100) / 100
  return {
    client: (pick as any).clients?.name || pick.account_name, period: `${from} to ${today}`, synced: pick.last_sync,
    note: 'Google Ads data runs a few hours behind. Phone calls are calls from call ads or call assets that Google tracked.',
    totals: { ...t, cost: r2(t.cost), conversions: r2(t.conversions), cost_per_lead: t.conversions ? r2(t.cost / t.conversions) : null },
    leads_by_type: actions,
    last_lead_or_call: lastLead?.[0] || null,
    by_campaign: [...byCamp.entries()].map(([campaign, v]) => ({ campaign, ...v, cost: r2(v.cost) })),
    by_day: [...byDay.entries()].map(([day, v]) => ({ day, ...v, cost: r2(v.cost) })),
  }
}
