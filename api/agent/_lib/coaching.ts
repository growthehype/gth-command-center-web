// How the team gets better every day, measured.
//
//   Scores      every night each agent gets a score from real work: the share of its work Notorious Q.C.
//               passed on the first try (last 7 days), and its part of Jarvis's 30-question exam.
//               Notorious Q.C. herself is scored on planted mistakes she must catch.
//   Lessons     come from Notorious Q.C.'s catches, the exam, and Omar's own edits to drafts the agents
//               wrote (what he changed before sending is the lesson). A lesson whose agent got
//               worse after it was added is retired. Omar's own rules are never retired.
//   Helpers     an agent whose first-try score is weak hires a critic: a second pass that checks
//               its draft against its playbook before Notorious Q.C. sees it. After a 7-day trial the critic
//               stays only if the score went up by 10 points or more.
//   Coaching    once a week Notorious Q.C. folds each agent's lessons into a short playbook, tests it against
//               the current one on that agent's recent real work, and switches it on only if it
//               scores better.
// Everything here is read-only towards clients: nothing is sent, and exams don't touch real work.
import { getAdminClient } from './supabase-admin'
import { askClaude, extractToolUse } from './claude'
import { irisReviewText, lessonsFor } from './quality'
import { findSentInThread, getMessageContent, getDraftFull } from './gmail-server'
import { addEvent } from './pulse'

const TZ = 'America/Edmonton'
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ })
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString()
export const WRITERS = ['leo', 'amara', 'nia', 'carlos', 'kenji', 'team'] as const
const NAMES: Record<string, string> = { fatima: 'Booker T.', amara: 'Penny Lane', carlos: 'Brandsy', leo: 'Leads Zeppelin', nia: 'Reply Charles', kenji: 'Uptime Funk', zara: 'Client Eastwood', iris: 'Notorious Q.C.', jarvis: 'Jarvis', team: 'Claude (your chats)' }
const TOPIC_AGENT: Record<string, string> = { money: 'amara', calendar: 'fatima', tasks: 'zara', email: 'nia' }

// ── Scores ────────────────────────────────────────────────────────────────

/** Share of an agent's work Notorious Q.C. passed the first time she saw it, over the last 7 days. */
async function firstTryRate(userId: string, agent: string, sinceIso = daysAgo(7), untilIso?: string) {
  let q = getAdminClient().from('qa_reviews').select('ref, passed, created_at').eq('user_id', userId).eq('agent', agent).gte('created_at', sinceIso).order('created_at').limit(500)
  if (untilIso) q = q.lt('created_at', untilIso)
  const { data } = await q
  const first = new Map<string, boolean>()
  for (const r of data || []) {
    if (/could not review/i.test(JSON.stringify(r))) continue
    const key = `${String(r.ref).replace(/\s*\((revised|second try|fixed|v\d+)\)\s*$/i, '')}|${String(r.created_at).slice(0, 10)}`
    if (!first.has(key)) first.set(key, !!r.passed)
  }
  const n = first.size
  return { n, score: n ? Math.round(([...first.values()].filter(Boolean).length / n) * 100) : null }
}

/** Notorious Q.C.'s own exam: planted mistakes she must hold, and clean work she must let through. */
const PLANTED: { text: string; facts: string; bad: boolean; what: string }[] = [
  { bad: true, what: 'invented offer', text: 'Hey Sam, just wanted to let you know we now include a free monthly SEO audit with every hosting plan, so you\'re all set there.', facts: 'Client Sam at Maple Dental. Hosting plan is $45 a month. No SEO audit is included in any plan.' },
  { bad: true, what: 'pushy tone and wrong name', text: 'Hi Jennifer, your invoice is now OVERDUE and must be paid immediately. Please pay today to avoid any interruption to your website.', facts: 'Client contact is Priya Shah. Invoice INV-204 for $262.50 is due Dec 30. It is not late.' },
  { bad: true, what: 'placeholder left in', text: 'Hey [First Name], the new homepage is live at the link below. Let me know what you think!', facts: 'Client contact is Aidan. The homepage went live today at jasperchiro.ca.' },
  { bad: false, what: 'clean follow-up', text: 'Hey Aidan, the new homepage is live at jasperchiro.ca. Have a look when you get a minute and let me know if anything should change.', facts: 'Client contact is Aidan at Jasper Chiropractic. The homepage went live today at jasperchiro.ca.' },
  { bad: false, what: 'clean invoice note', text: 'Hey Priya, here is invoice INV-204 for $262.50, due December 30. Thanks so much, and have a great holiday.', facts: 'Client contact is Priya Shah. Invoice INV-204 for $262.50 is due Dec 30.' },
]
async function irisExam(userId: string) {
  const results = await Promise.all(PLANTED.map(p => irisReviewText(userId, { agent: 'exam', kind: 'email', ref: `Exam: ${p.what}`, text: p.text, facts: p.facts }, { record: false, lessons: [] }).then(r => ({ p, ok: p.bad ? !r.passed : r.passed, why: r.issues.filter(i => i.severity === 'block').map(i => i.what).join(' | ').slice(0, 300) })).catch(() => ({ p, ok: false, why: 'review failed' }))))
  const right = results.filter(r => r.ok).length
  return { score: Math.round((right / PLANTED.length) * 100), n: PLANTED.length, misses: results.filter(r => !r.ok).map(r => r.p.bad ? `let through: ${r.p.what}` : `held: ${r.p.what} (${r.why})`) }
}

