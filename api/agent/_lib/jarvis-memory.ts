// What Jarvis carries from one conversation to the next: the rules Omar has taught
// him (said once, followed forever) and a short log of what he just did, so
// "send that", "add Sylvie to it" or "mark that one paid" know what "that" is.
import { getAdminClient } from './supabase-admin'

async function getJson<T>(userId: string, key: string, fallback: T): Promise<T> {
  const { data } = await getAdminClient().from('settings').select('value').eq('user_id', userId).eq('key', key).maybeSingle()
  try { return data?.value ? JSON.parse(String(data.value)) : fallback } catch { return fallback }
}
async function setJson(userId: string, key: string, v: unknown) {
  const sb = getAdminClient()
  const value = JSON.stringify(v)
  const { data: row } = await sb.from('settings').select('id').eq('user_id', userId).eq('key', key).maybeSingle()
  if (row) await sb.from('settings').update({ value }).eq('id', row.id)
  else await sb.from('settings').insert({ user_id: userId, key, value })
}

export type Rule = { rule: string; area: string; at: string }

export async function getRules(userId: string): Promise<Rule[]> {
  return getJson<Rule[]>(userId, 'jarvis_rules', [])
}

/** Save a rule Omar taught. Emails also become a lesson for Reply Charles, who writes them, and Notorious Q.C. checks against it. */
export async function teach(userId: string, a: { rule: string; area?: string }) {
  const rule = String(a.rule || '').replace(/\s+/g, ' ').trim().slice(0, 300)
  if (rule.length < 8) return { saved: false, note: 'Say the rule in a sentence.' }
  const area = String(a.area || 'general').toLowerCase().slice(0, 30)
  const rules = await getRules(userId)
  const key = rule.toLowerCase().replace(/[^a-z0-9 ]/g, '')
  if (rules.some(r => r.rule.toLowerCase().replace(/[^a-z0-9 ]/g, '') === key)) return { saved: true, note: 'Already one of the rules.' }
  const next = [{ rule, area, at: new Date().toISOString() }, ...rules].slice(0, 60)
  await setJson(userId, 'jarvis_rules', next)
  const agent = /email|follow|message|writing/.test(area) ? 'nia' : /invoice|billing|money|payment/.test(area) ? 'amara' : /lead|outreach|prospect/.test(area) ? 'leo' : 'all'
  await getAdminClient().from('qa_lessons').insert({ user_id: userId, agent, lesson: rule, active: true, source: 'omar' }).then(() => {}, () => {})
  return { saved: true, rules: next.length }
}

export async function forgetRule(userId: string, words: string) {
  const w = String(words || '').toLowerCase()
  const rules = await getRules(userId)
  const keep = rules.filter(r => !r.rule.toLowerCase().includes(w))
  await setJson(userId, 'jarvis_rules', keep)
  return { removed: rules.length - keep.length }
}

// ── Facts: things Omar tells Jarvis that stay true ("Emma prefers mornings", "Tarin's busy season is spring") ──
export type Fact = { id: string; fact: string; about: string; at: string }
const SECRET = /\b(password|passcode|pin|sin|social insurance|credit card|card number|account number|routing|api key|token)\b/i

export async function getFacts(userId: string): Promise<Fact[]> {
  return getJson<Fact[]>(userId, 'jarvis_facts', [])
}
export async function rememberFact(userId: string, a: { fact: string; about?: string }) {
  const fact = String(a.fact || '').replace(/\s+/g, ' ').trim().slice(0, 280)
  if (fact.length < 8) return { saved: false, note: 'Say the fact in a sentence.' }
  if (SECRET.test(fact) || /\d{3}[- ]?\d{3}[- ]?\d{3}/.test(fact)) return { saved: false, note: 'Passwords, card or ID numbers are never saved.' }
  const about = String(a.about || 'general').slice(0, 60)
  const facts = await getFacts(userId)
  const key = fact.toLowerCase().replace(/[^a-z0-9 ]/g, '')
  if (facts.some(f => f.fact.toLowerCase().replace(/[^a-z0-9 ]/g, '') === key)) return { saved: true, note: 'Already remembered.' }
  const next = [{ id: Math.random().toString(36).slice(2, 10), fact, about, at: new Date().toISOString() }, ...facts].slice(0, 120)
  await setJson(userId, 'jarvis_facts', next)
  return { saved: true, facts: next.length }
}
export async function forgetFact(userId: string, words: string) {
  const w = String(words || '').toLowerCase().trim()
  if (!w) return { removed: 0 }
  const facts = await getFacts(userId)
  const keep = facts.filter(f => !(f.id === w || f.fact.toLowerCase().includes(w)))
  await setJson(userId, 'jarvis_facts', keep)
  return { removed: facts.length - keep.length }
}

