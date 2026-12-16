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
export async function weather(lat = 53.5412, lon = -113.2957, place = 'Sherwood Park', hoursAhead = 24) {
  const q = new URLSearchParams({
    latitude: String(lat), longitude: String(lon), timezone: TZ, forecast_days: '4',
    current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,precipitation',
    daily: 'temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max,snowfall_sum',
    hourly: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,precipitation_probability',
  })
  const j = await timed(`https://api.open-meteo.com/v1/forecast?${q}`)
  const c = j.current || {}, d = j.daily || {}, h = j.hourly || {}
  // The next hours, hour by hour (times are local, Edmonton). 24 by default, up to 96.
  const nowKey = new Date().toLocaleString('sv-SE', { timeZone: TZ }).slice(0, 13)
  const start = Math.max(0, (h.time || []).findIndex((t: string) => t.slice(0, 13) >= nowKey))
  const hours = (h.time || []).slice(start, start + Math.max(6, Math.min(96, hoursAhead))).map((t: string, k: number) => {
    const i = start + k
    const hr = Number(t.slice(11, 13))
    const day = t.slice(0, 10) === nowKey.slice(0, 10) ? '' : ` ${new Date(`${t.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-CA', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).replace(/\./g, '')}`
    return { at: t, time: `${hr % 12 || 12} ${hr < 12 ? 'a.m.' : 'p.m.'}${day}`, temp: Math.round(h.temperature_2m[i]), feels_like: Math.round(h.apparent_temperature[i]), sky: WMO[h.weather_code[i]] || '', wind_kmh: Math.round(h.wind_speed_10m[i]), chance_of_precip: h.precipitation_probability?.[i] ?? null }
  })
  return {
    place,
    now: { temp: Math.round(c.temperature_2m), feels_like: Math.round(c.apparent_temperature), sky: WMO[c.weather_code] || '', wind_kmh: Math.round(c.wind_speed_10m) },
    hours,
    days: (d.time || []).map((t: string, i: number) => ({
      date: t, high: Math.round(d.temperature_2m_max[i]), low: Math.round(d.temperature_2m_min[i]),
      sky: WMO[d.weather_code[i]] || '', chance_of_precip: d.precipitation_probability_max?.[i] ?? null, snow_cm: d.snowfall_sum?.[i] ? Math.round(d.snowfall_sum[i]) : 0,
    })),
  }
}


/** Coordinates for a place in an event's location ("Rogers Place, 10220 104 Ave NW, Edmonton, AB T5J 0H6" -> Edmonton). */
export async function placeFor(location: string): Promise<{ lat: number; lon: number; place: string } | null> {
  const parts = String(location || '').split(',').map(x => x.trim()).filter(Boolean)
  // Try the pieces that look like a town or city, last first (skip postal codes, provinces and street addresses)
  const tries = parts.reverse().filter(x => !/\d/.test(x) && !/^(AB|BC|SK|MB|ON|QC|Alberta|British Columbia|Canada)$/i.test(x) && x.length > 2).slice(0, 3)
  for (const name of tries) {
    try {
      const j = await timed(`https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name, count: '1', countryCode: 'CA', language: 'en' })}`, 3000)
      const r = j?.results?.[0]
      if (r) return { lat: r.latitude, lon: r.longitude, place: `${r.name}${r.admin1 ? `, ${r.admin1}` : ''}` }
    } catch { /* try the next piece */ }
  }
  return null
}

/** Omar says he's heading out (to an event on his calendar, a run, the gym): weather for when he'll actually be out, and the timing. */
export async function headingOut(userId: string, a: { what?: string; minutes_out?: number }, here: { lat: number; lon: number } | null = null) {
  const { listEvents } = await import('./calendar-server')
  const what = String(a.what || '').toLowerCase()
  const today = new Date().toLocaleDateString('en-CA', { timeZone: TZ })
  const later = new Date(Date.now() + 2 * 86400000).toLocaleDateString('en-CA', { timeZone: TZ })
  const evs = await listEvents(userId, today, later).catch(() => [] as any[])
  // The event he means: matching words, starting within the next 12 hours (or happening now)
  const words = what.split(/[^a-z0-9]+/).filter(w => w.length > 2 && !/^(the|for|game|going|heading|out|now|my|to)$/.test(w))
  const soon = evs.filter((e: any) => e.start && new Date(e.end || e.start).getTime() > Date.now() && new Date(e.start).getTime() - Date.now() < 36 * 3600000)
  const ev = soon.find((e: any) => words.some(w => `${e.title} ${e.location || ''}`.toLowerCase().includes(w))) || (/game|oilers|hockey/.test(what) ? soon.find((e: any) => /oilers|game|hockey|rogers/i.test(`${e.title} ${e.location || ''}`)) : null)
  const where = ev?.location ? await placeFor(ev.location) : null
  // Weather where he's going (the event), else right where he is (a run starts from his door), else Sherwood Park
  const w = await (where ? weather(where.lat, where.lon, where.place, 48) : here ? weather(here.lat, here.lon, 'where Omar is right now', 48) : weather(undefined, undefined, undefined, 48))
  const pick = (iso: string | undefined) => { if (!iso) return null; const key = new Date(iso).toLocaleString('sv-SE', { timeZone: TZ }).slice(0, 13); return w.hours.find((h: any) => h.at.slice(0, 13) >= key) || null }
  const out: any = { place: w.place, now: w.now }
  if (ev) {
    out.event = { title: ev.title, when: ev.when, location: ev.location || null }
    out.weather_when_it_starts = pick(ev.start)
    out.weather_when_it_ends = pick(ev.end)
  } else {
    // No event: a run, a walk, the gym. The next couple of hours.
    const mins = Math.max(15, Math.min(240, Number(a.minutes_out) || 60))
    out.next_hours = w.hours.slice(0, Math.ceil(mins / 60) + 1)
  }
  // Drive time with traffic, when Google Maps is connected and the event has a place
  if (ev?.location) {
    try {
      const { driveTime } = await import('./traffic')
      const d: any = await driveTime(userId, { to: ev.location, arrive_by: ev.start }, here)
      if (d?.minutes) out.drive = d
    } catch { /* drive time is a bonus */ }
  }
  if (/oilers|hockey|game|rogers/i.test(`${what} ${ev?.title || ''}`)) {
    try { const g = await teamSchedule('EDM'); if (g?.today) out.game = { opponent: g.today.opponent, when: g.today.when, home: g.today.home, venue: (g.today as any).venue || null, state: g.today.state } } catch { /* the game feed is a bonus */ }
  }
  out.say = out.drive?.minutes
    ? 'Two to four short sentences, like a friend at the door: the drive (minutes with traffic, any delay, a faster route if there is one, and when to leave), then what to wear for the feels-like temperature and wind for the whole time he is out (say the coldest part, e.g. the walk back after the game), and any snow or rain.'
    : 'Two or three short sentences, like a friend at the door: what to wear for the feels-like temperature and wind for the whole time he is out (say the coldest part, e.g. the walk back after the game), any snow or rain, and the one timing detail that matters (puck drop, when it ends). There is no drive time here, so never guess one.'
  return out
}