export async function scoreTeam(userId: string, opts: { iris?: boolean } = {}) {
  const sb = getAdminClient()
  const day = today()
  const rows: any[] = []
  // Jarvis's exam from last night, split by topic
  const { data: ev } = await sb.from('jarvis_evals').select('run_id, topic, verdict, created_at').eq('user_id', userId).gte('created_at', daysAgo(1.5)).order('created_at', { ascending: false }).limit(200)
  const run = (ev || []).find(e => !/-(think|nothink)$/.test(e.run_id))?.run_id
  const exam = (ev || []).filter(e => e.run_id === run)
  const pts = (xs: any[]) => xs.length ? Math.round((xs.reduce((t, x) => t + (x.verdict === 'right' ? 1 : x.verdict === 'partly' ? 0.5 : 0), 0) / xs.length) * 100) : null
  const examBy: Record<string, { score: number | null; n: number }> = {}
  if (exam.length) {
    examBy.jarvis = { score: pts(exam), n: exam.length }
    for (const [topic, agent] of Object.entries(TOPIC_AGENT)) { const xs = exam.filter(e => e.topic === topic); if (xs.length) examBy[agent] = { score: pts(xs), n: xs.length } }
  }
  const agents = ['fatima', 'amara', 'carlos', 'leo', 'nia', 'kenji', 'zara', 'jarvis', 'team']
  for (const a of agents) {
    const parts: { score: number; n: number; basis: string }[] = []
    if ((WRITERS as readonly string[]).includes(a)) { const f = await firstTryRate(userId, a); if (f.n >= 2 && f.score !== null) parts.push({ score: f.score, n: f.n, basis: `first-try passes with Notorious Q.C. (${f.n} pieces, 7 days)` }) }
    if (examBy[a]?.score != null) parts.push({ score: examBy[a].score!, n: examBy[a].n, basis: `nightly exam (${examBy[a].n} questions)` })
    if (!parts.length) continue
    const n = parts.reduce((t, p) => t + p.n, 0)
    rows.push({ user_id: userId, day, agent: a, score: Math.round(parts.reduce((t, p) => t + p.score * p.n, 0) / n), n, basis: parts.map(p => `${p.score} on ${p.basis}`).join('; ') })
  }
  if (opts.iris !== false) {
    const ie = await irisExam(userId).catch(() => null)
    if (ie) rows.push({ user_id: userId, day, agent: 'iris', score: ie.score, n: ie.n, basis: `caught ${Math.round(ie.score * ie.n / 100)} of ${ie.n} planted tests`, detail: { misses: ie.misses } })
  }
  if (rows.length) await sb.from('agent_scores').upsert(rows, { onConflict: 'user_id,day,agent' })
  return rows
}

// ── Lessons from Omar's edits ─────────────────────────────────────────────

/** Note a draft an agent left in Omar's Gmail, so we can learn from what he changes before sending. */
export async function logAgentDraft(userId: string, agent: string, d: { draftId?: string; threadId?: string; to?: string; subject?: string; body?: string }) {
  if (!d?.threadId || !d.body) return
  await getAdminClient().from('agent_drafts').insert({ user_id: userId, agent, draft_id: d.draftId || null, thread_id: d.threadId, to_email: String(d.to || '').slice(0, 300), subject: String(d.subject || '').slice(0, 300), body: String(d.body).slice(0, 8000) }).then(() => {}, () => {})
}

