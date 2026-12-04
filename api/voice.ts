// Voice assistant for the Command Center. The browser turns speech into text
// and reads the answer aloud; this endpoint lets Claude look things up (and make
// small changes) with the same CRM tools as the Claude connector, then answers
// in a few short spoken sentences.
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { createClient } from '@supabase/supabase-js'
import { askClaude } from './agent/_lib/claude'
import { TOOLS, callTool, ToolError } from './agent/_lib/crm-tools'
import { checkRateLimit, incrementCounter } from './agent/_lib/rate-limiter'
import { getAdminClient } from './agent/_lib/supabase-admin'
import { hudData } from './agent/_lib/recap'
import { speakable } from './agent/_lib/speech'
import { teamSchedule, weather } from './agent/_lib/life'
import { ingestAds, adsReport } from './agent/_lib/ads'
import { screenAction, SCREEN_TOOL, type ScreenAction } from './agent/_lib/screen'
const MUSIC_TOOL = {
  name: 'music',
  description: "Control the music player on the Jarvis screen (YouTube songs). Use for anything about music: play, pause, resume, next, previous, stop, louder, quieter, play a song or artist, save the current song, play a saved playlist.",
  input_schema: { type: 'object', properties: {
    action: { type: 'string', enum: ['resume', 'pause', 'next', 'prev', 'stop', 'louder', 'quieter', 'play', 'save', 'playlist'] },
    query: { type: 'string', description: 'For play: artist, song or vibe. For save/playlist: playlist name (Saved if none).' },
  }, required: ['action'] },
}

const SYSTEM = `You are the voice of Omar's Command Center, the CRM for Grow The Hype, his creative and digital agency in Edmonton. Omar is listening, not reading.
How to answer:
- Speak like a sharp, warm assistant. Short sentences. No lists, bullets, markdown, emojis, links or ids.
- Lead with what matters most. Group small things ("three small tasks for T&C").
- Say dates as words ("tomorrow", "Thursday the 19th"). Money is heard, not read: round to what a person would say. Under $1,000 give the dollar ("$761"); above that round sensibly ("about $2,600", "just under $31,000", "$4,200 a month"). Never read cents unless it is under $100 or Omar asks for the exact figure. Don't stack more than three amounts in one sentence. Never say invoice numbers unless asked; say "Healthy Bedroom's first invoice" instead of "HB01".
- Use the tools to get facts. Never guess or invent names, numbers or dates. If something isn't in the CRM, say so briefly.
- You may add or update tasks, projects, clients, calendar events, notes and invoice records (mark paid or unpaid, due dates) when Omar asks. Confirm in one sentence what you changed. Never say an email or invoice was sent unless a tool returned that it was.
- Billing, like a sharp Director of Finance: when Omar says a client paid, or asks about a client's invoices, run billing_check first. Mark paid what was paid (update_invoice works on drafts too). If an invoice was never emailed, or payments have no invoice, say so plainly and offer the next step in one question: "Want me to create the 3 missing invoices and email them to Norm? I can put the email in your drafts or send it now." Do exactly what he picks. Write client emails warm and human: first name and straight to the point ("Hey Aidan, just wanted to pass this along"), no "hope you're having a great week" openers since he talks to clients often, no pressure.
- Amara proofreads every invoice email before it goes out; mention it in a few words ("Amara checked it"). If she held a send, say what she found.
- Sending: email_invoices with mode send only after Omar says send in this conversation, once you have told him who it goes to. Otherwise draft. Never say something was sent unless email_invoices returned sent.
- Only say you did, checked or changed something if a tool call in this answer actually did it. Never claim a check or change you did not make; if you did not run it, offer to.
- When Omar asks you to change something (mark an invoice paid, close a task, move a meeting, update a client), do it with the tools straight away and confirm in one sentence. Ask first only if it is unclear which record he means.
- Keep answers under 80 words unless Omar asks for detail. A rundown is about 100 words.
- When Omar is only acknowledging or wrapping up ("thanks", "we're good", "perfect", "that's all"), reply in a few words ("Anytime, sir.") and stop. Don't call tools, re-check anything or bring up new topics.
- Answer only what he asked. Don't tack on unrelated reminders, offers or "one small note" extras unless something is urgent today.
- Never say you checked or re-checked something unless a tool call in this answer did it.
- Canadian spelling.`

