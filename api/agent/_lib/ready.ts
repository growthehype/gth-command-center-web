// Omar's rule (Dec 17, 2026): every agent checks its own work end to end and only
// brings him what's ready to send. So before anything reaches his queue, the agent:
//   1. checks its own draft against its lessons and the facts (its critic pass, always on),
//   2. has Iris review it,
//   3. fixes whatever Iris finds itself and has her check again (up to two rounds),
// and only a draft Iris passes reaches Omar. One that still fails stays internal: its
// lesson is filed for the agent, and Omar never has to review it.
import { askClaude, extractToolUse } from './claude'
import { irisReviewText, lessonsFor, type QaResult } from './quality'

export type Ready = { ready: boolean; text: string; qa: QaResult; rounds: number; fixed: string[] }

/** The agent fixes exactly what Iris found. Anything not backed by the facts is removed, never replaced with a guess. */
async function fixDraft(agent: string, kind: string, text: string, facts: string, problems: string[], rules: string[]): Promise<string> {
  const tool = { name: 'fixed', description: 'Return the full fixed draft.', input_schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }
  const r = await askClaude({
    systemPrompt: `You are ${agent} at Grow The Hype, fixing your own ${kind} before it goes to Omar. Iris (quality) found the problems below. Fix every one of them.
- A claim, offer, price, date, name or promise that is not in the FACTS: take it out. Never swap in something else that isn't in the FACTS.
- Keep the same greeting, voice and length; change only what the problems need. The result must still read naturally as one finished message.
- It is written as Omar, in the first person. Return only the message body: no subject line, no sign-off or name (his signature is added automatically). Ignore problems about the subject line; that is handled separately.
- Canadian spelling ("practice" with a c), no dashes as punctuation, no AI phrasing, no placeholders.${rules.length ? `\nYour standing lessons: ${rules.join(' | ')}` : ''}`,
    messages: [{ role: 'user', content: `FACTS:\n${facts || '(none given)'}\n\nPROBLEMS IRIS FOUND:\n${problems.map(p => `- ${p}`).join('\n')}\n\nDRAFT:\n${text}` }],
    tools: [tool], maxTokens: 1500, tier: 'write',
  })
  const t = bodyOnly(String(extractToolUse(r)?.input?.text || ''))
  return t.length > 20 ? t : text
}

/** Just the body: no "Subject:" line, no sign-off name (Omar's signature is added when it's drafted). */
export function bodyOnly(t: string): string {
  return String(t || '').replace(/\r/g, '').trim()
    .replace(/^subject:[^\n]*\n+/i, '')
    .replace(/\n+(?:omar(?: alladina)?|leo|nia|amara|carlos)\s*(?:\n+(?:grow the hype|gth)[^\n]*)?\s*$/i, '')
    .trim()
}
const cleanSubject = (s?: string) => s ? s.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim() : s

/**
 * Self-check, Iris, fix, Iris again: returns the draft that's ready to send, or ready=false.
 * rewrite lets an agent fix with its own writer (it gets the draft and Iris's problems).
 */
export async function makeReady(userId: string, a: {
  agent: string; kind: string; ref: string; to?: string; subject?: string; text: string; facts: string
  rewrite?: (draft: string, problems: string[]) => Promise<string>; maxFixes?: number; selfCheck?: boolean; record?: boolean
}): Promise<Ready> {
  const rules = await lessonsFor(userId, a.agent, 12).catch(() => [] as string[])
  let text = bodyOnly(a.text)
  a = { ...a, subject: cleanSubject(a.subject) }
  // 1. The agent's own check first (its critic, now always on), so Iris sees its best version
  if (a.selfCheck !== false) {
    const { polish } = await import('./coaching')
    text = bodyOnly(await polish(userId, a.agent, a.kind, text, a.facts, rules).catch(() => text)) || text
  }
  // 2. Iris
  let qa = await irisReviewText(userId, { agent: a.agent, kind: a.kind, ref: a.ref, to: a.to, subject: a.subject, text, facts: a.facts }, { lessons: rules, record: a.record })
  const fixed: string[] = []
  let rounds = 0
  // 3. Fix what she found (blocks and fixes alike: ready means nothing left to correct), then check again
  for (; rounds < (a.maxFixes ?? 2); rounds++) {
    const problems = qa.issues.filter(i => i.severity !== 'note' && i.agent !== 'system').map(i => i.what)
    if (!problems.length) break
    const next = bodyOnly(await (a.rewrite ? a.rewrite(text, problems) : fixDraft(a.agent, a.kind, text, a.facts, problems, rules)).catch(() => text))
    if (!next || next.trim() === text.trim()) break
    fixed.push(...problems)
    text = next
    qa = await irisReviewText(userId, { agent: a.agent, kind: a.kind, ref: `${a.ref} (revised)`, to: a.to, subject: a.subject, text, facts: a.facts }, { lessons: rules, record: a.record })
  }
  return { ready: qa.passed, text, qa, rounds, fixed }
}

/** Everything on file about a client, so drafts are written and checked against the whole picture. */
export async function clientFacts(userId: string, clientId: string): Promise<string> {
  const { getAdminClient } = await import('./supabase-admin')
  const sb = getAdminClient()
  const [{ data: c }, { data: projects }, { data: acts }, { data: invs }] = await Promise.all([
    sb.from('clients').select('name, contact, email, service, notes, website').eq('id', clientId).maybeSingle(),
    sb.from('projects').select('title, status, description').eq('client_id', clientId).neq('status', 'done').order('updated_at', { ascending: false }).limit(4),
    sb.from('activity_log').select('description, timestamp').eq('user_id', userId).eq('entity_id', clientId).order('timestamp', { ascending: false }).limit(6),
    sb.from('invoices').select('num, amount, status, due_date').eq('client_id', clientId).in('status', ['sent', 'overdue']).limit(4),
  ])
  if (!c) return ''
  return [
    `Client ${c.name}${c.contact ? `, contact ${c.contact}` : ''}${c.service ? `. Service: ${c.service}` : ''}${c.website ? `. Website: ${c.website}` : ''}.`,
    // Iris checks the TO address against the facts; without it she held every follow-up as "address not in the facts"
    c.email ? `Email on file in the CRM: ${c.email}` : '',
    c.notes ? `Notes: ${String(c.notes).slice(0, 600)}` : '',
    ...(projects || []).map(p => `Project "${p.title}" (${p.status}): ${String(p.description || '').slice(0, 700)}`),
    (invs || []).length ? `Unpaid invoices: ${(invs || []).map(i => `${i.num} $${Number(i.amount).toFixed(2)} due ${i.due_date}`).join('; ')}` : '',
    (acts || []).length ? `Recent activity: ${(acts || []).map(x => `${String(x.timestamp).slice(0, 10)} ${String(x.description).slice(0, 220)}`).join(' | ')}` : '',
  ].filter(Boolean).join('\n')
}
