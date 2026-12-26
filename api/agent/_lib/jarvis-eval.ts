// Nightly self-test: Jarvis answers about 30 real questions, each checked against the
// records themselves (invoices, tasks, calendar, Gmail). Wrong answers are reported in the
// morning so they get fixed before Omar trips over them. Read-only: it uses the agent token,
// which can't change anything.
import { getAdminClient } from './supabase-admin'
import { searchMessageMeta } from './gmail-server'
import { listEvents } from './calendar-server'
import { askClaude, extractToolUse } from './claude'
import { prepPeople, prepClient, addEvent } from './pulse'
import { growthStatus } from './growth'

const TZ = 'America/Edmonton'
const money = (n: number) => '$' + Number(n || 0).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const dayOf = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TZ })
const say = (d: Date) => d.toLocaleString('en-CA', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const first = (n: string) => String(n || '').trim().split(/\s+/)[0]
/** A YYYY-MM-DD date with its weekday and how far it is from today, worked out here so the judge never does date maths. */
function dueNote(d: string, today: string) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(String(d || ''))) return String(d || '')
  const day = String(d).slice(0, 10)
  const at = new Date(`${day}T12:00:00Z`)
  const wd = at.toLocaleDateString('en-CA', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
  const diff = Math.round((at.getTime() - new Date(`${today}T12:00:00Z`).getTime()) / 86400000)
  const rel = diff === 0 ? 'today' : diff === 1 ? 'tomorrow' : diff === -1 ? 'yesterday, so 1 day past' : diff < 0 ? `${-diff} days past` : `in ${diff} days`
  return `${day} (${wd}, ${rel})`
}

type Q = { topic: string; question: string; evidence: string }

