// Content for clients and for Omar's own brand. Brandsy (Creative Director) plans the
// month: dated posts with the hook, caption, format and what CK needs to shoot.
// Reply Charles writes single pieces on request. Notorious Q.C. checks the words before Omar sees them.
// Plans are saved on the client (Files tab, category Content) and in content_posts.
import { getAdminClient } from './supabase-admin'
import { askClaude } from './claude'
import { irisReviewText, lessonsFor } from './quality'

const esc = (s: string) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

async function clientBrief(userId: string, client: string) {
  const sb = getAdminClient()
  const q = String(client || '').replace(/[%_,()]/g, ' ').trim()
  const { data } = await sb.from('clients').select('id, name, service, website, notes, contact').eq('user_id', userId).ilike('name', `%${q}%`).limit(1)
  const c = data?.[0]
  if (!c) throw new Error(`No client called "${client}".`)
  const [{ data: docs }, { data: recent }] = await Promise.all([
    sb.from('client_files').select('name, category, summary').eq('client_id', c.id).order('uploaded_at', { ascending: false }).limit(8),
    sb.from('content_posts').select('post_date, hook, pillar').eq('client_id', c.id).order('post_date', { ascending: false }).limit(30),
  ])
  return { c, docs: docs || [], recent: recent || [] }
}

const STYLE = `Grow The Hype's content standard: specific to this business (their real products, services, people, place), never generic marketing filler. Hooks that stop the scroll in the first line or first two seconds. Captions warm, human and short, in the client's voice, Canadian spelling, no dashes as punctuation, no AI phrasing ("elevate", "unlock", "dive in", "game-changer"), no invented facts, prices, awards or claims. Hashtags only if useful, three to five, local where it fits (#yeg, #sherwoodpark). Reels lead the plan; carousels teach; single photos show the work or the people.`

type Post = { date: string; platform: string; format: string; pillar: string; hook: string; caption: string; shot_list: string }

