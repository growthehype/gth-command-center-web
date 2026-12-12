// Omar's Google Calendar, read and written on the server with the same Google
// connection the CRM already uses for Gmail (it was granted calendar access).
// Guests are added only when Omar asks for them; then Google emails them the invitation.
import { getAccessToken } from './gmail-server'

const TZ = 'America/Edmonton'
const API = 'https://www.googleapis.com/calendar/v3/calendars/primary/events'

/** Offset like -07:00 for a local Edmonton date/time (handles daylight saving). */
function offsetFor(date: string, time = '12:00') {
  const guess = new Date(`${date}T${time}:00Z`)
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset' }).formatToParts(guess)
  const off = parts.find(p => p.type === 'timeZoneName')?.value || 'GMT-07:00'
  return off.replace('GMT', '') || '-07:00'
}
const local = (iso: string) => new Date(iso).toLocaleString('en-CA', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

const OWN = /@growthehype\.(ca|com)$/i
/** Clean guest list: real addresses only, no duplicates, never Omar himself. */
function guests(list: unknown): string[] {
  const out = new Set<string>()
  for (const x of Array.isArray(list) ? list : []) {
    const e = String(x || '').trim().toLowerCase().replace(/^.*<|>.*$/g, '')
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/.test(e)) throw new Error(`"${x}" is not an email address. Find their email first (find_client or search_email).`)
    if (!OWN.test(e)) out.add(e)
  }
  if (out.size > 20) throw new Error('That is more than 20 guests. Check the list.')
  return [...out]
}
const meetLink = (e: any) => e?.hangoutLink || e?.conferenceData?.entryPoints?.find((p: any) => p.entryPointType === 'video')?.uri || undefined

async function gfetch(userId: string, url: string, init: RequestInit = {}) {
  const token = await getAccessToken(userId)
  const res = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) } })
  if (res.status === 403 || res.status === 401) throw new Error('Google Calendar access is not granted. Reconnect Google in the CRM (Inbox page) and allow Calendar.')
  if (!res.ok) throw new Error(`Google Calendar error ${res.status}`)
  return res.status === 204 ? null : res.json()
}

export async function listEvents(userId: string, startDate: string, endDate: string, search?: string) {
  const timeMin = new Date(`${startDate}T00:00:00${offsetFor(startDate, '00:00')}`).toISOString()
  const timeMax = new Date(`${endDate}T23:59:59${offsetFor(endDate, '23:59')}`).toISOString()
  const q = new URLSearchParams({ timeMin, timeMax, singleEvents: 'true', orderBy: 'startTime', maxResults: '250' })
  if (search) q.set('q', search)
  const data: any = await gfetch(userId, `${API}?${q}`)
  return (data?.items || []).filter((e: any) => e.status !== 'cancelled').map((e: any) => ({
    id: e.id,
    title: e.summary || '(no title)',
    when: e.start?.dateTime ? `${local(e.start.dateTime)} to ${new Date(e.end.dateTime).toLocaleTimeString('en-CA', { timeZone: TZ, hour: 'numeric', minute: '2-digit' })}` : `${e.start?.date} (all day)`,
    date: e.start?.dateTime ? new Date(e.start.dateTime).toLocaleDateString('en-CA', { timeZone: TZ }) : e.start?.date,
    location: e.location || undefined,
    start: e.start?.dateTime || undefined,
    end: e.end?.dateTime || undefined,
    attendees: (e.attendees || []).map((x: any) => String(x.email || '').toLowerCase()).filter(Boolean),
  }))
}