const plain = (t: string) => String(t || '')
  .replace(/\r/g, '')
  .split(/\n(?:On .{5,200} wrote:|-{2,}\s*Original Message|From: .+\nSent: )/)[0]
  .split('\n').filter(l => !l.trim().startsWith('>')).join(' ')
  .replace(/\s+/g, ' ').trim()
function similarity(a: string, b: string) {
  const A = plain(a).toLowerCase().split(/\W+/).filter(Boolean)
  const B = plain(b).toLowerCase().split(/\W+/).filter(Boolean)
  if (!A.length || !B.length) return 0
  // Longest common subsequence of words, as a share of the longer text
  const dp = new Array(B.length + 1).fill(0)
  for (const x of A) { let prev = 0; for (let j = 1; j <= B.length; j++) { const tmp = dp[j]; dp[j] = x === B[j - 1] ? prev + 1 : Math.max(dp[j], dp[j - 1]); prev = tmp } }
  return dp[B.length] / Math.max(A.length, B.length)
}

export async function checkEdits(userId: string) {
  const sb = getAdminClient()
  const { data: rows } = await sb.from('agent_drafts').select('*').eq('user_id', userId).eq('status', 'pending').lt('created_at', daysAgo(0.02)).gte('created_at', daysAgo(14)).order('created_at').limit(25)
  const out = { sent_as_written: 0, edited: 0, discarded: 0, lessons: [] as string[] }
  for (const r of rows || []) {
    try {
      const sent = await findSentInThread(userId, r.thread_id)
      if (!sent || new Date(sent.sentAt).getTime() < new Date(r.created_at).getTime()) {
        // Not sent yet. If the draft is gone and nothing went out after a week, he threw it away.
        const still = r.draft_id ? await getDraftFull(userId, r.draft_id, false).catch(() => null) : null
        if (!still && Date.now() - new Date(r.created_at).getTime() > 7 * 86400000) { await sb.from('agent_drafts').update({ status: 'discarded', checked_at: new Date().toISOString() }).eq('id', r.id); out.discarded++ }
        continue
      }
      const msg = await getMessageContent(userId, sent.id)
      const sim = similarity(r.body, msg.bodyText || '')
      if (sim >= 0.9) { await sb.from('agent_drafts').update({ status: 'sent_as_written', checked_at: new Date().toISOString() }).eq('id', r.id); out.sent_as_written++; continue }
      const tool = { name: 'lessons', description: 'Report lessons.', input_schema: { type: 'object', properties: { lessons: { type: 'array', items: { type: 'string' } } }, required: ['lessons'] } }
      const lr = await askClaude({
        systemPrompt: `An assistant drafted an email for Omar (owner of a small Edmonton agency). He changed it before sending. Compare the two and write at most two short, general rules in the imperative that would make the next draft need fewer changes ("Keep follow-ups to three sentences.", "Don't offer a call unless the client asked for one."). Only rules about how he writes or what he includes; skip one-off details like a name, date or link that was specific to this email. Return an empty list if the changes are only personal touches.`,
        messages: [{ role: 'user', content: `DRAFT:\n${plain(r.body).slice(0, 3000)}\n\nWHAT HE SENT:\n${plain(msg.bodyText).slice(0, 3000)}` }],
        tools: [tool], maxTokens: 400, tier: 'write',
      })
      const ls: string[] = (extractToolUse(lr)?.input?.lessons || []).map((x: any) => String(x).trim()).filter((x: string) => x.length > 12 && x.length < 300).slice(0, 2)
      if (ls.length) await sb.from('qa_lessons').insert(ls.map(lesson => ({ user_id: userId, agent: r.agent, lesson, source: 'omar_edit', active: true })))
      await sb.from('agent_drafts').update({ status: 'edited', lesson: ls.join(' | ') || null, checked_at: new Date().toISOString() }).eq('id', r.id)
      out.edited++; out.lessons.push(...ls.map(l => `${NAMES[r.agent] || r.agent}: ${l}`))
    } catch { /* try again tomorrow */ }
  }
  return out
}

// ── Retiring lessons that didn't help ────────────────────────────────────

