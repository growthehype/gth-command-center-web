// Omar's game days: every NFL game live (scores, quarter, who has the ball, red
// zone, scoring plays), the UFC card with results as they land, and his fight
// picks with a season record. ESPN's public feeds, no key needed.
import { getAdminClient } from './supabase-admin'

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports'
const TZ = 'America/Edmonton'
async function get(url: string, ms = 6000) {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), ms)
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } })
    if (!r.ok) throw new Error(`ESPN ${r.status}`)
    return await r.json()
  } finally { clearTimeout(t) }
}
const localTime = (iso: string) => new Date(iso).toLocaleTimeString('en-CA', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).replace('a.m.', 'am').replace('p.m.', 'pm')
const localDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ })

// ── Preferences: his teams and where he watches RedZone ──
export type SportsPrefs = { nfl_teams: string[]; redzone_url: string }
const DEFAULT_PREFS: SportsPrefs = { nfl_teams: [], redzone_url: 'https://www.dazn.com/en-CA/' }
export async function getSportsPrefs(userId: string): Promise<SportsPrefs> {
  const { data } = await getAdminClient().from('settings').select('value').eq('user_id', userId).eq('key', 'sports_prefs').maybeSingle()
  try { return { ...DEFAULT_PREFS, ...JSON.parse(String(data?.value || '{}')) } } catch { return DEFAULT_PREFS }
}
export async function setSportsPrefs(userId: string, patch: Partial<SportsPrefs>) {
  const sb = getAdminClient()
  const next = { ...(await getSportsPrefs(userId)) }
  if (Array.isArray(patch.nfl_teams)) next.nfl_teams = [...new Set(patch.nfl_teams.map(t => String(t).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3)).filter(Boolean))].slice(0, 6)
  if (patch.redzone_url) {
    const u = String(patch.redzone_url).trim()
    if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(u)) throw new Error('That is not a web address.')
    next.redzone_url = u
  }
  const value = JSON.stringify(next)
  const { data: row } = await sb.from('settings').select('id').eq('user_id', userId).eq('key', 'sports_prefs').maybeSingle()
  if (row) await sb.from('settings').update({ value }).eq('id', row.id)
  else await sb.from('settings').insert({ user_id: userId, key: 'sports_prefs', value })
  return next
}

// ── NFL ──
export type NflSide = { abbr: string; name: string; logo: string; score: number | null; record: string; winner?: boolean }
export type NflGame = {
  id: string; state: 'pre' | 'in' | 'post'; start: string; kickoff: string; day: string; status: string
  away: NflSide; home: NflSide; possession: string | null; down: string | null; red_zone: boolean
  last_play: string | null; tv: string; spread: string | null; total: number | null; home_win_pct: number | null; mine: boolean
}

const TEAM_NAMES: Record<string, string> = {}

function side(c: any): NflSide {
  const t = c?.team || {}
  TEAM_NAMES[String(t.abbreviation || '').toUpperCase()] = t.shortDisplayName || t.name || t.abbreviation
  return {
    abbr: t.abbreviation || '', name: t.shortDisplayName || t.name || t.abbreviation || '',
    logo: t.logo || (t.abbreviation ? `https://a.espncdn.com/i/teamlogos/nfl/500/${String(t.abbreviation).toLowerCase()}.png` : ''),
    score: c?.score != null && c.score !== '' ? Number(c.score) : null, record: c?.records?.[0]?.summary || '', winner: c?.winner === true ? true : undefined,
  }
}

