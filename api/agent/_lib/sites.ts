// Client websites for Jarvis: is every site up and fast, what's deployed on Netlify,
// which deploy failed, and what came in through the forms. Uptime needs nothing;
// the Netlify parts use a token Omar pastes into the Command Center (kept in the vault).
import { getAdminClient } from './supabase-admin'

const NF = 'https://api.netlify.com/api/v1'
const domainOf = (s: string) => String(s || '').toLowerCase().trim().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0]

export async function netlifyToken(): Promise<string | null> {
  const { data } = await getAdminClient().rpc('integration_key_get', { n: 'netlify_token' })
  return (data as string) || null
}

async function nf(token: string, path: string, init: RequestInit = {}) {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), 12000)
  try {
    const r = await fetch(`${NF}${path}`, { ...init, signal: ctl.signal, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) } })
    if (r.status === 401) throw new Error('The Netlify token was refused. Omar needs to paste a new one in Jarvis settings.')
    if (!r.ok) throw new Error(`Netlify ${r.status}`)
    return r.status === 204 ? null : await r.json()
  } finally { clearTimeout(t) }
}

async function clientsByDomain(userId: string) {
  const { data } = await getAdminClient().from('clients').select('id, name, status, website').eq('user_id', userId)
  const map = new Map<string, { id: string; name: string; status: string }>()
  for (const c of data || []) if (c.website) map.set(domainOf(c.website), { id: c.id, name: c.name, status: c.status })
  return map
}

const when = (iso?: string | null) => iso ? new Date(iso).toLocaleString('en-CA', { timeZone: 'America/Edmonton', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : null

type Site = { id: string; name: string; domain: string; url: string; client: string | null; state: string; published: string | null; last_deploy: { state: string; at: string | null; error: string | null; id: string } | null; admin: string }

export async function listSites(userId: string): Promise<{ connected: boolean; sites: Site[] }> {
  const token = await netlifyToken()
  if (!token) return { connected: false, sites: [] }
  const [raw, byDomain] = await Promise.all([nf(token, '/sites?filter=all&per_page=100'), clientsByDomain(userId)])
  const sites: Site[] = (raw || []).map((s: any) => {
    const domain = domainOf(s.custom_domain || s.url || '')
    const c = byDomain.get(domain) || [...(s.domain_aliases || [])].map((d: string) => byDomain.get(domainOf(d))).find(Boolean) || null
    const d = s.published_deploy || null
    return {
      id: s.id, name: s.name, domain, url: s.ssl_url || s.url, client: c?.name || null, state: s.state,
      published: when(d?.published_at),
      last_deploy: d ? { state: d.state, at: when(d.created_at), error: d.error_message || null, id: d.id } : null,
      admin: s.admin_url,
    }
  })
  return { connected: true, sites }
}

async function findSite(userId: string, q: string) {
  const { sites, connected } = await listSites(userId)
  if (!connected) throw new Error('Netlify is not connected yet. Omar can paste a Netlify token in Jarvis settings.')
  const k = String(q || '').toLowerCase().trim()
  const hit = sites.find(s => s.domain === domainOf(k)) || sites.find(s => (s.client || '').toLowerCase().includes(k) || s.name.toLowerCase().includes(k.replace(/\s+/g, '-')) || s.domain.includes(k.replace(/\s+/g, '')))
  if (!hit) throw new Error(`No Netlify site matches "${q}".`)
  return hit
}

/** A site's recent deploys, newest first, with any error. */
export async function siteDeploys(userId: string, q: string) {
  const token = (await netlifyToken())!
  const site = await findSite(userId, q)
  const deploys = await nf(token, `/sites/${site.id}/deploys?per_page=6`)
  return { site: site.domain, client: site.client, deploys: (deploys || []).map((d: any) => ({ id: d.id, state: d.state, at: when(d.created_at), published: d.id === site.last_deploy?.id, title: d.title || d.commit_ref || null, error: d.error_message || null })) }
}

/** Form submissions across the sites (or one site), newest first. */
export async function siteForms(userId: string, q = '', days = 7) {
  const token = await netlifyToken()
  if (!token) return { connected: false, note: 'Netlify is not connected yet. Form leads still arrive by email.' }
  const { sites } = await listSites(userId)
  const pick = q ? [await findSite(userId, q)] : sites.filter(s => s.client)
  const since = Date.now() - days * 86400000
  const all = (await Promise.all(pick.slice(0, 25).map(async s => {
    const subs = await nf(token, `/sites/${s.id}/submissions?per_page=20`).catch(() => [])
    return (subs || []).filter((x: any) => new Date(x.created_at).getTime() >= since).map((x: any) => ({
      site: s.domain, client: s.client, form: x.form_name, at: when(x.created_at),
      name: x.name || x.data?.name || [x.first_name, x.last_name].filter(Boolean).join(' ') || null,
      email: x.email || x.data?.email || null, phone: x.data?.phone || x.data?.Phone || null,
      message: String(x.body || x.data?.message || x.summary || '').slice(0, 300),
    }))
  }))).flat()
  return { connected: true, days, count: all.length, submissions: all.slice(0, 40) }
}

/** Put the previous good deploy back live. Only after Omar says yes. */
export async function rollbackSite(userId: string, q: string, deployId?: string) {
  const token = (await netlifyToken())!
  const site = await findSite(userId, q)
  const deploys = await nf(token, `/sites/${site.id}/deploys?per_page=10`)
  const current = site.last_deploy?.id
  const target = deployId ? (deploys || []).find((d: any) => d.id === deployId) : (deploys || []).find((d: any) => d.state === 'ready' && d.id !== current)
  if (!target) throw new Error('There is no earlier working deploy to go back to.')
  await nf(token, `/sites/${site.id}/deploys/${target.id}/restore`, { method: 'POST' })
  return { done: true, site: site.domain, restored_deploy_from: when(target.created_at), note: 'That version is live again.' }
}

// ── Uptime ──
type Probe = { domain: string; client: string | null; up: boolean; status: number | null; ms: number | null; issue: string | null }

async function probe(domain: string, client: string | null): Promise<Probe> {
  const started = Date.now()
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), 12000)
  try {
    const r = await fetch(`https://${domain}/`, { redirect: 'follow', signal: ctl.signal, headers: { 'User-Agent': 'GTH-Jarvis-Uptime/1.0', Accept: 'text/html' } })
    const ms = Date.now() - started
    const html = r.ok ? (await r.text()).slice(0, 20000) : ''
    let issue: string | null = null
    if (!r.ok) issue = `returns ${r.status}`
    else if (/page not found|site not found|404 not found|this site can.t be reached|domain (is )?for sale|account suspended/i.test(html) && !/<nav|<main/i.test(html)) issue = 'shows an error page'
    else if (ms > 6000) issue = `slow (${(ms / 1000).toFixed(1)}s to load)`
    return { domain, client, up: r.ok && !/error page/.test(issue || ''), status: r.status, ms, issue }
  } catch (e: any) {
    return { domain, client, up: false, status: null, ms: null, issue: /abort/i.test(String(e?.name || e)) ? 'not answering (timed out)' : `not reachable (${String(e?.cause?.code || e?.message || e).slice(0, 60)})` }
  } finally { clearTimeout(t) }
}