/** Questions Omar really asks, each with the facts that answer it, pulled straight from the source. */
export async function buildQuestions(userId: string, max = 30): Promise<Q[]> {
  const sb = getAdminClient()
  const today = dayOf(new Date())
  const tomorrow = dayOf(new Date(Date.now() + 86400000))
  const in30 = dayOf(new Date(Date.now() + 30 * 86400000))
  const [{ data: clients }, { data: invoices }, { data: tasks }, pp, events] = await Promise.all([
    sb.from('clients').select('id, name, status, email').eq('user_id', userId),
    sb.from('invoices').select('num, amount, status, due_date, client_id, notes').eq('user_id', userId).in('status', ['draft', 'sent', 'overdue']),
    sb.from('tasks').select('text, due_date, client_id, tags').eq('user_id', userId).eq('done', false),
    prepPeople(userId),
    listEvents(userId, today, in30).catch(() => [] as any[]),
  ])
  const name = new Map((clients || []).map(c => [c.id, c.name]))
  const due = (d: string) => dueNote(d, today)
  const inv = (rows: any[]) => rows.length ? rows.map(i => `${i.num} ${name.get(i.client_id) || ''} ${money(i.amount)} ${i.status}${i.due_date ? ` due ${due(i.due_date)}` : ''}`).join('; ') : 'none'
  const unpaid = (invoices || []).filter(i => i.status !== 'draft')
  const drafts = (invoices || []).filter(i => i.status === 'draft')
  const evOn = (d: string) => events.filter((e: any) => e.date === d)
  const evList = (rows: any[]) => rows.length ? rows.map((e: any) => `${e.title} (${e.when})`).join('; ') : 'nothing booked'
  // Same meaning as the CRM: overdue = past due and not waiting on someone else; prospects counted apart
  const status = new Map((clients || []).map(c => [c.id, c.status]))
  const overdue = (tasks || []).filter(t => t.due_date && t.due_date < today && !String(t.tags || '').includes('waiting'))
  const odClients = overdue.filter(t => status.get(t.client_id) !== 'prospect')
  const odProspects = overdue.filter(t => status.get(t.client_id) === 'prospect')

  const qs: Q[] = [
    { topic: 'money', question: 'Who owes us money right now?', evidence: `Unpaid invoices (sent or overdue): ${inv(unpaid)}` },
    { topic: 'money', question: 'Do I have any invoice drafts that haven\'t gone out?', evidence: `Invoice drafts: ${inv(drafts)}. Hosting invoices (notes mention a hosting plan) wait on purpose until their send date and aren't late: ${drafts.filter((i: any) => /hosting_plan_id/.test(JSON.stringify(i.notes || ''))).map((i: any) => i.num).join(', ') || 'none'}.` },
    { topic: 'calendar', question: "What's on my calendar today?", evidence: `Today (${today}): ${evList(evOn(today))}` },
    { topic: 'calendar', question: "What's on my calendar tomorrow?", evidence: `Tomorrow (${tomorrow}): ${evList(evOn(tomorrow))}` },
    { topic: 'tasks', question: 'How many overdue tasks do I have?', evidence: `Past due and not waiting on someone else: ${odClients.length} for clients or internal${odClients.length ? ` (${odClients.slice(0, 10).map(t => `${t.text.slice(0, 70)}, due ${due(t.due_date)}`).join('; ')})` : ''}, plus ${odProspects.length} on prospects. Either total, or the split, is a right answer.` },
  ]
  try { const g: any = await growthStatus(userId); qs.push({ topic: 'money', question: "What's our monthly recurring revenue?", evidence: `Growth status: ${JSON.stringify(g).slice(0, 1200)}` }) } catch { /* skip */ }

  // Client questions, for the active clients with a contact on file, busiest first
  const active = (clients || []).filter(c => c.status === 'active')
  const score = (id: string) => (tasks || []).filter(t => t.client_id === id).length + (invoices || []).filter(i => i.client_id === id).length * 2
  const picks = active.filter(c => c.email || pp.people.some(p => p.client_id === c.id)).sort((a, b) => score(b.id) - score(a.id)).slice(0, 6)
  for (const c of picks) {
    const contacts = pp.people.filter(p => p.client_id === c.id)
    const who = contacts[0] || { name: c.name, email: c.email }
    const emails = [...new Set([...contacts.map(p => String(p.email).toLowerCase()), String(c.email || '').toLowerCase()].filter(e => e.includes('@')))].slice(0, 5)
    const mail = await searchMessageMeta(userId, `(${emails.map(e => `from:${e}`).join(' OR ')}) newer_than:120d -in:drafts`, 3).catch(() => [])
    const last = mail[0]
    qs.push({ topic: 'email', question: contacts[0] ? `When did ${first(who.name)} from ${c.name} last email me?` : `When did ${c.name} last email me?`, evidence: last ? `Newest email from ${emails.join(', ')} in the last 120 days: ${say(new Date(last.internalDate))} from ${last.from}, subject "${last.subject}". (Others at the company may have written since; answering about them is fine if the answer is clear about who.)` : `No email from ${emails.join(', ')} in the last 120 days. Only those 120 days were searched, so an answer naming an older email isn't contradicted by this.` })
    const ci = (invoices || []).filter(i => i.client_id === c.id)
    qs.push({ topic: 'money', question: `Does ${c.name} owe us anything?`, evidence: `${c.name} unpaid invoices: ${inv(ci.filter(i => i.status !== 'draft'))}. Drafts not sent: ${inv(ci.filter(i => i.status === 'draft'))}.` })
    const next = events.find((e: any) => new Date(e.start).getTime() > Date.now() && prepClient(e, { clients: [c], people: contacts })?.c)
    qs.push({ topic: 'calendar', question: `When's my next meeting with ${c.name}?`, evidence: next ? `Next event with them in the next 30 days: ${next.title} at ${say(new Date(next.start))}` : 'No meeting with them in the next 30 days on the calendar. Only those 30 days were checked, so an answer that searched further and found nothing isn\'t contradicted by this.' })
    const ct = (tasks || []).filter(t => t.client_id === c.id)
    qs.push({ topic: 'tasks', question: `What's open for ${c.name}?`, evidence: `Their invoices not yet paid, sent or still a draft (an answer may mention these too): ${inv(ci)}. ${ct.length} open tasks for ${c.name}: ${ct.slice(0, 45).map(t => `${t.text}${t.due_date ? ` (due ${due(t.due_date)})` : ''}${(t.tags || []).includes('waiting') ? ' [waiting on them]' : ''}`).join('; ') || 'none'}` })
  }
  return qs.slice(0, max)
}