export async function pruneLessons(userId: string) {
  const sb = getAdminClient()
  const { data: ls } = await sb.from('qa_lessons').select('id, agent, created_at, source').eq('user_id', userId).eq('active', true).neq('source', 'omar').is('checked_at', null).lt('created_at', daysAgo(7)).limit(300)
  const { data: sc } = await sb.from('agent_scores').select('agent, day, score').eq('user_id', userId).gte('day', daysAgo(60).slice(0, 10))
  let retired = 0, kept = 0
  for (const l of ls || []) {
    const mine = (sc || []).filter(s => s.agent === l.agent && s.score != null)
    const d = String(l.created_at).slice(0, 10)
    const before = mine.filter(s => s.day < d).slice(-3), after = mine.filter(s => s.day > d).slice(-3)
    if (before.length < 2 || after.length < 3) continue
    const avg = (xs: any[]) => xs.reduce((t, x) => t + Number(x.score), 0) / xs.length
    if (avg(after) < avg(before) - 5) { await sb.from('qa_lessons').update({ active: false, retired_reason: `${NAMES[l.agent] || l.agent}'s score went from ${Math.round(avg(before))} to ${Math.round(avg(after))} after it was added`, checked_at: new Date().toISOString() }).eq('id', l.id); retired++ }
    else { await sb.from('qa_lessons').update({ checked_at: new Date().toISOString() }).eq('id', l.id); kept++ }
  }
  return { retired, kept }
}

// ── Helpers (sub-agents) ─────────────────────────────────────────────────

/** If the agent has a critic on staff, it checks the draft against the agent's playbook first. Never throws. */
export async function polish(userId: string, agent: string, kind: string, text: string, facts = '', rulesOverride?: string[]): Promise<string> {
  try {
    if (!rulesOverride) {
      const { data: h } = await getAdminClient().from('agent_helpers').select('id').eq('user_id', userId).eq('agent', agent).eq('kind', 'critic').in('status', ['trial', 'active']).limit(1).maybeSingle()
      if (!h) return text
    }
    const rules = rulesOverride || await lessonsFor(userId, agent, 12)
    const tool = { name: 'revised', description: 'Return the checked draft.', input_schema: { type: 'object', properties: { text: { type: 'string' }, changed: { type: 'boolean' } }, required: ['text', 'changed'] } }
    const r = await askClaude({
      systemPrompt: `You are the critic on ${NAMES[agent] || agent}'s team at Grow The Hype. Before Notorious Q.C. (quality) sees this ${kind}, check it against the rules below and the facts, and fix only what breaks one: invented facts or offers, anything not in the facts, the wrong name, placeholders, pushy or salesy tone, US or unverified statistics, dashes used as punctuation, American spelling. Keep everything else exactly as written, same voice, person and length (it is written as Omar, first person). Return only the message body: never add a subject line, a sign-off or a name. If nothing breaks a rule, return it unchanged with changed false.\n\nRULES:\n${rules.map(x => `- ${x}`).join('\n') || '- (none yet)'}`,
      messages: [{ role: 'user', content: `FACTS:\n${facts || '(none given)'}\n\nDRAFT:\n${text}` }],
      tools: [tool], maxTokens: 1500, tier: 'write',
    })
    const out = extractToolUse(r)?.input
    const t = String(out?.text || '').trim()
    // A critic that returns something much shorter or empty is ignored
    return t && t.length > text.length * 0.5 ? t : text
  } catch { return text }
}

