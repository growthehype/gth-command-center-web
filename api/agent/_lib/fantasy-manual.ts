// Fantasy without Yahoo's API: Omar's weekly matchup comes from a screenshot of
// his Yahoo matchup page, and Jarvis scores every player live from the NFL box
// scores with his league's settings (full PPR, Yahoo defaults, no kicker).
// Checked against his week 13 page: Ward 13.02, Tate 28.40, Kelce 6.40 (2PT),
// Mahomes 15.20, Buccaneers DEF 11.00 all match.
import { getAdminClient } from './supabase-admin'
import { askClaude } from './claude'

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl'
const TZ = 'America/Edmonton'

export type MPlayer = { name: string; nfl: string; pos: string; slot: string; proj: number; status?: string | null }
export type MSide = { team: string; manager: string; record?: string; players: MPlayer[] }
export type MWeek = { week: number; me: MSide; them: MSide; saved_at: string }

// Yahoo and ESPN spell a few teams differently
const TEAM_FIX: Record<string, string> = { WAS: 'WSH', JAC: 'JAX', LA: 'LAR', OAK: 'LV', SD: 'LAC', STL: 'LAR' }
const fixTeam = (t: string) => { const u = String(t || '').toUpperCase().replace(/[^A-Z]/g, ''); return TEAM_FIX[u] || u }
const norm = (n: string) => String(n || '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, '').replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim()

async function getAll(userId: string): Promise<Record<string, MWeek>> {
  const { data } = await getAdminClient().from('settings').select('value').eq('user_id', userId).eq('key', 'fantasy_manual').maybeSingle()
  try { return JSON.parse(String(data?.value || '{}')) } catch { return {} }
}
async function putAll(userId: string, all: Record<string, MWeek>) {
  const sb = getAdminClient()
  // Keep the latest six weeks
  const keep = Object.fromEntries(Object.entries(all).sort((a, b) => Number(b[0]) - Number(a[0])).slice(0, 6))
  const value = JSON.stringify(keep)
  const { data: row } = await sb.from('settings').select('id').eq('user_id', userId).eq('key', 'fantasy_manual').maybeSingle()
  if (row) await sb.from('settings').update({ value }).eq('id', row.id)
  else await sb.from('settings').insert({ user_id: userId, key: 'fantasy_manual', value })
}

export async function saveWeek(userId: string, w: Omit<MWeek, 'saved_at'>) {
  const all = await getAll(userId)
  const clean = (s: MSide): MSide => ({ ...s, players: s.players.map(p => ({ ...p, nfl: fixTeam(p.nfl), pos: String(p.pos || '').toUpperCase(), slot: String(p.slot || '').toUpperCase(), proj: Number(p.proj) || 0 })) })
  all[String(w.week)] = { week: w.week, me: clean(w.me), them: clean(w.them), saved_at: new Date().toISOString() }
  await putAll(userId, all)
  return { saved: true, week: w.week, me: w.me.team, them: w.them.team, players: w.me.players.length + w.them.players.length }
}

export async function hasManual(userId: string) { return Object.keys(await getAll(userId)).length > 0 }

/** Read a Yahoo matchup screenshot into a week (both rosters, slots, projections). */
export async function importScreenshot(userId: string, images: { media_type: string; data: string }[], weekHint?: number) {
  if (!images.length) throw new Error('No screenshot.')
  const tool = { name: 'save_matchup', description: 'Save the fantasy matchup read from the screenshot.', input_schema: { type: 'object', properties: {
    week: { type: 'number' },
    me: { type: 'object', description: "Omar's team (left side, manager omar)", properties: { team: { type: 'string' }, manager: { type: 'string' }, record: { type: 'string' }, players: { type: 'array', items: { $ref: '#/$defs/p' } } }, required: ['team', 'players'] },
    them: { type: 'object', properties: { team: { type: 'string' }, manager: { type: 'string' }, record: { type: 'string' }, players: { type: 'array', items: { $ref: '#/$defs/p' } } }, required: ['team', 'players'] },
  }, required: ['week', 'me', 'them'], $defs: { p: { type: 'object', properties: {
    name: { type: 'string', description: 'Full player name as best known (e.g. "C. Ward" on Titans is Cam Ward); for a defence use the team name like "Texans"' },
    nfl: { type: 'string', description: 'NFL team code, e.g. TEN, PIT, WAS' }, pos: { type: 'string', description: 'QB, RB, WR, TE or DEF' },
    slot: { type: 'string', description: 'Lineup slot: QB, RB, WR, TE, W/R/T, DEF, BN or IR' }, proj: { type: 'number', description: 'Projected points shown (the big number in Proj)' },
    status: { type: 'string', description: 'Injury tag if shown: Q, D, O, IR, IR-R; else empty' },
  }, required: ['name', 'nfl', 'pos', 'slot', 'proj'] } } } }
  const r = await askClaude({
    systemPrompt: 'You read Yahoo Fantasy football matchup screenshots exactly. Every starter and bench player on both sides, in order. Do not guess players that are not shown. Return with save_matchup.',
    messages: [{ role: 'user', content: [...images.slice(0, 4).map(i => ({ type: 'image', source: { type: 'base64', media_type: i.media_type, data: i.data } })), { type: 'text', text: `Read this matchup.${weekHint ? ` It is probably week ${weekHint}.` : ''}` }] as any }],
    tools: [tool], maxTokens: 4000, tier: 'write', temperature: 0,
  })
  const w: any = (r.content || []).find((x: any) => x.type === 'tool_use')?.input
  if (!w?.me?.players?.length) throw new Error("Couldn't read the matchup from that screenshot. Try one that shows both lineups.")
  return saveWeek(userId, { week: Number(w.week) || weekHint || 0, me: w.me, them: w.them })
}

// ── Live scoring from ESPN box scores ──
type Line = { passYds: number; passTd: number; int: number; rushYds: number; rushTd: number; rec: number; recYds: number; recTd: number; fumLost: number; twoPt: number; retTd: number }
const zero = (): Line => ({ passYds: 0, passTd: 0, int: 0, rushYds: 0, rushTd: 0, rec: 0, recYds: 0, recTd: 0, fumLost: 0, twoPt: 0, retTd: 0 })
type Dst = { pa: number; sacks: number; ints: number; fumRec: number; td: number; safeties: number }
type GameStat = { state: 'pre' | 'in' | 'post'; frac: number; status: string; players: Map<string, { team: string; line: Line }>; dst: Map<string, Dst> }

export function pprPoints(l: Line) {
  return l.passYds * 0.04 + l.passTd * 4 - l.int + l.rushYds * 0.1 + l.rushTd * 6 + l.rec + l.recYds * 0.1 + l.recTd * 6 - l.fumLost * 2 + l.twoPt * 2 + l.retTd * 6
}
export function dstPoints(d: Dst) {
  const pa = d.pa === 0 ? 10 : d.pa <= 6 ? 7 : d.pa <= 13 ? 4 : d.pa <= 20 ? 1 : d.pa <= 27 ? 0 : d.pa <= 34 ? -1 : -4
  return pa + d.sacks + d.ints * 2 + d.fumRec * 2 + d.td * 6 + d.safeties * 2
}

const cache = new Map<string, { at: number; g: GameStat }>()
async function gameStats(eventId: string, state: string): Promise<GameStat> {
  const hit = cache.get(eventId)
  if (hit && (state === 'post' ? true : Date.now() - hit.at < 45000)) return hit.g
  const r = await fetch(`${ESPN}/summary?event=${eventId}`)
  if (!r.ok) throw new Error(`ESPN ${r.status}`)
  const j: any = await r.json()
  const comp = j.header?.competitions?.[0] || {}
  const st = comp.status?.type?.state || state
  const period = Number(comp.status?.period || 0), clock = String(comp.status?.displayClock || '15:00')
  const [mm, ss] = clock.split(':').map(Number)
  const left = st === 'pre' ? 1 : st === 'post' ? 0 : Math.max(0, Math.min(1, ((4 - Math.min(period, 4)) * 15 + (mm || 0) + (ss || 0) / 60) / 60))
  const players = new Map<string, { team: string; line: Line }>()
  const dst = new Map<string, Dst>()
  const scores: Record<string, number> = {}
  for (const c of comp.competitors || []) scores[String(c.team?.abbreviation)] = Number(c.score || 0)
  const teams = (j.boxscore?.players || []).map((p: any) => String(p.team?.abbreviation))
  const fumLostBy: Record<string, number> = {}
  for (const p of j.boxscore?.players || []) {
    const team = String(p.team?.abbreviation)
    const d: Dst = dst.get(team) || { pa: 0, sacks: 0, ints: 0, fumRec: 0, td: 0, safeties: 0 }
    for (const cat of p.statistics || []) {
      const keys: string[] = cat.keys || []
      for (const a of cat.athletes || []) {
        const name = norm(a.athlete?.displayName)
        const v = (k: string) => { const i = keys.indexOf(k); return i < 0 ? 0 : Number(String(a.stats?.[i] ?? '0').split(/[/-]/)[0]) || 0 }
        const e = players.get(name) || { team, line: zero() }
        if (cat.name === 'passing') { e.line.passYds += v('passingYards'); e.line.passTd += v('passingTouchdowns'); e.line.int += v('interceptions') }
        if (cat.name === 'rushing') { e.line.rushYds += v('rushingYards'); e.line.rushTd += v('rushingTouchdowns') }
        if (cat.name === 'receiving') { e.line.rec += v('receptions'); e.line.recYds += v('receivingYards'); e.line.recTd += v('receivingTouchdowns') }
        if (cat.name === 'fumbles') { e.line.fumLost += v('fumblesLost'); fumLostBy[team] = (fumLostBy[team] || 0) + v('fumblesLost') }
        if (cat.name === 'kickReturns') { e.line.retTd += v('kickReturnTouchdowns'); d.td += v('kickReturnTouchdowns') }
        if (cat.name === 'puntReturns') { e.line.retTd += v('puntReturnTouchdowns'); d.td += v('puntReturnTouchdowns') }
        if (cat.name === 'defensive') { d.sacks += v('sacks'); d.td += v('defensiveTouchdowns') }
        if (cat.name === 'interceptions') { d.ints += v('interceptions'); d.td += v('interceptionTouchdowns') }
        players.set(name, e)
      }
    }
    dst.set(team, d)
  }
  // Points allowed and fumbles recovered come from the other side
  for (const t of teams) {
    const other = teams.find((x: string) => x !== t)
    const d = dst.get(t)!
    d.pa = other ? scores[other] || 0 : 0
    d.fumRec = other ? fumLostBy[other] || 0 : 0
  }
  // Two-point conversions are only in the scoring play text: "(Patrick Mahomes Pass to Travis Kelce for Two-Point Conversion)"
  for (const sp of j.scoringPlays || []) {
    const m = String(sp.text || '').match(/\(([^()]*?)\s+for Two-Point Conversion\)/i)
    if (!m || /fail|no good/i.test(m[1])) continue
    const pass = m[1].match(/^(.+?)\s+Pass to\s+(.+)$/i)
    const names = pass ? [pass[1], pass[2]] : [m[1].replace(/\s+(Run|Rush)$/i, '')]
    for (const n of names) { const e = players.get(norm(n)); if (e) e.line.twoPt += 1 }
  }
  const g: GameStat = { state: st, frac: left, status: comp.status?.type?.shortDetail || '', players, dst }
  cache.set(eventId, { at: Date.now(), g })
  return g
}

const DEF_NAMES: Record<string, string> = { cardinals: 'ARI', falcons: 'ATL', ravens: 'BAL', bills: 'BUF', panthers: 'CAR', bears: 'CHI', bengals: 'CIN', browns: 'CLE', cowboys: 'DAL', broncos: 'DEN', lions: 'DET', packers: 'GB', texans: 'HOU', colts: 'IND', jaguars: 'JAX', chiefs: 'KC', raiders: 'LV', chargers: 'LAC', rams: 'LAR', dolphins: 'MIA', vikings: 'MIN', patriots: 'NE', saints: 'NO', giants: 'NYG', jets: 'NYJ', eagles: 'PHI', steelers: 'PIT', '49ers': 'SF', niners: 'SF', seahawks: 'SEA', buccaneers: 'TB', bucs: 'TB', titans: 'TEN', commanders: 'WSH' }

type Scored = MPlayer & { points: number; live_proj: number; state: 'pre' | 'in' | 'post' | 'bye'; game: string }

async function scoreSide(side: MSide, board: any): Promise<Scored[]> {
  const byTeam = new Map<string, any>()
  for (const e of board.events || []) for (const c of e.competitions?.[0]?.competitors || []) byTeam.set(String(c.team?.abbreviation), e)
  const out: Scored[] = []
  for (const p of side.players) {
    const team = p.pos === 'DEF' ? (DEF_NAMES[norm(p.name).split(' ').slice(-1)[0]] || p.nfl) : p.nfl
    const ev = byTeam.get(team)
    if (!ev) { out.push({ ...p, points: 0, live_proj: 0, state: 'bye', game: 'Bye' }); continue }
    const state = ev.status?.type?.state || 'pre'
    let points = 0, frac = 1, status = ev.status?.type?.shortDetail || ''
    if (state !== 'pre') {
      const g = await gameStats(String(ev.id), state).catch(() => null)
      if (g) {
        frac = g.frac; status = g.status || status
        if (p.pos === 'DEF') { const d = g.dst.get(team); points = d ? dstPoints(d) : 0 }
        else {
          const want = norm(p.name)
          let e = g.players.get(want)
          if (!e) { // "C. Ward" style names: first initial and last name on the same team
            const [fi, ...rest] = want.split(' '); const last = rest.join(' ')
            for (const [k, v] of g.players) if (v.team === team && k.endsWith(` ${last}`) && k[0] === fi[0]) { e = v; break }
          }
          points = e ? pprPoints(e.line) : 0
        }
      }
    }
    points = Math.round(points * 100) / 100
    const live_proj = state === 'post' ? points : state === 'pre' ? p.proj : Math.round((points + p.proj * frac) * 100) / 100
    out.push({ ...p, points, live_proj, state, game: status })
  }
  return out
}

const starters = (l: Scored[]) => l.filter(p => !['BN', 'IR', 'IR-R', 'IR+'].includes(p.slot))
function winChance(me: Scored[], them: Scored[]) {
  const a = starters(me), b = starters(them)
  const diff = a.reduce((s, p) => s + p.live_proj, 0) - b.reduce((s, p) => s + p.live_proj, 0)
  const varOf = (l: Scored[]) => l.reduce((s, p) => s + (p.state === 'post' || p.state === 'bye' ? 0 : Math.pow(0.5 * p.proj * (p.state === 'in' ? 0.6 : 1), 2)), 0)
  const sd = Math.sqrt(varOf(a) + varOf(b))
  if (sd < 0.5) return diff > 0 ? 100 : diff < 0 ? 0 : 50
  const z = diff / sd
  const phi = 0.5 * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (z + 0.044715 * z ** 3)))
  return Math.round(phi * 100)
}

