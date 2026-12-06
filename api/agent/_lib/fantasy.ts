// Omar's Yahoo Fantasy football team for Jarvis: the live matchup, his lineup
// (who's out, on bye or still to play) and the best free agents. Omar connects
// Yahoo once; the app keys and his refresh token stay in the vault. Read only:
// Jarvis never changes the lineup or makes a claim, he suggests and Omar does it.
import crypto from 'crypto'
import { getAdminClient } from './supabase-admin'

const AUTH = 'https://api.login.yahoo.com/oauth2'
const API = 'https://fantasysports.yahooapis.com/fantasy/v2'
export const YAHOO_REDIRECT = 'https://app.growthehype.ca/api/voice'

async function key(n: string): Promise<string | null> {
  const { data } = await getAdminClient().rpc('integration_key_get', { n })
  return (data as string) || null
}
async function setKey(n: string, k: string) {
  const { error } = await getAdminClient().rpc('integration_key_set', { n, k })
  if (error) throw new Error('Could not save to the vault.')
}
async function client(): Promise<{ id: string; secret: string } | null> {
  const raw = await key('yahoo_client')
  try { const j = JSON.parse(raw || ''); return j?.id && j?.secret ? j : null } catch { return null }
}

export async function yahooStatus() {
  const [c, r] = await Promise.all([client(), key('yahoo_refresh')])
  return { app: !!c, connected: !!r }
}

export async function saveYahooApp(id: string, secret: string) {
  const i = String(id || '').trim(), s = String(secret || '').trim()
  if (!i && !s) { await setKey('yahoo_client', ''); await setKey('yahoo_refresh', ''); return { saved: false } }
  if (i.length < 20 || s.length < 10 || /\s/.test(i + s)) throw new Error("That doesn't look like a Yahoo Client ID and Client Secret.")
  await setKey('yahoo_client', JSON.stringify({ id: i, secret: s }))
  return { saved: true }
}

/** Start the Yahoo sign-in: a one-time state ties the callback to this user. */
export async function yahooAuthUrl(userId: string) {
  const c = await client()
  if (!c) throw new Error('Save the Yahoo Client ID and Secret first.')
  const state = crypto.randomBytes(24).toString('hex')
  const sb = getAdminClient()
  const value = JSON.stringify({ state, exp: Date.now() + 15 * 60000 })
  const { data: row } = await sb.from('settings').select('id').eq('user_id', userId).eq('key', 'yahoo_oauth_state').maybeSingle()
  if (row) await sb.from('settings').update({ value }).eq('id', row.id)
  else await sb.from('settings').insert({ user_id: userId, key: 'yahoo_oauth_state', value })
  const q = new URLSearchParams({ client_id: c.id, redirect_uri: YAHOO_REDIRECT, response_type: 'code', scope: 'fspt-r', state, language: 'en-us' })
  return `${AUTH}/request_auth?${q}`
}

/** Yahoo sends Omar back here with a code. Swap it for a refresh token and keep that in the vault. */
export async function yahooCallback(code: string, state: string): Promise<boolean> {
  const sb = getAdminClient()
  const { data: rows } = await sb.from('settings').select('id, user_id, value').eq('key', 'yahoo_oauth_state')
  const hit = (rows || []).find(r => { try { const v = JSON.parse(String(r.value)); return v.state && crypto.timingSafeEqual(Buffer.from(v.state), Buffer.from(String(state).padEnd(v.state.length).slice(0, v.state.length))) && v.exp > Date.now() } catch { return false } })
  const fail = async (why: string) => {
    const uid = hit?.user_id || (rows || [])[0]?.user_id
    if (uid) {
      const { data: row } = await sb.from('settings').select('id').eq('user_id', uid).eq('key', 'yahoo_last_error').maybeSingle()
      const value = JSON.stringify({ why: why.slice(0, 300), at: new Date().toISOString() })
      if (row) await sb.from('settings').update({ value }).eq('id', row.id)
      else await sb.from('settings').insert({ user_id: uid, key: 'yahoo_last_error', value })
    }
    return false
  }
  if (!hit) return fail((rows || []).length ? 'Sign-in link expired or did not match. Press Connect again.' : 'No sign-in was started from Jarvis.')
  const c = await client()
  if (!c) return fail('Yahoo app keys are missing.')
  const r = await fetch(`${AUTH}/get_token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${c.id}:${c.secret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', redirect_uri: YAHOO_REDIRECT, code: String(code) }),
  })
  if (!r.ok) return fail(`Yahoo token step ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}`)
  const j: any = await r.json()
  if (!j.refresh_token) return fail('Yahoo sent no refresh token.')
  await setKey('yahoo_refresh', j.refresh_token)
  await sb.from('settings').delete().eq('id', hit.id)
  accessCache = { token: j.access_token, exp: Date.now() + (Number(j.expires_in || 3600) - 120) * 1000, refresh: j.refresh_token }
  return true
}

let accessCache: { token: string; exp: number; refresh?: string } | null = null
async function accessToken(): Promise<string> {
  const [c, refresh] = await Promise.all([client(), key('yahoo_refresh')])
  // A reconnect brings a new refresh token: never reuse an access token from the old sign-in
  if (accessCache && accessCache.exp > Date.now() && accessCache.refresh === refresh) return accessCache.token
  if (!c || !refresh) throw new Error('Yahoo Fantasy is not connected yet. Omar can connect it in Jarvis settings, Connections.')
  const r = await fetch(`${AUTH}/get_token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${c.id}:${c.secret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', redirect_uri: YAHOO_REDIRECT, refresh_token: refresh }),
  })
  if (!r.ok) throw new Error('Yahoo turned down the saved sign-in. Omar needs to reconnect Yahoo in Jarvis settings.')
  const j: any = await r.json()
  const nextRefresh = j.refresh_token || refresh
  if (nextRefresh !== refresh) await setKey('yahoo_refresh', nextRefresh)
  accessCache = { token: j.access_token, exp: Date.now() + (Number(j.expires_in || 3600) - 120) * 1000, refresh: nextRefresh }
  return j.access_token
}