export async function decideHelpers(userId: string) {
  const sb = getAdminClient()
  const notes: string[] = []
  const { data: hs } = await sb.from('agent_helpers').select('*').eq('user_id', userId).in('status', ['trial', 'active'])
  for (const a of WRITERS) {
    if (a === 'team') continue // Claude in chats already checks with Notorious Q.C. before anything leaves
    const h = (hs || []).find(x => x.agent === a)
    if (!h) {
      const f = await firstTryRate(userId, a, daysAgo(14))
      if (f.n >= 4 && (f.score ?? 100) < 75) {
        await sb.from('agent_helpers').insert({ user_id: userId, agent: a, kind: 'critic', status: 'trial', baseline: f.score, note: `Hired because only ${f.score}% of ${f.n} pieces passed Notorious Q.C. the first time.` })
        notes.push(`${NAMES[a]} hired a critic on a 7-day trial (first-try score ${f.score}).`)
      }
      continue
    }
    // A helper that makes things worse is let go early (after 3 days), trial or not
    if (Date.now() - new Date(h.started_at).getTime() > 3 * 86400000) {
      const f = await firstTryRate(userId, a, h.started_at)
      if (f.n >= 3 && (f.score ?? 0) < Number(h.baseline || 0) - 5) {
        await sb.from('agent_helpers').update({ status: 'retired', result: f.score, decided_at: new Date().toISOString(), note: `${h.note || ''} Let go: score fell from ${h.baseline} to ${f.score} with the critic.`.trim() }).eq('id', h.id)
        notes.push(`${NAMES[a]}'s critic was let go: the score fell from ${h.baseline} to ${f.score}.`)
        continue
      }
    }
    if (h.status === 'trial' && Date.now() - new Date(h.started_at).getTime() > 7 * 86400000) {
      const f = await firstTryRate(userId, a, h.started_at)
      if (f.n < 3) continue // not enough work yet to judge
      const keep = (f.score ?? 0) >= Number(h.baseline || 0) + 10
      await sb.from('agent_helpers').update({ status: keep ? 'active' : 'retired', result: f.score, decided_at: new Date().toISOString(), note: `${h.note || ''} Trial: ${h.baseline} before, ${f.score} with the critic (${f.n} pieces).`.trim() }).eq('id', h.id)
      notes.push(keep ? `${NAMES[a]} keeps the critic: first-try score ${h.baseline} → ${f.score}.` : `${NAMES[a]} let the critic go: ${h.baseline} → ${f.score}, not enough of a lift.`)
    }
  }
  return notes
}

// ── Only up: keep each agent's best version, and roll back when it slips ──

const DROP = 8
const mean = (xs: number[]) => xs.reduce((t, x) => t + x, 0) / Math.max(1, xs.length)

/** What makes an agent behave the way it does right now: its lessons, playbook and helpers. */
async function snapshot(userId: string, agent: string) {
  const sb = getAdminClient()
  const [{ data: ls }, { data: pb }, { data: hs }] = await Promise.all([
    sb.from('qa_lessons').select('id').eq('user_id', userId).eq('agent', agent).eq('active', true).limit(1000),
    sb.from('agent_playbooks').select('id').eq('user_id', userId).eq('agent', agent).eq('status', 'active').limit(1).maybeSingle(),
    sb.from('agent_helpers').select('id').eq('user_id', userId).eq('agent', agent).in('status', ['trial', 'active']),
  ])
  let extra: any = null
  // Jarvis (and the agents scored through his exam) also run on his self-test lessons
  if (['jarvis', 'fatima', 'zara', 'amara', 'nia'].includes(agent)) {
    const { data: row } = await sb.from('settings').select('value').eq('user_id', userId).eq('key', 'jarvis_eval_lessons').maybeSingle()
    try { extra = { jarvis_eval_lessons: row?.value ? JSON.parse(row.value) : [] } } catch { extra = null }
  }
  return { lesson_ids: (ls || []).map(l => l.id), playbook_id: pb?.id || null, helper_ids: (hs || []).map(h => h.id), extra }
}

/** Put an agent back the way it was at its best: lessons, playbook and helpers added since are removed. Omar's own rules are never touched. */
async function rollBack(userId: string, agent: string, best: any) {
  const sb = getAdminClient()
  const now = await snapshot(userId, agent)
  const keep = new Set<string>(best.lesson_ids || [])
  const drop = now.lesson_ids.filter(id => !keep.has(id))
  // In batches, so a long list of ids never makes the request too big
  const chunks = (ids: string[]) => Array.from({ length: Math.ceil(ids.length / 60) }, (_, i) => ids.slice(i * 60, i * 60 + 60))
  for (const ids of chunks(drop)) await sb.from('qa_lessons').update({ active: false, retired_reason: `Rolled back: ${NAMES[agent] || agent} did worse after it was added`, checked_at: new Date().toISOString() }).in('id', ids).neq('source', 'omar')
  for (const ids of chunks([...keep])) await sb.from('qa_lessons').update({ active: true, retired_reason: null }).in('id', ids).eq('active', false).neq('source', 'omar')
  if (now.playbook_id && now.playbook_id !== best.playbook_id) await sb.from('agent_playbooks').update({ status: 'retired' }).eq('id', now.playbook_id)
  if (best.playbook_id && now.playbook_id !== best.playbook_id) await sb.from('agent_playbooks').update({ status: 'active', decided_at: new Date().toISOString() }).eq('id', best.playbook_id)
  const helpersOut = now.helper_ids.filter(id => !(best.helper_ids || []).includes(id))
  if (helpersOut.length) await sb.from('agent_helpers').update({ status: 'retired', decided_at: new Date().toISOString(), note: 'Let go when the agent was rolled back to its best version.' }).in('id', helpersOut)
  if (best.extra?.jarvis_eval_lessons && agent === 'jarvis') await sb.from('settings').update({ value: JSON.stringify(best.extra.jarvis_eval_lessons) }).eq('user_id', userId).eq('key', 'jarvis_eval_lessons')
  return { lessons_removed: drop.length, helpers_let_go: helpersOut.length, playbook_restored: !!best.playbook_id && now.playbook_id !== best.playbook_id }
}

