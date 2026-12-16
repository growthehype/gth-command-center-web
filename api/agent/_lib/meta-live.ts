// Meta ads by voice: live numbers straight from Meta, and small changes (pause, turn back on,
// daily budget) that only happen after Omar hears the change read back and says yes.
import { getAdminClient } from './supabase-admin'
import { metaToken } from './meta'

const GRAPH = 'https://graph.facebook.com/v23.0'
const KEY = 'jarvis_pending_meta'
const r2 = (n: number) => Math.round(n * 100) / 100

async function graph(token: string, path: string, params: Record<string, string> = {}, method: 'GET' | 'POST' = 'GET') {
  const q = new URLSearchParams({ ...params, access_token: token })
  const r = await fetch(method === 'GET' ? `${GRAPH}${path}?${q}` : `${GRAPH}${path}`, method === 'GET' ? {} : { method: 'POST', body: q })
  const j: any = await r.json().catch(() => ({}))
  if (!r.ok || j.error) {
    const e = j?.error || {}
    if (e.code === 190) throw new Error('The Meta token has expired. A new one goes in Jarvis settings, Connections.')
    if (method === 'POST' && (e.code === 200 || e.code === 10 || /permission/i.test(String(e.message)))) throw new Error('PERMISSION: The Meta token can read but not change ads.')
    if (e.code === 200 || e.code === 10) throw new Error(`Meta won't share this with the saved token (${String(e.message || '').slice(0, 120)}). A token with ads_read for this account fixes it.`)
    throw new Error(`Meta: ${String(e.message || r.status).slice(0, 160)}`)
  }
  return j
}

