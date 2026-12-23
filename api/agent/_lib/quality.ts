// Notorious Q.C., Director of Quality. Nothing the team makes reaches Omar or a client
// until she has checked it: she looks at the actual document (the rendered PDF,
// page by page) and the email together, catches layout, maths, name and fact
// problems, holds anything that's wrong, and turns every catch into a lesson the
// responsible agent reads next time, so the same mistake doesn't happen twice.
import { getAdminClient } from './supabase-admin'
import { askClaude } from './claude'

export type QaIssue = { severity: 'block' | 'fix' | 'note'; agent: string; what: string; lesson?: string }
export type QaResult = { passed: boolean; issues: QaIssue[]; summary: string; review_id?: string }

// The agents a lesson can belong to. Notorious Q.C. sometimes names a role ("email writer", "copywriter")
// instead of an agent; those lessons used to land under names nobody reads, so they now go to
// whoever wrote the work ('team' is Claude working in Omar's chats).
const AGENTS = new Set(['fatima', 'amara', 'carlos', 'leo', 'nia', 'kenji', 'zara', 'iris', 'jarvis', 'team', 'all', 'system'])
export function agentFor(named: string, wroteIt: string) {
  const n = String(named || '').toLowerCase().trim()
  if (AGENTS.has(n)) return n
  // the crew's Ocean's Nine names map back to the agent ids
  const byName: Record<string, string> = { 'booker t.': 'fatima', 'booker t': 'fatima', 'penny lane': 'amara', 'brandsy': 'carlos', 'leads zeppelin': 'leo', 'reply charles': 'nia', 'uptime funk': 'kenji', 'client eastwood': 'zara', 'notorious q.c.': 'iris', 'notorious qc': 'iris' }
  if (byName[n] && AGENTS.has(byName[n])) return byName[n]
  const w = String(wroteIt || '').toLowerCase().trim()
  return AGENTS.has(w) && w !== 'all' ? w : 'team'
}

/** The raw lessons on file for an agent (and 'all'), newest first. */
async function rawLessons(userId: string, agent: string, limit = 200): Promise<string[]> {
  const { data } = await getAdminClient().from('qa_lessons').select('lesson').eq('user_id', userId).in('agent', agent === 'all' ? ['all'] : [agent, 'all']).eq('active', true).order('created_at', { ascending: false }).limit(limit)
  return (data || []).map(r => r.lesson)
}

/** What an agent should follow: its playbook (once Notorious Q.C.'s coaching has proven one better), then
 *  any lessons learned since, newest first. Without a playbook, the newest lessons. */
export async function lessonsFor(userId: string, agent: string, limit = 12): Promise<string[]> {
  try {
    const { data: pb } = await getAdminClient().from('agent_playbooks').select('rules, decided_at').eq('user_id', userId).eq('agent', agent).eq('status', 'active').order('decided_at', { ascending: false }).limit(1).maybeSingle()
    if (pb?.rules?.length) {
      const { data: since } = await getAdminClient().from('qa_lessons').select('lesson').eq('user_id', userId).in('agent', [agent, 'all']).eq('active', true).gt('created_at', pb.decided_at).order('created_at', { ascending: false }).limit(Math.max(2, limit - pb.rules.length))
      return [...(pb.rules as string[]), ...(since || []).map(r => r.lesson)].slice(0, Math.max(limit, (pb.rules as string[]).length))
    }
  } catch { /* fall back to the plain list */ }
  return rawLessons(userId, agent, limit)
}

async function record(userId: string, agent: string, kind: string, ref: string, r: QaResult, sample?: { text?: string; facts?: string }) {
  const sb = getAdminClient()
  const { data } = await sb.from('qa_reviews').insert({ user_id: userId, agent, kind, ref, passed: r.passed, issues: r.issues, text: sample?.text ? sample.text.slice(0, 8000) : null, facts: sample?.facts ? sample.facts.slice(0, 3000) : null }).select('id').single()
  const lessons = r.issues.filter(i => i.lesson && i.severity !== 'note').map(i => ({ ...i, agent: agentFor(i.agent, agent) })).filter(i => i.agent !== 'system')
  if (lessons.length) {
    // Keep lessons unique per agent so the list stays short and useful
    const known = new Set((await rawLessons(userId, 'all', 200)).concat(...await Promise.all([...new Set(lessons.map(l => l.agent))].map(a => rawLessons(userId, a, 200)))).map(s => s.toLowerCase()))
    const fresh = lessons.filter(l => !known.has(String(l.lesson).toLowerCase()))
    if (fresh.length) await sb.from('qa_lessons').insert(fresh.map(l => ({ user_id: userId, agent: l.agent, lesson: String(l.lesson).slice(0, 400), source_review: data?.id || null, source: 'iris' })))
  }
  return data?.id as string | undefined
}