async function y(path: string): Promise<any> {
  const token = await accessToken()
  const r = await fetch(`${API}/${path}${path.includes('?') ? '&' : '?'}format=json`, { headers: { Authorization: `Bearer ${token}` } })
  if (r.status === 401) { accessCache = null; throw new Error('Yahoo sign-in expired; try again in a moment.') }
  if (!r.ok) throw new Error(`Yahoo ${r.status} on ${path.split('/')[0]}: ${(await r.text().catch(() => '')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240)}`)
  return (await r.json())?.fantasy_content
}

// Yahoo's JSON is arrays of one-key objects. Flatten a list of those into one object.
const merge = (x: any): any => {
  if (!Array.isArray(x)) return x && typeof x === 'object' ? x : {}
  return x.reduce((acc: any, v: any) => Array.isArray(v) ? { ...acc, ...merge(v) } : v && typeof v === 'object' ? { ...acc, ...v } : acc, {})
}
const list = (o: any, k: string): any[] => { if (!o) return []; const n = Number(o.count || 0); const out = []; for (let i = 0; i < (n || 50); i++) { const v = o[String(i)]; if (!v) break; out.push(v[k]) } return out }

type Player = { key: string; name: string; team: string; pos: string; slot: string; status: string | null; injury: string | null; bye: number | null; points: number | null; eligible: string[] }

function parsePlayer(p: any): Player {
  const info = merge(p?.[0])
  const extra = (p || []).slice(1).reduce((a: any, v: any) => ({ ...a, ...merge(v) }), {})
  const sel = merge(extra.selected_position)
  return {
    key: info.player_key, name: info.name?.full || '', team: String(info.editorial_team_abbr || '').toUpperCase(), pos: info.display_position || '',
    slot: sel.position || '', status: info.status || null, injury: info.injury_note || info.status_full || null,
    bye: info.bye_weeks?.week ? Number(info.bye_weeks.week) : null,
    points: extra.player_points?.total != null ? Number(extra.player_points.total) : null,
    eligible: (info.eligible_positions || []).map((e: any) => e.position).filter(Boolean),
  }
}

let teamCache: { at: number; team_key: string; league_key: string; name: string; league: string } | null = null
async function myTeam() {
  if (teamCache && Date.now() - teamCache.at < 6 * 3600000) return teamCache
  const fc = await y('users;use_login=1/games;game_keys=nfl/teams')
  const user = merge(fc?.users?.['0']?.user)
  const game = merge(user.games?.['0']?.game)
  const teams = list(game.teams, 'team').map(merge)
  const t = teams[0]
  if (!t?.team_key) throw new Error("No Yahoo NFL fantasy team found on Omar's account this season.")
  const league_key = String(t.team_key).split('.t.')[0]
  const lg = merge((await y(`league/${league_key}`))?.league)
  teamCache = { at: Date.now(), team_key: t.team_key, league_key, name: t.name, league: lg.name || '' }
  return teamCache
}

/** How's my team doing: the matchup score, projections, win odds and who's left to play. */
export async function fantasyStatus(liveTeams: Record<string, 'pre' | 'in' | 'post'> = {}) {
  const t = await myTeam()
  const fc = await y(`team/${t.team_key}/matchups;weeks=current`)
  const m = merge(list(fc?.team?.[1]?.matchups, 'matchup')[0])
  const sides = list(m['0']?.teams, 'team').map((tm: any) => {
    const info = merge(tm?.[0]), stats = merge(tm?.slice?.(1))
    return { key: info.team_key, name: info.name, manager: merge(info.managers?.[0]?.manager)?.nickname || '', points: Number(stats.team_points?.total || 0), projected: Number(stats.team_projected_points?.total || 0), win_pct: stats.win_probability != null ? Math.round(Number(stats.win_probability) * 100) : null }
  })
  const me = sides.find(s => s.key === t.team_key) || sides[0]
  const them = sides.find(s => s.key !== me?.key) || null
  const week = Number(m.week || 0)
  const roster = await y(`team/${t.team_key}/roster;week=${week}/players/stats;type=week;week=${week}`)
  const players = list(roster?.team?.[1]?.roster?.['0']?.players, 'player').map(parsePlayer)
  const starters = players.filter(p => !['BN', 'IR', 'IR+'].includes(p.slot))
  const yet = starters.filter(p => !liveTeams[p.team] || liveTeams[p.team] === 'pre').map(p => `${p.name} (${p.slot})`)
  const playing = starters.filter(p => liveTeams[p.team] === 'in').map(p => `${p.name} ${p.points ?? 0}`)
  return {
    team: t.name, league: t.league, week,
    me, them, status: m.status, leading: me && them ? me.points >= them.points : null,
    playing_now: playing, still_to_play: yet,
    top: [...starters].sort((a, b) => (b.points || 0) - (a.points || 0)).slice(0, 3).map(p => `${p.name} ${p.points ?? 0}`),
    lineup: starters.map(p => ({ slot: p.slot, name: p.name, team: p.team, points: p.points, status: p.status })),
  }
}

