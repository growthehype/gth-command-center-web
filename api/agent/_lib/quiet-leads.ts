// Leads that went quiet: Omar emailed a prospect, no reply since, a week or more ago.
// Jarvis lists them, and on request writes a caring check-in in the same Gmail thread.
// The check-ins go to Gmail Drafts only (Notorious Q.C. checks each one first). Nothing is sent.
import { getAdminClient } from './supabase-admin'
import { searchMessageMeta, createDraft } from './gmail-server'
import { askClaude } from './claude'
import { gthOptOutFooterHtml } from './gth-profile'

const TZ = 'America/Edmonton'
const say = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' })
const days = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 86400000)
const first = (n: string) => (String(n || '').replace(/\(.*?\)/g, '').trim().split(/\s+/)[0] || '').replace(/[^A-Za-z'-]/g, '')

export async function quietLeads(userId: string, minDays = 7) {
  const sb = getAdminClient()
  const [{ data: leads }, { data: people }] = await Promise.all([
    sb.from('clients').select('id, name, contact, email, status').eq('user_id', userId).eq('status', 'prospect'),
    sb.from('contacts').select('name, email, client_id').eq('user_id', userId).not('email', 'is', null).limit(800),
  ])
  const out: any[] = []
  await Promise.all((leads || []).map(async l => {
    const emails = [...new Set([l.email, ...(people || []).filter(p => p.client_id === l.id).map(p => p.email)].filter(e => String(e || '').includes('@')).map(e => String(e).toLowerCase()))].slice(0, 5)
    if (!emails.length) return
    const any = `(${emails.map(e => `to:${e} OR from:${e}`).join(' OR ')})`
    const msgs = await searchMessageMeta(userId, `${any} newer_than:90d -in:drafts`, 10).catch(() => [])
    if (!msgs.length) return
    const newest = msgs.slice().sort((a, b) => b.internalDate.localeCompare(a.internalDate))[0]
    const theyWrote = msgs.some(m => emails.some(e => m.from.toLowerCase().includes(e)))
    const lastFromUs = !emails.some(e => newest.from.toLowerCase().includes(e))
    if (!lastFromUs || days(newest.internalDate) < minDays) return
    out.push({ client_id: l.id, lead: l.name, contact: l.contact || '', to: emails[0], last_sent: say(newest.internalDate), days_quiet: days(newest.internalDate), subject: newest.subject, thread_id: newest.threadId, message_id: newest.rfcMessageId, ever_replied: theyWrote, snippet: newest.snippet.slice(0, 200) })
  }))
  out.sort((a, b) => a.days_quiet - b.days_quiet)
  return { quiet: out, note: 'Leads Omar emailed last, with no reply since. Offer to draft caring check-ins (they go to his Gmail Drafts, nothing is sent).' }
}

/** Caring check-ins in the same thread, into Gmail Drafts after Notorious Q.C. passes them. */
export async function draftLeadCheckIns(userId: string, input: { leads?: string[]; max?: number } = {}) {
  const { quiet } = await quietLeads(userId)
  const want = (input.leads || []).map(x => String(x).toLowerCase().replace(/[^a-z0-9]/g, '')).filter(Boolean)
  const pick = (want.length ? quiet.filter(q => want.some(w => q.lead.toLowerCase().replace(/[^a-z0-9]/g, '').includes(w.slice(0, 6)))) : quiet).slice(0, Math.min(5, input.max || 3))
  const done: string[] = []
  const held: string[] = []
  for (const q of pick) {
    const name = first(q.contact)
    const r = await askClaude({
      systemPrompt: `You write a short check-in email in Omar's voice (Grow The Hype, Edmonton) to a business he reached out to that hasn't replied. Relaxed, simple and caring, never pushy, no guilt, no "just following up", no "bumping this". Open "Hi ${name || 'there'}, hope you're having a great day." Then one or two sentences that add something of value or make it easy (a quick look at the preview, a 15-minute chat, happy to answer questions), and a soft close like "If it's not the right time, no worries at all." No criticism of their current site, no statistics, no invented facts. Canadian spelling, no dashes as punctuation, no sign-off name (his signature is added). Return JSON {"body": string}.`,
      messages: [{ role: 'user', content: `BUSINESS: ${q.lead}\nLAST EMAIL OMAR SENT (${q.last_sent}, ${q.days_quiet} days ago): "${q.subject}": ${q.snippet}\nTHEY HAVE ${q.ever_replied ? 'replied before in the past' : 'never replied'}.` }],
      maxTokens: 500, tier: 'write',
    }).catch(() => null)
    const txt = (r?.content || []).filter((x: any) => x.type === 'text').map((x: any) => x.text).join('')
    let body = ''
    try { body = String(JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1)).body || '').trim() } catch { body = '' }
    if (body.length < 30) { held.push(`${q.lead} (couldn't write it)`); continue }
    const subject = /^re:/i.test(q.subject) ? q.subject : `Re: ${q.subject}`
    // Leads Zeppelin checks it end to end and fixes what Notorious Q.C. finds; one that still isn't right is left out, not handed to Omar
    const rd = await import('./ready').then(m => m.makeReady(userId, { agent: 'leo', kind: 'lead_email', ref: `Check-in: ${q.lead}`.slice(0, 160), to: q.to, subject, text: body, facts: `Lead ${q.lead}, contact ${q.contact || 'unknown'}. Omar's last email ${q.last_sent}: "${q.subject}": ${q.snippet}. No reply since. Omar's standing offer to leads: a look at the preview he sent, and happy to chat if they're interested.` })).catch(() => null)
    if (!rd?.ready) { held.push(q.lead); continue }
    body = rd.text
    try {
      const d = await createDraft(userId, { to: q.to, subject, body, threadId: q.thread_id, replyToMessageId: q.message_id || undefined, footerHtml: gthOptOutFooterHtml() })
      await import('./coaching').then(m => m.logAgentDraft(userId, 'leo', { draftId: d.draftId, threadId: d.threadId, to: q.to, subject, body })).catch(() => {})
      done.push(q.lead)
    } catch (e: any) { held.push(`${q.lead} (${String(e?.message || e).slice(0, 80)})`) }
  }
  return { in_gmail_drafts: done, left_out: held.length, note: `Check-ins are in his Gmail Drafts in each thread, checked and ready to send. Nothing was sent.${held.length ? ` ${held.length} didn't come out right and were left out; nothing for Omar to review.` : ''}` }
}