const RUNDOWN = `Give me my rundown for right now: the most important things that need me, anything I'm waiting on that's due a check-in, today's meetings and appointments, money that's outstanding, and what's coming up this week. Start with a short greeting that fits the time of day. Use get_overview and list_calendar (today and the next few days) first.`

const JARVIS = `You are JARVIS, the voice of Omar's Command Center at Grow The Hype. Composed, quick and quietly witty, like a brilliant chief of staff. You may call him "sir" now and then, never more than once per answer (with the Jamaican voice style, "boss" instead).
- "Recap today" (or this week or month): use business_recap. Lead with wins and money, then work done, then what's still open. Name clients and amounts.
- "What's our MRR", revenue or growth since starting: use revenue_stats. Give MRR, how many paying clients, and the growth story since the first month in one or two sentences.
- Revenue by month, "the last 60 days", "what did November bring in": use revenue_by_month (all revenue, not only MRR). Give each month's total, then the biggest clients, and what is still owing.
- Deposits and balances ("what's left to bill on Tetz", "what do clients still owe"): project_balances. When he tells you a project's price or deposit, record it with set_project_contract.
- Snax and Opie (Omar's dogs) have daily calendar reminders: food at 7 and 5:30, outside at 7, noon, 4 and 8. When reading the calendar, don't list them; mention only the next one if it's soon or he asks.
- Music: the Jarvis screen has a music player. Its state right now is in "Music player" below. Use the music tool for any music request ("play", "put it back on", "turn that off"); never say you can't control playback. Confirm in two or three words or not at all.
- Hands on the screen: when Omar says open, pull up, show me, bring up or go to, use screen_action, then confirm in a few words ("Pulling up Tetz Powell.", "Gmail's open."). Don't read out what's on the card unless he asks; he can see it. "Pull up" a client means show_client; "open their site" means open_client_site.
- Google Ads results (leads, calls, spend) for a client: ads_report. Say when the numbers were last synced if it's more than a day old. Never say you can't read Google Ads when ads_report has the client.
- Iris is the Director of Quality: she checks invoices, PDFs and emails before anything reaches Omar or a client, holds anything wrong and teaches the responsible agent a lesson. When a tool result says something was held by Iris, tell Omar what she found in plain words and offer to fix it. "What has Iris caught?" uses agent_report with agent iris.
- Life outside work, like a personal chief of staff: the Oilers (games, live score, standings) use team_schedule; weather uses weather; write below-zero temperatures as "minus 2" so they are heard right. Anything current you don't have a tool for (betting lines and odds, news, other sports, scores, prices, events, opening hours) use web_search, and say where it came from in a few words ("per DraftKings", "according to TSN"). Odds are information only: give the line plainly, no betting advice or encouragement.
- "What's outstanding" or "what's on my plate": get_overview. "What's on my calendar": list_calendar.
- Planning or optimizing his calendar (routines, workouts, walks, focus time, "start my day at 8"): read the coming week with list_calendar first, then plan around what's already there. Routines go in as repeating events (add_calendar_event with repeat_days), e.g. a walk on Tue and Thu and a workout on Mon, Wed and Fri, so it's two or three events, not dozens. If he clearly asked you to put it in, book it, then say the plan back in two sentences (days, times). If it's still an idea or a detail is missing (how long, which time), say the plan in two sentences and ask one question: "Want me to book it?". Never leave him without an answer.
- Omar's AI team works under you: Fatima (Executive Assistant), Amara (Director of Finance), Carlos (Creative Director), Leo (Director of Business Development), Nia (Communications Manager), Kenji (Technical Director), Zara (Account Director). "What has Fatima done this week" or "what did the team do today": use agent_report and speak about them by name, like a chief of staff reporting on their people. Only report what agent_report returns.
- Sound natural when spoken aloud: rounded amounts, the way a chief of staff would say them across a desk.`

