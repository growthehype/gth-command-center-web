// Billing intelligence for Jarvis and the Claude connector.
// billingCheck lines a client's invoices up against the Interac e-Transfers in
// Omar's Gmail, so it can say "Primo paid you 4 times but only 1 invoice is on
// file" or "JC03 was paid but is still a draft". createInvoices fills the gaps;
// emailInvoices sends (or drafts) invoices from Omar's Gmail with his signature.
// Nothing is emailed unless Omar asked for it to be sent.
import { getAdminClient } from './supabase-admin'
import { searchMessageMeta, sendEmail, createDraft } from './gmail-server'
import { generateInvoicePDF } from './invoice-pdf'
import { rebuildSaved } from './hosting'
import { irisReviewInvoices, lessonsFor } from './quality'
import { askClaude } from './claude'

const TZ = 'America/Edmonton'
const EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}$/i
const money = (n: number) => '$' + Number(n || 0).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const r2 = (n: number) => Math.round(n * 100) / 100
const dayOf = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
const monthName = (d: string) => new Date(d.slice(0, 7) + '-15T12:00:00Z').toLocaleDateString('en-CA', { timeZone: 'UTC', month: 'long', year: 'numeric' })
const daysBetween = (a: string, b: string) => Math.abs((new Date(a + 'T12:00:00Z').getTime() - new Date(b + 'T12:00:00Z').getTime()) / 86400000)
const DEFAULT_FROM = { from_name: 'Grow The Hype Inc.', from_email: 'omar@growthehype.ca', from_phone: '7809664986', from_address: '983 Lamb Crescent Northwest, Edmonton, Alberta T6R 2X8, Canada', from_website: 'www.growthehype.ca', gst_number: '720385129 RT0001' }

export type Payment = { date: string; amount: number; from: string; message_id: string }

const FREE_MAIL = /^(gmail|hotmail|outlook|live|yahoo|icloud|me|msn|shaw|telus|rogers|sympatico|bell|aol|protonmail|proton)$/i
/**
 * Names a client might pay under: the first words of the client name, plus their email domain
 * (Healthy Bedroom pays as ARAAM INC., and bills go to @araaminc.com).
 */
export function payerKeys(c: { name: string; email?: string | null; billing_email?: string | null }): string[] {
  const keys: string[] = []
  const words = c.name.replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !/^(the|and|inc|ltd|llp|corp)$/i.test(w))
  if (words.length) keys.push(words.slice(0, 2).join(' '))
  for (const e of [c.email, c.billing_email]) {
    for (const addr of String(e || '').split(/[,;\s]+/)) {
      const stem = (addr.split('@')[1] || '').split('.')[0].toLowerCase()
      if (!stem || FREE_MAIL.test(stem)) continue
      const core = stem.replace(/(inc|ltd|corp|co|llp|group)$/i, '')
      for (const k of [stem, core]) if (k.length > 3 && !keys.some(x => x.toLowerCase() === k)) keys.push(k)
    }
  }
  return keys.slice(0, 4)
}
/** Does an e-Transfer sender name belong to this client? */
export function payerMatches(sender: string, keys: string[]) {
  const s = sender.toLowerCase().replace(/[^a-z0-9 ]/g, ' ')
  const squash = s.replace(/\s+/g, '')
  return keys.some(k => { const kk = k.toLowerCase(); const first = kk.split(' ')[0]; return s.includes(first) || squash.includes(kk.replace(/\s+/g, '')) })
}

/** Interac e-Transfers from this client found in Omar's Gmail (last 18 months). */
export async function etransfersFrom(userId: string, clientName: string, extra: { email?: string | null; billing_email?: string | null } = {}): Promise<Payment[]> {
  const keys = payerKeys({ name: clientName, ...extra })
  if (!keys.length) return []
  const seen = new Set<string>()
  const out: Payment[] = []
  for (const key of keys) {
    const msgs = await searchMessageMeta(userId, `from:notify@payments.interac.ca "${key}" newer_than:18m`, 80).catch(() => [])
    for (const m of msgs) {
      if (seen.has(m.id)) continue
      const hit = m.subject.match(/received \$([\d,]+\.\d{2}) from (.+?) and/i)
      if (!hit) continue
      const sender = hit[2].trim()
      if (!payerMatches(sender, keys)) continue
      seen.add(m.id)
      out.push({ date: dayOf(new Date(m.internalDate)), amount: Number(hit[1].replace(/,/g, '')), from: sender, message_id: m.id })
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date))
}

