// Client health: who's slipping and who's ready for more. Built only from what
// the CRM and Gmail actually show, with the reasons spelled out.
import { getAdminClient } from './supabase-admin'

const TZ = 'America/Edmonton'
const daysSince = (iso?: string | null) => iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : null

export async function clientHealth(userId: string) {
  const sb = getAdminClient()
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date())
  const [{ data: clients }, { data: tasks }, { data: invs }, { data: plans }, { data: acts }] = await Promise.all([
    sb.from('clients').select('id, name, status, mrr, service, last_activity, created_at').eq('user_id', userId).eq('status', 'active'),
    sb.from('tasks').select('client_id, text, due_date, tags, done').eq('user_id', userId).eq('done', false),
    sb.from('invoices').select('client_id, num, amount, status, due_date, sent_date, paid_at').eq('user_id', userId),
    sb.from('hosting_plans').select('client_id, cadence, status').eq('user_id', userId).eq('status', 'active'),
    sb.from('activity_log').select('entity_id, timestamp').eq('user_id', userId).gte('timestamp', new Date(Date.now() - 60 * 86400000).toISOString()).limit(2000),
  ])
  const lastAct = new Map<string, string>()
  for (const a of acts || []) if (a.entity_id && (!lastAct.get(a.entity_id) || a.timestamp > lastAct.get(a.entity_id)!)) lastAct.set(a.entity_id, a.timestamp)
  const rows = (clients || []).map(c => {
    const mine = (tasks || []).filter(t => t.client_id === c.id)
    const waitingLate = mine.filter(t => (t.tags || '').includes('waiting') && t.due_date && t.due_date < today)
    const ourLate = mine.filter(t => !(t.tags || '').includes('waiting') && t.due_date && t.due_date < today)
    const ci = (invs || []).filter(i => i.client_id === c.id)
    const late = ci.filter(i => ['sent', 'overdue'].includes(i.status) && i.due_date && i.due_date < today)
    const paid = ci.filter(i => i.status === 'paid' && i.paid_at && i.sent_date)
    const avgDaysToPay = paid.length ? Math.round(paid.reduce((s, i) => s + Math.max(0, (new Date(i.paid_at!).getTime() - new Date(i.sent_date!).getTime()) / 86400000), 0) / paid.length) : null
    const quiet = daysSince(lastAct.get(c.id) || c.last_activity)
    let score = 100
    const reasons: string[] = []
    if (waitingLate.length) { score -= Math.min(30, waitingLate.length * 12); reasons.push(`${waitingLate.length} overdue approval${waitingLate.length === 1 ? '' : 's'} from them (${waitingLate[0].text})`) }
    if (late.length) { score -= Math.min(30, late.length * 15); reasons.push(`${late.length} late invoice${late.length === 1 ? '' : 's'}`) }
    if (ourLate.length) { score -= Math.min(20, ourLate.length * 5); reasons.push(`${ourLate.length} of our tasks past due`) }
    if (quiet != null && quiet > 21) { score -= quiet > 45 ? 20 : 10; reasons.push(`no activity in ${quiet} days`) }
    if (avgDaysToPay != null && avgDaysToPay > 30) { score -= 5; reasons.push(`pays in about ${avgDaysToPay} days on average`) }
    const monthly = Number(c.mrr) > 0 || (plans || []).some(p => p.client_id === c.id && p.cadence === 'monthly')
    const longStanding = (daysSince(c.created_at) || 0) > 60
    const upsell = score >= 85 && !monthly && longStanding && paid.length >= 1 ? 'Healthy, pays, and has no monthly plan with us: a good fit to offer ongoing support (hosting and care, ads, or content).' : null
    return { client: c.name, score: Math.max(0, score), status: score >= 80 ? 'healthy' : score >= 60 ? 'watch' : 'at risk', reasons, avg_days_to_pay: avgDaysToPay, quiet_days: quiet, upsell }
  }).sort((a, b) => a.score - b.score)
  return { at_risk: rows.filter(r => r.status === 'at risk'), watch: rows.filter(r => r.status === 'watch'), healthy_count: rows.filter(r => r.status === 'healthy').length, upsell_ready: rows.filter(r => r.upsell).map(r => ({ client: r.client, why: r.upsell })), all: rows }
}