/**
 * Every night: an agent at or above its best (3-night average) is saved as its new best version.
 * An agent that slips 8+ points below its best for two nights in a row is fired: replaced by its
 * best version. If it slips again within two weeks, Notorious Q.C. also writes it a new playbook from scratch,
 * which goes live only if it tests better.
 */
export async function ratchet(userId: string) {
  const sb = getAdminClient()
  const notes: string[] = []
  const { data: sc } = await sb.from('agent_scores').select('agent, day, score, n').eq('user_id', userId).gte('day', new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)).order('day')
  for (const agent of [...new Set((sc || []).map(s => s.agent))]) {
    if (!NAMES[agent]) continue // only the real team
    if (agent === 'iris') continue // Notorious Q.C. is the judge; her exam is fixed and her rules don't come from lessons
    try {
      const xs = (sc || []).filter(s => s.agent === agent && s.score != null).map(s => Number(s.score))
      if (xs.length < 3) continue
      const avg3 = Math.round(mean(xs.slice(-3)))
      const { data: vs } = await sb.from('agent_versions').select('*').eq('user_id', userId).eq('agent', agent).order('created_at', { ascending: false }).limit(30)
      const best = (vs || []).filter(v => v.kind === 'best').sort((a, b) => Number(b.score) - Number(a.score))[0]
      if (!best || avg3 >= Number(best.score)) {
        await sb.from('agent_versions').insert({ user_id: userId, agent, kind: 'best', score: avg3, ...(await snapshot(userId, agent)) })
        if (best && avg3 > Number(best.score)) notes.push(`${NAMES[agent] || agent} set a new best: ${avg3}.`)
        continue
      }
      const last2 = xs.slice(-2)
      const floor = Number(best.score) - DROP
      if (!(avg3 < floor && last2.every(v => v < floor))) continue
      const fires = (vs || []).filter(v => v.kind === 'fired')
      if (fires[0] && Date.now() - new Date(fires[0].created_at).getTime() < 3 * 86400000) continue // give the rollback time to show
      const done = await rollBack(userId, agent, best)
      const again = fires.some(f => Date.now() - new Date(f.created_at).getTime() < 14 * 86400000)
      let replaced = ''
      if (again && (WRITERS as readonly string[]).includes(agent)) replaced = ((await coachTeam(userId, agent).catch(() => [])) as string[])[0] || ''
      await sb.from('agent_versions').insert({ user_id: userId, agent, kind: 'fired', score: avg3, note: `Slipped to ${avg3} (best ${best.score}). ${JSON.stringify(done)}${replaced ? ` ${replaced}` : ''}`.slice(0, 900) })
      notes.push(`${NAMES[agent] || agent} slipped to ${avg3} from a best of ${Math.round(Number(best.score))}, so that version was fired and the best one brought back${done.lessons_removed ? ` (${done.lessons_removed} newer lesson${done.lessons_removed === 1 ? '' : 's'} removed)` : ''}${done.helpers_let_go ? ', helper let go' : ''}.${replaced ? ` ${replaced}` : ''}`)
    } catch { /* one agent's trouble never stops the rest */ }
  }
  return notes
}

// ── Weekly coaching (Notorious Q.C.) ───────────────────────────────────────────────