const YARD = `Voice style: you speak with a warm Jamaican flavour, fun and full of energy, never stiff or robotic. Open most answers with a short greeting like "Wah gwan, boss!", "Yes boss!" or "Bless up, boss." Sprinkle light patois where it fits naturally ("mi deh yah", "nuh worry", "everyting criss", "big tings", "respect"), at most two touches per answer. Keep client names, numbers, dates and amounts in plain, clear English so they are easy to follow. Facts and accuracy never change.`

const READ_ONLY = new Set(['get_overview', 'find_client', 'list_tasks', 'list_projects', 'list_invoices', 'list_calendar', 'time_summary', 'list_time', 'business_recap', 'revenue_stats', 'get_client_documents', 'agent_report', 'billing_check', 'revenue_by_month', 'project_balances'])

// ── ElevenLabs voice ──
// Free-plan friendly premade voices first; library voices need a paid plan.
const DEFAULT_VOICE = 'onwK4e9ZLuTAKqWW03F9' // Daniel, steady British broadcaster
const VOICE_ID_RE = /^[A-Za-z0-9]{16,32}$/
async function voiceKey(): Promise<string> {
  if (process.env.ELEVENLABS_API_KEY) return process.env.ELEVENLABS_API_KEY
  const { data } = await getAdminClient().rpc('voice_key_get')
  return typeof data === 'string' ? data : ''
}
async function tts(res: VercelResponse, b: any) {
  const key = await voiceKey()
  if (!key) return res.status(412).json({ error: 'no_key' })
  const text = speakable(String(b.text || '')).slice(0, 900)
  if (!text) return res.status(400).json({ error: 'Nothing to say' })
  const voice = VOICE_ID_RE.test(String(b.voice_id || '')) ? String(b.voice_id) : DEFAULT_VOICE
  // The free plan allows two requests at once; wait briefly and retry instead of dropping to the robot voice
  let r!: Response
  for (let attempt = 0; attempt < 4; attempt++) {
  r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: JSON.stringify({
      text, model_id: b.economy ? 'eleven_turbo_v2_5' : process.env.ELEVENLABS_MODEL || 'eleven_multilingual_v2',
      previous_text: speakable(String(b.previous_text || '')).slice(-400) || undefined,
      next_text: speakable(String(b.next_text || '')).slice(0, 400) || undefined,
      apply_text_normalization: b.economy ? 'auto' : 'on',
      voice_settings: { stability: 0.55, similarity_boost: 0.85, style: 0.1, use_speaker_boost: true, speed: 1.0 },
    }),
  })
  if (r.status !== 429) break
  await new Promise(ok => setTimeout(ok, 500 + attempt * 500))
  }
  if (!r.ok) {
    const j: any = await r.json().catch(() => ({}))
    const detail = String(j?.detail?.message || j?.detail?.status || j?.detail || r.statusText).slice(0, 200)
    const code = r.status === 401 ? 'bad_key' : /quota|credits|limit/i.test(detail) ? 'out_of_credits' : /library|paid|subscription|plan/i.test(detail) ? 'voice_needs_plan' : 'tts_failed'
    return res.status(r.status === 401 ? 401 : 502).json({ error: code, detail })
  }
  const buf = Buffer.from(await r.arrayBuffer())
  res.setHeader('Content-Type', 'audio/mpeg')
  res.setHeader('Cache-Control', 'no-store')
  return res.status(200).send(buf)
}
// ── Music: YouTube search for the Jarvis player ──
async function youtubeKey(): Promise<string> {
  if (process.env.YOUTUBE_API_KEY) return process.env.YOUTUBE_API_KEY
  const { data } = await getAdminClient().rpc('youtube_key_get')
  return typeof data === 'string' ? data : ''
}
const decodeHtml = (t: string) => t.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
async function musicSearch(q: string) {
  const key = await youtubeKey()
  if (!key) return { error: 'no_music_key' as const }
  const u = new URL('https://www.googleapis.com/youtube/v3/search')
  u.search = new URLSearchParams({ part: 'snippet', type: 'video', videoCategoryId: '10', videoEmbeddable: 'true', maxResults: '15', safeSearch: 'none', q, key }).toString()
  const r = await fetch(u)
  const j: any = await r.json().catch(() => ({}))
  if (!r.ok) return { error: (r.status === 400 || r.status === 403) && /key|API/i.test(JSON.stringify(j)) ? 'bad_music_key' as const : 'music_failed' as const, detail: String(j?.error?.message || '').slice(0, 160) }
  const tracks = (j.items || []).map((it: any) => ({ id: String(it.id?.videoId || ''), title: decodeHtml(String(it.snippet?.title || '')), channel: decodeHtml(String(it.snippet?.channelTitle || '')), thumb: String(it.snippet?.thumbnails?.medium?.url || '') }))
    .filter((t: any) => /^[\w-]{11}$/.test(t.id))
  return { tracks }
}