async function judge(q: Q, answer: string) {
  const tool = { name: 'verdict', description: 'Report the verdict.', input_schema: { type: 'object', properties: { verdict: { type: 'string', enum: ['right', 'partly', 'wrong', 'cant_tell'] }, note: { type: 'string', description: 'One short sentence: what was wrong or missing. Empty when right.' } }, required: ['verdict'] } }
  const r = await askClaude({
    systemPrompt: `You check a voice assistant's answers against the records. Judge only the main point the question asks about. "right": the main point matches the evidence, even if the answer adds details the evidence doesn't show (the assistant can see more records than you). "partly": it gets the main point mostly right but misses or blurs something the evidence shows clearly. "wrong": it states something the evidence contradicts (a wrong date, amount, count or person, or says nothing is there when something is, or the reverse). "cant_tell": the evidence says nothing about the main point. Extra detail beyond the evidence is fine unless it contradicts it (the assistant can see more than you). Small wording and rounding are fine; "tomorrow" or a weekday that matches the date is fine. Right now it is ${new Date().toLocaleString('en-CA', { timeZone: TZ, weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} in Edmonton (today is ${dayOf(new Date())}), so events earlier today have passed. Dates in the evidence carry their weekday and how far they are from today (for example "2 days past" or "in 3 days"): trust those labels and never work out weekdays or day counts yourself. Being off by a day on how late something is counts as small. For "what's open" questions, a good answer picks out what matters (due soon, late, waiting) rather than listing everything: don't mark it down for leaving out minor tasks or for not giving the total. Always give a note when the verdict isn't right.`,
    messages: [{ role: 'user', content: `QUESTION: ${q.question}\nEVIDENCE FROM THE RECORDS: ${q.evidence}\nASSISTANT'S ANSWER: ${answer}` }],
    tools: [tool], maxTokens: 400, tier: 'write',
  })
  const t = extractToolUse(r)?.input || {}
  return { verdict: String(t.verdict || 'cant_tell'), note: String(t.note || '').slice(0, 300) }
}

/** Run it: ask each question through the real Jarvis (read-only), judge, save, report. */
export async function runSelfTest(userId: string, ask: (question: string) => Promise<{ answer: string; took_ms: number }>, opts: { max?: number; report?: boolean; tag?: string } = {}) {
  const run = `eval-${new Date().toISOString().slice(0, 16)}${opts.tag ? `-${opts.tag}` : ''}`
  const qs = await buildQuestions(userId, opts.max || 30)
  const rows: any[] = []
  for (let i = 0; i < qs.length; i += 6) {
    const batch = await Promise.all(qs.slice(i, i + 6).map(async q => {
      const t0 = Date.now()
      let answer = ''
      try { answer = (await ask(q.question)).answer } catch (e: any) { answer = `ERROR: ${String(e?.message || e).slice(0, 200)}` }
      const took = Date.now() - t0
      const v = answer.startsWith('ERROR:') ? { verdict: 'wrong', note: answer } : await judge(q, answer).catch(() => ({ verdict: 'cant_tell', note: 'Judge failed.' }))
      return { user_id: userId, run_id: run, question: q.question, topic: q.topic, evidence: q.evidence.slice(0, 2000), answer: answer.slice(0, 2000), verdict: v.verdict, note: v.note, took_ms: took }
    }))
    rows.push(...batch)
  }
  const sb = getAdminClient()
  // What was wrong last time, to say what's fixed now
  const { data: prev } = await sb.from('jarvis_evals').select('run_id, question, verdict').eq('user_id', userId).order('created_at', { ascending: false }).limit(40)
  const lastRun = prev?.[0]?.run_id
  const wasBad = new Set((prev || []).filter(p => p.run_id === lastRun && (p.verdict === 'wrong' || p.verdict === 'partly')).map(p => p.question))
  await sb.from('jarvis_evals').insert(rows)
  const right = rows.filter(r => r.verdict === 'right').length
  const bad = rows.filter(r => r.verdict === 'wrong' || r.verdict === 'partly')
  const fixed = rows.filter(r => r.verdict === 'right' && wasBad.has(r.question)).map(r => r.question)
  const lessons = await learn(userId, bad).catch(() => [] as string[])
  const avg = Math.round(rows.reduce((s, r) => s + r.took_ms, 0) / Math.max(1, rows.length) / 100) / 10
  const summary = `${right} of ${rows.length} right, average ${avg}s.${fixed.length ? ` Fixed since last time: ${fixed.slice(0, 4).map(q => `"${q}"`).join(', ')}.` : ''}${bad.length ? ` Needs fixing: ${bad.slice(0, 5).map(r => `"${r.question}" (${r.note || r.verdict})`).join('; ')}` : ' Nothing wrong.'}${lessons.length ? ` New lessons Jarvis will follow: ${lessons.join(' ')}` : ''}`
  if (opts.report !== false) await addEvent(userId, { kind: 'self_test', source_id: run, title: `Jarvis self-test: ${right} of ${rows.length} right`, body: summary, data: { run }, push: false })
  return { run, total: rows.length, right, fixed, lessons, wrong: rows.filter(r => r.verdict === 'wrong').length, partly: rows.filter(r => r.verdict === 'partly').length, avg_s: avg, bad: bad.map(r => ({ q: r.question, verdict: r.verdict, note: r.note, answer: r.answer.slice(0, 240) })) }
}