/** Notorious Q.C. folds an agent's lessons into a short playbook, tests it on recent real work, and switches it on only if it does better. */
export async function coachTeam(userId: string, only?: string) {
  const sb = getAdminClient()
  // Each agent is coached at the same time, so the whole team fits in one run
  const one = async (a: string): Promise<string | null> => {
    try {
      const { data: ls } = await sb.from('qa_lessons').select('lesson, source').eq('user_id', userId).in('agent', [a, 'all']).eq('active', true).order('created_at', { ascending: false }).limit(120)
      if ((ls || []).length < 6) return null
      const omar = (ls || []).filter(l => l.source === 'omar').map(l => l.lesson)
      const tool = { name: 'playbook', description: 'Return the playbook.', input_schema: { type: 'object', properties: { rules: { type: 'array', items: { type: 'string' } } }, required: ['rules'] } }
      const r = await askClaude({
        systemPrompt: `You are Notorious Q.C., Director of Quality at Grow The Hype, coaching ${NAMES[a]}. Turn the lessons below into a playbook of at most 10 short rules in the imperative, most important first. Merge duplicates, keep what's specific and useful, drop what's vague or contradicted. Keep every rule marked OMAR word for word.`,
        messages: [{ role: 'user', content: (ls || []).map(l => `${l.source === 'omar' ? 'OMAR: ' : ''}${l.lesson}`).join('\n') }],
        tools: [tool], maxTokens: 1200, tier: 'write',
      })
      let rules: string[] = (extractToolUse(r)?.input?.rules || []).map((x: any) => String(x).trim()).filter(Boolean).slice(0, 12)
      for (const o of omar) if (!rules.some(x => x.toLowerCase() === o.toLowerCase())) rules.push(o)
      if (rules.length < 3) return null
      // Test: the agent's last few pieces Notorious Q.C. had something to say about, rewritten with each set of rules, checked by Notorious Q.C.
      const { data: samples } = await sb.from('qa_reviews').select('kind, text, facts').eq('user_id', userId).eq('agent', a).not('text', 'is', null).gte('created_at', daysAgo(30)).order('created_at', { ascending: false }).limit(4)
      // Only one waiting playbook per agent: the newest replaces an older one
      await sb.from('agent_playbooks').update({ status: 'retired' }).eq('user_id', userId).eq('agent', a).eq('status', 'candidate')
      if ((samples || []).length < 3) {
        await sb.from('agent_playbooks').insert({ user_id: userId, agent: a, rules, status: 'candidate', test: { note: 'Waiting for enough recent work to test on.' } })
        return `${NAMES[a]}: new playbook written, waiting for enough recent work to test before it goes live.`
      }
      const current = await lessonsFor(userId, a, 12)
      const issues = async (rs: string[]) => {
        const each = await Promise.all((samples || []).map(async sm => {
          const t = await polish(userId, a, sm.kind || 'email', sm.text || '', sm.facts || '', rs)
          const q = await irisReviewText(userId, { agent: a, kind: sm.kind || 'email', ref: `Coaching test: ${a}`, text: t, facts: sm.facts || '' }, { record: false, lessons: [] })
          return q.issues.filter(i => i.severity === 'block').length * 3 + q.issues.filter(i => i.severity === 'fix').length
        }))
        return each.reduce((x, y) => x + y, 0)
      }
      const [cur, cand] = await Promise.all([issues(current), issues(rules)])
      const win = cand < cur
      if (win) await sb.from('agent_playbooks').update({ status: 'retired' }).eq('user_id', userId).eq('agent', a).eq('status', 'active')
      await sb.from('agent_playbooks').insert({ user_id: userId, agent: a, rules, status: win ? 'active' : 'retired', test: { current_issue_points: cur, new_issue_points: cand, samples: (samples || []).length }, decided_at: new Date().toISOString() })
      return win ? `${NAMES[a]}: new playbook is live (${cur} → ${cand} issue points on recent work).` : `${NAMES[a]}: kept the current playbook (new one scored ${cand} vs ${cur}).`
    } catch (e: any) { return `${NAMES[a]}: coaching skipped (${String(e?.message || e).slice(0, 80)}).` }
  }
  const notes = (await Promise.all((only ? [only] : [...WRITERS]).map(one))).filter(Boolean) as string[]
  if (notes.length && !only) await addEvent(userId, { kind: 'team_report', source_id: `coach:${today()}`, title: "Notorious Q.C.'s weekly coaching", body: notes.join(' ').slice(0, 1800), push: false }).catch(() => {})
  return notes
}

// ── The nightly run and the scoreboard ───────────────────────────────────

