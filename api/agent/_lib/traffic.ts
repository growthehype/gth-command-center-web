// Drive times with live traffic, from Google's Routes API (the same traffic as Google Maps).
// The key lives in Vault (Jarvis settings, Connections). Omar's home address lives in his settings.
// Guard rails: answers are cached for 5 minutes, and Jarvis stops at 100 lookups a day,
// on top of the daily limit set on the key in Google Cloud. 5,000 lookups a month are free.
import { getAdminClient } from './supabase-admin'

const TZ = 'America/Edmonton'
const DAILY_CAP = 100
const cache = new Map<string, { at: number; out: any }>()

export async function mapsKey(): Promise<string | null> {
  const { data } = await getAdminClient().rpc('integration_key_get', { n: 'maps_key' })
  return (data as string) || null
}

export async function homeAddress(userId: string): Promise<string> {
  const { data } = await getAdminClient().from('settings').select('value').eq('user_id', userId).eq('key', 'jarvis_home').maybeSingle()
  return String(data?.value || '').trim()
}
export async function setHomeAddress(userId: string, address: string) {
  const sb = getAdminClient()
  const value = String(address || '').replace(/\s+/g, ' ').trim().slice(0, 200)
  const { data: row } = await sb.from('settings').select('id').eq('user_id', userId).eq('key', 'jarvis_home').maybeSingle()
  if (row) await sb.from('settings').update({ value }).eq('id', row.id)
  else if (value) await sb.from('settings').insert({ user_id: userId, key: 'jarvis_home', value })
  return { saved: !!value }
}

/** Count today's lookups; false once the daily cap is reached. */
async function underCap(userId: string) {
  const sb = getAdminClient()
  const key = `maps_calls_${new Date().toLocaleDateString('en-CA', { timeZone: TZ })}`
  const { data: row } = await sb.from('settings').select('id, value').eq('user_id', userId).eq('key', key).maybeSingle()
  const n = Number(row?.value || 0)
  if (n >= DAILY_CAP) return false
  if (row) await sb.from('settings').update({ value: String(n + 1) }).eq('id', row.id)
  else await sb.from('settings').insert({ user_id: userId, key, value: '1' })
  return true
}

const secs = (d: any) => Number(String(d || '0s').replace('s', '')) || 0
const mins = (s: number) => Math.max(1, Math.round(s / 60))
// "Sherwood Park Mall" alone could match anywhere: keep it local unless a province or city is named
const local = (place: string) => /,|\b(AB|Alberta|BC|SK|Edmonton|Calgary|Sherwood Park|St\.? Albert|Jasper|Hinton)\b/i.test(place) ? place : `${place}, Alberta`

type Point = string | { lat: number; lon: number }
const waypoint = (p: Point, isDest = false) => typeof p === 'string' ? { address: isDest ? local(p) : p } : { location: { latLng: { latitude: p.lat, longitude: p.lon } } }

async function routes(key: string, from: Point, to: Point, departIso?: string) {
  const body: any = {
    origin: waypoint(from), destination: waypoint(to, true),
    travelMode: 'DRIVE', routingPreference: 'TRAFFIC_AWARE', computeAlternativeRoutes: true,
    regionCode: 'CA', units: 'METRIC', languageCode: 'en-CA',
  }
  if (departIso && new Date(departIso).getTime() > Date.now() + 60000) body.departureTime = new Date(departIso).toISOString()
  const r = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'routes.duration,routes.staticDuration,routes.distanceMeters,routes.description,routes.routeLabels' },
    body: JSON.stringify(body),
  })
  const j: any = await r.json().catch(() => ({}))
  if (!r.ok) {
    const m = String(j?.error?.message || r.status)
    if (/not been used|disabled|not enabled/i.test(m)) throw new Error('The Routes API is not turned on for that key in Google Cloud.')
    if (/API key not valid|invalid/i.test(m)) throw new Error('Google says that key is not valid.')
    if (/quota|rate/i.test(m)) throw new Error('The daily limit on the Google key has been reached.')
    throw new Error(`Google Maps: ${m.slice(0, 140)}`)
  }
  return (j.routes || []) as any[]
}

