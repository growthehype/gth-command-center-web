// Jarvis's view into the leads the agents find. Omar asks by voice, so names come in the way
// they sound ("hi doe pizza" for High Dough): the search scores spelling and sound together
// (jarvis_find_leads in the database). Everything here only reads.
import { getAdminClient } from './supabase-admin'

const TZ = 'America/Edmonton'
const dayOf = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TZ })
const wd = (iso?: string | null) => iso ? new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString('en-CA', { timeZone: iso.length === 10 ? 'UTC' : TZ, weekday: 'short', month: 'short', day: 'numeric' }).replace(/\./g, '') : null

function offsetFor(date: string) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset' }).formatToParts(new Date(`${date}T12:00:00Z`))
  return (parts.find(p => p.type === 'timeZoneName')?.value || 'GMT-07:00').replace('GMT', '') || '-07:00'
}
/** Start of an Edmonton day, as an instant */
const startOf = (d: string) => new Date(`${d}T00:00:00${offsetFor(d)}`).toISOString()

function lead(l: any, steps: any[] = [], client?: string | null) {
  const e = l.enrichment_data || {}
  const sent = steps.filter(s => s.status === 'sent')
  const waiting = steps.filter(s => s.status !== 'sent' && s.status !== 'skipped')
  return {
    name: l.name, industry: l.industry || null, stage: l.stage,
    score: l.qualification_score ?? null, why: l.qualification_reason ? String(l.qualification_reason).slice(0, 300) : null,
    found_by: l.agent_name || null, found: wd(l.created_at),
    where: l.address || l.location || null, phone: l.phone || null, email: l.email || null, contact: l.contact_name || null,
    website: l.website || null, google_rating: l.rating ?? null, maps: l.google_maps_url || null,
    last_contact: wd(l.last_contact), next_follow_up: wd(l.next_follow_up),
    notes: l.notes ? String(l.notes).slice(0, 300) : null,
    homepage_preview: e.preview?.url || (e.preview?.slug ? `https://${e.preview.slug}.netlify.app` : null),
    lead_brief: e.brief?.status || null,
    emails: steps.length ? { sent: sent.length, waiting: waiting.length, last: sent.length ? `${wd(sent[sent.length - 1].executed_at)}: ${sent[sent.length - 1].subject || 'email'}` : null } : 'none yet',
    became_client: client || null,
  }
}

/**
 * Look up a lead by name (any spelling, as heard), or list what the agents found in a period.
 */