/** Everything Jarvis remembers, for the settings panel. */
export async function memoryList(userId: string) {
  const [rules, facts, lessons] = await Promise.all([getRules(userId), getFacts(userId), getJson<{ lesson: string; at: string }[]>(userId, 'jarvis_eval_lessons', [])])
  return { rules: rules.map((r, i) => ({ i, rule: r.rule, area: r.area, at: r.at })), facts, lessons }
}
/** Remove one item from the settings panel: a rule by its position and text, or a fact by id. */
export async function memoryDelete(userId: string, kind: 'rule' | 'fact' | 'lesson', key: string) {
  if (kind === 'fact') return forgetFact(userId, key)
  if (kind === 'lesson') {
    const ls = await getJson<{ lesson: string; at: string }[]>(userId, 'jarvis_eval_lessons', [])
    const keep = ls.filter(l => l.lesson !== key)
    await setJson(userId, 'jarvis_eval_lessons', keep)
    return { removed: ls.length - keep.length }
  }
  const rules = await getRules(userId)
  const keep = rules.filter(r => r.rule !== key)
  await setJson(userId, 'jarvis_rules', keep)
  if (keep.length < rules.length) await getAdminClient().from('qa_lessons').update({ active: false }).eq('user_id', userId).eq('lesson', key).then(() => {}, () => {})
  return { removed: rules.length - keep.length }
}

type Done = { at: string; tool: string; what: string }

/** One line per thing Jarvis did, newest first, kept for a day. */
export async function noteDone(userId: string, tool: string, input: any, out: any) {
  const pick = (o: any, keys: string[]) => keys.filter(k => o?.[k] !== undefined && o?.[k] !== null && o?.[k] !== '').map(k => `${k}=${typeof o[k] === 'object' ? JSON.stringify(o[k]).slice(0, 120) : String(o[k]).slice(0, 120)}`).join(', ')
  const what = [pick(input, ['client', 'query', 'num', 'id', 'title', 'subject', 'to', 'find', 'status']), pick(out, ['draft_id', 'subject', 'to', 'cc', 'id', 'num', 'status', 'drafted', 'edited', 'held_by', 'need_from_omar'])].filter(Boolean).join(' → ')
  const list = (await getJson<Done[]>(userId, 'jarvis_recent', [])).filter(d => Date.now() - new Date(d.at).getTime() < 24 * 3600000)
  await setJson(userId, 'jarvis_recent', [{ at: new Date().toISOString(), tool, what: what.slice(0, 400) }, ...list].slice(0, 15))
}

export async function contextBlock(userId: string): Promise<string> {
  const [rules, recent, facts, lessons] = await Promise.all([getRules(userId), getJson<Done[]>(userId, 'jarvis_recent', []), getFacts(userId), getJson<{ lesson: string }[]>(userId, 'jarvis_eval_lessons', [])])
  const fresh = recent.filter(d => Date.now() - new Date(d.at).getTime() < 24 * 3600000).slice(0, 10)
  const tz = (iso: string) => new Date(iso).toLocaleTimeString('en-CA', { timeZone: 'America/Edmonton', hour: 'numeric', minute: '2-digit' })
  return [
    rules.length ? `Rules Omar has taught you. Always follow them, they beat anything above:\n${rules.map(r => `- ${r.rule}`).join('\n')}` : '',
    lessons.length ? `Lessons from your own nightly self-tests (follow them, except where one clashes with an instruction above or a rule Omar taught you: those win):\n${lessons.slice(0, 15).map(l => `- ${l.lesson}`).join('\n')}` : '',
    facts.length ? `Things Omar has told you that stay true (use them, don't recite them):\n${facts.slice(0, 80).map(f => `- ${f.about && f.about !== 'general' ? `${f.about}: ` : ''}${f.fact}`).join('\n')}` : '',
    fresh.length ? `What you did lately (use this for "that", "it", "the draft", "send it"):\n${fresh.map(d => `- ${tz(d.at)} ${d.tool}: ${d.what}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n')
}