/** The current week's matchup scored live. */
export async function manualStatus(userId: string, weekWanted?: number) {
  const all = await getAll(userId)
  const board: any = await (await fetch(`${ESPN}/scoreboard${weekWanted ? `?week=${weekWanted}&seasontype=2` : ''}`)).json()
  const week = weekWanted || Number(board.week?.number || 0)
  const w = all[String(week)] || null
  if (!w) {
    const have = Object.keys(all).sort().join(', ')
    return { error: `No week ${week} matchup saved yet. Drop a screenshot of the Yahoo matchup on the My fantasy tab${have ? ` (saved weeks: ${have})` : ''}.` }
  }
  const [me, them] = await Promise.all([scoreSide(w.me, board), scoreSide(w.them, board)])
  const total = (l: Scored[]) => Math.round(starters(l).reduce((s, p) => s + p.points, 0) * 100) / 100
  const proj = (l: Scored[]) => Math.round(starters(l).reduce((s, p) => s + p.live_proj, 0) * 100) / 100
  const pct = winChance(me, them)
  const lineup = (l: Scored[]) => l.map(p => ({ slot: p.slot, name: p.name, team: p.nfl, points: p.state === 'pre' || p.state === 'bye' ? null : p.points, status: p.status || null, state: p.state, game: p.game, proj: p.proj }))
  const benchBetter = starters(me).length ? me.filter(p => p.slot === 'BN' && p.state !== 'pre' && p.state !== 'bye').filter(b => starters(me).some(s => s.pos === b.pos && s.state === 'post' && s.points < b.points)).map(b => `${b.name} scored ${b.points} on your bench`) : []
  return {
    source: 'screenshot', week, team: w.me.team, league: 'Yahoo league',
    me: { name: w.me.team, manager: w.me.manager || 'omar', points: total(me), projected: proj(me), win_pct: pct },
    them: { name: w.them.team, manager: w.them.manager || '', points: total(them), projected: proj(them), win_pct: 100 - pct },
    leading: total(me) >= total(them),
    playing_now: starters(me).filter(p => p.state === 'in').map(p => `${p.name} ${p.points}`),
    still_to_play: starters(me).filter(p => p.state === 'pre').map(p => `${p.name} (${p.slot})`),
    them_still_to_play: starters(them).filter(p => p.state === 'pre').map(p => `${p.name} (${p.slot})`),
    top: [...starters(me)].sort((a, b) => b.points - a.points).slice(0, 3).map(p => `${p.name} ${p.points}`),
    lineup: lineup(me), them_lineup: lineup(them), bench_notes: benchBetter,
    note: 'Live from NFL box scores with full PPR Yahoo scoring. Yahoo may differ by a point on rare plays (stat corrections, blocked kicks).',
  }
}