/** Turn each miss into a general rule Jarvis follows from now on (kept apart from Omar's own rules). */
async function learn(userId: string, bad: any[]): Promise<string[]> {
  if (!bad.length) return []
  const tool = { name: 'lessons', description: 'Report lessons.', input_schema: { type: 'object', properties: { lessons: { type: 'array', items: { type: 'string' }, description: 'Zero to three short imperative rules' } }, required: ['lessons'] } }
  const r = await askClaude({
    systemPrompt: `A voice assistant for a small agency owner got these answers wrong or only partly right, checked against the records. Write at most three short, general rules (one sentence each, imperative) that would stop the same kind of mistake next time, like "When asked when a company last emailed, search every contact at that company." Never mention a specific client, person, amount or date. The rules must suit a spoken assistant that keeps answers short: never ask it to list everything, read out years, or avoid saying "tomorrow" or a weekday. Skip mistakes that came from the checker's evidence being thin or from a fair difference of wording; return an empty list if none are worth a rule.`,
    messages: [{ role: 'user', content: bad.slice(0, 8).map(b => `Q: ${b.question}\nAnswer: ${b.answer.slice(0, 500)}\nWhat was wrong: ${b.note}`).join('\n\n') }],
    tools: [tool], maxTokens: 500, tier: 'write',
  })
  const fresh: string[] = (extractToolUse(r)?.input?.lessons || []).map((x: any) => String(x).replace(/\s+/g, ' ').trim()).filter((x: string) => x.length > 15 && x.length < 240).slice(0, 3)
  if (!fresh.length) return []
  const sb = getAdminClient()
  const { data: row } = await sb.from('settings').select('id, value').eq('user_id', userId).eq('key', 'jarvis_eval_lessons').maybeSingle()
  let have: { lesson: string; at: string }[] = []
  try { have = row?.value ? JSON.parse(row.value) : [] } catch { have = [] }
  const key = (t: string) => t.toLowerCase().replace(/[^a-z ]/g, '').split(' ').filter(w => w.length > 3).sort().join(' ')
  const added = fresh.filter(f => !have.some(h => key(h.lesson) === key(f)))
  const next = [...added.map(lesson => ({ lesson, at: new Date().toISOString() })), ...have].slice(0, 15)
  const value = JSON.stringify(next)
  if (row) await sb.from('settings').update({ value }).eq('id', row.id); else await sb.from('settings').insert({ user_id: userId, key: 'jarvis_eval_lessons', value })
  return added
}
