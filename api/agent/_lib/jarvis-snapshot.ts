// A live snapshot of Omar's day (calendar, money, tasks), kept fresh every few minutes and the
// moment he says "Hey Jarvis". It goes into Jarvis's prompt, so everyday questions ("what's on
// today", "who owes us", "what's overdue") are answered in one step, with no lookups.
import { getAdminClient } from './supabase-admin'
import { callTool } from './crm-tools'
import { listEvents } from './calendar-server'
import { growthStatus } from './growth'

const TZ = 'America/Edmonton'
const KEY = 'jarvis_snapshot'
const dayOf = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TZ })
/** 2026-12-22 -> "Tue Dec 22", so nobody has to work out the weekday */
const wd = (t: string) => String(t || '').replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m) => new Date(`${m}T12:00:00Z`).toLocaleDateString('en-CA', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).replace(/\./g, ''))
const clock = (d: Date) => d.toLocaleTimeString('en-CA', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).replace('a.m.', 'a.m.').replace('p.m.', 'p.m.')

export async function buildSnapshot(userId: string) {
  const t0 = Date.now()
  const today = dayOf(new Date())
  const tomorrow = dayOf(new Date(Date.now() + 86400000))
  const [ov, evs, g, team] = await Promise.all([
    callTool(userId, 'get_overview', {}).catch(() => null) as Promise<any>,
    listEvents(userId, today, tomorrow).catch(() => [] as any[]),
    growthStatus(userId).catch(() => null) as Promise<any>,
    import('./lead-lookup').then(m => m.teamTodayLine(userId)).catch(() => ''),
  ])
  const day = (d: string) => evs.filter((e: any) => e.date === d).map((e: any) => `${e.title} (${e.when.replace(/^[A-Za-z]{3}, [A-Za-z]{3} \d{1,2}, /, '')})${e.attendees?.length ? ` with ${e.attendees.length} guest${e.attendees.length === 1 ? '' : 's'}` : ''}`).join('; ') || 'nothing'
  const list = (xs: any[] | undefined, f: (x: any) => string, max = 8) => (xs || []).length ? `${(xs || []).slice(0, max).map(f).join('; ')}${(xs || []).length > max ? `; and ${(xs || []).length - max} more` : ''}` : 'none'
  const task = (t: any) => `${t.text}${t.client ? ` [${t.client}]` : ''}${t.due ? ` due ${t.due}` : ''}`
  const lines = [
    `Calendar today (${today}): ${day(today)}`,
    `Calendar tomorrow (${tomorrow}): ${day(tomorrow)}`,
    ov ? `Unpaid invoices: ${list(ov.invoices_unpaid, (i: any) => `${i.num} ${i.client || ''} ${i.total} due ${i.due}${i.overdue ? ' OVERDUE' : ''}`)}` : '',
    ov ? `Invoice drafts not sent: ${list(ov.invoices_draft_not_sent, (i: any) => `${i.num} ${i.client || ''} ${i.total}`)}` : '',
    ov?.hosting_invoices_scheduled?.length ? `Recurring invoices (hosting, ads management) waiting on their schedule or Omar's OK (not late): ${list(ov.hosting_invoices_scheduled, (i: any) => `${i.num} ${i.client || ''} ${i.total}`)}` : '',
    ov ? `Tasks due today: ${list(ov.due_today, task)}` : '',
    ov ? `Overdue (his, not waiting on anyone): ${(ov.overdue_tasks || []).length}: ${list(ov.overdue_tasks, task, 6)}. Overdue on prospects: ${(ov.overdue_prospect_tasks || []).length}.` : '',
    ov?.check_ins_due?.length ? `Waiting on others, check-in due: ${list(ov.check_ins_due, task, 6)}` : '',
    ov?.questions_for_omar?.length ? `Open yes/no questions for Omar: ${(ov.questions_for_omar || []).length}` : '',
    team || '',
    g ? `Money this month: collected $${g.collected}, invoiced $${g.booked}, MRR $${g.mrr_now ?? 'unknown'} (monthly billing only)${g.pipeline?.contract_balances_still_to_bill ? `, still to bill on contracts $${g.pipeline.contract_balances_still_to_bill}` : ''}` : '',
  ].filter(Boolean)
  const snap = { at: new Date().toISOString(), text: wd(lines.join('\n')), took_ms: Date.now() - t0 }
  const sb = getAdminClient()
  const value = JSON.stringify(snap)
  const { data: row } = await sb.from('settings').select('id').eq('user_id', userId).eq('key', KEY).maybeSingle()
  if (row) await sb.from('settings').update({ value }).eq('id', row.id)
  else await sb.from('settings').insert({ user_id: userId, key: KEY, value })
  return snap
}

/** The saved snapshot if it's recent enough, else null. */
export async function getSnapshot(userId: string, maxAgeMs = 6 * 60000): Promise<{ at: string; text: string } | null> {
  const { data } = await getAdminClient().from('settings').select('value').eq('user_id', userId).eq('key', KEY).maybeSingle()
  try {
    const s = data?.value ? JSON.parse(String(data.value)) : null
    return s && Date.now() - new Date(s.at).getTime() < maxAgeMs ? s : null
  } catch { return null }
}

export function snapshotBlock(s: { at: string; text: string } | null) {
  if (!s) return ''
  return `\n\nLive snapshot of his day as of ${clock(new Date(s.at))} (from the CRM and his Google Calendar):\n${s.text}\nWhen this answers the question (what's on today or tomorrow, who owes money, drafts, what's due or overdue, MRR), answer straight from it with no tool calls. It doesn't cover email, client details, ads or sites: use tools for those, and for anything he asks you to check again or change.`
}