/** Lineup check from the saved roster: injury tags from the screenshot and teams on bye. */
export async function manualLineupCheck(userId: string, byes: string[] = []) {
  const all = await getAll(userId)
  const board: any = await (await fetch(`${ESPN}/scoreboard`)).json()
  const week = Number(board.week?.number || 0)
  // Check the week still to be played: this week, or next week once this one is over
  const w = all[String(week)] || all[String(week + 1)]
  if (!w) return { error: 'No matchup saved for this week or next. Drop the Yahoo screenshot on the My fantasy tab.' }
  const playing = new Set<string>()
  for (const e of board.events || []) for (const c of e.competitions?.[0]?.competitors || []) playing.add(String(c.team?.abbreviation))
  const sameWeek = w.week === week
  const isBye = (p: MPlayer) => sameWeek ? !playing.has(p.pos === 'DEF' ? (DEF_NAMES[norm(p.name).split(' ').slice(-1)[0]] || p.nfl) : p.nfl) : byes.includes(p.nfl)
  const bad = (p: MPlayer) => /^(O|IR|IR-R|D|SUSP|NA)$/i.test(String(p.status || '')) || isBye(p) || (p.proj === 0 && !['BN', 'IR'].includes(p.slot))
  const bench = w.me.players.filter(p => p.slot === 'BN')
  const fits = (slot: string, b: MPlayer) => b.pos === slot || (slot === 'W/R/T' && ['WR', 'RB', 'TE'].includes(b.pos))
  const issues = w.me.players.filter(p => !['BN', 'IR', 'IR-R'].includes(p.slot) && (bad(p) || /^Q$/i.test(String(p.status || '')))).map(p => ({
    slot: p.slot, player: p.name, team: p.nfl, problem: isBye(p) ? 'on bye' : p.status === 'Q' ? 'questionable' : p.status === 'O' ? 'out' : String(p.status || 'not projected to play'),
    bench_options: bench.filter(b => fits(p.slot, b) && !bad(b)).sort((a, b) => b.proj - a.proj).map(b => `${b.name} (${b.pos}, proj ${b.proj}${b.status ? `, ${b.status}` : ''})`),
  }))
  return { week: w.week, team: w.me.team, issues, all_clear: !issues.length, note: 'From the saved screenshot; injury tags update when Omar drops a fresh one. He makes swaps in Yahoo.' }
}