/** Check a key works before saving it (one lookup, Sherwood Park to Edmonton). */
export async function testMapsKey(key: string) {
  await routes(key, 'Sherwood Park, Alberta', 'Edmonton, Alberta')
  return true
}

/** How long the drive takes right now (or leaving at a given time), with traffic, and whether another route is faster. */
const HOME = /^(my )?(home|house|place|condo|apartment)$|^back home$|^my home$/i
const HERE = /^(here|where i am|my location|current location|me)$/i

export async function driveTime(userId: string, a: { to: string; from?: string; depart_at?: string; arrive_by?: string }, here: { lat: number; lon: number } | null = null) {
  const key = await mapsKey()
  if (!key) return { connected: false, note: 'Drive times are not set up yet. The Google Maps key goes in Jarvis settings, Connections.' }
  const toTxt = String(a.to || '').trim()
  if (!toTxt) return { error: 'Where to?' }
  const fromTxt = String(a.from || '').trim()
  const home = await homeAddress(userId)
  // "home" means his saved address; no start named means where he is right now (his phone), else home
  let to: Point = toTxt
  if (HOME.test(toTxt)) { if (!home) return { error: "Omar's home address isn't saved yet. It goes in Jarvis settings, Connections." }; to = home }
  let from: Point
  let fromLabel: string
  if (fromTxt && !HERE.test(fromTxt)) {
    if (HOME.test(fromTxt)) { if (!home) return { error: "Omar's home address isn't saved yet. It goes in Jarvis settings, Connections." }; from = home; fromLabel = 'home' } else { from = fromTxt; fromLabel = fromTxt }
  } else if (here) { from = { lat: here.lat, lon: here.lon }; fromLabel = 'where Omar is right now' }
  else if (HOME.test(toTxt)) return { error: "Jarvis can't see where Omar is right now. Turn on 'Use my location' in Jarvis settings, Connections (and allow location for the app), then ask again." }
  else { if (!home) return { error: "Omar's home address isn't saved yet. It goes in Jarvis settings, Connections." }; from = home; fromLabel = 'home' }
  const depart = a.depart_at || undefined
  const pk = (p: Point) => typeof p === 'string' ? p : `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`
  const ck = `${pk(from)}|${pk(to)}|${depart || ''}`.toLowerCase()
  const hit = cache.get(ck)
  if (hit && Date.now() - hit.at < 5 * 60000) return hit.out
  if (!(await underCap(userId))) return { error: `Jarvis has used today's ${DAILY_CAP} drive-time lookups. It resets at midnight.` }
  const rs = await routes(key, from, to, depart)
  if (!rs.length) return { error: `Google couldn't find a driving route to ${toTxt}.` }
  const best = rs.reduce((a2, b) => (secs(b.duration) < secs(a2.duration) ? b : a2), rs[0])
  const usual = rs[0]
  const t = secs(best.duration), normal = secs(best.staticDuration) || t
  const out: any = {
    from: fromLabel, to: to === home ? 'home' : local(toTxt),
    minutes: mins(t), minutes_without_traffic: mins(normal), traffic_delay_minutes: Math.max(0, mins(t) - mins(normal)),
    km: Math.round((best.distanceMeters || 0) / 100) / 10, route: best.description || null,
    when: depart ? `leaving ${new Date(depart).toLocaleString('en-CA', { timeZone: TZ, weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : 'leaving now',
  }
  if (best !== usual && secs(usual.duration) - t >= 180) out.faster_route = `${best.description || 'another route'} saves about ${mins(secs(usual.duration) - t)} minutes over ${usual.description || 'the usual way'}`
  if (a.arrive_by) {
    const leave = new Date(new Date(a.arrive_by).getTime() - t * 1000 - 10 * 60000)
    out.leave_by = leave.toLocaleTimeString('en-CA', { timeZone: TZ, hour: 'numeric', minute: '2-digit' })
    out.leave_by_note = 'Includes 10 minutes to park and walk in.'
  }
  cache.set(ck, { at: Date.now(), out })
  return out
}
