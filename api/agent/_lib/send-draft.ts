// Send a Gmail draft by voice, only after Omar says yes.
//
// Two steps, always:
//   1. send_draft(draft_id) reads the draft, runs the guard and Iris, and parks it as "waiting for
//      Omar's yes" for ten minutes. Jarvis reads back who it goes to and asks.
//   2. send_draft(draft_id, confirmed: true) sends it, but only if that same draft is parked, it
//      passed both checks, and Omar's latest words are a plain yes ("yes, send it").
// Nothing else in Jarvis can send an email.

import { getAdminClient } from './supabase-admin'
import { getAccessToken, getDraftFull } from './gmail-server'
import { guardEmail } from './guard'
import { irisReviewText } from './quality'

const KEY = 'jarvis_pending_send'
const TEN_MIN = 10 * 60000

/** Omar's latest words read as a plain go-ahead, with nothing holding it back. */
export function isPlainYes(said: string): boolean {
  const t = String(said || '').toLowerCase().replace(/^(hey |ok |okay )?jarvis[,\s]*/, '').trim()
  if (!t || t.length > 80) return false
  if (/\b(no|nope|don'?t|do not|not yet|wait|hold|stop|cancel|change|edit|fix|later|before|but)\b/.test(t)) return false
  return /^(yes|yeah|yep|yup|sure|correct|confirmed?|go ahead|do it|send( it| that| the email| the draft)?|ship it|fire (it|that) off|looks good)\b/.test(t)
}

async function parked(userId: string) {
  const { data } = await getAdminClient().from('settings').select('value').eq('user_id', userId).eq('key', KEY).maybeSingle()
  try { return data?.value ? JSON.parse(data.value) : null } catch { return null }
}
async function park(userId: string, v: any) {
  await getAdminClient().from('settings').upsert({ user_id: userId, key: KEY, value: v ? JSON.stringify(v) : '' }, { onConflict: 'user_id,key' })
}

export async function sendDraftTool(userId: string, input: any, latestSaid: string) {
  const id = String(input?.draft_id || '').trim()
  if (!/^[\w-]{6,}$/.test(id)) return { error: 'Give the draft_id from list_drafts.' }
  const d = await getDraftFull(userId, id, false)
  if (!d) return { error: 'That draft is gone (sent or deleted already).' }
  const firstTo = d.to.split(',')[0].trim()

  if (input?.confirmed !== true) {
    const guard = guardEmail({ to: d.to, cc: d.cc, subject: d.subject, html: d.html || d.text.replace(/\n/g, '<br>') }).filter(i => i.level === 'block')
    const qa = guard.length ? null : await irisReviewText(userId, { agent: 'jarvis', kind: 'email', ref: `Voice send: ${d.subject}`.slice(0, 160), to: d.to, subject: d.subject, text: d.text.slice(0, 6000) }).catch(() => null)
    const ok = !guard.length && !!qa?.passed
    await park(userId, { draft_id: id, at: Date.now(), ok, to: d.to, subject: d.subject })
    if (!ok) return { ready: false, to: d.to, subject: d.subject, problems: [...guard.map(g => g.what), ...(qa?.issues || []).filter(i => i.severity === 'block').map(i => i.what)].slice(0, 5), say: 'Tell Omar it is not ready to send and why, in a sentence. Offer to fix it with edit_draft.' }
    return { ready: true, to: d.to, cc: d.cc || undefined, subject: d.subject, attachments: d.attachments.map(a => a.filename), opening: d.text.replace(/\s+/g, ' ').slice(0, 160), say: `Ask Omar one short question and stop: "Send it to ${firstTo.replace(/<.*>/, '').trim() || firstTo}, subject ${d.subject}?" Only call send_draft again with confirmed true after he says yes in his next message.` }
  }

  const p = await parked(userId)
  if (!p || p.draft_id !== id || Date.now() - Number(p.at) > TEN_MIN) return { sent: false, why: 'Read it back to Omar first: call send_draft without confirmed, then ask him.' }
  if (!p.ok) return { sent: false, why: 'This draft did not pass the checks. Fix it before sending.' }
  if (!isPlainYes(latestSaid)) return { sent: false, why: 'Omar has not clearly said yes in his latest message. Ask him again.' }
  // The draft must be the same one he heard about
  if (d.to !== p.to || d.subject !== p.subject) return { sent: false, why: 'The draft changed since you read it back. Read it back again.' }
  const token = await getAccessToken(userId)
  const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts/send', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
  await park(userId, null)
  if (!r.ok) return { sent: false, why: `Gmail would not send it (${r.status}). It is still in Drafts.` }
  const j: any = await r.json().catch(() => ({}))
  await getAdminClient().from('activity_log').insert({ user_id: userId, type: 'email', entity: 'email', description: `Sent by voice: "${d.subject}" to ${d.to}`.slice(0, 500), timestamp: new Date().toISOString() }).then(() => {}, () => {})
  return { sent: true, to: d.to, subject: d.subject, thread_id: j.threadId }
}