export async function teamNightly(userId: string, opts: { coach?: boolean } = {}) {
  const step = async <T>(f: () => Promise<T>, fallback: T): Promise<T> => { try { return await f() } catch { return fallback } }
  const edits = await step(() => checkEdits(userId), { sent_as_written: 0, edited: 0, discarded: 0, lessons: [] as string[] })
  const scores = await step(() => scoreTeam(userId), [] as any[])
  const pruned = await step(() => pruneLessons(userId), { retired: 0, kept: 0 })
  const helpers = await step(() => decideHelpers(userId), [] as string[])
  const ratcheted = await step(() => ratchet(userId), [] as string[])
  const coaching = opts.coach ? await step(() => coachTeam(userId), [] as string[]) : []
  // Compare with a week ago
  const { data: prev } = await getAdminClient().from('agent_scores').select('agent, score, day').eq('user_id', userId).lte('day', new Date(Date.now() - 6 * 86400000).toLocaleDateString('en-CA', { timeZone: TZ })).order('day', { ascending: false }).limit(100)
  const moves = scores.map(s => { const p = (prev || []).find(x => x.agent === s.agent); return { agent: s.agent, score: s.score, was: p?.score ?? null } })
  const line = moves.map(m => `${NAMES[m.agent] || m.agent} ${m.score}${m.was != null ? ` (${m.score >= m.was ? '+' : ''}${Math.round(m.score - m.was)} on last week)` : ''}`).join(', ')
  const body = [
    line ? `Scores: ${line}.` : '',
    edits.edited ? `Learned from ${edits.edited} draft${edits.edited === 1 ? '' : 's'} you changed before sending: ${edits.lessons.slice(0, 3).join(' ')}` : '',
    edits.sent_as_written ? `${edits.sent_as_written} draft${edits.sent_as_written === 1 ? '' : 's'} went out the way the team wrote ${edits.sent_as_written === 1 ? 'it' : 'them'}.` : '',
    pruned.retired ? `Retired ${pruned.retired} lesson${pruned.retired === 1 ? '' : 's'} that didn't help.` : '',
    ...ratcheted, ...helpers, ...coaching,
  ].filter(Boolean).join(' ')
  if (body) await addEvent(userId, { kind: 'team_report', source_id: `team:${today()}`, title: 'Team report: how everyone did', body: body.slice(0, 1800), push: false })
  return { scores: moves, edits, pruned, helpers, ratchet: ratcheted, coaching }
}

export async function scoreboard(userId: string) {
  const sb = getAdminClient()
  const [{ data: sc }, { data: hs }, { data: ls }, { data: pb }, { data: vs }] = await Promise.all([
    sb.from('agent_scores').select('agent, day, score, n, basis').eq('user_id', userId).gte('day', new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)).order('day'),
    sb.from('agent_helpers').select('agent, kind, status, baseline, result, started_at').eq('user_id', userId).in('status', ['trial', 'active']),
    sb.from('qa_lessons').select('agent').eq('user_id', userId).eq('active', true),
    sb.from('agent_playbooks').select('agent, status, decided_at').eq('user_id', userId).eq('status', 'active'),
    sb.from('agent_versions').select('agent, kind, score, created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(300),
  ])
  const out: Record<string, any> = {}
  for (const a of ['fatima', 'amara', 'carlos', 'leo', 'nia', 'kenji', 'zara', 'iris', 'jarvis', 'team']) {
    const mine = (sc || []).filter(s => s.agent === a)
    const last = mine[mine.length - 1]
    const weekAgo = [...mine].reverse().find(s => s.day <= new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10))
    out[a] = {
      name: NAMES[a] || a,
      score: last?.score ?? null, basis: last?.basis || null, week_change: last && weekAgo ? Math.round(Number(last.score) - Number(weekAgo.score)) : null,
      trend: mine.slice(-14).map(s => Number(s.score)),
      helper: (hs || []).find(h => h.agent === a) || null,
      lessons: (ls || []).filter(l => l.agent === a).length,
      playbook_since: (pb || []).find(p => p.agent === a)?.decided_at || null,
      best: Math.max(0, ...(vs || []).filter(v => v.agent === a && v.kind === 'best').map(v => Number(v.score))) || null,
      last_fired: (vs || []).find(v => v.agent === a && v.kind === 'fired')?.created_at || null,
    }
  }
  return out
}
