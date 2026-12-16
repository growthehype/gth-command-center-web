// Where Omar is right now, from his phone or computer (the browser's own location, free, no API key).
// Sent with each Jarvis question so "how long to get home?" starts from where he actually is.
// It is used for that one answer and never saved.
export type Here = { lat: number; lon: number; acc: number; at: number }

const KEY = 'gth_jarvis_location'
let last: Here | null = null
let pending: Promise<Here | null> | null = null

export function locationOn(): boolean {
  try { return localStorage.getItem(KEY) !== 'off' } catch { return true }
}
export function setLocationOn(on: boolean) {
  try { localStorage.setItem(KEY, on ? 'on' : 'off') } catch { /* private mode */ }
  if (!on) last = null
}

function fetchHere(): Promise<Here | null> {
  if (!locationOn() || typeof navigator === 'undefined' || !navigator.geolocation) return Promise.resolve(null)
  if (pending) return pending
  pending = new Promise<Here | null>(resolve => {
    navigator.geolocation.getCurrentPosition(
      p => { last = { lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy || 0), at: Date.now() }; resolve(last) },
      () => resolve(null),
      { enableHighAccuracy: true, maximumAge: 60000, timeout: 10000 },
    )
  }).finally(() => { pending = null })
  return pending
}

/** Start finding him while he's still talking, so the answer doesn't wait on it. */
export function primeHere() {
  if (last && Date.now() - last.at < 60000) return
  fetchHere().catch(() => {})
}

/** His location for this question: a fresh fix if it comes quickly, else the last one from the past 10 minutes. */
export async function hereNow(waitMs = 1500): Promise<Here | null> {
  if (!locationOn()) return null
  if (last && Date.now() - last.at < 60000) return last
  const fresh = await Promise.race([fetchHere(), new Promise<null>(r => setTimeout(() => r(null), waitMs))])
  if (fresh) return fresh
  return last && Date.now() - last.at < 10 * 60000 ? last : null
}

/** Ask for permission (from a tap in settings). */
export async function askLocationPermission(): Promise<'granted' | 'denied' | 'unavailable'> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return 'unavailable'
  setLocationOn(true)
  const h = await fetchHere()
  return h ? 'granted' : 'denied'
}