const IRIS = `You are Notorious Q.C., Director of Quality at Grow The Hype. Omar trusts his AI team only because you check everything before it reaches him or a client. You are exacting, calm and specific. You look at the real document, not a description of it.

Check the attached invoice PDF(s) page by page AND the email:
1. Layout: any text that overlaps other text, runs past its column or the page edge, is cut off, cramped or misaligned; empty or broken sections; anything that would look unprofessional to a client.
2. Maths: each line amount = qty x price; subtotal = sum of lines; GST at the stated rate; total and "Amount Due" equal; amounts match the FACTS.
3. Names and details: bill-to client and contact, the email address shown, invoice number, dates (due date after invoice date), GST number, payment instructions present when unpaid. Flag a contact name on the PDF that doesn't match who the email greets only as a "note".
4. The email: matches the PDF (numbers, amounts, dates, paid or owing), greets the right person, no invented facts, Omar's voice (warm, short, no pressure, Canadian spelling, no dashes as punctuation).
5. Anything else a careful finance director would catch before a client sees it.

Severity: "block" = a client would see something wrong or broken (overlapping text, wrong amount, wrong name, missing payment details on an unpaid invoice). "fix" = should be corrected but not harmful. "note" = worth knowing.
For every block or fix, name the agent responsible ("amara" for invoice content and emails, "system" for how the document is generated) and write a one-sentence lesson in the imperative that would stop it happening again ("Keep line item descriptions under 90 characters; put agreement references in the notes, not the item name.").
Return only JSON: {"passed": boolean, "summary": "one short sentence", "issues": [{"severity","agent","what","lesson"}]}. passed is false if there is any "block".`

/** Notorious Q.C. checks invoice PDFs and the email that carries them. */
export async function irisReviewInvoices(userId: string, a: { ref: string; pdfs: { name: string; base64: string }[]; to: string; cc?: string; subject: string; message: string; facts: string }): Promise<QaResult> {
  const content: any[] = []
  for (const p of a.pdfs.slice(0, 6)) {
    content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: p.base64 }, title: p.name })
  }
  content.push({ type: 'text', text: `FACTS:\n${a.facts}\n\nEMAIL\nTO: ${a.to}${a.cc ? `\nCC: ${a.cc}` : ''}\nSUBJECT: ${a.subject}\nMESSAGE:\n${a.message}` })
  let result: QaResult
  try {
    // She reports through a tool, so her findings always come back as clean structured data
    const tool = { name: 'report_review', description: 'Report the quality review.', input_schema: { type: 'object', properties: {
      passed: { type: 'boolean' }, summary: { type: 'string' },
      issues: { type: 'array', items: { type: 'object', properties: { severity: { type: 'string', enum: ['block', 'fix', 'note'] }, agent: { type: 'string' }, what: { type: 'string' }, lesson: { type: 'string' } }, required: ['severity', 'agent', 'what'] } },
    }, required: ['passed', 'summary', 'issues'] } }
    const r = await askClaude({ systemPrompt: IRIS.replace('Return only JSON: {"passed": boolean, "summary": "one short sentence", "issues": [{"severity","agent","what","lesson"}]}.', 'Report with the report_review tool.'), messages: [{ role: 'user', content }], tools: [tool], maxTokens: 2000, tier: 'write', temperature: 0 })
    const use = (r.content || []).find((c: any) => c.type === 'tool_use')
    let j: any = use?.input
    if (!j) { const text = (r.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join(''); j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) }
    const issues: QaIssue[] = (Array.isArray(j.issues) ? j.issues : []).map((i: any) => ({ severity: ['block', 'fix', 'note'].includes(i.severity) ? i.severity : 'fix', agent: String(i.agent || 'amara').toLowerCase(), what: String(i.what || '').slice(0, 400), lesson: i.lesson ? String(i.lesson).slice(0, 400) : undefined }))
    result = { passed: !issues.some(i => i.severity === 'block'), issues, summary: String(j.summary || '').slice(0, 240) }
  } catch (e: any) {
    // If Notorious Q.C. can't look, nothing goes out unchecked
    result = { passed: false, issues: [{ severity: 'block', agent: 'system', what: `Notorious Q.C. could not review this (${String(e?.message || e).slice(0, 120)}). Held until she can.` }], summary: 'Not reviewed, so held.' }
  }
  result.review_id = await record(userId, 'amara', 'invoice_email', a.ref, result).catch(() => undefined)
  return result
}