/** Every active client's site (plus every Netlify site with a custom domain): up, fast, no error page. */
export async function checkSites(userId: string): Promise<{ checked: number; down: Probe[]; slow: Probe[]; ok: number; all: Probe[] }> {
  const { data } = await getAdminClient().from('clients').select('name, website').eq('user_id', userId).eq('status', 'active')
  const targets = new Map<string, string | null>()
  for (const c of data || []) if (c.website) targets.set(domainOf(c.website), c.name)
  try {
    const { sites } = await listSites(userId)
    for (const s of sites) if (s.domain && !s.domain.endsWith('.netlify.app') && !targets.has(s.domain)) targets.set(s.domain, s.client)
  } catch { /* uptime still runs without Netlify */ }
  const all = await Promise.all([...targets].map(([d, c]) => probe(d, c)))
  return { checked: all.length, down: all.filter(p => !p.up), slow: all.filter(p => p.up && p.issue), ok: all.filter(p => p.up && !p.issue).length, all }
}

/** For the pulse: tell Omar when a client site goes down (after two misses in a row) and when it's back. */
export async function monitorSites(userId: string, addEvent: (u: string, ev: any) => Promise<boolean>): Promise<number> {
  const sb = getAdminClient()
  const { data: row } = await sb.from('settings').select('id, value').eq('user_id', userId).eq('key', 'site_monitor').maybeSingle()
  let state: Record<string, { fails: number; since?: string }> = {}
  try { state = JSON.parse(String(row?.value || '{}')) } catch { state = {} }
  const r = await checkSites(userId)
  let alerts = 0
  for (const p of r.all) {
    const s = state[p.domain] || { fails: 0 }
    if (!p.up) {
      s.fails++
      if (s.fails === 2) {
        s.since = new Date().toISOString()
        await addEvent(userId, { kind: 'site_down', title: `${p.client || p.domain} website is down`, body: `${p.domain} ${p.issue}. Checked twice, five minutes apart.`, source_id: `down-${p.domain}-${s.since.slice(0, 13)}`, data: { domain: p.domain } })
        alerts++
      }
    } else {
      if (s.fails >= 2 && s.since) await addEvent(userId, { kind: 'site_up', title: `${p.client || p.domain} website is back up`, body: `${p.domain} is answering again.`, source_id: `up-${p.domain}-${new Date().toISOString().slice(0, 16)}`, push: false })
      s.fails = 0; delete s.since
    }
    state[p.domain] = s
  }
  const value = JSON.stringify(state)
  if (row) await sb.from('settings').update({ value }).eq('id', row.id)
  else await sb.from('settings').insert({ user_id: userId, key: 'site_monitor', value })
  return alerts
}