/** Starters who won't play (out, IR, on bye) or might not (questionable), with bench options for the slot. */
export async function lineupCheck(byes: string[] = []) {
  const t = await myTeam()
  const fc = await y(`team/${t.team_key}/roster/players`)
  const week = Number(merge(fc?.team?.[1]?.roster)?.week || 0)
  const players = list(fc?.team?.[1]?.roster?.['0']?.players, 'player').map(parsePlayer)
  const bench = players.filter(p => p.slot === 'BN')
  const bad = (p: Player) => ['O', 'IR', 'D', 'SUSP', 'NA', 'PUP-R', 'PUP-P', 'NFI-R', 'COVID-19'].includes(String(p.status)) || (p.bye != null && p.bye === week) || byes.includes(p.team)
  const iffy = (p: Player) => String(p.status) === 'Q'
  const issues = players.filter(p => !['BN', 'IR', 'IR+'].includes(p.slot) && (bad(p) || iffy(p))).map(p => {
    const why = byes.includes(p.team) || (p.bye != null && p.bye === week) ? 'on bye' : p.status === 'Q' ? 'questionable' : p.status === 'O' ? 'out' : p.status === 'D' ? 'doubtful' : String(p.status)
    const options = bench.filter(b => b.eligible.includes(p.slot) || (p.slot === 'W/R/T' && ['WR', 'RB', 'TE'].some(x => b.eligible.includes(x))) || (p.slot === 'W/R' && ['WR', 'RB'].some(x => b.eligible.includes(x)))).filter(b => !bad(b)).map(b => `${b.name} (${b.pos}${b.status ? `, ${b.status}` : ''})`)
    return { slot: p.slot, player: p.name, team: p.team, problem: why, note: p.injury, bench_options: options }
  })
  return { team: t.name, week, issues, all_clear: issues.length === 0, note: 'Jarvis only suggests. Omar makes the swap in the Yahoo app.' }
}

/** The best players nobody has, by points last week and how fast they're being added. */
export async function waiverIdeas(position = '') {
  const t = await myTeam()
  const pos = String(position || '').toUpperCase().replace(/[^A-Z/]/g, '')
  const fc = await y(`league/${t.league_key}/players;status=A;sort=PTS;sort_type=lastweek;count=20${pos ? `;position=${pos}` : ''}/percent_owned`)
  const players = list(fc?.league?.[1]?.players, 'player').map((p: any) => {
    const pl = parsePlayer(p)
    const extra = (p || []).slice(1).reduce((a: any, v: any) => ({ ...a, ...merge(v) }), {})
    return { name: pl.name, pos: pl.pos, team: pl.team, status: pl.status, owned_pct: Number(merge(extra.percent_owned)?.value || 0), owned_change: Number(merge(extra.percent_owned)?.delta || 0) }
  })
  const roster = await y(`team/${t.team_key}/roster/players`)
  const mine = list(roster?.team?.[1]?.roster?.['0']?.players, 'player').map(parsePlayer)
  const count = (p: string) => mine.filter(x => x.eligible.includes(p)).length
  return {
    league: t.league, available: players.slice(0, 15),
    my_depth: { QB: count('QB'), RB: count('RB'), WR: count('WR'), TE: count('TE'), DEF: count('DEF') },
    how_to_read: 'Suggest two or three adds for his thinnest spots or players rising fast (owned_change). The league is 12-team full PPR with no kicker. He makes the claims in Yahoo.',
  }
}


/** Which Yahoo calls work: status codes only, nothing secret. */
export async function yahooDiagnose() {
  const token = await accessToken()
  const out: Record<string, string> = {}
  for (const path of ['game/nfl', 'users;use_login=1', 'users;use_login=1/games', 'users;use_login=1/games;game_keys=nfl/teams', 'users;use_login=1/games;game_codes=nfl/teams']) {
    const r = await fetch(`${API}/${path}?format=json`, { headers: { Authorization: `Bearer ${token}` } })
    out[path] = `${r.status} ${r.ok ? '' : (await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 120)}`
  }
  const info = await fetch('https://api.login.yahoo.com/openid/v1/userinfo', { headers: { Authorization: `Bearer ${token}` } })
  out.userinfo = String(info.status)
  return out
}