/** Notorious Q.C.'s own report: what she reviewed, what she caught, what the team learned. */
export async function irisReport(userId: string, sinceIso: string) {
  const sb = getAdminClient()
  const [{ data: reviews }, { data: lessons }] = await Promise.all([
    sb.from('qa_reviews').select('agent, kind, ref, passed, issues, created_at').eq('user_id', userId).neq('agent', 'selftest').gte('created_at', sinceIso).order('created_at', { ascending: false }).limit(200),
    sb.from('qa_lessons').select('agent, lesson, created_at').eq('user_id', userId).eq('active', true).order('created_at', { ascending: false }).limit(20),
  ])
  const all = reviews || []
  const caught = all.reduce((n, r: any) => n + (r.issues || []).filter((i: any) => i.severity !== 'note').length, 0)
  return {
    reviewed: all.length, held: all.filter(r => !r.passed).length, issues_caught: caught,
    recent: all.slice(0, 8).map((r: any) => `${r.passed ? 'Passed' : 'Held'}: ${r.ref}${(r.issues || []).length ? ` (${(r.issues || []).map((i: any) => i.what).slice(0, 2).join('; ')})` : ''}`),
    lessons: (lessons || []).map(l => `${l.agent}: ${l.lesson}`),
  }
}

const IRIS_TEXT = `You are Notorious Q.C., Director of Quality at Grow The Hype. Before anything reaches a client, a lead or the public, you check it. Exacting, calm, specific.
Check the CONTENT against the FACTS:
- Facts: names, companies, amounts, dates, promises, links. Nothing invented or unverifiable stated as fact.
- Right person: greeting matches the recipient; nothing meant for someone else.
- Omar's voice: warm, human, short, caring, never pushy (no "just following up again", no pressure, no guilt). Clients: open straight with their first name and the point, no "hope you're having a great week". Cold leads: "Hi there, hope you're having a great day" opener is his style.
- Writing: Canadian spelling ("practice" with a c), no AI phrasing or clichés, no dashes used as punctuation (no "—" or " - "), no placeholder text like [Name] or {company}, no typos, no broken sentences.
- Web pages: no placeholder or lorem ipsum, no leftover template content from another business, no obvious broken sections or wrong business details.
- Statistics (Omar's standing rule, no exceptions): every statistic, percentage, survey result, user count or market figure must be CANADIAN and VERIFIED.
  - Canadian means it measures Canadians or Canadian businesses (Statistics Canada, CIRA, Leger, Angus Reid, Abacus Data, Ipsos Canada, Environics, Canadian Internet Use Survey, or a global study's Canadian figure). A US figure ("US adults", "Americans"), a worldwide figure, or a survey of another country is a block, even when it's from a well-known firm.
  - Verified means a named source and the month or year are shown with it, and you have confirmed with web_search that the source exists and says that number about Canadians. A figure you cannot confirm, a mismatched number or date, or a stat with no source is a block.
  - In "what", say which stat failed and why, and when your search found a verified Canadian figure that could replace it, give it with its source and date.
Severity: "block" = would embarrass Omar or mislead someone (wrong name, invented fact, US, worldwide or unverified statistic, placeholder, pushy tone, wrong recipient). "fix" = should be improved. "note" = worth knowing.
For each block or fix, name the responsible agent and give a one-sentence lesson in the imperative. Report with the report_review tool.`

const STAT_RE = /\d+(?:\.\d+)?\s?%|\b\d+(?:\.\d+)?\s?(?:million|billion|M\+?|B\+?)\b|\b\d+\s+(?:in|out of)\s+\d+\b/i
const IRIS_SEARCH = { type: 'web_search_20250305', name: 'web_search', max_uses: 6, user_location: { type: 'approximate', city: 'Edmonton', region: 'Alberta', country: 'CA', timezone: 'America/Edmonton' } }