export async function createEvent(userId: string, a: { title: string; date: string; start_time?: string; end_time?: string; duration_minutes?: number; location?: string; notes?: string; repeat_days?: string[]; repeat_until?: string; attendees?: string[]; google_meet?: boolean }) {
  const title = String(a.title || '').trim().slice(0, 200)
  if (!title) throw new Error('Event title is required.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.date || '')) throw new Error('Date must be YYYY-MM-DD.')
  const body: any = { summary: title, location: a.location || undefined, description: a.notes || undefined, reminders: { useDefault: true } }
  if (a.start_time) {
    if (!/^\d{2}:\d{2}$/.test(a.start_time)) throw new Error('start_time must be HH:MM (24-hour).')
    const start = new Date(`${a.date}T${a.start_time}:00${offsetFor(a.date, a.start_time)}`)
    let end: Date
    if (a.end_time && /^\d{2}:\d{2}$/.test(a.end_time)) end = new Date(`${a.date}T${a.end_time}:00${offsetFor(a.date, a.end_time)}`)
    else end = new Date(start.getTime() + (Number(a.duration_minutes) > 0 ? Number(a.duration_minutes) : 60) * 60000)
    if (end <= start) throw new Error('The end time must be after the start time.')
    body.start = { dateTime: start.toISOString(), timeZone: TZ }
    body.end = { dateTime: end.toISOString(), timeZone: TZ }
  } else {
    const next = new Date(`${a.date}T12:00:00Z`); next.setUTCDate(next.getUTCDate() + 1)
    body.start = { date: a.date }; body.end = { date: next.toISOString().slice(0, 10) }
  }
  // Weekly routines ("walk Tue and Thu at 8") are one repeating event, not dozens of single ones
  const DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']
  const days = (Array.isArray(a.repeat_days) ? a.repeat_days : []).map(d => String(d).toUpperCase().slice(0, 2)).filter(d => DAYS.includes(d))
  if (days.length) {
    let until = /^\d{4}-\d{2}-\d{2}$/.test(a.repeat_until || '') ? a.repeat_until! : ''
    if (!until) { const u = new Date(`${a.date}T12:00:00Z`); u.setUTCDate(u.getUTCDate() + 12 * 7); until = u.toISOString().slice(0, 10) }
    body.recurrence = [`RRULE:FREQ=WEEKLY;BYDAY=${[...new Set(days)].join(',')};UNTIL=${until.replace(/-/g, '')}T235959Z`]
  }
  // Guests get Google's invitation email; with no guests nothing is emailed to anyone
  const invite = guests(a.attendees)
  if (invite.length) { body.attendees = invite.map(email => ({ email })); body.guestsCanSeeOtherGuests = true }
  const meet = a.google_meet === true || (a.google_meet !== false && invite.length > 0 && !a.location)
  if (meet) body.conferenceData = { createRequest: { requestId: `gth-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, conferenceSolutionKey: { type: 'hangoutsMeet' } } }
  const qs = new URLSearchParams({ sendUpdates: invite.length ? 'all' : 'none', ...(meet ? { conferenceDataVersion: '1' } : {}) })
  const e: any = await gfetch(userId, `${API}?${qs}`, { method: 'POST', body: JSON.stringify(body) })
  return { created: true, id: e.id, title: e.summary, when: e.start?.dateTime ? local(e.start.dateTime) : `${e.start?.date} (all day)`, repeats: days.length ? `weekly on ${days.join(', ')}` : undefined, invited: invite.length ? invite : undefined, invitations_sent: invite.length > 0, google_meet: meetLink(e), link: e.htmlLink }
}

export async function moveOrRenameEvent(userId: string, a: { event_id: string; title?: string; date?: string; start_time?: string; duration_minutes?: number; add_attendees?: string[]; remove_attendees?: string[]; google_meet?: boolean; notes?: string; location?: string }) {
  const cur: any = await gfetch(userId, `${API}/${encodeURIComponent(a.event_id)}`)
  const patch: any = {}
  if (a.title) patch.summary = String(a.title).slice(0, 200)
  if (a.date || a.start_time) {
    const date = a.date || (cur.start?.dateTime ? new Date(cur.start.dateTime).toLocaleDateString('en-CA', { timeZone: TZ }) : cur.start?.date)
    if (a.start_time || cur.start?.dateTime) {
      const time = a.start_time || new Date(cur.start.dateTime).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })
      const dur = Number(a.duration_minutes) > 0 ? Number(a.duration_minutes) : cur.start?.dateTime ? (new Date(cur.end.dateTime).getTime() - new Date(cur.start.dateTime).getTime()) / 60000 : 60
      const start = new Date(`${date}T${time}:00${offsetFor(date, time)}`)
      patch.start = { dateTime: start.toISOString(), timeZone: TZ }
      patch.end = { dateTime: new Date(start.getTime() + dur * 60000).toISOString(), timeZone: TZ }
    }
  }
  if (a.notes !== undefined) patch.description = String(a.notes).slice(0, 4000)
  if (a.location !== undefined) patch.location = String(a.location).slice(0, 300)
  // Guests: keep everyone already on it, add or drop the ones Omar named
  const have: any[] = cur.attendees || []
  const add = guests(a.add_attendees)
  const drop = new Set(guests(a.remove_attendees))
  const added = add.filter(x => !have.some(h => String(h.email).toLowerCase() === x))
  if (added.length || drop.size) {
    patch.attendees = [...have.filter(h => !drop.has(String(h.email).toLowerCase())), ...added.map(email => ({ email }))]
    patch.guestsCanSeeOtherGuests = true
  }
  const willHaveGuests = (patch.attendees || have).some((h: any) => !h.self)
  const meet = a.google_meet === true || (a.google_meet !== false && added.length > 0 && !meetLink(cur) && !cur.location && !a.location)
  if (meet && !meetLink(cur)) patch.conferenceData = { createRequest: { requestId: `gth-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, conferenceSolutionKey: { type: 'hangoutsMeet' } } }
  // Anyone on the meeting hears about a new guest list or a new time; a private event stays silent
  const qs = new URLSearchParams({ sendUpdates: willHaveGuests ? 'all' : 'none', ...(patch.conferenceData ? { conferenceDataVersion: '1' } : {}) })
  const e: any = await gfetch(userId, `${API}/${encodeURIComponent(a.event_id)}?${qs}`, { method: 'PATCH', body: JSON.stringify(patch) })
  const now = (e.attendees || []).filter((x: any) => !x.self).map((x: any) => String(x.email).toLowerCase())
  return { updated: true, title: e.summary, when: e.start?.dateTime ? local(e.start.dateTime) : e.start?.date, guests: now.length ? now : undefined, invited_now: added.length ? added : undefined, removed: drop.size ? [...drop] : undefined, guests_notified: willHaveGuests, google_meet: meetLink(e) }
}

/** Timed events that have already ended, with guests, for time tracking. */
export async function pastTimedEvents(userId: string, days: number) {
  const now = new Date()
  const q = new URLSearchParams({ timeMin: new Date(now.getTime() - days * 86400000).toISOString(), timeMax: now.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250' })
  const data: any = await gfetch(userId, `${API}?${q}`)
  return (data?.items || [])
    .filter((e: any) => e.status !== 'cancelled' && e.start?.dateTime && e.end?.dateTime && new Date(e.end.dateTime) <= now)
    .filter((e: any) => !(e.attendees || []).some((a: any) => a.self && a.responseStatus === 'declined'))
    .map((e: any) => ({
      id: String(e.id), title: String(e.summary || '(no title)'), description: String(e.description || '').slice(0, 300), location: e.location || '',
      start: e.start.dateTime as string, end: e.end.dateTime as string,
      minutes: Math.round((new Date(e.end.dateTime).getTime() - new Date(e.start.dateTime).getTime()) / 60000),
      guests: (e.attendees || []).filter((a: any) => !a.self && a.email).map((a: any) => String(a.email).toLowerCase()),
      date: new Date(e.start.dateTime).toLocaleDateString('en-CA', { timeZone: TZ }),
    }))
}