export async function nflBoard(userId?: string) {
  const [j, prefs] = await Promise.all([get(`${ESPN}/football/nfl/scoreboard`), userId ? getSportsPrefs(userId) : Promise.resolve(DEFAULT_PREFS)])
  const mine = new Set(prefs.nfl_teams)
  const games: NflGame[] = (j.events || []).map((e: any) => {
    const c = e.competitions?.[0] || {}
    const home = side((c.competitors || []).find((x: any) => x.homeAway === 'home'))
    const away = side((c.competitors || []).find((x: any) => x.homeAway === 'away'))
    const st = e.status?.type || {}
    const s = c.situation || null
    const posTeam = s?.possession ? [home, away].find((_, i) => (c.competitors || []).find((x: any) => x.homeAway === (i === 0 ? 'home' : 'away'))?.id === String(s.possession)) : null
    // Red zone: the ball is inside the other team's 20. ESPN's own flag can lag, so work it out too.
    let red = !!s?.isRedZone
    const m = String(s?.possessionText || '').match(/^([A-Z]{2,3})\s+(\d{1,2})$/)
    if (posTeam && m && m[1] !== posTeam.abbr && Number(m[2]) <= 20) red = true
    if (st.state !== 'in') red = false
    const odds = c.odds?.[0] || null
    return {
      id: String(e.id), state: st.state || 'pre', start: e.date, kickoff: localTime(e.date), day: localDay(e.date),
      status: st.state === 'in' ? (st.shortDetail || '') : st.state === 'post' ? (st.shortDetail || 'Final') : `${localTime(e.date)}`,
      away, home, possession: st.state === 'in' ? (posTeam?.abbr || null) : null, down: st.state === 'in' ? (s?.downDistanceText || null) : null, red_zone: red,
      last_play: st.state === 'in' ? (String(s?.lastPlay?.text || '').trim().slice(0, 140) || null) : null,
      tv: (c.broadcasts || []).flatMap((b: any) => b.names || []).join(', '),
      spread: odds?.details || null, total: odds?.overUnder ?? null,
      home_win_pct: s?.lastPlay?.probability?.homeWinPercentage != null ? Math.round(Number(s.lastPlay.probability.homeWinPercentage) * 100) : null,
      mine: mine.has(home.abbr) || mine.has(away.abbr),
    }
  })
  const order = { in: 0, pre: 1, post: 2 } as Record<string, number>
  games.sort((a, b) => Number(b.mine) - Number(a.mine) || order[a.state] - order[b.state] || a.start.localeCompare(b.start))
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date())
  return {
    week: j.week?.number ?? null, season_type: j.season?.type ?? null,
    live: games.filter(g => g.state === 'in').length, today: games.filter(g => g.day === today).length,
    red_zone: games.filter(g => g.red_zone).map(g => `${g.possession} inside the ${g.down?.match(/(\d+)$/)?.[1] || '20'}`),
    games, byes: (j.week?.teamsOnBye || []).map((t: any) => t.abbreviation),
    my_teams: prefs.nfl_teams, redzone_url: prefs.redzone_url,
  }
}

/** Is any NFL game on right now? Cached for a few minutes; used to keep work alerts quiet. */
let liveCache: { at: number; live: boolean } | null = null
export async function nflLiveNow(): Promise<boolean> {
  if (liveCache && Date.now() - liveCache.at < 4 * 60000) return liveCache.live
  try {
    const j = await get(`${ESPN}/football/nfl/scoreboard`, 4000)
    const live = (j.events || []).some((e: any) => e.status?.type?.state === 'in')
    liveCache = { at: Date.now(), live }
    return live
  } catch { return false }
}

// ── UFC ──
export type Fight = { id: string; weight: string; order: number; segment: 'main' | 'prelims' | 'early'; a: { name: string; record: string; country: string; winner: boolean }; b: { name: string; record: string; country: string; winner: boolean }; state: string; result: string | null; start: string; title: boolean; pick?: string | null; pick_right?: boolean | null }

function fightResult(c: any): string | null {
  const st = c.status || {}
  if (st.type?.state !== 'post') return null
  const w = (c.competitors || []).find((x: any) => x.winner)
  if (!w) return st.type?.shortDetail || 'Final'
  const name = w.athlete?.displayName || ''
  const rounds = /title|main event/i.test(c.type?.text || '') || Number(st.period) > 3 ? 5 : 3
  const finished = !(Number(st.clock) >= 300 && (Number(st.period) === 3 || Number(st.period) === 5 || Number(st.period) === rounds))
  return finished ? `${name} by finish, round ${st.period} at ${st.displayClock}` : `${name} by decision`
}

async function ufcEventJson(): Promise<any> {
  const j = await get(`${ESPN}/mma/ufc/scoreboard`)
  let e = j.events?.[0]
  // If the latest card finished more than a day ago, look ahead to the next one on the calendar
  const ended = e && e.status?.type?.state === 'post' && Date.now() - new Date(e.date).getTime() > 30 * 3600000
  if (!e || ended) {
    const next = (j.leagues?.[0]?.calendar || []).map((x: any) => x.startDate).filter((d: string) => new Date(d).getTime() > Date.now() - 6 * 3600000).sort()[0]
    if (next) {
      const ymd = new Date(next).toISOString().slice(0, 10).replace(/-/g, '')
      const n = await get(`${ESPN}/mma/ufc/scoreboard?dates=${ymd}`).catch(() => null)
      if (n?.events?.[0]) e = n.events[0]
    }
  }
  return e || null
}

