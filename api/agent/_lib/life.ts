// Omar's life outside the CRM, for Jarvis: the Oilers (or any NHL team) from the
// NHL's public schedule, and the weather in Sherwood Park from Open-Meteo.
// Both are free and need no key. Anything else (betting lines, news) goes
// through Jarvis's web search.

const TZ = 'America/Edmonton'
const timed = async (url: string, ms = 4000) => {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), ms)
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return await r.json()
  } finally { clearTimeout(t) }
}

const NHL = 'https://api-web.nhle.com/v1'
const localWhen = (iso: string) => new Date(iso).toLocaleString('en-CA', { timeZone: TZ, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace('a.m.', 'am').replace('p.m.', 'pm')
const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ })
const teamName = (t: any) => [t?.placeName?.default, t?.commonName?.default].filter(Boolean).join(' ') || t?.abbrev || ''

export type Game = {
  id: number; date: string; when: string; start: string; state: string; home: boolean
  opponent: string; opponent_abbrev: string; venue: string; tv: string[]
  us_abbrev: string; us_logo: string; opp_logo: string
  us: number | null; them: number | null; result: string | null
  live?: { period: string; clock: string } | null
}

// The NHL's own logo files, the version made for dark backgrounds
const logo = (t: any) => String(t?.darkLogo || (t?.abbrev ? `https://assets.nhle.com/logos/nhl/svg/${t.abbrev}_dark.svg` : ''))

function shape(g: any, team: string): Game {
  const home = g.homeTeam?.abbrev === team
  const us = home ? g.homeTeam : g.awayTeam
  const them = home ? g.awayTeam : g.homeTeam
  const done = ['FINAL', 'OFF'].includes(g.gameState)
  const a = typeof us?.score === 'number' ? us.score : null
  const b = typeof them?.score === 'number' ? them.score : null
  const last = g.gameOutcome?.lastPeriodType
  return {
    id: g.id, date: dayOf(g.startTimeUTC), when: localWhen(g.startTimeUTC), start: g.startTimeUTC, state: g.gameState, home,
    opponent: teamName(them), opponent_abbrev: them?.abbrev || '', venue: g.venue?.default || '',
    us_abbrev: us?.abbrev || team, us_logo: logo(us), opp_logo: logo(them),
    tv: (g.tvBroadcasts || []).filter((t: any) => t.countryCode === 'CA' || !t.countryCode).map((t: any) => t.network).filter(Boolean).slice(0, 4),
    us: a, them: b,
    result: done && a != null && b != null ? `${a > b ? 'Won' : 'Lost'} ${a}-${b}${last && last !== 'REG' ? ` (${last})` : ''}` : null,
  }
}

/** Last results, today's game (live score if it's on) and what's next, plus the standings line. */
export async function teamSchedule(teamIn = 'EDM') {
  const team = String(teamIn || 'EDM').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) || 'EDM'
  const j = await timed(`${NHL}/club-schedule-season/${team}/now`)
  const games: Game[] = (j.games || []).map((g: any) => shape(g, team))
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date())
  const played = games.filter(g => g.result)
  const upcoming = games.filter(g => !g.result && g.date >= today)
  const todayGame = games.find(g => g.date === today) || null
  if (todayGame && ['LIVE', 'CRIT'].includes(todayGame.state)) {
    try {
      const box = await timed(`${NHL}/gamecenter/${todayGame.id}/boxscore`, 3000)
      const home = box.homeTeam?.abbrev === team
      todayGame.us = (home ? box.homeTeam : box.awayTeam)?.score ?? todayGame.us
      todayGame.them = (home ? box.awayTeam : box.homeTeam)?.score ?? todayGame.them
      const p = box.periodDescriptor
      todayGame.live = { period: p?.periodType === 'OT' ? 'overtime' : p?.periodType === 'SO' ? 'shootout' : p?.number ? `period ${p.number}` : '', clock: box.clock?.inIntermission ? 'intermission' : box.clock?.timeRemaining || '' }
    } catch { /* score shows on the next refresh */ }
  }
  let standing: any = null
  try {
    const st = await timed(`${NHL}/standings/now`, 3000)
    const row = (st.standings || []).find((r: any) => r.teamAbbrev?.default === team)
    if (row) standing = {
      record: `${row.wins}-${row.losses}-${row.otLosses}`, points: row.points, games_played: row.gamesPlayed,
      division: row.divisionName, division_place: row.divisionSequence, conference_place: row.conferenceSequence,
      streak: row.streakCode && row.streakCount ? `${row.streakCode}${row.streakCount}` : null,
    }
  } catch { /* standings are a bonus */ }
  return {
    team, today: todayGame, next: upcoming.find(g => g !== todayGame) || null,
    upcoming: upcoming.slice(0, 5), recent: played.slice(-5).reverse(), standing,
    note: 'Betting lines are not in this feed; use web search for odds.',
  }
}

const WMO: Record<number, string> = {
  0: 'clear', 1: 'mostly clear', 2: 'partly cloudy', 3: 'cloudy', 45: 'foggy', 48: 'freezing fog',
  51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle', 56: 'freezing drizzle', 57: 'freezing drizzle',
  61: 'light rain', 63: 'rain', 65: 'heavy rain', 66: 'freezing rain', 67: 'freezing rain',
  71: 'light snow', 73: 'snow', 75: 'heavy snow', 77: 'snow grains', 80: 'rain showers', 81: 'rain showers', 82: 'heavy showers',
  85: 'snow showers', 86: 'heavy snow showers', 95: 'thunderstorms', 96: 'thunderstorms with hail', 99: 'thunderstorms with hail',
}

/** Weather now and the next few days. Sherwood Park unless another place's coordinates are given. */
export async function weather(lat = 53.5412, lon = -113.2957, place = 'Sherwood Park') {
  const q = new URLSearchParams({
    latitude: String(lat), longitude: String(lon), timezone: TZ, forecast_days: '4',
    current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,precipitation',
    daily: 'temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max,snowfall_sum',
  })
  const j = await timed(`https://api.open-meteo.com/v1/forecast?${q}`)
  const c = j.current || {}, d = j.daily || {}
  return {
    place,
    now: { temp: Math.round(c.temperature_2m), feels_like: Math.round(c.apparent_temperature), sky: WMO[c.weather_code] || '', wind_kmh: Math.round(c.wind_speed_10m) },
    days: (d.time || []).map((t: string, i: number) => ({
      date: t, high: Math.round(d.temperature_2m_max[i]), low: Math.round(d.temperature_2m_min[i]),
      sky: WMO[d.weather_code[i]] || '', chance_of_precip: d.precipitation_probability_max?.[i] ?? null, snow_cm: d.snowfall_sum?.[i] ? Math.round(d.snowfall_sum[i]) : 0,
    })),
  }
}
