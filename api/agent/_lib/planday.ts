// "Plan my day": what deserves Omar's hours today, in order, fitted into the gaps
// in his calendar. Money and promises first, then what clients are waiting on,
// then the rest. Approvals that only he can give are listed apart, they take seconds.
import { getAdminClient } from './supabase-admin'
import { listEvents } from './calendar-server'

const TZ = 'America/Edmonton'
const ymd = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d)
const hm = (d: Date) => d.toLocaleTimeString('en-CA', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).replace('a.m.', 'am').replace('p.m.', 'pm')
const localMinutes = (d: Date) => { const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(d).split(':'); return Number(p[0]) * 60 + Number(p[1]) }

export async function planDay(userId: string, a: { date?: string; start?: string; end?: string } = {}) {
  const sb = getAdminClient()
  const today = ymd()
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(a.date || '')) ? String(a.date) : today
  const tomorrow = new Date(new Date(`${date}T12:00:00Z`).getTime() + 86400000).toISOString().slice(0, 10)
  const [{ data: tasks }, { data: clients }, { data: invs }, { count: approvals }, events] = await Promise.all([
    sb.from('tasks').select('id, text, due_date, priority, tags, client_id').eq('user_id', userId).eq('done', false).lte('due_date', tomorrow).order('due_date').limit(60),
    sb.from('clients').select('id, name, mrr, status').eq('user_id', userId),
    sb.from('invoices').select('num, amount, due_date, status, client_id').eq('user_id', userId).in('status', ['sent', 'overdue']).lt('due_date', date),
    sb.from('pending_messages').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('status', 'pending'),
    listEvents(userId, date, date).catch(() => [] as any[]),
  ])
  const cm = new Map((clients || []).map(c => [c.id, c]))
  const days = (d: string) => Math.round((new Date(`${date}T12:00:00Z`).getTime() - new Date(`${d}T12:00:00Z`).getTime()) / 86400000)
  const scored = (tasks || []).filter(t => !/waiting/i.test(String(t.tags || ''))).map(t => {
    const c = t.client_id ? cm.get(t.client_id) : null
    const late = t.due_date ? Math.max(0, days(t.due_date)) : 0
    let score = 10 + late * 3 + (t.priority === 'high' ? 8 : t.priority === 'medium' ? 3 : 0)
    const why: string[] = []
    if (late) why.push(`${late} day${late === 1 ? '' : 's'} late`)
    else if (t.due_date === date) why.push('due today')
    else why.push('due tomorrow')
    if (/invoice|deposit|payment|quote|proposal|contract|agreement|sign/i.test(t.text)) { score += 8; why.push('money') }
    if (/launch|go live|deploy|deadline|meeting|call/i.test(t.text)) { score += 4; why.push('time-bound') }
    if (c?.status === 'active') { score += 3 + Math.min(6, Number(c.mrr || 0) / 100); why.push(`${c.name}`) }
    else if (c?.status === 'prospect') { score += 4; why.push(`lead: ${c.name}`) }
    const mins = /website|site|homepage|concept|build|design|deck|video|edit/i.test(t.text) ? 90 : /email|call|reply|send|text|invoice/i.test(t.text) ? 15 : 45
    return { text: t.text, client: c?.name || null, score, why: why.join(', '), minutes: mins, priority: t.priority }
  }).sort((x, y) => y.score - x.score)

  // Free time: from now (or 9:00) to 18:00, around his meetings; the dog reminders are short and don't block
  const now = new Date()
  const startMin = date === today ? Math.max(localMinutes(now) + 10, toMin(a.start) ?? 9 * 60) : (toMin(a.start) ?? 9 * 60)
  const endMin = toMin(a.end) ?? 18 * 60
  const busy = (events as any[]).filter(e => e.start && e.end && !/snax|opie|dog|walk the/i.test(e.title)).map(e => [localMinutes(new Date(e.start)), localMinutes(new Date(e.end))] as [number, number]).sort((x, y) => x[0] - y[0])
  const gaps: [number, number][] = []
  let cur = startMin
  for (const [s, e] of busy) { if (s > cur) gaps.push([cur, Math.min(s, endMin)]); cur = Math.max(cur, e) }
  if (cur < endMin) gaps.push([cur, endMin])
  const usable = gaps.filter(([s, e]) => e - s >= 25)
  const fmt = (m: number) => { const h = Math.floor(m / 60), mm = m % 60; return `${((h + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}` }
  const iso = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  const plan: any[] = []
  const slots = usable.map(([s, e]) => ({ s, e }))
  for (const t of scored.slice(0, 10)) {
    const slot = slots.find(g => g.e - g.s >= Math.min(t.minutes, 45))
    if (!slot) break
    const len = Math.min(t.minutes, slot.e - slot.s)
    plan.push({ when: `${fmt(slot.s)} to ${fmt(slot.s + len)}`, start_time: iso(slot.s), minutes: len, task: t.text, client: t.client, why: t.why })
    slot.s += len + 10
  }
  return {
    date,
    meetings: (events as any[]).filter(e => !/snax|opie/i.test(e.title)).map(e => `${e.when}: ${e.title}`),
    plan,
    not_fitted: scored.slice(plan.length, plan.length + 6).map(t => `${t.text}${t.client ? ` (${t.client})` : ''}: ${t.why}`),
    quick_wins_only_you: [
      ...(approvals ? [`${approvals} email${approvals === 1 ? '' : 's'} waiting for your OK (say "read me the follow-ups")`] : []),
      ...(invs || []).map(i => `Invoice ${i.num} for ${cm.get(i.client_id)?.name || 'a client'} is past due`),
    ],
    free_time: usable.map(([s, e]) => `${fmt(s)} to ${fmt(e)}`),
    how_to_use: 'Say the plan in order, each with its time and the reason in a few words. If Omar says "book it", add each block with add_calendar_event (title "Focus: <task>", the date, start_time, duration_minutes).',
  }
}

function toMin(s?: string): number | null {
  const m = String(s || '').match(/^(\d{1,2}):(\d{2})$/)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}
