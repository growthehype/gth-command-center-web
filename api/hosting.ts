// Hosting billing endpoint.
//  - Daily Supabase cron (x-agent-token): { run: true } bills every plan that is due.
//  - Omar's app (his session): preview the next invoice, approve a waiting one, or bill a plan now.
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { createClient } from '@supabase/supabase-js'
import { getAdminClient } from './agent/_lib/supabase-admin'
import { createDraft, sendEmail } from './agent/_lib/gmail-server'
import { generateInvoicePDF } from './agent/_lib/invoice-pdf'
import { runCalendarTime } from './agent/_lib/calendar-time'
import { runInboxTasks } from './agent/_lib/inbox-tasks'
import { runHosting, buildInvoice, billPlan, sendWaitingInvoice, rebuildSaved, BILLING_FROM, type Plan } from './agent/_lib/hosting'

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const sb = getAdminClient()
  const body = (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body) || {}

  const agentToken = String(req.headers['x-agent-token'] || '')
  if (agentToken) {
    const { data: ok } = await sb.rpc('agent_hunt_token_ok', { t: agentToken })
    if (ok !== true) return res.status(401).json({ error: 'Unauthorized' })
    if (body.run) return res.status(200).json(await runHosting())
    // Hourly: client emails that ask for something become CRM tasks
    if (body.inboxTasks) {
      // Scheduled runs pass the Edmonton hours they should run at (9 am, 5 pm, 9 pm), so it stays right through daylight saving
      if (Array.isArray(body.hours)) {
        const h = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton', hour: 'numeric', hourCycle: 'h23' }).format(new Date()))
        if (!body.hours.map(Number).includes(h)) return res.status(200).json({ skipped: true, hour: h })
      }
      const inbox = await runInboxTasks({ days: Number(body.days) || 2 })
      const meetings = await runCalendarTime({ days: 2 }).catch((e: any) => ({ error: String(e?.message || e) }))
      return res.status(200).json({ inbox, meetings })
    }
    // Task check: every open task against Gmail, invoices and the calendar (closes only with proof)
    if (body.reconcile) {
      if (Array.isArray(body.hours)) {
        const h = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton', hour: 'numeric', hourCycle: 'h23' }).format(new Date()))
        if (!body.hours.map(Number).includes(h)) return res.status(200).json({ skipped: true, hour: h })
      }
      const { runReconcile } = await import('./agent/_lib/task-reconcile')
      const { addEvent } = await import('./agent/_lib/pulse')
      const { data: integ } = await sb.from('integrations').select('user_id').eq('provider', 'gmail')
      const out: any[] = []
      for (const userId of [...new Set((integ || []).map(r => r.user_id))]) {
        const r = await runReconcile(userId, { apply: body.apply !== false, clientIds: Array.isArray(body.clientIds) ? body.clientIds.map(String) : undefined, force: !!body.force, budgetMs: 270_000, parallel: Number(body.parallel) || 4 })
        if (r.applied && (r.closed + r.merged + r.asked) > 0) {
          const lines = r.results.flatMap(x => x.decisions.filter((d: any) => ['done', 'duplicate', 'ask'].includes(d.action)).map((d: any) => `${x.client}: ${d.action === 'done' ? 'closed' : d.action === 'duplicate' ? 'merged' : 'question'} "${d.task}"${d.action === 'ask' ? ` (${d.question})` : ''}`))
          await addEvent(userId, { kind: 'tasks', source_id: `reconcile:${r.run_id}`, title: `Task check: ${r.closed} done, ${r.merged} duplicates merged${r.asked ? `, ${r.asked} question${r.asked === 1 ? '' : 's'} for you` : ''}`, body: lines.join('\n').slice(0, 3800), push: false })
        }
        out.push(body.verbose ? r : { ...r, results: r.results.map(x => ({ client: x.client, skipped: x.skipped, closed: x.closed, merged: x.merged, updated: x.updated, asked: x.asked })) })
      }
      return res.status(200).json({ ok: true, out })
    }
    // Test copy of a plan's next invoice email, sent only to Omar's own address (nothing is saved)
    if (body.testSend) {
      const to = String(body.to || '').trim().toLowerCase()
      if (!/^[a-z0-9._%+-]+@growthehype\.ca$/.test(to)) return res.status(400).json({ error: 'Tests only go to a growthehype.ca address' })
      const { data: plan } = await sb.from('hosting_plans').select('*').eq('id', String(body.testSend)).single()
      if (!plan) return res.status(404).json({ error: 'Plan not found' })
      const b = await buildInvoice(plan as Plan)
      const sent = await sendEmail((plan as Plan).user_id, { from: BILLING_FROM, to, subject: `TEST (would go to ${b.to}): ${b.subject}`, body: b.body, attachments: [{ filename: `Invoice-${b.num}.pdf`, contentType: 'application/pdf', base64: b.pdfBase64 }] })
      return res.status(200).json({ sent: sent.id, wouldGoTo: b.to, issue: b.issue, due: b.due })
    }
    // Rewrite one lead's outreach drafts with the current voice (drafts only, nothing is sent)
    if (body.draftLead) {
      const { draftForLead } = await import('./agent/_lib/email-generator')
      const { data: lead } = await sb.from('outreach_leads').select('id, user_id').eq('id', String(body.draftLead)).single()
      if (!lead) return res.status(404).json({ error: 'Lead not found' })
      const { data: cfg } = await sb.from('agent_configs').select('*').eq('user_id', lead.user_id).eq('agent_type', String(body.agentType || 'lead_gen')).limit(1).maybeSingle()
      if (!cfg) return res.status(404).json({ error: 'Agent not found' })
      const r = await draftForLead({ userId: lead.user_id, agentConfig: cfg, leadId: lead.id })
      const { data: steps } = await sb.from('outreach_steps').select('step_number, subject, body, status').eq('user_id', lead.user_id).in('sequence_id', (await sb.from('outreach_sequences').select('id').eq('lead_id', lead.id)).data?.map((x: any) => x.id) || []).order('step_number')
      return res.status(200).json({ r, steps })
    }
    // Send one waiting hosting invoice that Omar approved in chat (hosting invoices only)
    if (body.sendWaiting) {
      const { data: inv } = await sb.from('invoices').select('user_id').eq('id', String(body.sendWaiting)).single()
      if (!inv) return res.status(404).json({ error: 'Invoice not found' })
      return res.status(200).json(await sendWaitingInvoice(inv.user_id, String(body.sendWaiting), { trustPlan: true }))
    }
    // Preview a saved hosting invoice's email exactly as it would go out
    if (body.previewSaved) {
      const { data: inv } = await sb.from('invoices').select('user_id').eq('id', String(body.previewSaved)).single()
      if (!inv) return res.status(404).json({ error: 'Invoice not found' })
      const { b } = await rebuildSaved(inv.user_id, String(body.previewSaved))
      return res.status(200).json({ to: b.to, cc: b.cc, subject: b.subject, body: b.body, total: b.total, problems: b.problems })
    }
    // File a client document straight from a Gmail attachment (no file passes through chat)
    if (body.storeFromGmail) {
      const f = body.storeFromGmail
      const { data: cl } = await sb.from('clients').select('id, user_id').eq('id', String(f.clientId)).single()
      if (!cl) return res.status(404).json({ error: 'Client not found' })
      const { getAccessToken } = await import('./agent/_lib/gmail-server')
      const token = await getAccessToken(cl.user_id)
      const g = async (u: string) => { const r = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${u}`, { headers: { Authorization: `Bearer ${token}` } }); if (!r.ok) throw new Error(`Gmail ${r.status}`); return r.json() }
      const msg: any = await g(`messages/${encodeURIComponent(String(f.messageId))}?format=full`)
      const parts: any[] = []
      const walk = (p: any) => { if (!p) return; if (p.filename && p.body?.attachmentId) parts.push(p); (p.parts || []).forEach(walk) }
      walk(msg.payload)
      const part = parts.find(p => !f.filename || p.filename === f.filename) || parts.find(p => /pdf$/i.test(p.filename))
      if (!part) return res.status(404).json({ error: 'No matching attachment', files: parts.map(p => p.filename) })
      const att: any = await g(`messages/${encodeURIComponent(String(f.messageId))}/attachments/${part.body.attachmentId}`)
      const bytes = Buffer.from(String(att.data).replace(/-/g, '+').replace(/_/g, '/'), 'base64')
      const name = String(f.name || part.filename)
      const path = `${cl.user_id}/clients/${cl.id}/${String(f.category || 'general')}/${crypto.randomUUID()}.${name.split('.').pop()}`
      const { error: upErr } = await sb.storage.from('files').upload(path, bytes, { contentType: part.mimeType || 'application/pdf' })
      if (upErr) return res.status(500).json({ error: upErr.message })
      const { data: row, error } = await sb.from('client_files').insert({ user_id: cl.user_id, client_id: cl.id, category: String(f.category || 'general'), name, size: bytes.length, mime_type: part.mimeType || 'application/pdf', file_path: path, uploaded_at: new Date().toISOString(), summary: f.summary || null }).select('id').single()
      if (error) return res.status(500).json({ error: error.message })
      return res.status(200).json({ ok: true, id: row.id, attachment: part.filename, bytes: bytes.length })
    }
    // File a document on a client (base64), with its text and a short summary for Claude
    // Self-check: billing check for a client and the PDFs Jarvis would attach (nothing is emailed)
    // Draft (never send) an invoice email from Omar's Gmail, proofread by Amara
    if (body.draftInvoiceEmail) {
      const { emailInvoices } = await import('./agent/_lib/billing')
      const f = body.draftInvoiceEmail
      const { data: cl } = await sb.from('clients').select('id, user_id, name, email, contact').eq('id', String(f.clientId)).single()
      if (!cl) return res.status(404).json({ error: 'Client not found' })
      try { return res.status(200).json(await emailInvoices(cl.user_id, cl, { invoices: (f.invoices || []).map(String), subject: String(f.subject || ''), message: String(f.message || ''), mode: 'draft' })) } catch (e: any) { return res.status(400).json({ error: e.message }) }
    }
    // Create invoices for a client (e.g. past months paid without an invoice). Never emails anything.
    if (body.createInvoices) {
      const { createInvoices } = await import('./agent/_lib/billing')
      const f = body.createInvoices
      const { data: cl } = await sb.from('clients').select('id, user_id, name, email, contact').eq('id', String(f.clientId)).single()
      if (!cl) return res.status(404).json({ error: 'Client not found' })
      try { return res.status(200).json({ created: await createInvoices(cl.user_id, cl, f.items || []) }) } catch (e: any) { return res.status(400).json({ error: e.message }) }
    }
    if (body.billingTest) {
      const { billingCheck, invoicePdfFor } = await import('./agent/_lib/billing')
      const { data: cl } = await sb.from('clients').select('id, user_id, name, email, contact').eq('id', String(body.billingTest)).single()
      if (!cl) return res.status(404).json({ error: 'Client not found' })
      const check = await billingCheck(cl.user_id, cl)
      const { data: invs } = await sb.from('invoices').select('*').eq('client_id', cl.id)
      const pdfs = []
      for (const inv of invs || []) { const b64 = await invoicePdfFor(cl.user_id, inv, cl.name, cl.email || ''); pdfs.push({ num: inv.num, bytes: Math.round(b64.length * 0.75) }) }
      return res.status(200).json({ check, pdfs })
    }
    if (body.storeClientFile) {
      const f = body.storeClientFile
      const { data: cl } = await sb.from('clients').select('id, user_id').eq('id', String(f.clientId)).single()
      if (!cl) return res.status(404).json({ error: 'Client not found' })
      const bytes = Buffer.from(String(f.base64 || ''), 'base64')
      if (!bytes.length || bytes.length > 15_000_000) return res.status(400).json({ error: 'Empty or too large' })
      const ext = String(f.name || 'file.pdf').split('.').pop()
      const path = `${cl.user_id}/clients/${cl.id}/${String(f.category || 'general')}/${crypto.randomUUID()}.${ext}`
      const { error: upErr } = await sb.storage.from('files').upload(path, bytes, { contentType: String(f.mime || 'application/pdf') })
      if (upErr) return res.status(500).json({ error: upErr.message })
      const { data: row, error } = await sb.from('client_files').insert({ user_id: cl.user_id, client_id: cl.id, category: String(f.category || 'general'), name: String(f.name), size: bytes.length, mime_type: String(f.mime || 'application/pdf'), file_path: path, uploaded_at: new Date().toISOString(), text_content: f.text || null, summary: f.summary || null }).select('id').single()
      if (error) return res.status(500).json({ error: error.message })
      return res.status(200).json({ ok: true, id: row.id, path })
    }
    // Self-check of the Claude work clock: start, wait, log, then remove the test entry
    if (body.selfTest === 'timing') {
      const { callTool } = await import('./agent/_lib/crm-tools')
      const { data: owner } = await sb.from('integrations').select('user_id').eq('provider', 'gmail').limit(1).maybeSingle()
      const uid = owner!.user_id
      const { data: cl } = await sb.from('clients').select('name').eq('user_id', uid).eq('status', 'active').limit(1).single()
      const s1: any = await callTool(uid, 'start_work', { client: cl!.name, description: 'Clock self-test' })
      await new Promise(r => setTimeout(r, 4000))
      const l1 = await callTool(uid, 'log_work', { kind: 'claude', work_id: s1.work_id, description: 'Clock self-test', breakdown: [{ item: 'deck_slide', qty: 2 }] })
      const s2 = await callTool(uid, 'start_work', { work_id: s1.work_id })
      await new Promise(r => setTimeout(r, 2000))
      const l2 = await callTool(uid, 'log_work', { kind: 'claude', work_id: s1.work_id, description: 'Clock self-test round 2', breakdown: [{ item: 'email', qty: 1 }] })
      const { data: row } = await sb.from('time_entries').select('id, duration_minutes, human_minutes, timing, segments, estimate').eq('work_id', s1.work_id).single()
      await sb.from('time_entries').delete().eq('id', row!.id)
      await sb.from('activity_log').delete().eq('entity_id', row!.id)
      return res.status(200).json({ s1, l1, s2, l2, row })
    }
    // Log finished client meetings from Google Calendar as time (backfill with days)
    if (body.calendarTime) return res.status(200).json(await runCalendarTime({ days: Number(body.days) || 2 }))
    if (body.preview) {
      const { data: plan } = await sb.from('hosting_plans').select('*').eq('id', String(body.preview)).single()
      if (!plan) return res.status(404).json({ error: 'Plan not found' })
      const b = await buildInvoice(plan as Plan)
      return res.status(200).json({ num: b.num, to: b.to, cc: b.cc, subject: b.subject, body: b.body, total: b.total, due: b.due, issue: b.issue, problems: b.problems, pdfBytes: b.pdfBase64.length })
    }
    // Put any saved CRM invoice into Omar's Gmail drafts with its PDF attached (never sends)
    if (body.draftInvoice) {
      const { data: inv } = await sb.from('invoices').select('*').eq('id', String(body.draftInvoice)).single()
      if (!inv) return res.status(404).json({ error: 'Invoice not found' })
      const { data: cl } = await sb.from('clients').select('name, email').eq('id', inv.client_id).single()
      const n = JSON.parse(inv.notes || '{}')
      const pdf = generateInvoicePDF({
        invoiceNum: inv.num, date: inv.sent_date, dueDate: inv.due_date, fromName: n.from_name, fromEmail: n.from_email, fromPhone: n.from_phone,
        fromAddress: n.from_address, fromWebsite: n.from_website, gstNumber: n.gst_number, clientName: n.bill_to_name || cl?.name || '', clientEmail: n.bill_to_email || cl?.email || '',
        clientPhone: n.client_phone || undefined, clientAddress: n.client_address || undefined, clientContactName: n.client_contact_name || undefined,
        lineItems: n.line_items || [], taxRate: Number(n.tax_rate) || 0, taxLabel: n.tax_label, currency: n.currency, paymentTerms: n.payment_terms,
        paymentInstructions: n.payment_instructions, memo: n.memo || '', termsText: n.terms_text || undefined,
      } as any)
      const d = await createDraft(inv.user_id, {
        to: String(body.to || cl?.email || ''), cc: body.cc ? String(body.cc) : undefined, subject: String(body.subject || `Invoice ${inv.num}`), body: String(body.body || ''),
        attachments: [{ filename: `Invoice-${inv.num}.pdf`, contentType: 'application/pdf', base64: Buffer.from(pdf.output('arraybuffer')).toString('base64') }],
      })
      return res.status(200).json({ ok: true, draftId: d.draftId })
    }
    return res.status(400).json({ error: 'Unknown action' })
  }

  const auth = req.headers.authorization
  if (!auth?.startsWith('Bearer ')) return res.status(401).json({ error: 'Authentication required' })
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || ''
  const anon = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || ''
  const { data: { user } } = await createClient(url, anon).auth.getUser(auth.slice(7))
  if (!user) return res.status(401).json({ error: 'Invalid session' })

  try {
    const loadPlan = async (id: string) => {
      const { data } = await sb.from('hosting_plans').select('*').eq('id', String(id)).eq('user_id', user.id).single()
      if (!data) throw new Error('Hosting plan not found')
      return data as Plan
    }
    if (body.action === 'preview') {
      const b = await buildInvoice(await loadPlan(body.planId))
      return res.status(200).json({ num: b.num, to: b.to, cc: b.cc, subject: b.subject, body: b.body, total: b.total, tax: b.tax, due: b.due, issue: b.issue, label: b.label, problems: b.problems, pdfBase64: b.pdfBase64 })
    }
    if (body.action === 'preview_invoice') {
      const { b } = await rebuildSaved(user.id, String(body.invoiceId))
      return res.status(200).json({ num: b.num, to: b.to, cc: b.cc, subject: b.subject, body: b.body, total: b.total, tax: b.tax, due: b.due, issue: b.issue, label: b.label, problems: b.problems, pdfBase64: b.pdfBase64 })
    }
    if (body.action === 'send') {
      return res.status(200).json(await sendWaitingInvoice(user.id, String(body.invoiceId), { trustPlan: !!body.trustPlan }))
    }
    if (body.action === 'bill_now') {
      return res.status(200).json(await billPlan(await loadPlan(body.planId), { forceDraft: true }))
    }
    return res.status(400).json({ error: 'Unknown action' })
  } catch (e: any) {
    return res.status(400).json({ error: String(e?.message || e) })
  }
}