/** When Omar sent an invoice himself from Gmail, the CRM still shows it as a draft. Find it in his sent mail. */
async function sentInGmail(userId: string, num: string, issued?: string | null): Promise<string | null> {
  // Only mail sent on or after the invoice date (the number is often only in the PDF's file name)
  const since = /^\d{4}-\d{2}-\d{2}$/.test(String(issued || '')) ? String(issued).replace(/-/g, '/') : null
  const msgs = await searchMessageMeta(userId, `in:sent "${num}" ${since ? `after:${since}` : 'newer_than:60d'}`, 5).catch(() => [])
  const t = (x: string) => { const n = Number(x); return Number.isFinite(n) && n > 0 ? n : Date.parse(x) }
  const first = msgs.sort((a, b) => t(a.internalDate) - t(b.internalDate))[0]
  return first ? dayOf(new Date(t(first.internalDate))) : null
}

/** A client's invoices next to the payments in Gmail, with what doesn't line up. */
export async function billingCheck(userId: string, client: { id: string; name: string; email?: string | null; contact?: string | null }) {
  const sb = getAdminClient()
  const { data: bill } = await sb.from('clients').select('email, billing_email, billing_cc').eq('id', client.id).maybeSingle()
  const [{ data: invs }, { data: plan }, payments] = await Promise.all([
    sb.from('invoices').select('id, num, amount, status, sent_date, due_date, paid_at, notes').eq('user_id', userId).eq('client_id', client.id).order('sent_date'),
    sb.from('hosting_plans').select('cadence, amount, tax_rate, description, next_date, send_to, cc, contact_name, status').eq('user_id', userId).eq('client_id', client.id).eq('status', 'active').order('created_at').limit(1).maybeSingle(),
    etransfersFrom(userId, client.name, { email: client.email || bill?.email, billing_email: bill?.billing_email }),
  ])
  const invoices = (invs || []).map(i => ({ ...i, amount: Number(i.amount) }))
  const used = new Set<string>()
  const matched: { payment: Payment; invoice: string }[] = []
  const unmatched: Payment[] = []
  // Pair payments and invoices of the same amount, closest dates first across all of them
  const pairs: { p: Payment; i: any; gap: number }[] = []
  for (const p of payments) for (const i of invoices) {
    if (Math.abs(i.amount - p.amount) >= 0.01) continue
    const gap = daysBetween(p.date, (i.paid_at ? dayOf(new Date(i.paid_at)) : i.sent_date) || p.date)
    if (gap <= 75) pairs.push({ p, i, gap })
  }
  pairs.sort((a, b) => a.gap - b.gap)
  const paidUsed = new Set<Payment>()
  for (const x of pairs) {
    if (used.has(x.i.id) || paidUsed.has(x.p)) continue
    used.add(x.i.id); paidUsed.add(x.p); matched.push({ payment: x.p, invoice: x.i.num })
  }
  for (const p of payments) if (!paidUsed.has(p)) unmatched.push(p)
  const byNum = new Map(invoices.map(i => [i.num, i]))
  const paidButNotMarked = matched.filter(m => byNum.get(m.invoice)?.status !== 'paid').map(m => ({ invoice: m.invoice, status: byNum.get(m.invoice)!.status, paid_on: m.payment.date, amount: money(m.payment.amount) }))
  const suggestions: string[] = []
  if (paidButNotMarked.length) suggestions.push(`Mark ${paidButNotMarked.map(x => x.invoice).join(', ')} paid (payment found in Gmail).`)
  if (unmatched.length) suggestions.push(`${unmatched.length} payment${unmatched.length === 1 ? '' : 's'} with no invoice on file: offer to create ${unmatched.length === 1 ? 'that invoice' : 'those invoices'} (marked paid) and email them to the client as a set.`)
  // A "draft" Omar already emailed himself from Gmail is really sent: fix the record instead of offering to send it again
  const emailedByHand: string[] = []
  for (const i of invoices.filter(x => x.status === 'draft')) {
    const day = await sentInGmail(userId, i.num, i.sent_date)
    if (!day) continue
    await sb.from('invoices').update({ status: 'sent' }).eq('id', i.id).eq('status', 'draft')
    i.status = 'sent'; emailedByHand.push(`${i.num} (emailed ${day})`)
  }
  const neverSent = invoices.filter(i => i.status === 'draft')
  if (neverSent.length) suggestions.push(`${neverSent.map(i => i.num).join(', ')} ${neverSent.length === 1 ? 'was' : 'were'} never emailed: offer to email ${neverSent.length === 1 ? 'it' : 'them'} to the client.`)
  return {
    client: client.name, contact: client.contact || null, email: plan?.send_to || bill?.billing_email || client.email || null, cc: plan?.cc || bill?.billing_cc || null,
    hosting_plan: plan ? { cadence: plan.cadence, amount_before_gst: money(Number(plan.amount)), description: plan.description, next_invoice: plan.next_date } : null,
    invoices: invoices.map(i => ({ num: i.num, total: money(i.amount), status: i.status, issued: i.sent_date, paid: i.paid_at ? dayOf(new Date(i.paid_at)) : null })),
    payments_in_gmail: payments.map(p => ({ date: p.date, amount: money(p.amount), from: p.from, matches_invoice: matched.find(m => m.payment === p)?.invoice || null })),
    paid_but_not_marked: paidButNotMarked,
    emailed_from_gmail: emailedByHand.length ? emailedByHand : undefined,
    payments_without_invoice: unmatched.map(p => ({ date: p.date, amount: money(p.amount), month: monthName(p.date) })),
    suggestions,
    note: 'Payments are read from Interac e-Transfer notices in Gmail, under the client name or their email domain. Cheques, cash or other payment methods will not show here. An invoice only counts as never emailed when it is not in his sent mail either.',
  }
}

