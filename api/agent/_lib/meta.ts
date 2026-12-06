// Meta (Facebook and Instagram) ads for Jarvis. Once Omar pastes a read-only Meta
// token in Jarvis settings, every ad account it can see is pulled hourly: spend,
// reach, clicks and results (leads, message chats, purchases) by campaign and day.
// Read only: nothing in Meta is ever changed from here.
import { getAdminClient } from './supabase-admin'

const GRAPH = 'https://graph.facebook.com/v23.0'
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton' }).format(new Date())
const dayAgo = (n: number) => new Date(Date.now() - n * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Edmonton' })
const r2 = (n: number) => Math.round(n * 100) / 100

export async function metaToken(): Promise<string | null> {
  const { data } = await getAdminClient().rpc('integration_key_get', { n: 'meta_token' })
  return (data as string) || null
}

async function graph(token: string, path: string, params: Record<string, string> = {}) {
  const q = new URLSearchParams({ ...params, access_token: token })
  const r = await fetch(`${GRAPH}${path}?${q}`)
  const j: any = await r.json().catch(() => ({}))
  if (!r.ok || j.error) throw new Error(j?.error?.code === 190 ? 'The Meta token has expired or was refused. Omar needs to paste a new one in Jarvis settings.' : `Meta: ${String(j?.error?.message || r.status).slice(0, 160)}`)
  return j
}

const actionCount = (actions: any[] | undefined, types: string[]) => (actions || []).filter(a => types.includes(a.action_type)).reduce((s, a) => s + Number(a.value || 0), 0)
const LEADS = ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead', 'onsite_web_lead']
const MSGS = ['onsite_conversion.messaging_conversation_started_7d']
const BUYS = ['purchase', 'offsite_conversion.fb_pixel_purchase', 'omni_purchase']

/** Pull the last 30 days for every ad account the token can see. */
export async function syncMeta(userId: string): Promise<number> {
  const token = await metaToken()
  if (!token) return 0
  const sb = getAdminClient()
  const accts = await graph(token, '/me/adaccounts', { fields: 'account_id,name,account_status', limit: '100' })
  const norm = (x: string) => String(x || '').toLowerCase().replace(/&/g, 'and').replace(/\b(ltd|inc|llp|corp|the|ad account|ads)\b/g, '').replace(/[^a-z0-9]/g, '')
  const { data: clients } = await sb.from('clients').select('id, name').eq('user_id', userId)
  const { data: known } = await sb.from('meta_accounts').select('account_id, client_id').eq('user_id', userId)
  const linked = new Map((known || []).map(k => [k.account_id, k.client_id]))
  let saved = 0
  for (const a of accts.data || []) {
    if (Number(a.account_status) !== 1) continue // only active accounts
    let clientId = linked.get(a.account_id) ?? null
    if (!linked.has(a.account_id)) {
      const an = norm(a.name)
      clientId = an.length >= 4 ? ((clients || []).find(c => { const n = norm(c.name); return n.length >= 4 && (an.includes(n) || n.includes(an)) })?.id || null) : null
      await sb.from('meta_accounts').insert({ account_id: a.account_id, user_id: userId, client_id: clientId, account_name: a.name })
    }
    const ins = await graph(token, `/act_${a.account_id}/insights`, {
      level: 'campaign', time_increment: '1', limit: '500',
      time_range: JSON.stringify({ since: dayAgo(29), until: today() }),
      fields: 'campaign_name,impressions,reach,clicks,inline_link_clicks,spend,actions,date_start',
    }).catch(() => ({ data: [] }))
    const rows = (ins.data || []).map((r: any) => ({
      account_id: a.account_id, user_id: userId, client_id: clientId, day: r.date_start, campaign: String(r.campaign_name || '(account)').slice(0, 200),
      impressions: Number(r.impressions || 0), reach: Number(r.reach || 0), clicks: Number(r.clicks || 0), link_clicks: Number(r.inline_link_clicks || 0),
      spend: r2(Number(r.spend || 0)), leads: actionCount(r.actions, LEADS), messages: actionCount(r.actions, MSGS), purchases: actionCount(r.actions, BUYS),
      updated_at: new Date().toISOString(),
    }))
    if (rows.length) { await sb.from('meta_daily').upsert(rows, { onConflict: 'account_id,day,campaign' }); saved += rows.length }
    await sb.from('meta_accounts').update({ last_sync: new Date().toISOString(), account_name: a.name }).eq('account_id', a.account_id)
  }
  return saved
}

/** A client's Meta results: totals, cost per result, this week against last, by campaign. */
export async function metaReport(userId: string, clientName = '', days = 7) {
  const sb = getAdminClient()
  if (!(await metaToken())) return { connected: false, note: 'Meta ads are not connected yet. Omar can paste a read-only Meta token in Jarvis settings (Settings, Meta token).' }
  const { data: accts } = await sb.from('meta_accounts').select('account_id, account_name, last_sync, client_id, clients(name)').eq('user_id', userId)
  const want = String(clientName || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  const list = (accts || []).filter((a: any) => !want || String(a.clients?.name || a.account_name || '').toLowerCase().replace(/[^a-z0-9]/g, '').includes(want.slice(0, 6)))
  if (!list.length) return { error: `No Meta ad account found${clientName ? ` for "${clientName}"` : ''}. Accounts seen: ${(accts || []).map((a: any) => a.clients?.name || a.account_name).join(', ') || 'none yet'}.` }
  const d = Math.max(1, Math.min(30, Math.round(days) || 7))
  const out = []
  for (const a of list as any[]) {
    const { data: rows } = await sb.from('meta_daily').select('day, campaign, impressions, reach, clicks, link_clicks, spend, leads, messages, purchases').eq('account_id', a.account_id).gte('day', dayAgo(Math.max(d, 14) - 1))
    const sum = (from: string, to: string) => {
      const t = { spend: 0, impressions: 0, link_clicks: 0, leads: 0, messages: 0, purchases: 0 }
      for (const r of rows || []) if (r.day >= from && r.day <= to) { t.spend += Number(r.spend); t.impressions += r.impressions; t.link_clicks += r.link_clicks; t.leads += Number(r.leads); t.messages += Number(r.messages); t.purchases += Number(r.purchases) }
      const results = t.leads + t.messages + t.purchases
      return { ...t, spend: r2(t.spend), results, cost_per_result: results ? r2(t.spend / results) : null }
    }
    const byCamp = new Map<string, { spend: number; results: number; link_clicks: number }>()
    for (const r of rows || []) if (r.day >= dayAgo(d - 1)) { const c = byCamp.get(r.campaign) || { spend: 0, results: 0, link_clicks: 0 }; c.spend += Number(r.spend); c.results += Number(r.leads) + Number(r.messages) + Number(r.purchases); c.link_clicks += r.link_clicks; byCamp.set(r.campaign, c) }
    out.push({
      client: a.clients?.name || a.account_name, synced: a.last_sync, period_days: d,
      totals: sum(dayAgo(d - 1), today()), this_week: sum(dayAgo(6), today()), last_week: sum(dayAgo(13), dayAgo(7)),
      by_campaign: [...byCamp].map(([campaign, v]) => ({ campaign, spend: r2(v.spend), results: v.results, link_clicks: v.link_clicks, cost_per_result: v.results ? r2(v.spend / v.results) : null, cost_per_link_click: v.link_clicks ? r2(v.spend / v.link_clicks) : null, goal: /traffic/i.test(campaign) || (!v.results && v.link_clicks) ? 'traffic (judge by clicks to the site, not leads)' : 'results' })).sort((x, y) => y.spend - x.spend),
      spending_with_no_results: [...byCamp].filter(([, v]) => v.spend >= 50 && !v.results && !v.link_clicks).map(([c, v]) => `${c} ($${r2(v.spend)})`),
    })
  }
  return { accounts: out, note: 'Results are leads, message chats and purchases as Meta counts them. Traffic campaigns are judged by link clicks and cost per click; their leads show up in the client\'s forms, not here. Meta data runs a few hours behind.' }
}