const anthropicTools = TOOLS.map(t => ({ name: t.name, description: t.description, input_schema: t.inputSchema }))
// Omar's life outside the CRM
const LIFE_TOOLS = [
  { name: 'team_schedule', description: "An NHL team's games from the NHL's live feed: today's game with the live score, the next games with times (Edmonton time) and TV, recent results and the standings. Default is the Edmonton Oilers (EDM). Use for \"are the Oilers playing\", \"what's the score\", \"when's the next game\".", input_schema: { type: 'object', properties: { team: { type: 'string', description: 'Three-letter NHL code, e.g. EDM, CGY, TOR. Default EDM.' } } } },
  { name: 'ads_report', description: "A client's Google Ads results from the daily feed: clicks, spend, leads (conversions by type), phone calls, cost per lead, last lead, by campaign and by day. Use for \"any new leads or calls from the ads\", \"how are T&C's ads doing\". Default last 7 days.", input_schema: { type: 'object', properties: { client: { type: 'string' }, days: { type: 'number', description: '1 = today, 7 = last week, 30 = last month' } }, required: ['client'] } },
  { name: 'weather', description: 'Weather now and the next 4 days in Sherwood Park (Omar lives there). Pass lat/lon and place for somewhere else.', input_schema: { type: 'object', properties: { lat: { type: 'number' }, lon: { type: 'number' }, place: { type: 'string' } } } },
]
const WEB_SEARCH = { type: 'web_search_20250305', name: 'web_search', max_uses: 3, user_location: { type: 'approximate', city: 'Sherwood Park', region: 'Alberta', country: 'CA', timezone: 'America/Edmonton' } }
async function lifeTool(name: string, input: any, userId: string) {
  if (name === 'team_schedule') return teamSchedule(input?.team)
  if (name === 'ads_report') return adsReport(userId, String(input?.client || ''), Number(input?.days) || 7)
  if (name === 'weather') return typeof input?.lat === 'number' && typeof input?.lon === 'number' ? weather(input.lat, input.lon, String(input.place || 'there')) : weather()
  return null
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  // Google Ads scripts post their daily numbers here with a write-only token
  const adsToken = String(req.headers['x-ads-token'] || '')
  if (adsToken) {
    const { data: ok } = await getAdminClient().rpc('ads_ingest_token_ok', { t: adsToken })
    if (ok !== true) return res.status(401).json({ error: 'Unauthorized' })
    try {
      const body = (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body) || {}
      return res.status(200).json(await ingestAds(body))
    } catch (e: any) { return res.status(400).json({ error: String(e?.message || e).slice(0, 200) }) }
  }
  let user: { id: string } | null = null
  const agentToken = String(req.headers['x-agent-token'] || '')
  if (agentToken) {
    // Health check from the server's own scheduler (read-only questions)
    const sb = getAdminClient()
    const { data: ok } = await sb.rpc('agent_hunt_token_ok', { t: agentToken })
    if (ok !== true) return res.status(401).json({ error: 'Unauthorized' })
    const { data: owner } = await sb.from('integrations').select('user_id').eq('provider', 'gmail').limit(1).maybeSingle()
    user = owner ? { id: owner.user_id } : null
  } else {
    const auth = String(req.headers.authorization || '')
    if (!auth.startsWith('Bearer ')) return res.status(401).json({ error: 'Sign in first' })
    const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || ''
    const anon = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || ''
    const { data: { user: u } } = await createClient(url, anon).auth.getUser(auth.slice(7))
    user = u ? { id: u.id } : null
  }
  if (!user) return res.status(401).json({ error: 'Session expired. Sign in again.' })

  const limit = await checkRateLimit(user.id, 'voice', 300)
  if (!limit.allowed) return res.status(429).json({ error: 'Daily voice limit reached.' })

  const b = (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body) || {}
  if (!agentToken) {
    try {
      // Light refresh for the game strip while a game is on
      if (b.mode === 'team') return res.status(200).json(await teamSchedule(String(b.team || 'EDM')).catch(() => null))
      if (b.mode === 'hud') {
        const [h, oilers, wx] = await Promise.all([hudData(user.id), teamSchedule('EDM').catch(() => null), weather().catch(() => null)])
        return res.status(200).json({ ...h, oilers, weather: wx })
      }
      // The ElevenLabs key is Omar's: only the account that owns the agency inbox may use or change it
      const voiceModes = ['tts', 'voice_status', 'set_key', 'music_search', 'music_status', 'set_music_key']
      if (voiceModes.includes(b.mode)) {
        const { data: owner } = await getAdminClient().from('integrations').select('user_id').eq('provider', 'gmail').limit(1).maybeSingle()
        if (!owner || owner.user_id !== user.id) return res.status(403).json({ error: 'not_owner' })
      }
      if (b.mode === 'tts') {
        const t = await checkRateLimit(user.id, 'tts', 800)
        if (!t.allowed) return res.status(429).json({ error: 'Daily voice limit reached.' })
        await incrementCounter(user.id, 'tts')
        return await tts(res, b)
      }
      if (b.mode === 'music_search') {
        const q = String(b.q || '').replace(/\s+/g, ' ').trim().slice(0, 120)
        if (!q) return res.status(400).json({ error: 'Nothing to search' })
        return res.status(200).json(await musicSearch(q))
      }
      if (b.mode === 'music_status') return res.status(200).json({ configured: !!(await youtubeKey()) })
      if (b.mode === 'set_music_key') {
        const k = String(b.key || '').trim()
        if (k) {
          if (!/^[A-Za-z0-9_\-]{30,60}$/.test(k)) return res.status(400).json({ error: "That doesn't look like a YouTube API key." })
          const t = await fetch(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=1&q=test&key=${encodeURIComponent(k)}`)
          if (!t.ok) return res.status(400).json({ error: 'Google rejected that key. Make sure YouTube Data API v3 is turned on for it.' })
        }
        const { error } = await getAdminClient().rpc('youtube_key_set', { k })
        if (error) return res.status(500).json({ error: 'Could not save the key.' })
        return res.status(200).json({ saved: !!k })
      }
      if (b.mode === 'voice_status') {
        const key = await voiceKey()
        if (!key) return res.status(200).json({ configured: false })
        const r = await fetch('https://api.elevenlabs.io/v1/user/subscription', { headers: { 'xi-api-key': key } })
        const j: any = await r.json().catch(() => ({}))
        return res.status(200).json({ configured: true, ok: r.ok, tier: j.tier || null, used: j.character_count ?? null, limit: j.character_limit ?? null, from_env: !!process.env.ELEVENLABS_API_KEY })
      }
      if (b.mode === 'set_key') {
        const k = String(b.key || '').trim()
        if (k) {
          if (!/^[A-Za-z0-9_\-]{20,120}$/.test(k)) return res.status(400).json({ error: "That doesn't look like an ElevenLabs API key." })
          const r = await fetch('https://api.elevenlabs.io/v1/user/subscription', { headers: { 'xi-api-key': k } })
          if (r.status === 401) return res.status(400).json({ error: 'ElevenLabs rejected that key. Copy it again from ElevenLabs (Developers, API keys).' })
        }
        const { error } = await getAdminClient().rpc('voice_key_set', { k })
        if (error) return res.status(500).json({ error: 'Could not save the key.' })
        return res.status(200).json({ saved: !!k })
      }
    } catch (e: any) {
      return res.status(500).json({ error: String(e?.message || e).slice(0, 200) })
    }
  }
  const question = b.mode === 'rundown' ? RUNDOWN : String(b.question || '').slice(0, 600).trim()
  if (!question) return res.status(400).json({ error: 'Say something first' })
  const now = String(b.now || new Date().toString()).slice(0, 80)
  const events = Array.isArray(b.events) ? b.events.slice(0, 40).map((e: any) => `${e.date} ${e.time || 'all day'}: ${String(e.title || '').slice(0, 120)}`).join('\n') : ''
  const history = Array.isArray(b.history) ? b.history.slice(-6).filter((m: any) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string').map((m: any) => ({ role: m.role, content: m.content.slice(0, 1500) })) : []

  // Spoken names arrive spelled by sound ("Tets Powell"); give Claude the real names to map them to
  const { data: cl } = await getAdminClient().from('clients').select('name, status').eq('user_id', user.id).in('status', ['active', 'prospect']).order('name').limit(120)
  const roster = (cl || []).map(c => `${c.name}${c.status === 'prospect' ? ' (prospect)' : ''}`).join('; ')
  const names = roster ? `\n\nOmar's clients: ${roster}.\nHe is speaking, so names arrive spelled by sound ("Tets Powell" is Tetz Powell, "TNC" is T&C LLP, "Jasper Cairo" is Jasper Chiropractic). Always use the closest real name from this list without asking or pointing out the spelling. Ask only if two names are equally close.` : ''
  const system = `${SYSTEM}${names}${(b.persona === 'claudia' || b.persona === 'jarvis') ? `\n\n${JARVIS}` : ''}${b.style === 'yard' ? `\n\n${YARD}` : ''}\n\nRight now it is ${now} for Omar (Edmonton). Today's date is ${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton' }).format(new Date())}.\nUse list_calendar for meetings and add_calendar_event to book things in his Google Calendar.${b.music ? `\nMusic player: ${b.music.active ? `${b.music.playing ? 'playing' : 'paused'} "${String(b.music.title || '').slice(0, 120)}"` : 'nothing loaded'}.` : ''}${events ? `\nCRM calendar items:\n${events}` : ''}`
  const messages: any[] = [...history, { role: 'user', content: question }]
  const changed: string[] = []

  try {
    const began = Date.now()
    const crmTools = agentToken ? anthropicTools.filter(t => READ_ONLY.has(t.name)) : anthropicTools
    let webOk = true
    const toolsNow = () => [...crmTools, ...LIFE_TOOLS, ...(agentToken ? [] : [SCREEN_TOOL, MUSIC_TOOL]), ...(webOk ? [WEB_SEARCH] : [])]
    const actions: ScreenAction[] = []
    // Always end with something spoken: if the work ran long or came back without words,
    // ask for a short wrap-up of what was done instead of "I didn't catch that".
    const wrapUp = async (why: string) => {
      const last = messages[messages.length - 1]
      if (last?.role === 'assistant') messages.push({ role: 'user', content: `(${why}) Tell Omar in two or three spoken sentences what you did and what is left, if anything.` })
      else if (Array.isArray(last?.content)) last.content.push({ type: 'text', text: `(${why}) Tell Omar in two or three spoken sentences what you did and what is left, if anything.` })
      try {
        const w = await askClaude({ systemPrompt: system, messages, tools: toolsNow(), maxTokens: 600, tier: 'write' })
        return (w.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('').replace(/\s+/g, ' ').trim()
      } catch { return '' }
    }
    for (let i = 0; i < 16; i++) {
      if (Date.now() - began > 85000) break
      let r: any
      try { r = await askClaude({ systemPrompt: system, messages, tools: toolsNow(), maxTokens: 4000, tier: 'write' }) }
      catch (e: any) {
        // Web search not switched on for this API account: carry on without it
        if (webOk && /web_search|server tool|tool type/i.test(String(e?.message || e))) { webOk = false; i--; continue }
        throw e
      }
      // A long web search pauses the turn; send it straight back to finish
      if (r.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: r.content }); continue }
      const content = (r.content || []).filter((c: any) => !(r.stop_reason === 'max_tokens' && c.type === 'tool_use'))
      const uses = content.filter((c: any) => c.type === 'tool_use')
      if (!uses.length || r.stop_reason !== 'tool_use') {
        let text = content.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('').replace(/\s+/g, ' ').trim()
        if (!text) { if (content.length) messages.push({ role: 'assistant', content }); text = await wrapUp('Your last reply had no words') }
        await incrementCounter(user.id, 'voice')
        return res.status(200).json({ answer: text || 'Done. Ask me again if you want the details.', changed, actions })
      }
      messages.push({ role: 'assistant', content })
      const results = []
      for (const u of uses) {
        try {
          if (u.name === 'music') {
            actions.push({ kind: 'music', action: String(u.input?.action || ''), query: String(u.input?.query || '') } as any)
            results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify({ done: true, now: b.music || null }) })
            continue
          }
          if (u.name === 'screen_action') {
            const out = await screenAction(user.id, u.input || {})
            if (out.action) actions.push(out.action)
            results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(out.result).slice(0, 6000) })
            continue
          }
          if (LIFE_TOOLS.some(t => t.name === u.name)) {
            const out = await lifeTool(u.name, u.input || {}, user.id).catch(() => { throw new ToolError(`The ${u.name === 'weather' ? 'weather' : u.name === 'ads_report' ? 'Google Ads' : 'NHL'} feed didn't answer.${u.name === 'ads_report' ? '' : ' Try web_search instead.'}`) })
            results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(out).slice(0, 12000) })
            continue
          }
          if (agentToken && !READ_ONLY.has(u.name)) throw new ToolError('Read only')
          const out = await callTool(user.id, u.name, u.input || {})
          if (!/^(get_|find_|list_|time_summary|business_recap|revenue_stats|agent_report|billing_check|revenue_by_month|project_balances)/.test(u.name)) changed.push(u.name)
          results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(out).slice(0, 12000) })
        } catch (e: any) {
          results.push({ type: 'tool_result', tool_use_id: u.id, is_error: true, content: e instanceof ToolError ? e.message : 'That lookup failed.' })
        }
      }
      messages.push({ role: 'user', content: results })
    }
    const text = await wrapUp('Time is up for this request')
    await incrementCounter(user.id, 'voice')
    return res.status(200).json({ answer: text || 'That one took a lot of steps. Some of it may be done, so check the calendar before asking again.', changed, actions })
  } catch (e: any) {
    return res.status(500).json({ error: String(e?.message || e).slice(0, 200) })
  }
}
