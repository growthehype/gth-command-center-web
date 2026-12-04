// Omar's monthly target: what's in, what's booked, what's in the pipeline, the gap.
import { getAdminClient } from './supabase-admin'
import { projectBalances, recurringRevenue } from './recap'

const TZ = 'America/Edmonton'
const r2 = (n: number) => Math.round(n * 100) / 100

export async function getGoal(userId: string): Promise<{ monthly_revenue: number | null; mrr: number | null }> {
  const { data } = await getAdminClient().from('settings').select('value').eq('user_id', userId).eq('key', 'growth_goal').maybeSingle()
  try { const v = typeof data?.value === 'string' ? JSON.parse(data.value) : data?.value; return { monthly_revenue: Number(v?.monthly_revenue) || null, mrr: Number(v?.mrr) || null } } catch { return { monthly_revenue: null, mrr: null } }
}

export async function setGoal(userId: string, a: { monthly_revenue?: number; mrr?: number }) {
  const sb = getAdminClient()
  const cur = await getGoal(userId)
  const next = { monthly_revenue: a.monthly_revenue != null && a.monthly_revenue >= 0 ? Math.round(a.monthly_revenue) : cur.monthly_revenue, mrr: a.mrr != null && a.mrr >= 0 ? Math.round(a.mrr) : cur.mrr }
  const { data: row } = await sb.from('settings').select('id').eq('user_id', userId).eq('key', 'growth_goal').maybeSingle()
  if (row) await sb.from('settings').update({ value: JSON.stringify(next) }).eq('id', row.id)
  else await sb.from('settings').insert({ user_id: userId, key: 'growth_goal', value: JSON.stringify(next) })
  return { saved: true, goal: next }
}

/** This month against the goal. Money counts by invoice date; drafts don't count until sent. */
export async function growthStatus(userId: string) {
  const sb = getAdminClient()
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date())
  const [y, m, d] = today.split('-').map(Number)
  const first = `${today.slice(0, 7)}-01`
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const [goal, { data: invs }, balances, rr, { data: leads }] = await Promise.all([
    getGoal(userId),
    sb.from('invoices').select('num, amount, status, sent_date, paid_at, client_id').eq('user_id', userId).gte('sent_date', first).lte('sent_date', `${today.slice(0, 7)}-31`),
    projectBalances(userId).catch(() => null),
    recurringRevenue(userId).catch(() => null),
    sb.from('outreach_leads').select('name, stage, deal_value').eq('user_id', userId).in('stage', ['proposal', 'negotiation', 'meeting', 'qualified']).gt('deal_value', 0).limit(50),
  ])
  const sent = (invs || []).filter(i => i.status !== 'draft')
  const collected = r2(sent.filter(i => i.status === 'paid').reduce((s, i) => s + Number(i.amount), 0))
  const booked = r2(sent.reduce((s, i) => s + Number(i.amount), 0))
  const drafted = r2((invs || []).filter(i => i.status === 'draft').reduce((s, i) => s + Number(i.amount), 0))
  const pace = d > 0 ? r2((booked / d) * daysInMonth) : booked
  const target = goal.monthly_revenue
  const pipeline = {
    drafts_ready_to_send: drafted,
    contract_balances_still_to_bill: balances?.totals?.still_to_bill || 0,
    warm_leads: (leads || []).map(l => ({ name: l.name, stage: l.stage, value: Number(l.deal_value) })),
  }
  return {
    month: today.slice(0, 7), day: d, days_in_month: daysInMonth, days_left: daysInMonth - d,
    goal, collected, booked, drafted_not_sent: drafted, on_pace_for: pace,
    gap: target ? r2(Math.max(0, target - booked)) : null,
    pct_of_goal: target ? Math.round((booked / target) * 100) : null,
    mrr_now: rr?.mrr ?? null, mrr_gap: goal.mrr && rr ? r2(Math.max(0, goal.mrr - rr.mrr)) : null,
    pipeline,
    note: target ? undefined : 'No monthly goal set yet. Ask Omar for one, then save it with set_goal.',
  }
}