async function nextNum(userId: string, clientId: string, clientName: string) {
  const sb = getAdminClient()
  const { data } = await sb.from('invoices').select('num').eq('user_id', userId).eq('client_id', clientId)
  const seen = (data || []).map(r => String(r.num).match(/^([A-Z]+)\d+$/i)?.[1]?.toUpperCase()).filter(Boolean) as string[]
  const pre = seen[seen.length - 1] || clientName.split(/[^A-Za-z]+/).filter(w => w && !/^(and|the|of|inc|ltd|llp)$/i.test(w)).map(w => w[0]).join('').toUpperCase().slice(0, 4) || 'GTH'
  const { data: all } = await sb.from('invoices').select('num').eq('user_id', userId).ilike('num', `${pre}%`)
  const max = Math.max(0, ...(all || []).map(r => Number(String(r.num).slice(pre.length)) || 0).filter(n => Number.isFinite(n)))
  return { pre, next: max + 1 }
}

/**
 * Create invoices for payments that have none (marked paid on the day the money
 * arrived) or for months that were never billed. Uses the client's hosting plan
 * wording and amount when the payment matches it.
 */
export async function createInvoices(userId: string, client: { id: string; name: string; email?: string | null; contact?: string | null }, items: { date: string; amount_total: number; description?: string; paid?: boolean }[]) {
  const sb = getAdminClient()
  if (!items.length) throw new Error('Nothing to create.')
  const { data: plan } = await sb.from('hosting_plans').select('id, cadence, amount, tax_rate, description, payment_instructions, contact_name, send_to, bill_day').eq('user_id', userId).eq('client_id', client.id).eq('status', 'active').order('created_at').limit(1).maybeSingle()
  const { data: last } = await sb.from('invoices').select('notes').eq('user_id', userId).not('notes', 'is', null).order('created_at', { ascending: false }).limit(1)
  let from: any = {}
  try { from = { ...DEFAULT_FROM, ...JSON.parse(last?.[0]?.notes || '{}') } } catch { from = DEFAULT_FROM }
  let { pre, next } = await nextNum(userId, client.id, client.name)
  const made: any[] = []
  for (const it of items.sort((a, b) => a.date.localeCompare(b.date))) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(it.date) || !(it.amount_total > 0)) throw new Error('Each invoice needs a date (YYYY-MM-DD) and a total above 0.')
    const tax = plan ? Number(plan.tax_rate) : 5
    const planTotal = plan ? r2(Number(plan.amount) * (1 + tax / 100)) : null
    const sub = planTotal && Math.abs(planTotal - it.amount_total) < 0.01 ? Number(plan!.amount) : r2(it.amount_total / (1 + tax / 100))
    const desc = it.description || (plan ? `${plan.description}: ${monthName(it.date)}` : `Services: ${monthName(it.date)}`)
    const num = pre + String(next++).padStart(2, '0')
    const total = r2(sub * (1 + tax / 100))
    const notes = {
      line_items: [{ description: desc, qty: 1, rate: sub }], tax_rate: tax, tax_label: 'GST', gst_number: from.gst_number || DEFAULT_FROM.gst_number, currency: 'CAD',
      payment_terms: 'Due on Receipt', payment_instructions: plan?.payment_instructions || 'E-transfer to omar@growthehype.ca', terms_text: '', memo: `Thank you, ${(plan?.contact_name || client.contact || client.name).split(/\s+/)[0]}.`,
      from_name: from.from_name, from_email: from.from_email, from_phone: from.from_phone, from_address: from.from_address, from_website: from.from_website,
      client_phone: '', client_address: '', client_contact_name: plan?.contact_name || client.contact || '', created_by: 'claudia',
      ...(plan && planTotal && Math.abs(planTotal - it.amount_total) < 0.01 ? { hosting_plan_id: plan.id, hosting_period: it.date.slice(0, 8) + String(plan.bill_day || 1).padStart(2, '0') } : {}),
    }
    const paid = it.paid !== false
    const { data, error } = await sb.from('invoices').insert({
      user_id: userId, client_id: client.id, num, amount: total, sent_date: it.date, due_date: it.date,
      status: paid ? 'paid' : 'draft', paid_at: paid ? new Date(`${it.date}T12:00:00-07:00`).toISOString() : null, notes: JSON.stringify(notes),
    }).select('id').single()
    if (error) throw new Error(error.message)
    // Claim the hosting period so the daily billing job never invoices it again
    if ((notes as any).hosting_plan_id) await sb.from('hosting_log').insert({ user_id: userId, plan_id: plan!.id, period: (notes as any).hosting_period, kind: 'invoice', invoice_id: data.id, detail: 'created by Claudia for a past payment' }).then(() => {}, () => {})
    made.push({ id: data.id, num, total: money(total), date: it.date, status: paid ? 'paid' : 'draft', for: desc })
  }
  await sb.from('activity_log').insert({ user_id: userId, type: 'invoice', entity: 'client', entity_id: client.id, description: `${client.name}: created ${made.length} invoice${made.length === 1 ? '' : 's'} (${made.map(m => m.num).join(', ')})${made.every(m => m.status === 'paid') ? ', marked paid' : ''}`, timestamp: new Date().toISOString() }).then(() => {}, () => {})
  return made
}