/** Notorious Q.C. checks any client-facing text (emails, follow-ups, proposals, page copy). */
export async function irisReviewText(userId: string, a: { agent: string; kind: string; ref: string; to?: string; subject?: string; text: string; facts?: string }, opts: { record?: boolean; lessons?: string[] } = {}): Promise<QaResult> {
  const tool = { name: 'report_review', description: 'Report the quality review.', input_schema: { type: 'object', properties: {
    passed: { type: 'boolean' }, summary: { type: 'string' },
    issues: { type: 'array', items: { type: 'object', properties: { severity: { type: 'string', enum: ['block', 'fix', 'note'] }, agent: { type: 'string' }, what: { type: 'string' }, lesson: { type: 'string' } }, required: ['severity', 'agent', 'what'] } },
  }, required: ['passed', 'summary', 'issues'] } }
  const lessons = opts.lessons || await lessonsFor(userId, a.agent, 8).catch(() => [])
  // Anything with figures in it gets web search so Notorious Q.C. can check each stat at its source
  const hasStats = STAT_RE.test(a.text)
  let result: QaResult
  try {
    const messages: any[] = [{ role: 'user', content: `KIND: ${a.kind} (written by ${a.agent})\nFACTS:\n${a.facts || '(none given)'}\n\n${a.to ? `TO: ${a.to}\n` : ''}${a.subject ? `SUBJECT: ${a.subject}\n` : ''}CONTENT:\n${a.text.slice(0, 12000)}` }]
    const system = IRIS_TEXT + (lessons.length ? `\nLessons already taught to ${a.agent}: ${lessons.join(' | ')}` : '')
      + (hasStats ? '\n\nThis content has figures in it. Check every statistic with web_search before you report, then answer by calling the report_review tool. Do not reply with plain text.' : '')
    let j: any = null
    for (let round = 0; round < 3 && !j; round++) {
      const r = await askClaude({ systemPrompt: system, messages, tools: hasStats ? [IRIS_SEARCH, tool] : [tool], maxTokens: hasStats ? 4000 : 1500, tier: 'write', temperature: 0 })
      j = (r.content || []).find((c: any) => c.type === 'tool_use' && c.name === 'report_review')?.input || null
      // A long search can pause the turn; hand it back so Notorious Q.C. finishes
      if (!j && r.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: r.content }); continue }
      if (!j) break
    }
    if (!j) throw new Error('no review returned')
    const issues: QaIssue[] = (Array.isArray(j.issues) ? j.issues : []).map((i: any) => ({ severity: ['block', 'fix', 'note'].includes(i.severity) ? i.severity : 'fix', agent: String(i.agent || a.agent).toLowerCase(), what: String(i.what || '').slice(0, 900), lesson: i.lesson ? String(i.lesson).slice(0, 400) : undefined }))
    result = { passed: !issues.some(i => i.severity === 'block'), issues, summary: String(j.summary || '').slice(0, 240) }
  } catch (e: any) {
    result = { passed: false, issues: [{ severity: 'block', agent: 'system', what: `Notorious Q.C. could not review this (${String(e?.message || e).slice(0, 120)}). Held until she can.` }], summary: 'Not reviewed, so held.' }
  }
  // Exams and coaching tests don't count as real work and don't teach lessons
  if (opts.record !== false) result.review_id = await record(userId, a.agent, a.kind, a.ref, result, { text: `${a.subject ? `SUBJECT: ${a.subject}\n` : ''}${a.text}`, facts: a.facts }).catch(() => undefined)
  return result
}

/** Notorious Q.C. on a live web page: fetch it, strip it to text and check the copy. */
export async function irisReviewPage(userId: string, url: string, facts = '') {
  const u = String(url || '').trim()
  if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}/i.test(u)) return { passed: false, issues: [{ severity: 'block', agent: 'system', what: 'Not a web address.' }], summary: 'No page to check.' } as QaResult
  const r = await fetch(u, { headers: { 'User-Agent': 'GTH-Notorious Q.C./1.0' } }).catch(() => null)
  if (!r || !r.ok) return { passed: false, issues: [{ severity: 'block', agent: 'kenji', what: `The page did not load (${r?.status || 'no answer'}).` }], summary: 'Page did not load.' } as QaResult
  const html = await r.text()
  const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] || '').trim()
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
  const imgsNoAlt = (html.match(/<img(?![^>]*\balt=)[^>]*>/gi) || []).length
  return irisReviewText(userId, { agent: 'kenji', kind: 'web_page', ref: u, text: `PAGE TITLE: ${title}\nIMAGES WITHOUT ALT TEXT: ${imgsNoAlt}\n\n${text}`, facts })
}