async function accountFor(userId: string, client: string) {
  const { data } = await getAdminClient().from('meta_accounts').select('account_id, account_name, clients(name)').eq('user_id', userId)
  const want = String(client || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  const list = (data || []) as any[]
  const hit = list.find(a => String(a.clients?.name || a.account_name || '').toLowerCase().replace(/[^a-z0-9]/g, '').includes(want.slice(0, 6)))
  if (!hit) throw new Error(`No Meta ad account for "${client}". Accounts: ${list.map(a => a.clients?.name || a.account_name).join(', ') || 'none yet'}.`)
  return { id: hit.account_id as string, name: (hit.clients?.name || hit.account_name) as string }
}

const actions = (xs: any[] | undefined, t: string) => Number((xs || []).find(a => a.action_type === t)?.value || 0)

/** Live: today and the last 7 days, each ad set and ad with status, budget, spend and clicks. */
export async function metaLive(userId: string, input: any) {
  const token = await metaToken()
  if (!token) return { connected: false, note: 'Meta ads are not connected. The token goes in Jarvis settings, Connections.' }
  const acct = await accountFor(userId, String(input?.client || ''))
  const fields = 'spend,impressions,reach,frequency,inline_link_clicks,ctr,cpm,actions'
  const [adsets, ads, week, today] = await Promise.all([
    graph(token, `/act_${acct.id}/adsets`, { fields: 'id,name,effective_status,daily_budget,lifetime_budget,campaign{name}', limit: '50' }),
    graph(token, `/act_${acct.id}/ads`, { fields: 'id,name,effective_status,adset_id', limit: '100' }),
    graph(token, `/act_${acct.id}/insights`, { level: 'ad', date_preset: 'last_7d', fields: `ad_id,ad_name,adset_id,${fields}`, limit: '200' }),
    graph(token, `/act_${acct.id}/insights`, { level: 'account', date_preset: 'today', fields }),
  ])
  const byAd = new Map<string, any>((week.data || []).map((r: any) => [r.ad_id, r]))
  const sets = (adsets.data || []).filter((s: any) => s.effective_status !== 'ARCHIVED' && s.effective_status !== 'DELETED').map((s: any) => {
    const mine = (ads.data || []).filter((a: any) => a.adset_id === s.id)
    const rows = mine.map((a: any) => {
      const r = byAd.get(a.id) || {}
      const spend = Number(r.spend || 0), clicks = Number(r.inline_link_clicks || 0), lpv = actions(r.actions, 'landing_page_view')
      return { id: a.id, name: a.name, status: a.effective_status, spend_7d: r2(spend), link_clicks: clicks, landing_page_views: lpv, cost_per_visit: lpv ? r2(spend / lpv) : null, ctr: r.ctr ? r2(Number(r.ctr)) : null, frequency: r.frequency ? r2(Number(r.frequency)) : null }
    })
    return { id: s.id, name: s.name, campaign: s.campaign?.name, status: s.effective_status, daily_budget: s.daily_budget ? r2(Number(s.daily_budget) / 100) : null, spend_7d: r2(rows.reduce((t: number, x: any) => t + x.spend_7d, 0)), ads: rows }
  })
  const t = today.data?.[0] || {}
  return {
    account: acct.name, currency_note: 'Amounts in the ad account currency (CAD).',
    today: { spend: r2(Number(t.spend || 0)), link_clicks: Number(t.inline_link_clicks || 0), landing_page_views: actions(t.actions, 'landing_page_view') },
    ad_sets: sets,
    note: 'Live from Meta just now. To change something, use meta_change: it reads the change back and waits for Omar\'s yes.',
  }
}

/** Plain go-ahead in his latest words (same test as sending email). */
function isYes(said: string) {
  const t = String(said || '').toLowerCase().replace(/^(hey |ok |okay )?jarvis[,\s]*/, '').trim()
  if (!t || t.length > 80 || /\b(no|nope|don'?t|do not|not yet|wait|hold on|stop|cancel|change|later|but)\b/.test(t)) return false
  return /^(yes|yeah|yep|yup|sure|correct|confirmed?|go ahead|do it|make the change|change it|pause it|turn it (on|off|back on)|looks good)\b/.test(t)
}

async function setPending(userId: string, v: any) {
  await getAdminClient().from('settings').upsert({ user_id: userId, key: KEY, value: v ? JSON.stringify(v) : '' }, { onConflict: 'user_id,key' })
}
async function getPending(userId: string) {
  const { data } = await getAdminClient().from('settings').select('value').eq('user_id', userId).eq('key', KEY).maybeSingle()
  try { return data?.value ? JSON.parse(data.value) : null } catch { return null }
}

/** Pause, turn back on, or set a daily budget. First call reads it back; second (confirmed) makes it, after a plain yes. */
export async function metaChange(userId: string, input: any, latestSaid: string) {
  const token = await metaToken()
  if (!token) return { error: 'Meta ads are not connected.' }
  const id = String(input?.id || '').trim()
  const action = String(input?.action || '')
  if (!/^\d{6,}$/.test(id)) return { error: 'Give the ad set or ad id from meta_live.' }
  if (!['pause', 'activate', 'daily_budget'].includes(action)) return { error: 'action is pause, activate or daily_budget.' }
  const budget = action === 'daily_budget' ? Number(input?.daily_budget) : null
  if (action === 'daily_budget' && !(budget! >= 1 && budget! <= 500)) return { error: 'Daily budget must be between $1 and $500 by voice. Bigger changes go through Ads Manager.' }
  const obj = await graph(token, `/${id}`, { fields: 'name,effective_status,daily_budget' })
  const what = action === 'pause' ? `Pause "${obj.name}"` : action === 'activate' ? `Turn "${obj.name}" back on` : `Change "${obj.name}" from $${r2(Number(obj.daily_budget || 0) / 100)} to $${budget} a day`
  if (input?.confirmed !== true) {
    if (action === 'daily_budget' && !obj.daily_budget) return { error: `"${obj.name}" doesn't have its own daily budget (the budget is set on the campaign or it's a lifetime budget). Do this one in Ads Manager.` }
    await setPending(userId, { id, action, budget, at: Date.now() })
    return { ready: true, change: what, status_now: obj.effective_status, say: `Ask Omar exactly: "${what}?" and stop. Only call meta_change again with confirmed true after his next message is a clear yes.` }
  }
  const p = await getPending(userId)
  if (!p || p.id !== id || p.action !== action || (action === 'daily_budget' && p.budget !== budget) || Date.now() - Number(p.at) > 10 * 60000) return { done: false, why: 'Read the change back to Omar first (call without confirmed), then ask him.' }
  if (!isYes(latestSaid)) return { done: false, why: 'Omar has not clearly said yes in his latest message.' }
  await setPending(userId, null)
  try {
    if (action === 'daily_budget') await graph(token, `/${id}`, { daily_budget: String(Math.round(budget! * 100)) }, 'POST')
    else await graph(token, `/${id}`, { status: action === 'pause' ? 'PAUSED' : 'ACTIVE' }, 'POST')
  } catch (e: any) {
    const m = String(e?.message || e)
    if (m.startsWith('PERMISSION:')) return { done: false, why: 'The Meta token Jarvis has can read ads but not change them. Offer to queue it as a browser_task instead, with the exact change.', change: what }
    return { done: false, why: m }
  }
  await getAdminClient().from('activity_log').insert({ user_id: userId, type: 'ads', entity: 'meta', description: `Meta change by voice: ${what}`.slice(0, 500), timestamp: new Date().toISOString() }).then(() => {}, () => {})
  return { done: true, change: what }
}