/** The PDF for a saved invoice, rebuilt from what is stored so it matches the CRM exactly. */
export async function invoicePdfFor(userId: string, inv: any, clientName: string, clientEmail: string) {
  const n = (() => { try { return JSON.parse(inv.notes || '{}') } catch { return {} } })()
  if (n.hosting_plan_id && n.created_by !== 'claudia') {
    try { const { b } = await rebuildSaved(userId, inv.id); return b.pdfBase64 } catch { /* fall back to the stored lines */ }
  }
  const lines = Array.isArray(n.line_items) && n.line_items.length ? n.line_items : [{ description: 'Services', qty: 1, rate: r2(Number(inv.amount) / 1.05) }]
  const pdf = generateInvoicePDF({
    invoiceNum: inv.num, date: inv.sent_date, dueDate: inv.due_date || inv.sent_date, status: inv.status,
    fromName: n.from_name || DEFAULT_FROM.from_name, fromEmail: n.from_email || DEFAULT_FROM.from_email, fromPhone: n.from_phone || DEFAULT_FROM.from_phone,
    fromAddress: n.from_address && n.from_address.includes(',') ? n.from_address : DEFAULT_FROM.from_address, fromWebsite: n.from_website || DEFAULT_FROM.from_website, gstNumber: n.gst_number || DEFAULT_FROM.gst_number,
    clientName, clientEmail, clientContactName: n.client_contact_name || undefined,
    lineItems: lines, taxRate: Number(n.tax_rate ?? 5), taxLabel: n.tax_label || 'GST', currency: n.currency || 'CAD',
    paymentTerms: inv.status === 'paid' ? 'Paid. Thank you.' : (n.payment_terms || 'Due on Receipt'), paymentInstructions: inv.status === 'paid' ? undefined : n.payment_instructions, memo: n.memo || '',
  } as any)
  return Buffer.from(pdf.output('arraybuffer')).toString('base64')
}

