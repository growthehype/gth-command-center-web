// Amara's friendly invoice reminders. When an invoice is a few days past due and
// nobody has nudged in ten days, she drafts a short, warm note in the same email
// thread as the invoice. Iris checks it and it waits in "Ready for your OK":
// nothing goes to a client until Omar says send.
import { getAdminClient } from './supabase-admin'
import { askClaude } from './claude'
import { irisReviewText, lessonsFor } from './quality'
import { searchMessageMeta } from './gmail-server'

const money = (n: number) => `$${Number(n || 0).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const first = (s?: string | null) => String(s || '').trim().split(/\s+/)[0]?.replace(/[^A-Za-zÀ-ÿ'-]/g, '') || ''
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton' }).format(new Date())
const daysBetween = (a: string, b: string) => Math.round((new Date(`${b}T12:00:00Z`).getTime() - new Date(`${a}T12:00:00Z`).getTime()) / 86400000)

export async function draftInvoiceReminders(userId: string, max = 4): Promise<number> {
  const sb = getAdminClient()
  const d = today()
  const { data: invs } = await sb.from('invoices').select('id, num, amount, sent_date, due_date, status, notes, client_id').eq('user_id', userId).in('status', ['sent', 'overdue']).not('due_date', 'is', null).lte('due_date', new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10)).order('due_date').limit(20)
  if (!invs?.length) return 0
  const { data: prior } = await sb.from('pending_messages').select('reason, status, created_at').eq('user_id', userId).eq('kind', 'invoice_reminder').gte('created_at', new Date(Date.now() - 10 * 86400000).toISOString())
  const recent = new Set((prior || []).map(p => String(p.reason || '').split(' ')[0]))
  const { count: total } = await sb.from('pending_messages').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('kind', 'invoice_reminder').in('status', ['pending', 'held'])
  if ((total || 0) >= 6) return 0
  const lessons = await lessonsFor(userId, 'amara', 8).catch(() => [])
  let n = 0
  for (const inv of invs.filter(i => !recent.has(i.num)).slice(0, max)) {
    const { data: c } = await sb.from('clients').select('id, name, contact, email, billing_email, billing_cc').eq('id', inv.client_id).maybeSingle()
    const to = c?.billing_email || c?.email
    if (!c || !to) continue
    let notes: any = {}
    try { notes = JSON.parse(String(inv.notes || '{}')) } catch { notes = {} }
    const pay = String(notes.payment_instructions || 'E-transfer to omar@growthehype.ca')
    const late = daysBetween(inv.due_date, d)
    const sent = (await searchMessageMeta(userId, `in:sent "${inv.num}" newer_than:120d`, 3).catch(() => []))[0]
    // A payment already landed? Then no reminder (Interac notices mention the amount)
    const paid = await searchMessageMeta(userId, `(interac OR e-transfer OR "deposited") "${money(inv.amount).replace('$', '')}" newer_than:${Math.max(late + 10, 14)}d`, 2).catch(() => [])
    if (paid.length) continue
    const greet = first((c.billing_email && c.billing_email !== c.email ? c.billing_email.split('@')[0] : '') || c.contact) || 'there'
    const r = await askClaude({
      systemPrompt: `You are Amara, Director of Finance at Grow The Hype, writing a short invoice reminder in Omar's voice. Open with "Hey ${greet[0].toUpperCase() + greet.slice(1)}," and the point. Warm and easy: assume it slipped through, offer to resend or help, never pushy, no "due now", "overdue", "final notice" or guilt. Two to four short sentences. Mention the invoice number and amount exactly as given, and how to pay. Canadian spelling, no dashes as punctuation, no sign-off name (the signature is added). Return JSON {"body": string}.${lessons.length ? `\nLessons from Iris: ${lessons.join(' | ')}` : ''}`,
      messages: [{ role: 'user', content: `CLIENT: ${c.name}\nINVOICE: ${inv.num}, ${money(inv.amount)} including GST, sent ${inv.sent_date}, due ${inv.due_date} (${late} days ago)\nHOW TO PAY: ${pay}` }],
      maxTokens: 400, tier: 'write', temperature: 0.3,
    }).catch(() => null)
    const txt = (r?.content || []).filter((x: any) => x.type === 'text').map((x: any) => x.text).join('')
    let body = ''
    try { body = String(JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1)).body || '').trim() } catch { continue }
    if (body.length < 30) continue
    body = await import('./coaching').then(m => m.polish(userId, 'amara', 'invoice reminder', body, `Invoice ${inv.num} is ${money(inv.amount)} including GST, due ${inv.due_date}. Payment: ${pay}. Friendly, never pushy.`)).catch(() => body)
    const subject = sent?.subject ? (/^re:/i.test(sent.subject) ? sent.subject : `Re: ${sent.subject}`) : `Invoice ${inv.num} from Grow The Hype`
    const qa = await irisReviewText(userId, { agent: 'amara', kind: 'invoice_reminder', ref: `${c.name}: ${inv.num} reminder`, to, subject, text: body, facts: `Client ${c.name}. Invoice ${inv.num} is ${money(inv.amount)} including GST, sent ${inv.sent_date}, was due ${inv.due_date}, not paid yet. Payment: ${pay}. Omar's rule: invoice emails are friendly, never pushy, no "due now".` })
    await sb.from('pending_messages').insert({ user_id: userId, client_id: c.id, kind: 'invoice_reminder', to_email: to, cc: c.billing_cc || null, subject, body, thread_id: sent?.threadId || null, reason: `${inv.num} is ${late} days past due (${money(inv.amount)})`, status: qa.passed ? 'pending' : 'held', qa })
    if (qa.passed) n++
  }
  return n
}