export async function ufcCard(userId?: string) {
  const e = await ufcEventJson()
  if (!e) return { event: null, note: 'No UFC card found.' }
  const comps = (e.competitions || []) as any[]
  const starts = [...new Set(comps.map(c => c.date))].sort()
  const fights: Fight[] = comps.map((c: any, i: number) => {
    const fx = (c.competitors || []).sort((x: any, y: any) => Number(x.order || 0) - Number(y.order || 0))
    const f = (x: any) => ({ name: x?.athlete?.displayName || 'TBA', record: x?.records?.[0]?.summary || '', country: x?.athlete?.flag?.alt || '', winner: x?.winner === true })
    const segIdx = starts.indexOf(c.date)
    return {
      id: String(c.id), weight: c.type?.text || c.type?.abbreviation || '', order: i,
      segment: (segIdx === starts.length - 1 ? 'main' : segIdx === starts.length - 2 ? 'prelims' : 'early') as Fight['segment'],
      a: f(fx[0]), b: f(fx[1]), state: c.status?.type?.state || 'pre', result: fightResult(c), start: c.date,
      title: /title/i.test(c.type?.text || '') || /title/i.test(c.notes?.[0]?.headline || ''),
    }
  }).reverse() // main event first
  let picks: any[] = []
  if (userId) {
    const { data } = await getAdminClient().from('ufc_picks').select('fight_id, pick, method').eq('user_id', userId).eq('event_id', String(e.id))
    picks = data || []
    for (const f of fights) {
      const p = picks.find(x => x.fight_id === f.id)
      if (p) {
        f.pick = p.pick + (p.method ? ` by ${p.method}` : '')
        const winner = f.a.winner ? f.a.name : f.b.winner ? f.b.name : null
        f.pick_right = winner ? winner === p.pick : null
      }
    }
  }
  const mainStart = starts[starts.length - 1]
  return {
    event: { id: String(e.id), name: e.name, date: localDay(e.date), ymd: new Date(e.date).toISOString().slice(0, 10).replace(/-/g, ''), state: e.status?.type?.state || 'pre', main_card: mainStart ? `${localDay(mainStart)} ${localTime(mainStart)}` : null, prelims: starts.length > 1 ? localTime(starts[starts.length - 2]) : null, venue: e.competitions?.[0]?.venue?.fullName || '' },
    fights, record: userId ? await pickRecord(userId) : null,
    note: 'Times are Edmonton time. Odds are not in this feed; use web search for betting lines.',
  }
}

/** Save a pick on the current or next card. */
export async function makePick(userId: string, a: { fighter: string; method?: string }) {
  const card = await ufcCard()
  if (!card.event) throw new Error('No UFC card to pick on.')
  const want = String(a.fighter || '').toLowerCase().trim()
  const last = (n: string) => n.toLowerCase().split(/\s+/).slice(-1)[0]
  const f = card.fights.find(x => [x.a.name, x.b.name].some(n => n.toLowerCase() === want || last(n) === want.split(/\s+/).slice(-1)[0]))
  if (!f) throw new Error(`"${a.fighter}" isn't on ${card.event.name}.`)
  if (f.state !== 'pre') throw new Error('That fight has already started.')
  const pick = [f.a.name, f.b.name].find(n => n.toLowerCase() === want || last(n) === want.split(/\s+/).slice(-1)[0])!
  const method = a.method ? String(a.method).toLowerCase().replace(/knockout|tko/, 'KO').replace(/submission|sub/, 'submission').replace(/dec(ision)?/, 'decision').slice(0, 20) : null
  await getAdminClient().from('ufc_picks').upsert({ user_id: userId, event_id: card.event.id, event_name: card.event.name, event_date: card.event.ymd, fight_id: f.id, fight: `${f.a.name} vs ${f.b.name}`, pick, method }, { onConflict: 'user_id,fight_id' })
  return { saved: `${pick}${method ? ` by ${method}` : ''}`, fight: `${f.a.name} vs ${f.b.name}`, event: card.event.name }
}

/** Settle picks from finished cards and return the season record. */
export async function pickRecord(userId: string) {
  const sb = getAdminClient()
  const { data: open } = await sb.from('ufc_picks').select('id, event_id, event_date, fight_id, pick').eq('user_id', userId).is('result', null).limit(50)
  if (open?.length) {
    const events = [...new Set(open.map(p => p.event_id))]
    for (const ev of events) {
      const ymd = open.find(x => x.event_id === ev)?.event_date
      const j = await get(`${ESPN}/mma/ufc/scoreboard${ymd ? `?dates=${ymd}` : ''}`).catch(() => null)
      const e = (j?.events || []).find((x: any) => String(x.id) === ev) || j?.events?.[0]
      for (const p of open.filter(x => x.event_id === ev)) {
        const c = (e?.competitions || []).find((x: any) => String(x.id) === p.fight_id)
        if (!c || c.status?.type?.state !== 'post') continue
        const w = (c.competitors || []).find((x: any) => x.winner)?.athlete?.displayName
        await sb.from('ufc_picks').update({ result: w ? (w === p.pick ? 'win' : 'loss') : 'push' }).eq('id', p.id)
      }
    }
  }
  const year = new Date().getFullYear()
  const { data: all } = await sb.from('ufc_picks').select('result').eq('user_id', userId).gte('created_at', `${year}-01-01`)
  const w = (all || []).filter(x => x.result === 'win').length, l = (all || []).filter(x => x.result === 'loss').length
  return { wins: w, losses: l, pending: (all || []).filter(x => !x.result).length, pct: w + l ? Math.round((w / (w + l)) * 100) : null }
}