/**
 * Penny Lane, Director of Finance, proofreads every invoice email before it is
 * drafted or sent: facts against the invoices (numbers, amounts, paid or owing,
 * names), tone (warm, human, no pressure) and spelling (Canadian). She returns
 * the corrected email; anything she cannot fix herself blocks a send.
 */
export async function amaraProofread(email: { to: string; firstName: string; subject: string; message: string }, facts: string, lessons: string[] = []) {
  const system = `You are Penny Lane, Director of Finance at Grow The Hype, proofreading an invoice email Omar is about to send a client. Return only JSON: {"ok": boolean, "issues": string[], "subject": string, "message": string, "blocking": boolean}.
Check against the FACTS: every invoice number, amount, month, paid or owing status, client and contact name must be correct; nothing invented (no dates, amounts or promises that are not in the facts).
Tone: Omar's voice. Warm, friendly, human and short. He is in touch with clients often, so open straight in with the first name and the point ("Hey Aidan, just wanted to pass this along."); remove pleasantries like "Hope you're having a great week/day" or "Hope you're doing well". Never pushy: no "due now", "overdue", "final notice", "immediately". No AI phrasing, no clichés, no dashes used as punctuation (no "—" or " - "), Canadian spelling. No sign-off name at the end (his Gmail signature is added).
Fix what you can and return the corrected subject and message (keep his wording where it is already good). "blocking" is true only when a fact is wrong or missing and you cannot fix it from the facts.${lessons.length ? `\nLessons from Notorious Q.C. (Director of Quality) about your past work, follow them:\n- ${lessons.join('\n- ')}` : ''}`
  try {
    const r = await askClaude({ systemPrompt: system, messages: [{ role: 'user', content: `FACTS:\n${facts}\n\nTO: ${email.to} (contact first name: ${email.firstName || 'unknown'})\nSUBJECT: ${email.subject}\nMESSAGE:\n${email.message}` }], maxTokens: 1200, tier: 'write', temperature: 0 })
    const text = (r.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('')
    const j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
    return { ok: !!j.ok, issues: Array.isArray(j.issues) ? j.issues.map(String) : [], subject: String(j.subject || email.subject), message: String(j.message || email.message), blocking: !!j.blocking }
  } catch {
    return { ok: false, issues: ['Penny Lane could not complete the proofread, so it was not sent.'], subject: email.subject, message: email.message, blocking: true }
  }
}

/**
 * Email one or more invoices to the client from Omar's Gmail (his own address
 * and signature). mode 'draft' puts it in Gmail Drafts for him to review;
 * mode 'send' sends it now and is only used when Omar said to send it.
 */
export async function emailInvoices(userId: string, client: { id: string; name: string; email?: string | null; contact?: string | null }, a: { invoices: string[]; subject: string; message: string; mode: 'draft' | 'send'; to?: string; cc?: string }) {
  const sb = getAdminClient()
  if (!a.invoices.length) throw new Error('Say which invoices to email.')
  const { data: invs } = await sb.from('invoices').select('*').eq('user_id', userId).eq('client_id', client.id).in('num', a.invoices.map(n => n.toUpperCase()))
  if (!invs || invs.length !== a.invoices.length) {
    const found = new Set((invs || []).map(i => i.num))
    throw new Error(`Not found for ${client.name}: ${a.invoices.filter(n => !found.has(n.toUpperCase())).join(', ')}`)
  }
  const [{ data: plan }, { data: bill }] = await Promise.all([
    sb.from('hosting_plans').select('send_to, cc').eq('user_id', userId).eq('client_id', client.id).order('created_at').limit(1).maybeSingle(),
    sb.from('clients').select('billing_email, billing_cc').eq('id', client.id).maybeSingle(),
  ])
  // Invoices go to the client's billing contact when one is set (e.g. their bookkeeper), with the owner copied
  const to = (a.to || plan?.send_to || bill?.billing_email || client.email || '').trim()
  if (!EMAIL_RE.test(to)) throw new Error(`No valid email address for ${client.name}. Give the address to send to.`)
  const cc = (a.cc ?? (plan?.cc || bill?.billing_cc || '')).trim()
  const message = String(a.message || '').trim()
  if (message.length < 20) throw new Error('Write the email body (a short, friendly note to the client).')
  if (/\bdue now\b|immediately|overdue|final notice|failure to pay/i.test(message)) throw new Error('Keep invoice emails friendly: no "due now", "overdue" or pressure lines. Rewrite the message.')
  const sorted = invs.sort((x, y) => String(x.sent_date).localeCompare(String(y.sent_date)))
  const attachments = []
  for (const inv of sorted) attachments.push({ filename: `Invoice-${inv.num}.pdf`, contentType: 'application/pdf', base64: await invoicePdfFor(userId, inv, client.name, to) })
  const subject = String(a.subject || '').trim().slice(0, 160) || `${client.name}: invoice${sorted.length > 1 ? 's' : ''} ${sorted.map(i => i.num).join(', ')}`
  // Penny Lane proofreads against the real invoices before anything leaves
  const facts = [`Client: ${client.name}. Contact: ${client.contact || 'unknown'}.`, ...sorted.map(i => {
    let n: any = {}; try { n = JSON.parse(i.notes || '{}') } catch { /* none */ }
    const what = (n.line_items || []).map((l: any) => l.description).join('; ')
    return `Invoice ${i.num}: ${money(Number(i.amount))} incl. GST, dated ${i.sent_date}, ${i.status === 'paid' ? `PAID${i.paid_at ? ` on ${dayOf(new Date(i.paid_at))}` : ''}` : `NOT PAID yet, due ${i.due_date || 'on receipt'}`}${what ? `, for ${what}` : ''}${n.payment_instructions ? `. Payment instructions on the invoice: ${String(n.payment_instructions).slice(0, 200)}` : ''}${n.payment_terms ? `. Terms: ${n.payment_terms}` : ''}${n.gst_number ? `. GST number printed: ${n.gst_number} (Omar's own, confirmed)` : ''}${n.memo ? `. Notes printed on the invoice (written by Omar, confirmed accurate): ${String(n.memo).slice(0, 300)}` : ''}`
  })]
  const { data: planFacts } = await sb.from('hosting_plans').select('notes').eq('user_id', userId).eq('client_id', client.id).order('created_at').limit(1).maybeSingle()
  if (planFacts?.notes) facts.push(`Billing notes: ${String(planFacts.notes).slice(0, 600)}`)
  // Greet whoever the email is addressed to: the billing contact's name when invoices go to them
  const local = to.split('@')[0].split(/[._-]/)[0]
  const toName = to !== (client.email || '').trim() && /^[a-z]{2,}$/i.test(local) && !/^(info|admin|accounts?|accounting|billing|office|hello|contact|ap|payables|finance)$/i.test(local) ? local[0].toUpperCase() + local.slice(1).toLowerCase() : ''
  facts.push(`Email goes to ${to}${cc ? `, copied to ${cc}` : ''}.${toName ? ` Greet ${toName}.` : ''}${bill?.billing_email ? ` Omar set this client's invoices to go to ${bill.billing_email}${bill.billing_cc ? ` with ${bill.billing_cc} copied` : ''}, from now on.` : ''}`)
  const proof = await amaraProofread({ to, firstName: toName || (client.contact || '').split(/\s+/)[0] || '', subject, message }, facts.join('\n'), await lessonsFor(userId, 'amara').catch(() => []))
  // Notorious Q.C. checks the actual PDFs and the final email together; anything wrong is held, draft or send
  const qa = await irisReviewInvoices(userId, { ref: `${client.name} ${sorted.map(i => i.num).join(', ')}`, pdfs: attachments.map(x => ({ name: x.filename, base64: x.base64 })), to, cc, subject: proof.subject, message: proof.message, facts: facts.join('\n') })
  const irisLine = qa.passed ? `Checked by Notorious Q.C.: ${qa.issues.length ? qa.issues.map(i => i.what).join(' ') : 'all clear'}` : ''
  if (!qa.passed) return { drafted: false, sent: false, held_by: 'Notorious Q.C. (Director of Quality)', issues: qa.issues.map(i => `${i.severity === 'block' ? 'Must fix' : i.severity === 'fix' ? 'Should fix' : 'Note'}: ${i.what}`), summary: qa.summary, note: 'Nothing was drafted or sent. Fix the issues (the invoice or the email) and try again.' }
  if (a.mode === 'send' && proof.blocking) return { sent: false, held_by: 'Penny Lane (Director of Finance)', issues: proof.issues, suggested_subject: proof.subject, suggested_message: proof.message, note: 'Not sent. Fix the issues or say to send the suggested version.' }
  const params = { to, cc: cc || undefined, subject: proof.subject, body: proof.message, attachments }
  const proofLine = proof.issues.length ? `Proofread by Penny Lane: fixed ${proof.issues.length} thing${proof.issues.length === 1 ? '' : 's'} (${proof.issues.join('; ').slice(0, 200)})` : 'Proofread by Penny Lane: all correct'
  if (a.mode === 'send') {
    const sent = await sendEmail(userId, params)
    const drafts = sorted.filter(i => i.status === 'draft').map(i => i.id)
    if (drafts.length) await sb.from('invoices').update({ status: 'sent' }).in('id', drafts)
    await sb.from('activity_log').insert({ user_id: userId, type: 'invoice', entity: 'client', entity_id: client.id, description: `${client.name}: emailed invoice${sorted.length > 1 ? 's' : ''} ${sorted.map(i => i.num).join(', ')} to ${to}. ${proofLine}`, timestamp: new Date().toISOString() }).then(() => {}, () => {})
    return { sent: true, to, cc: cc || null, invoices: sorted.map(i => i.num), gmail_id: sent.id, proofread: proofLine, quality: irisLine, final_message: proof.message }
  }
  const d = await createDraft(userId, params)
  await import('./coaching').then(m => m.logAgentDraft(userId, 'amara', { draftId: d.draftId, threadId: d.threadId, to, subject: proof.subject, body: proof.message })).catch(() => {})
  await sb.from('activity_log').insert({ user_id: userId, type: 'invoice', entity: 'client', entity_id: client.id, description: `${client.name}: email with invoice${sorted.length > 1 ? 's' : ''} ${sorted.map(i => i.num).join(', ')} saved to Gmail Drafts for review. ${proofLine}`, timestamp: new Date().toISOString() }).then(() => {}, () => {})
  return { drafted: true, to, cc: cc || null, invoices: sorted.map(i => i.num), gmail_draft_id: d.draftId, proofread: proofLine, quality: irisLine, final_subject: proof.subject, final_message: proof.message, note: 'In Gmail Drafts with your signature. Not sent.' }
}