/** Plan a month of content for a client, with a shoot list for CK. */
export async function contentPlan(userId: string, a: { client: string; month?: string; posts_per_week?: number; platforms?: string; focus?: string; shoot_date?: string }) {
  const { c, docs, recent } = await clientBrief(userId, a.client)
  const month = /^\d{4}-\d{2}$/.test(String(a.month || '')) ? String(a.month) : new Date(Date.now() + 10 * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Edmonton' }).slice(0, 7)
  const perWeek = Math.max(1, Math.min(7, Math.round(Number(a.posts_per_week) || 3)))
  const lessons = await lessonsFor(userId, 'carlos', 8).catch(() => [])
  const tool = { name: 'save_plan', description: 'Save the content plan.', input_schema: { type: 'object', properties: {
    summary: { type: 'string', description: 'Two sentences: the idea behind this month' },
    pillars: { type: 'array', items: { type: 'string' } },
    posts: { type: 'array', items: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD' }, platform: { type: 'string' }, format: { type: 'string', enum: ['reel', 'carousel', 'photo', 'story', 'video'] }, pillar: { type: 'string' }, hook: { type: 'string' }, caption: { type: 'string' }, shot_list: { type: 'string', description: 'What CK films or photographs for this post' } }, required: ['date', 'platform', 'format', 'pillar', 'hook', 'caption', 'shot_list'] } },
    shoot_day: { type: 'string', description: 'The full shot list for the shoot day, grouped by location or setup, with rough timings' },
  }, required: ['summary', 'pillars', 'posts', 'shoot_day'] } }
  const facts = `Client ${c.name}. What we know about them: ${String(c.notes || '').slice(0, 800)} ${docs.map(d => d.summary).join(' ').slice(0, 1200)}. Anything not in these facts (prices, awards, years in business, claims) must not be stated as fact.`
  // Brandsy checks his own plan end to end: when Notorious Q.C. finds problems he redoes it with her notes (up to twice), so Omar gets a plan that's ready
  const draftPlan = async (fix: string[] = [], prev = '') => askClaude({
    systemPrompt: `You are Brandsy, Creative Director at Grow The Hype. You plan a month of social content for a client. ${STYLE}${lessons.length ? `\nLessons from Notorious Q.C.: ${lessons.join(' | ')}` : ''}${fix.length ? `\nIris checked your last version and found these problems. Fix every one; take out anything not backed by the facts rather than replacing it with a guess:\n${fix.map(x => `- ${x}`).join('\n')}\nYour last version's captions:\n${prev.slice(0, 6000)}` : ''}\nReturn the plan with the save_plan tool.`,
    messages: [{ role: 'user', content: `CLIENT: ${c.name}${c.service ? ` (${c.service})` : ''}${c.website ? `, ${c.website}` : ''}\nNOTES ON FILE: ${String(c.notes || '').slice(0, 2000) || 'none'}\nDOCUMENTS: ${docs.map(d => `${d.name} (${d.category}): ${String(d.summary || '').slice(0, 300)}`).join(' | ') || 'none'}\nMONTH: ${month}, ${perWeek} posts a week on ${a.platforms || 'Instagram and Facebook'}${a.shoot_date ? `\nSHOOT DAY WITH CK: ${a.shoot_date}` : ''}${a.focus ? `\nOMAR'S FOCUS FOR THE MONTH: ${a.focus}` : ''}\nRECENT POSTS (don't repeat these hooks): ${recent.map(p => p.hook).filter(Boolean).slice(0, 15).join(' | ') || 'none'}` }],
    tools: [tool], maxTokens: 8000, tier: 'write', temperature: 0.6,
  })
  const asText = (ps: Post[]) => ps.map(p => `${p.date} ${p.platform} ${p.format}\nHOOK: ${p.hook}\nCAPTION: ${p.caption}`).join('\n\n')
  let plan: any = (await draftPlan()).content?.find((x: any) => x.type === 'tool_use')?.input
  if (!plan?.posts?.length) throw new Error('Brandsy could not put the plan together. Try again with a bit more direction.')
  let posts: Post[] = plan.posts.filter((p: Post) => /^\d{4}-\d{2}-\d{2}$/.test(p.date)).slice(0, 40)
  let qa = await irisReviewText(userId, { agent: 'carlos', kind: 'content_plan', ref: `${c.name} content ${month}`, text: asText(posts), facts })
  for (let round = 0; round < 2; round++) {
    const problems = qa.issues.filter(i => i.severity !== 'note' && i.agent !== 'system').map(i => i.what)
    if (!problems.length) break
    const again: any = (await draftPlan(problems, asText(posts)).catch(() => null))?.content?.find((x: any) => x.type === 'tool_use')?.input
    const next: Post[] = (again?.posts || []).filter((p: Post) => /^\d{4}-\d{2}-\d{2}$/.test(p.date)).slice(0, 40)
    if (!next.length) break
    plan = again; posts = next
    qa = await irisReviewText(userId, { agent: 'carlos', kind: 'content_plan', ref: `${c.name} content ${month} (revised)`, text: asText(posts), facts })
  }

  const sb = getAdminClient()
  await sb.from('content_posts').insert(posts.map(p => ({ user_id: userId, client_id: c.id, plan_month: month, post_date: p.date, platform: p.platform, format: p.format, pillar: p.pillar, hook: p.hook, caption: p.caption, shot_list: p.shot_list, status: qa.passed ? 'planned' : 'needs_fix', qa })))
  // A readable copy on the client's Files tab
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(c.name)} content plan ${month}</title><style>body{font-family:Montserrat,Arial,sans-serif;background:#f6f1e7;color:#111;max-width:880px;margin:0 auto;padding:32px 20px;line-height:1.5}h1{font-size:28px;margin:0 0 6px}h2{font-size:18px;margin:32px 0 10px}.meta{color:#666;font-size:13px}.post{background:#fff;border:1px solid #e6dfd2;border-radius:12px;padding:16px 18px;margin:12px 0}.tag{display:inline-block;font-size:11px;letter-spacing:.08em;text-transform:uppercase;background:#111;color:#f6f1e7;border-radius:99px;padding:3px 9px;margin-right:6px}.hook{font-weight:700;margin:10px 0 6px}.shots{color:#555;font-size:13px;margin-top:8px}pre{white-space:pre-wrap;font-family:inherit}</style></head><body><h1>${esc(c.name)}: content for ${month}</h1><p class="meta">Planned by Brandsy, checked by Notorious Q.C.${qa.passed ? '' : ' (some captions need a fix, see notes)'}.</p><p>${esc(plan.summary)}</p><p class="meta">Pillars: ${plan.pillars.map(esc).join(' · ')}</p><h2>Posts</h2>${posts.map(p => `<div class="post"><span class="tag">${esc(p.date)}</span><span class="tag">${esc(p.format)}</span><span class="tag">${esc(p.platform)}</span><div class="hook">${esc(p.hook)}</div><pre>${esc(p.caption)}</pre><div class="shots"><b>Shoot:</b> ${esc(p.shot_list)}</div></div>`).join('')}<h2>Shoot day for CK</h2><pre>${esc(plan.shoot_day)}</pre>${qa.issues.length ? `<h2>Notorious Q.C.'s notes</h2><ul>${qa.issues.map(i => `<li>${esc(i.what)}</li>`).join('')}</ul>` : ''}</body></html>`
  const path = `${userId}/clients/${c.id}/content/${crypto.randomUUID()}.html`
  const bytes = Buffer.from(html, 'utf-8')
  let filed = false
  const up = await sb.storage.from('files').upload(path, bytes, { contentType: 'text/html' })
  if (!up.error) {
    const text = posts.map(p => `${p.date} ${p.format} (${p.platform}) ${p.pillar}\nHook: ${p.hook}\nCaption: ${p.caption}\nShoot: ${p.shot_list}`).join('\n\n') + `\n\nSHOOT DAY:\n${plan.shoot_day}`
    const { error } = await sb.from('client_files').insert({ user_id: userId, client_id: c.id, category: 'content', name: `Content plan ${month}.html`, size: bytes.length, mime_type: 'text/html', file_path: path, uploaded_at: new Date().toISOString(), text_content: text, summary: `${posts.length} posts for ${month}. ${plan.summary}`.slice(0, 500) })
    filed = !error
  }
  return {
    client: c.name, month, posts: posts.length, summary: plan.summary, pillars: plan.pillars,
    first_posts: posts.slice(0, 3).map(p => `${p.date} ${p.format}: ${p.hook}`),
    iris: qa.passed ? qa.summary : `Needs fixes: ${qa.issues.filter(i => i.severity !== 'note').map(i => i.what).join('; ')}`,
    saved: filed ? 'On the client\'s Files tab as the content plan, with the shoot list for CK.' : 'Saved to the content calendar.',
  }
}

/** One piece: a caption, a reel script, a post, a newsletter, a blog outline. For a client or for Omar's own brand. */
export async function writeContent(userId: string, a: { kind: string; topic: string; client?: string; platform?: string }) {
  let context = 'For Omar\'s own brand (Grow The Hype founder, Edmonton; creative marketing agency; AI is how the work gets made, not the headline). Voice: confident, real, useful, a little playful, never salesy.'
  let agentRef = 'Omar'
  if (a.client) {
    const { c, docs } = await clientBrief(userId, a.client)
    context = `For client ${c.name}${c.service ? ` (${c.service})` : ''}. Notes: ${String(c.notes || '').slice(0, 1200)} ${docs.map(d => d.summary).join(' ').slice(0, 1000)}`
    agentRef = c.name
  }
  const lessons = await lessonsFor(userId, 'nia', 8).catch(() => [])
  const kind = String(a.kind || 'caption')
  const r = await askClaude({
    systemPrompt: `You are Reply Charles, Communications Manager at Grow The Hype. ${STYLE}${lessons.length ? `\nLessons from Notorious Q.C.: ${lessons.join(' | ')}` : ''}\nFor a reel script: a hook line for the first two seconds, then beats with what's on screen and what's said, under 45 seconds, and the caption. Write it ready to use, plain text, no preamble.`,
    messages: [{ role: 'user', content: `${context}\nWRITE: ${kind}${a.platform ? ` for ${a.platform}` : ''}\nABOUT: ${a.topic}` }],
    maxTokens: 1500, tier: 'write', temperature: 0.7,
  })
  const text = (r.content || []).filter((x: any) => x.type === 'text').map((x: any) => x.text).join('').trim()
  // Reply Charles checks it end to end and fixes what Notorious Q.C. finds before Omar sees it
  const rd = await (await import('./ready')).makeReady(userId, { agent: 'nia', kind: `content_${kind}`, ref: `${agentRef}: ${kind}`, text, facts: context })
  return rd.ready
    ? { text: rd.text, ready: true, iris: rd.qa.summary, ...(rd.fixed.length ? { nia_fixed: rd.fixed.length } : {}) }
    : { ready: false, need_from_omar: `Reply Charles couldn't get this right without more from you: ${rd.qa.issues.filter(i => i.severity === 'block').map(i => i.what).join('; ').slice(0, 600)}` }
}

/** What's planned: upcoming posts for a client (or everyone) in the next days. */
export async function contentCalendar(userId: string, client = '', days = 14) {
  const sb = getAdminClient()
  const from = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton' }).format(new Date())
  const to = new Date(Date.now() + days * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Edmonton' })
  let q = sb.from('content_posts').select('post_date, platform, format, hook, status, clients(name)').eq('user_id', userId).gte('post_date', from).lte('post_date', to).order('post_date').limit(60)
  if (client) {
    const { data } = await sb.from('clients').select('id').eq('user_id', userId).ilike('name', `%${client.replace(/[%_,()]/g, ' ').trim()}%`).limit(1)
    if (data?.[0]) q = q.eq('client_id', data[0].id)
  }
  const { data } = await q
  return { posts: (data || []).map((p: any) => ({ date: p.post_date, client: p.clients?.name, format: p.format, platform: p.platform, hook: p.hook, status: p.status })) }
}