export async function findLead(userId: string, a: { query?: string; found?: string; days?: number; about?: string; stage?: string; limit?: number }) {
  const sb = getAdminClient()
  const q = String(a.query || '').trim()
  if (q) {
    const { data: hits, error } = await sb.rpc('jarvis_find_leads', { p_user: userId, p_q: q, p_limit: 6 })
    if (error) return { error: `Lead search failed: ${error.message}` }
    const best = (hits || [])[0]
    if (!best || best.score < 0.75) return { found: false, heard: q, closest: (hits || []).slice(0, 4).map((h: any) => h.name), note: 'No lead sounds like that. Read him the closest names and ask which one.' }
    // Close runners-up are other branches or near names: offer them, don't guess
    const close = (hits || []).filter((h: any) => h.id !== best.id && best.score - h.score < 0.2 && h.name !== best.name).slice(0, 3).map((h: any) => h.name)
    const { data: l } = await sb.from('outreach_leads').select('*').eq('id', best.id).single()
    const [{ data: steps }, { data: cl }] = await Promise.all([
      sb.from('outreach_steps').select('status, subject, executed_at, step_number').eq('lead_id', best.id).order('step_number'),
      l?.converted_client_id ? sb.from('clients').select('name').eq('id', l.converted_client_id).maybeSingle() : Promise.resolve({ data: null } as any),
    ])
    return { found: true, heard: q, lead: lead(l, steps || [], cl?.name), ...(close.length ? { also_sounds_like: close } : {}) }
  }

  // What the agents found in a period, optionally of one kind ("pizza", "dental", "roofing").
  // Each business appears once: copies are refused at the door.
  const today = dayOf(new Date())
  const period = String(a.found || (a.about || a.stage ? 'all' : 'today'))
  const days = Number(a.days) > 0 ? Math.min(3650, Math.round(Number(a.days)))
    : period === 'month' ? 30 : period === 'week' ? 7 : period === 'yesterday' ? 1 : period === 'all' ? 3650 : 0
  const fromDay = dayOf(new Date(Date.now() - days * 86400000))
  const from = startOf(fromDay), to = period === 'yesterday' ? startOf(today) : new Date().toISOString()
  const limit = Math.max(1, Math.min(40, Number(a.limit) || 15))
  const about = String(a.about || '').replace(/[%_,()]/g, ' ').trim().toLowerCase()
  // "pizza places" -> pizza; a word or its singular, in the name or the industry
  const word = about.replace(/\b(places?|shops?|businesses|companies|restaurants?|leads?)\b/g, '').trim().replace(/s$/, '')
  let query = sb.from('outreach_leads').select('*', { count: 'exact' }).eq('user_id', userId).gte('created_at', from).lt('created_at', to)
  if (word) query = query.or(`name.ilike.%${word}%,industry.ilike.%${word}%`)
  if (a.stage) query = query.ilike('stage', String(a.stage).replace(/[%_,]/g, ''))
  // Chains and leads Omar passed on are set aside as 'skipped': left out unless he asks for them
  else query = query.neq('stage', 'skipped')
  const [{ data: rows, count }, { data: runs }] = await Promise.all([
    query.order('qualification_score', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).limit(limit),
    sb.from('agent_runs').select('status, started_at').eq('user_id', userId).eq('agent_type', 'lead_gen').gte('started_at', from).lt('started_at', to).limit(500),
  ])
  const list = rows || []
  // A short list comes back in full, so any follow-up question is already answered
  let full: any[] = []
  if (list.length && list.length <= 6) {
    const { data: steps } = await sb.from('outreach_steps').select('lead_id, status, subject, executed_at, step_number').in('lead_id', list.map(l => l.id)).order('step_number')
    full = list.map(l => lead(l, (steps || []).filter(s => s.lead_id === l.id)))
  }
  return {
    period: days === 0 ? 'today' : period === 'yesterday' ? 'yesterday' : days >= 3650 ? 'all time' : `last ${days} days`,
    ...(word ? { kind: word } : {}), ...(a.stage ? { stage: a.stage } : {}),
    total: count || 0, searches_run: (runs || []).length,
    leads: full.length ? full : list.map(l => ({ name: l.name, industry: l.industry, where: l.address || l.location, stage: l.stage, score: l.qualification_score, why: l.qualification_reason ? String(l.qualification_reason).slice(0, 160) : null, phone: l.phone || null, email: l.email || null, website: l.website || null, google_rating: l.rating ?? null, found_by: l.agent_name, found: wd(l.created_at) })),
    ...((count || 0) > list.length ? { showing: `best ${list.length} of ${count}` } : {}),
    note: 'Each business appears once. Ask about any of them by name for its full record.',
  }
}

/** One line for the live snapshot: what the agents found and did today */
export async function teamTodayLine(userId: string) {
  const sb = getAdminClient()
  const from = startOf(dayOf(new Date()))
  const [{ data: leads, count }, { data: qa }, { count: ready }] = await Promise.all([
    sb.from('outreach_leads').select('name, qualification_score', { count: 'exact' }).eq('user_id', userId).gte('created_at', from).neq('stage', 'skipped').order('qualification_score', { ascending: false, nullsFirst: false }).limit(4),
    sb.from('qa_reviews').select('passed').eq('user_id', userId).gte('created_at', from).neq('agent', 'selftest').limit(500),
    sb.from('pending_messages').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('status', 'pending'),
  ])
  const passed = (qa || []).filter(r => r.passed).length
  return `Team today: Leads Zeppelin's prospector added ${count || 0} new lead${count === 1 ? '' : 's'}${(leads || []).length ? ` (best: ${(leads || []).map(l => `${l.name}${l.qualification_score != null ? ` ${l.qualification_score}` : ''}`).join(', ')})` : ''}; Notorious Q.C. checked ${(qa || []).length} piece${(qa || []).length === 1 ? '' : 's'} of work (${passed} passed); ${ready || 0} follow-up${ready === 1 ? '' : 's'} ready to send.`
}
