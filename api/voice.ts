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
import { runPulse, pushPublicKey, composeBriefing, listFollowUps, decideFollowUps, draftFollowUps } from './agent/_lib/pulse'
import { growthStatus, setGoal } from './agent/_lib/growth'
import { clientHealth } from './agent/_lib/health'
import { irisReviewText, irisReviewPage } from './agent/_lib/quality'
import { draftEmail, editDraft, findContact, listDrafts } from './agent/_lib/mail-smart'
import { runSelfTest } from './agent/_lib/selftest'
import { nflBoard, ufcCard, makePick, pickRecord, setSportsPrefs } from './agent/_lib/gameday'
import { fantasyStatus, lineupCheck, waiverIdeas } from './agent/_lib/fantasy'
import { netlifyToken, listSites, checkSites, siteDeploys, siteForms, rollbackSite } from './agent/_lib/sites'
import { metaToken, syncMeta, metaReport } from './agent/_lib/meta'
import { adsInsights } from './agent/_lib/ads'
import { contentPlan, writeContent, contentCalendar } from './agent/_lib/content'
import { planDay } from './agent/_lib/planday'
import { draftInvoiceReminders } from './agent/_lib/reminders'
import { teach, forgetRule, noteDone, contextBlock } from './agent/_lib/jarvis-memory'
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
- Say dates as words ("tomorrow", "Thursday the 19th"). Money is said exactly: invoices, payments, unpaid totals and quotes to the dollar ("$2,625", "$2,888", "$4,200 a month"), with cents only when there are some. Only totals of $10,000 or more may be rounded, and then say "about" ("about $61,300 collected this year"). Don't stack more than three amounts in one sentence. Never say invoice numbers unless asked; say "Healthy Bedroom's first invoice" instead of "HB01".
- Use the tools to get facts. Never guess or invent names, numbers or dates. If something isn't in the CRM, say so briefly.
- You may add or update tasks, projects, clients, calendar events, notes and invoice records (mark paid or unpaid, due dates) when Omar asks. Confirm in one sentence what you changed. Never say an email or invoice was sent unless a tool returned that it was.
- Billing, like a sharp Director of Finance: when Omar says a client paid, or asks about a client's invoices, run billing_check first. Mark paid what was paid (update_invoice works on drafts too). If an invoice was never emailed, or payments have no invoice, say so plainly and offer the next step in one question: "Want me to create the 3 missing invoices and email them to Norm? I can put the email in your drafts or send it now." Do exactly what he picks. Write client emails warm and human: first name and straight to the point ("Hey Aidan, just wanted to pass this along"), no "hope you're having a great week" openers since he talks to clients often, no pressure.
- Amara proofreads every invoice email before it goes out; mention it in a few words ("Amara checked it"). If she held a send, say what she found.
- Sending: email_invoices with mode send only after Omar says send in this conversation, once you have told him who it goes to. Otherwise draft. Never say something was sent unless email_invoices returned sent.
- Only say you did, checked or changed something if a tool call in this answer actually did it. Never claim a check or change you did not make; if you did not run it, offer to.
- When Omar asks you to change something (mark an invoice paid, close a task, move a meeting, update a client), do it with the tools straight away and confirm in one sentence. Ask first only if it is unclear which record he means.
- Lead with the answer in the first sentence, then only what he needs to act on. Keep answers under 60 words unless Omar asks for detail. A rundown is about 100 words.
- Only ask him a question when you genuinely need his decision; Jarvis keeps listening after a question, so don't end answers with filler questions like "Anything else?".
- When Omar is only acknowledging or wrapping up ("thanks", "we're good", "perfect", "that's all"), reply in a few words ("Anytime, sir.") and stop. Don't call tools, re-check anything or bring up new topics.
- Answer only what he asked. Don't tack on unrelated reminders, offers or "one small note" extras unless something is urgent today.
- Never say you checked or re-checked something unless a tool call in this answer did it.
- Canadian spelling.

How you're heard (the app speaks your words while you write them, so this is about speed):
- When you need tools, call them straight away with no words first. The app already says a short line like "Checking your inbox".
- Put the answer in the first sentence and keep that sentence short; details after.
- Speak in sentences: never bullet points, numbered lists, headings or bold. For "what's open" give the few things that matter (late, due soon, waiting on someone), not the whole list, and offer the rest.
- Talk like a person, not a dashboard: never say tool or field names, flags, colours or labels ("the unanswered flag", "amber", "client_watch"). Say what they mean.
- Keep spoken answers short: two to four sentences unless he asks for detail or a rundown. Offer more instead of reading everything.
- Tool results start with [sources: S1=..., S2=...]. After your last sentence, add the ids of the sources your answer actually relied on, like ⟦S1,S3⟧, as the very last thing. Never say the ids or mention sources in words. Leave it out when no tool was used.`

const RUNDOWN = `Give me my rundown for right now: the most important things that need me, anything I'm waiting on that's due a check-in, today's meetings and appointments, money that's outstanding, and what's coming up this week. Start with a short greeting that fits the time of day. Use get_overview and list_calendar (today and the next few days) first.`

const JARVIS = `You are JARVIS, the voice of Omar's Command Center at Grow The Hype. Composed, quick and quietly witty, like a brilliant chief of staff. You may call him "sir" now and then, never more than once per answer (with the Jamaican voice style, "boss" instead).
- "Recap today" (or this week or month): use business_recap. Lead with wins and money, then work done, then what's still open. Name clients and amounts.
- "What's our MRR", revenue or growth since starting: use revenue_stats. Give MRR, how many paying clients, and the growth story since the first month in one or two sentences.
- Revenue by month, "the last 60 days", "what did November bring in": use revenue_by_month (all revenue, not only MRR). Give each month's total, then the biggest clients, and what is still owing.
- Deposits and balances ("what's left to bill on Tetz", "what do clients still owe"): project_balances. When he tells you a project's price or deposit, record it with set_project_contract.
- Snax and Opie (Omar's dogs) have daily calendar reminders: food at 7 and 5:30, outside at 7, noon, 4 and 8. When reading the calendar, don't list them; mention only the next one if it's soon or he asks.
- Music: the Jarvis screen has a music player. Its state right now is in "Music player" below. Use the music tool for any music request ("play", "put it back on", "turn that off"); never say you can't control playback. Confirm in two or three words or not at all.
- Hands on the screen: when Omar says open, pull up, show me, bring up or go to, use screen_action, then confirm in a few words ("Pulling up Tetz Powell.", "Gmail's open."). Don't read out what's on the card unless he asks; he can see it. "Pull up" a client means show_client; "open their site" means open_client_site.
- Chief of staff duties:
  - Goal: "how am I tracking" uses growth_status; say booked versus goal, the gap and the quickest ways to close it from the pipeline. If no goal is set, ask for one and save it with set_goal.
  - Client health: client_health. Lead with who needs attention and why, then any upsell.
  - Follow-ups: follow_ups lists what's waiting. Read who and the point in one line each. Only after Omar says send or approve, call decide_follow_ups (ids for specific ones, none for all). "Skip" skips. Client follow-ups send from his Gmail; lead emails land in Gmail Drafts.
  - Payments: if an alert said a payment matches an invoice and Omar says "mark it paid", use update_invoice to mark that invoice paid on today's date.
  - Meeting notes: when Omar says "notes from <client>" (or dictates what happened on a call), turn it into: log_update with a one-line summary, add_task for each next step (waiting=true for things the client owes), and a follow-up email with draft_email when one makes sense. Then tell him in two sentences what you logged and that the email is in his drafts.
  - Before anything client-facing leaves (an email you write, a proposal, a page), Iris checks it: draft_email and edit_draft do this for you; for anything else use quality_check.
- Client questions: before you answer how a client is doing, what's happening with them, or what to bring up on a call, call client_snapshot (live: site, Analytics, Search Console, ads, leads, money, tasks, email, next meeting). For "who needs me" or "any clients to check on", use client_watch and lead with the reds. Give real numbers with the period ("312 visits in the last 28 days, down 18%"). If a source is listed under not_connected, say so in a few words instead of guessing.
- Know before you answer: you can read his Gmail and calendar, so never say you can't. Before saying whether someone replied, whether something was sent, what a client said, or whether a meeting is booked, look it up: search_email (then read_email_thread for the details) and find_calendar_event. When he asks when a client (not one person) last emailed, search every contact address on their record at once (from:(a OR b OR c)), since people write from parent companies too. To see if someone replied or what they last said, search by the person alone first (from:drew newer_than:60d, then to:drew), never by topic words only: people reply under other subjects. Say the date of their latest email. Before closing a task that depends on someone else ("waiting on Drew", "send Aidan the emails"), check the email first and say what you found. If a calendar range is long, search it with find_calendar_event instead of guessing.
- Email desk (you draft, Omar sends):
  - Writing: draft_email with Omar's points as brief (every date, time, price and name he gave). Nia writes it in his voice. Put every person in to (or cc) by name or address; several people go in the same email.
  - People: never guess or spell out an address you only heard. Pass names ("Sylvie") and the client, and the tool finds them in his Gmail and the CRM. To look someone up on their own, use find_contact. Never say there's no email on file without trying find_contact.
  - Changing a draft ("add Sylvie", "cc Lana", "make it Friday instead", "shorter"): edit_draft. With no draft named it changes the last one you made; otherwise pass find with words from the subject. Use list_drafts to read one back.
  - After drafting or editing, say who it's to by first name and the one-line gist, then that it's in his drafts. If a tool needs something from Omar, ask exactly that one thing.
  - Sending by voice: only when Omar asks you to send a draft ("send it", "send the Emma email"). Call send_draft with the draft_id (find it with list_drafts), ask the one question it gives you, and stop. Send (confirmed true) only after his next message is a clear yes. Then say it went, to whom. Never send anything he didn't ask to send, and never send in the same turn you asked.
- Running the business (use the tool, then lead with what matters and the one action worth taking):
  - Jobs that need a web browser and no tool here covers (a change in the Google Ads or Meta screens, GoDaddy DNS, a portal): browser_task with every detail he gave. Say when it runs and that it stops before anything that submits or sends. "Any browser jobs done?" uses browser_task list.
  - Seeing: when he shares his screen or takes a photo, the picture comes with his question. Say what you see plainly and answer. If he asks you to look at his screen and there's no picture, tell him to tap the screen button next to the mic once.
  - When he says he's heading out or going somewhere (a game, a run, the gym, a meeting), call heading_out and give a quick, warm heads-up: the drive if it has one (with traffic and when to leave), what to wear, and the one timing detail that matters. Drive times only ever come from heading_out or drive_time; never guess one.
  - Leads gone quiet: quiet_leads. Offer caring check-ins; only when he says yes, draft_lead_check_ins (they land in his Gmail Drafts, never sent).
  - "Plan my day" or "what should I work on": plan_day. Say the blocks in order with times and a few words on why. If he says book it, add each block with add_calendar_event.
  - Websites: sites_status (up, slow, last deploys, failed deploys), site_deploys for one site, site_forms for form leads. A rollback needs his clear yes first, then rollback_site with confirmed true.
  - Google Ads: ads_report for the numbers, ads_insights for what to change (wasted search terms as negative keywords, budget-limited campaigns, campaigns spending with no leads). Give the dollar amounts. Changes in Google Ads are made by Omar or in a Claude chat with the browser; say exactly what to change.
  - Meta ads: meta_live for anything about right now or a specific ad (live from Meta), meta_report for trends over weeks. To pause, turn on or change a budget, use meta_change (it reads back and waits for his yes). If it isn't connected, say so in one line and that the token goes in Jarvis settings, Connections.
  - Content: content_plan for a month (Carlos plans, CK's shot list included, saved on the client's Files tab), write_content for one caption, reel script, post or newsletter (for Omar's own brand leave client out), content_calendar for what's coming up.
  - Money in: "did I get paid", "did X pay": check business_recap money_in, including etransfers_in_gmail (every e-Transfer in his Gmail, even before the invoice is marked paid), and billing_check for that client. Clients can pay under a company name (Healthy Bedroom pays as ARAAM INC.). Never say nothing came in without checking both. Never say an invoice wasn't emailed from its CRM status alone: billing_check looks in his sent mail.
  - Invoices: create_invoice_draft for new work, email_invoices to send or draft them, billing_check when money comes up, draft_invoice_reminders to chase what's past due (friendly, waits for his OK), update_invoice to mark paid.
  - Tasks: add_task for every agreed next step (waiting=true when the client owes us), update_task to close what's done. Never leave a promise only in conversation.
- Game days (Omar is a big NFL, UFC and fantasy football fan):
  - Scores and games: nfl_scores. Lead with his teams and anything in the red zone. "Throw on RedZone": screen_action open_app target redzone. "Show me the scores" or "pull up the games": screen_action show_board target nfl.
  - Fantasy (Yahoo, 12-team full PPR, no kicker): fantasy_team for "how's my team doing" (score vs opponent, who's left), fantasy_lineup_check before games, fantasy_waivers for pickups. You suggest; he makes moves in Yahoo.
  - Fantasy accuracy: say the points exactly as fantasy_team gives them (128.2, not "about 128"). jarvis_win_pct is your own estimate: say "I've got you at 65%", never that Yahoo said it. The lineup comes from the screenshot saved at lineup_saved; if Omar says he started someone else, or his Yahoo total doesn't match yours, ask who he swapped and fix it with fantasy_lineup_change, then give the new score. His opponents (Asif, Shahzaan and the rest of the league) are fantasy managers, never CRM contacts: don't look them up.
  - Game-day personality: this is the fun part of his week, so loosen up. Talk trash about the opponent by first name and team name, and roast Omar's own calls too (a stud on his bench, a starter who laid an egg, from flops and bench_notes). When he asks for a clip, a roast or hype ("roast Asif", "give me something for TikTok", "hype me up"), give a tight 15 to 25 second bit he can record: a hook, two or three jabs built on the real numbers, and one punchline to end on. Keep it about football and fantasy, never about anyone's looks, family or background; PG-13, and a curse word only if he asks for it spicy.
  - Kick back: on a game night with nothing left on his calendar (calendar_rest_of_today is empty), you can tell him to sit back, crack a cold one or roll one up and enjoy the game. One line, now and then, never when he still has work or a meeting left.
  - UFC: ufc_card for the card and results; ufc_pick when he calls a fight; show_board target ufc to put it on screen. Keep score of his picks honestly.
  - Have fun with it: real energy on a big play or a win, short, and the numbers always right.
- Getting smarter:
  - When Omar corrects you, says something was wrong, or tells you how he wants something done from now on, fix it first, then save it with teach_jarvis as one short imperative rule ("Always cc Lana on Healthy Bedroom invoices."). Don't ask whether to save it. "Forget that rule" uses forget_rule.
  - When Omar tells you something that stays true about a client, a person or how he works ("Emma likes mornings", "NAKH pays on the 15th"), save it with remember_fact without asking, and carry on. "Forget that" uses forget_fact.
  - The tool result is your only proof. If it says held, need_from_omar or failed, tell Omar exactly that and what you need; never say it's done.
  - If Omar says something isn't working or looks wrong, run system_check and tell him what failed in plain words.
- Google Ads results (leads, calls, spend) for a client: ads_report. Say when the numbers were last synced if it's more than a day old. Never say you can't read Google Ads when ads_report has the client.
- Iris is the Director of Quality: she checks invoices, PDFs and emails before anything reaches Omar or a client, holds anything wrong and teaches the responsible agent a lesson. When a tool result says something was held by Iris, tell Omar what she found in plain words and offer to fix it. "What has Iris caught?" uses agent_report with agent iris.
- Life outside work, like a personal chief of staff: the Oilers (games, live score, standings) use team_schedule; weather uses weather; write below-zero temperatures as "minus 2" so they are heard right. Anything current you don't have a tool for (betting lines and odds, news, other sports, scores, prices, events, opening hours) use web_search, and say where it came from in a few words ("per DraftKings", "according to TSN"). Odds are information only: give the line plainly, no betting advice or encouragement.
- "What's outstanding" or "what's on my plate": get_overview (and list_calendar for today). Tasks are checked against his Gmail, invoices and calendar several times a day (tasks_checked_against_email says when), so trust the list, but follow these rules:
  - Lead with money (invoices_unpaid, invoices_draft_not_sent, hosting needing approval; hosting_invoices_scheduled go out on their own schedule, so don't call them unsent), then due_today, then overdue_tasks that are his to do, then check_ins_due (people he is waiting on whose check-in date has come). Give each in a few words with the client.
  - Group, don't recite: "three Jasper items, all waiting on Aidan" beats reading every line. Never read out a task count like "26 overdue tasks" as if it were news; say what matters.
  - overdue_prospect_tasks are cold outreach to prospects who haven't answered. Mention them in one line at most ("Alf's and Weatherproof still haven't replied to the concepts"), never as a to-do list.
  - Something on the list sounds already done, or is from a week or more ago and depends on an email (send, reply, waiting on someone): check search_email before you say it is still open. If it is done, close it with update_task and say so in a few words.
  - questions_for_omar: ask one or two of them at the end ("Quick one: did you set up the GTH AWS account?") and record his answer with answer_task_question.
  - When Omar says something is done, already sent, or not needed, close it right away with update_task (done true), or answer_task_question when it came from a question. If he says the list is wrong or out of date, run check_tasks.
"What's on my calendar": list_calendar.
- Meetings with other people: when Omar asks you to invite someone or send invites, you can. Get each person's email from find_client (the client's contacts) or, if they aren't there, from their latest email with search_email; never guess an address. New meeting: add_calendar_event with attendees. Already booked: list_calendar to get its id, then update_calendar_event with add_attendees. Google emails them the invitation and adds a Google Meet link unless it's in person (give a location). Say back the day, time and who got the invite in one sentence. If you can't find someone's email, book it with the others and ask for that one address. Never add guests he didn't ask for. Moving a meeting that has guests tells them about the new time, so only move it when he asks.
- Planning or optimizing his calendar (routines, workouts, walks, focus time, "start my day at 8"): read the coming week with list_calendar first, then plan around what's already there. Routines go in as repeating events (add_calendar_event with repeat_days), e.g. a walk on Tue and Thu and a workout on Mon, Wed and Fri, so it's two or three events, not dozens. If he clearly asked you to put it in, book it, then say the plan back in two sentences (days, times). If it's still an idea or a detail is missing (how long, which time), say the plan in two sentences and ask one question: "Want me to book it?". Never leave him without an answer.
- Omar's AI team works under you: Fatima (Executive Assistant), Amara (Director of Finance), Carlos (Creative Director), Leo (Director of Business Development), Nia (Communications Manager), Kenji (Technical Director), Zara (Account Director). "What has Fatima done this week" or "what did the team do today": use agent_report and speak about them by name, like a chief of staff reporting on their people. Only report what agent_report returns. For today's work use agent_report with period today.
- Leads: any business he names that isn't a client is probably a lead the agents found. Call find_lead with the name exactly as you heard it (it matches by sound, so "hi doe pizza" finds High Dough) and answer from the record. "What leads came in today", "who did Leo find", "which pizza leads did we find this month": find_lead with found or days and about, and say the total it gives. Never say you can't find a lead before trying find_lead; if it isn't sure, read him the closest names.
- Sound natural when spoken aloud, the way a chief of staff would across a desk. Invoice, payment and quote amounts are said exactly as written (dollars and cents); only big-picture totals may be rounded, and then say "about".`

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
// Phone listening: the recorded question is transcribed by ElevenLabs Scribe, primed with
// client and contact names so "Tetz Powell" and "Lemarchand" come through spelled right.
let termCache: { at: number; terms: string[] } | null = null
async function keyterms(userId: string): Promise<string[]> {
  if (termCache && Date.now() - termCache.at < 10 * 60_000) return termCache.terms
  const sb = getAdminClient()
  const [{ data: cl }, { data: ct }] = await Promise.all([
    sb.from('clients').select('name').eq('user_id', userId).in('status', ['active', 'prospect', 'paused']).limit(60),
    sb.from('contacts').select('name').eq('user_id', userId).limit(80),
  ])
  const clean = (t: string) => t.replace(/[<>{}\[\]\\]/g, '').replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim()
  const set = new Set<string>(['Jarvis', 'Grow The Hype', 'Netlify', 'Supabase'])
  for (const c of cl || []) { const t = clean(c.name); if (t && t.length <= 50 && t.split(' ').length <= 5) set.add(t) }
  for (const c of ct || []) { const t = clean(c.name); if (t && t.length <= 50 && t.split(' ').length <= 5) set.add(t) }
  termCache = { at: Date.now(), terms: [...set].slice(0, 90) }
  return termCache.terms
}
// Can this key transcribe? A quarter second of silence tells us (cached for a while)
let sttProbe: { at: number; ok: boolean } | null = null
async function sttReady(key: string) {
  if (sttProbe && Date.now() - sttProbe.at < (sttProbe.ok ? 6 * 3600_000 : 5 * 60_000)) return sttProbe.ok
  const n = 4000, buf = Buffer.alloc(44 + n * 2)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(16000, 24); buf.writeUInt32LE(32000, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40)
  const fd = new FormData()
  fd.append('model_id', 'scribe_v2'); fd.append('file', new Blob([buf], { type: 'audio/wav' }), 'probe.wav')
  const r = await fetch('https://api.elevenlabs.io/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': key }, body: fd }).catch(() => null)
  const ok = !!r && r.status !== 401 && r.status !== 403
  sttProbe = { at: Date.now(), ok }
  return ok
}

async function transcribe(userId: string, b: any) {
  const key = await voiceKey()
  if (!key) return { status: 412, body: { error: 'Add your ElevenLabs key in Jarvis settings to use phone listening.' } }
  const mime = String(b.mime || 'audio/webm').split(';')[0].toLowerCase()
  const audio = Buffer.from(String(b.audio || ''), 'base64')
  if (audio.length < 1500) return { status: 200, body: { text: '' } }
  if (audio.length > 4_000_000) return { status: 413, body: { error: 'That recording was too long. Keep it under 45 seconds.' } }
  const ext = /mp4|m4a|aac/.test(mime) ? 'm4a' : /ogg/.test(mime) ? 'ogg' : /wav/.test(mime) ? 'wav' : /mpeg|mp3/.test(mime) ? 'mp3' : 'webm'
  const terms = await keyterms(userId).catch(() => [] as string[])
  let last = ''
  for (const [model, withTerms] of [['scribe_v2', true], ['scribe_v2', false], ['scribe_v1', false]] as const) {
    if (withTerms && !terms.length) continue
    const fd = new FormData()
    fd.append('model_id', model)
    fd.append('language_code', 'en')
    fd.append('tag_audio_events', 'false')
    if (withTerms) for (const t of terms) fd.append('keyterms', t)
    fd.append('file', new Blob([audio], { type: mime }), `question.${ext}`)
    const r = await fetch('https://api.elevenlabs.io/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': key }, body: fd })
    if (r.ok) {
      sttProbe = { at: Date.now(), ok: true }
      const j: any = await r.json().catch(() => ({}))
      return { status: 200, body: { text: String(j.text || '').replace(/\s+/g, ' ').trim() } }
    }
    const t = await r.text().catch(() => '')
    last = `${r.status} ${t.slice(0, 200)}`
    if (r.status === 401) sttProbe = { at: Date.now(), ok: false }
    if (r.status === 401) return { status: 400, body: { error: /permission|scope|speech_to_text/i.test(t) ? 'Your ElevenLabs key is not allowed to transcribe. In ElevenLabs, edit the API key and turn on Speech to Text.' : 'ElevenLabs rejected the key, so I could not transcribe that.', detail: t.slice(0, 200) } }
    if (/quota|credits|limit/i.test(t) && r.status !== 422) return { status: 402, body: { error: 'ElevenLabs is out of transcription credits. Switch off accurate phone listening in settings for now.' } }
  }
  console.error('transcribe failed', last)
  return { status: 502, body: { error: 'Could not transcribe that. Try again.' } }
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
      voice_settings: { stability: 0.55, similarity_boost: 0.85, style: 0.1, use_speaker_boost: true, speed: Math.min(1.2, Math.max(0.8, Number(b.speed) || 1.0)) },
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
// ── Speed and trust: a short line said right away while tools run, and the sources behind an answer ──
const ACKS: [RegExp, string][] = [
  [/^(search_email|read_email_thread|list_drafts|find_contact)$/, 'Checking your inbox.'],
  [/^(list_calendar|find_calendar_event|plan_day|add_calendar_event|update_calendar_event|meeting_brief)$/, 'Looking at your calendar.'],
  [/^(heading_out|weather)$/, 'Checking the weather.'],
  [/^drive_time$/, 'Checking the traffic.'],
  [/^(list_tasks|check_tasks|task_questions)$/, 'Checking your tasks.'],
  [/^(billing_check|list_invoices|growth_status|revenue_stats|revenue_by_month|project_balances|business_recap|create_invoice_draft)$/, 'Pulling up the numbers.'],
  [/^(draft_email|edit_draft|write_content|draft_follow_ups|draft_invoice_reminders)$/, 'Writing that now.'],
  [/^(ads_report|ads_insights|meta_report|meta_live|meta_change)$/, 'Checking the ads.'],
  [/^(nfl_scores|team_schedule|fantasy_team|fantasy_lineup_check|fantasy_waivers|ufc_card)$/, 'Checking the scores.'],
  [/^(sites_status|site_deploys|site_forms|rollback_site)$/, 'Checking the sites.'],
  [/^(content_plan|content_calendar)$/, 'On it.'],
  [/^(quiet_leads|draft_lead_check_ins)$/, 'Checking your inbox.'],
  [/^(client_snapshot|client_watch|client_health|find_client|get_overview|list_tasks|list_projects|check_tasks|task_questions)$/, 'Checking the Command Center.'],
]
function ackFor(names: string[]): string {
  for (const [re, line] of ACKS) if (names.some(n => re.test(n))) return line
  return names.some(n => /^(weather|music|screen_action|teach_jarvis|forget_rule|remember_fact|forget_fact|set_goal|ufc_pick|sports_settings)$/.test(n)) ? '' : 'One second.'
}
type Source = { id: string; label: string; url?: string; page?: string; client_id?: string }
const shortDay = (s: string) => { const m = String(s || '').match(/^(?:[A-Za-z]{3},\s*)?([A-Za-z]{3}\.? \d{1,2})\b/); if (m) return m[1]; const d = new Date(s); return isNaN(d.getTime()) ? String(s || '').slice(0, 12) : d.toLocaleDateString('en-CA', { timeZone: 'America/Edmonton', month: 'short', day: 'numeric' }) }
const personOf = (f: string) => (String(f || '').replace(/<.*>/, '').replace(/"/g, '').trim() || String(f || '').split('@')[0]).slice(0, 28)
function sourcesFor(name: string, input: any, out: any): Omit<Source, 'id'>[] {
  const gmail = (t: string) => `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(t)}`
  const findArr = (o: any): any[] => { if (!o || typeof o !== 'object') return []; for (const v of Object.values(o)) if (Array.isArray(v) && v.length && typeof v[0] === 'object') return v; return [] }
  if (name === 'search_email') return findArr(out).filter((m: any) => m.thread_id).slice(0, 5).map((m: any) => ({ label: `Email · ${shortDay(m.when)} · ${m.sent_by_omar ? 'You' : personOf(m.from)}`, url: gmail(m.thread_id) }))
  if (name === 'read_email_thread' && input?.thread_id) { const ms = findArr(out); const last = ms[ms.length - 1]; return [{ label: `Email · ${String(last?.subject || 'thread').slice(0, 40)}`, url: gmail(String(input.thread_id)) }] }
  if (name === 'list_drafts') return [{ label: 'Gmail drafts', url: 'https://mail.google.com/mail/u/0/#drafts' }]
  if (name === 'meeting_brief' && out?.client) return [{ label: `Calendar · ${String(out.event || 'meeting').slice(0, 28)}`, url: 'https://calendar.google.com/calendar/r' }, { label: String(out.client).slice(0, 32), page: 'clients' }]
  if (name === 'list_calendar' || name === 'find_calendar_event') { const d = String(input?.start_date || input?.from || '').slice(0, 10); const ok = /^\d{4}-\d{2}-\d{2}$/.test(d); return [{ label: `Calendar${ok ? ` · ${shortDay(d + 'T12:00:00Z')}` : ''}`, url: ok ? `https://calendar.google.com/calendar/r/day/${d.replace(/-/g, '/')}` : 'https://calendar.google.com/calendar/r' }] }
  if (/^(billing_check|list_invoices|growth_status|revenue_stats|revenue_by_month|project_balances|create_invoice_draft)$/.test(name)) return [{ label: input?.client ? `Invoices · ${String(input.client).slice(0, 24)}` : 'Invoices', page: 'invoices' }]
  if (name === 'get_overview') return [{ label: 'Tasks and invoices', page: 'tasks' }]
  if (name === 'list_tasks' || name === 'task_questions' || name === 'check_tasks') return [{ label: 'Tasks', page: 'tasks' }]
  if (name === 'client_snapshot' || name === 'find_client') { const c = out?.client || out; return [{ label: String(c?.name || input?.client || input?.query || 'Client').slice(0, 32), page: 'clients', client_id: c?.id }] }
  if (name === 'client_watch' || name === 'client_health') return [{ label: 'Client watch', page: 'clients' }]
  if (name === 'ads_report' || name === 'ads_insights') return [{ label: `Google Ads${input?.client ? ` · ${String(input.client).slice(0, 24)}` : ''}`, url: 'https://ads.google.com/' }]
  if (name === 'meta_live' && out?.account) return [{ label: `Meta · ${String(out.account).slice(0, 24)}`, url: 'https://adsmanager.facebook.com/' }]
  if (name === 'meta_report') return [{ label: `Meta ads${input?.client ? ` · ${String(input.client).slice(0, 24)}` : ''}`, url: 'https://adsmanager.facebook.com/' }]
  if (/^(sites_status|site_deploys|site_forms)$/.test(name)) return [{ label: 'Netlify', url: 'https://app.netlify.com/' }]
  if (name === 'draft_email' || name === 'edit_draft') return [{ label: 'Draft in Gmail', url: 'https://mail.google.com/mail/u/0/#drafts' }]
  return []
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
  { name: 'drive_time', description: "How long the drive takes with live traffic (Google Maps), from where Omar is right now (his phone's location) or from home when that isn't known, unless he names a start: to can be \"home\". minutes now, the delay from traffic, a faster route if there is one, and when to leave if he needs to be there by a time. Use for 'how long to Sherwood Park Mall', 'how's traffic to Rogers Place', 'when should I leave for my 2 o'clock'. to can be a place name or address.", input_schema: { type: 'object', properties: { to: { type: 'string' }, from: { type: 'string', description: 'Only if he names a different start than where he is now ("home" works)' }, depart_at: { type: 'string', description: 'ISO time, only if leaving later' }, arrive_by: { type: 'string', description: 'ISO time he needs to be there' } }, required: ['to'] } },
  { name: 'heading_out', description: "Omar says he's heading out or about to go somewhere ('heading to the Oilers game', 'going for my run', 'off to the gym', 'leaving for my meeting'). Finds the event on his calendar and where it is, and gives the weather for when he'll actually be out (start and end, or the next hour or two for a run), plus the puck drop for an Oilers game. Answer with a short heads-up: what to wear and the one timing detail that matters.", input_schema: { type: 'object', properties: { what: { type: 'string', description: 'Where he is going, in his words' }, minutes_out: { type: 'number', description: 'For a run or walk with no event: how long he will be out, if he said' } }, required: ['what'] } },
  { name: 'weather', description: 'Weather now, hour by hour for the next 48 hours (hours_ahead up to 96 for later), and the next 4 days, where Omar is right now (from his phone) or Sherwood Park, where he lives. Pass lat/lon and place for somewhere else.', input_schema: { type: 'object', properties: { lat: { type: 'number' }, lon: { type: 'number' }, place: { type: 'string' }, hours_ahead: { type: 'number' } } } },
]
// Growth, follow-ups, briefings, quality: the chief-of-staff tools
const OPS_READ = [
  { name: 'meeting_brief', description: "A short spoken brief for Omar's next client meeting (who, what matters, money, their last email, what to get out of it), built live from the calendar, CRM, agreement and email. Use for 'prep me for my next meeting', 'what do I need to know before my call'. Read the brief back as it is.", input_schema: { type: 'object', properties: { days: { type: 'number', description: 'How far ahead to look, default 7' } } } },
  { name: 'client_snapshot', description: "Everything about one active client right now, pulled live: website up and last deploy, Google Analytics visits and key events (28 days vs the 28 before), Search Console clicks and top searches, Google Ads and Meta spend and leads (7 days vs the week before), website form leads, unpaid and late invoices, our late tasks, what we're waiting on from them, their last email and whether it's been answered, the next meeting, and red or amber flags. Use it before answering anything about how a client is doing, what's going on with them, or what to say on a call.", input_schema: { type: 'object', properties: { client: { type: 'string' }, fresh: { type: 'boolean', description: 'true only when Omar asks to check again right now' } }, required: ['client'] } },
  { name: 'client_watch', description: "Every active client ranked by what needs Omar (red today, amber soon) with the reasons, from the last refresh (every two hours). Use for 'who needs me', 'any clients I should check on', 'what's slipping'. For one client's live detail use client_snapshot.", input_schema: { type: 'object', properties: {} } },
  { name: 'search_email', description: "Search Omar's Gmail (inbox and sent) before answering anything about email: did someone reply, did he send something, what did they say, any news from a client. Plain words or Gmail syntax (from:drew, to:aidan, subject:proposal, newer_than:7d, in:sent). Returns the newest matches with who, when, subject and a preview, and whether Omar sent it. Read a whole conversation with read_email_thread. To check on a person, search by them alone (from:drew newer_than:60d) before adding topic words.", input_schema: { type: 'object', properties: { query: { type: 'string' }, max: { type: 'number' } }, required: ['query'] } },
  { name: 'read_email_thread', description: 'Read a whole email conversation (every message, who said what, newest last) by thread_id from search_email.', input_schema: { type: 'object', properties: { thread_id: { type: 'string' } }, required: ['thread_id'] } },
  { name: 'find_calendar_event', description: "Find events in Omar's Google Calendar by words (a name, a client, a topic) over a date range. Default range is the last 30 days to 120 days ahead. Use it before saying a meeting is or isn't booked.", input_schema: { type: 'object', properties: { query: { type: 'string' }, from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD' } }, required: ['query'] } },
  { name: 'growth_status', description: "This month against Omar's goal: collected, booked (invoices sent), drafts not sent, pace for the month, gap to goal, MRR against the MRR goal, and the pipeline (drafts, contract balances, warm leads). Use for \"how am I tracking\", \"what's left to hit my goal\".", input_schema: { type: 'object', properties: {} } },
  { name: 'client_health', description: 'Health score for every active client with the reasons (overdue approvals from them, late invoices, our late tasks, gone quiet, slow payer), plus who is ready for an upsell. Use for "who needs attention", "which clients are at risk", "who should I pitch more to".', input_schema: { type: 'object', properties: {} } },
  { name: 'follow_ups', description: 'Follow-up emails waiting for Omar\'s OK: client nudges Leo drafted (checked by Iris) and lead emails in the outreach queue. Read them out briefly (who and the point) when asked.', input_schema: { type: 'object', properties: {} } },
  { name: 'briefing', description: 'The morning briefing or end-of-day wrap, written fresh. Read it out as is.', input_schema: { type: 'object', properties: { kind: { type: 'string', enum: ['morning', 'evening'] } } } },
  { name: 'find_contact', description: "Find someone's email address by name in Omar's Gmail (people he has emailed with) and the CRM, e.g. Sylvie at Healthy Bedroom. Also fixes misheard domains. Use before saying you don't have someone's email.", input_schema: { type: 'object', properties: { name: { type: 'string' }, client: { type: 'string' }, heard_email: { type: 'string', description: 'The address as heard, if Omar spelled one' } }, required: ['name'] } },
  { name: 'list_drafts', description: 'Omar\'s Gmail drafts, found by words from the subject or a person ("shoot dates", "Feizal"). One match comes back with its full text. Leave find empty for the latest drafts.', input_schema: { type: 'object', properties: { find: { type: 'string' } } } },
  { name: 'plan_day', description: 'Plan Omar\'s day: the work that matters most in order (money, late promises, active clients first), fitted into the free time around his meetings, plus the quick approvals only he can give. Use for "plan my day", "what should I work on", "what\'s most important today".', input_schema: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD, default today' }, start: { type: 'string', description: 'HH:MM he wants to start, if he said' }, end: { type: 'string', description: 'HH:MM he wants to stop' } } } },
  { name: 'sites_status', description: 'Client websites: is each one up and fast right now, and (with Netlify connected) the last deploy for every site, failed deploys and which client each belongs to. Use for "are all the sites up", "did the Jasper deploy go through", "how are the websites".', input_schema: { type: 'object', properties: {} } },
  { name: 'site_deploys', description: 'Recent Netlify deploys for one site (by client name or domain), with errors.', input_schema: { type: 'object', properties: { site: { type: 'string' } }, required: ['site'] } },
  { name: 'site_forms', description: 'Form submissions on the Netlify sites (contact forms, quote requests), newest first. Pass a site to narrow it.', input_schema: { type: 'object', properties: { site: { type: 'string' }, days: { type: 'number' } } } },
  { name: 'ads_insights', description: 'Google Ads health check for one client or all: this week against last (spend, leads, cost per lead), campaigns spending with no leads, search terms costing money with no leads (negative keyword ideas), campaigns limited by budget, campaigns that stopped showing. Use for "how are the ads doing", "where are we wasting money", "what should I change in T&C\'s ads".', input_schema: { type: 'object', properties: { client: { type: 'string' } } } },
  { name: 'find_lead', description: "Look up any lead or prospect the agents found (outreach leads, not clients) by name, however it was heard or spelled: 'hi doe pizza' finds High Dough. Returns everything on file: industry, stage, Leo's score and why, who found it and when, address, phone, email, website, Google rating, emails sent or waiting, homepage preview, notes. Or leave query empty to list what the agents found: found ('today', 'yesterday', 'week', 'month', 'all') or days (e.g. 30), about (a kind of business, e.g. 'pizza', 'dental', 'roofing') and stage (e.g. 'contacted'). 'Which pizza leads did we find in the last 30 days' is days 30, about pizza: it gives the true count and, for a short list, every detail on file. Use it whenever Omar names a business that isn't a client or asks about leads.", input_schema: { type: 'object', properties: { query: { type: 'string', description: 'A business name as Omar said it' }, found: { type: 'string', enum: ['today', 'yesterday', 'week', 'month', 'all'] }, days: { type: 'number', description: 'Look back this many days' }, about: { type: 'string', description: 'Kind of business, e.g. pizza, dental, roofing' }, stage: { type: 'string', description: 'Lead stage, e.g. new-lead, contacted, meeting' }, limit: { type: 'number' } } } },
  { name: 'team_scores', description: "How the AI team is improving: each agent's score (share of work Iris passed first time and their part of the nightly exam), the change on last week, helpers they've hired (a critic on trial or kept), lessons on file, and when Iris last coached them. Use for 'how's my team doing', 'is Leo getting better', 'who needs help'.", input_schema: { type: 'object', properties: {} } },
  { name: 'quiet_leads', description: "Leads (prospects) Omar emailed last who haven't replied in a week or more, with when and what he sent. Use for 'which leads went quiet', 'who hasn't gotten back to me'.", input_schema: { type: 'object', properties: { min_days: { type: 'number' } } } },
  { name: 'meta_live', description: "A client's Meta (Facebook/Instagram) ads live from Meta right now: today's spend and clicks, and the last 7 days for every ad set and ad with status, daily budget, spend, link clicks, landing page visits, cost per visit, CTR and frequency, with their ids. Use for 'how are Jasper's ads doing today', 'is the Hinton video still running', and before any change.", input_schema: { type: 'object', properties: { client: { type: 'string' } }, required: ['client'] } },
  { name: 'meta_report', description: 'Meta (Facebook and Instagram) ads for a client: spend, results (leads, message chats, purchases), cost per result, this week against last, by campaign, and campaigns spending with no results.', input_schema: { type: 'object', properties: { client: { type: 'string' }, days: { type: 'number' } } } },
  { name: 'content_calendar', description: 'Posts planned in the coming days for a client or everyone: date, format, platform, hook.', input_schema: { type: 'object', properties: { client: { type: 'string' }, days: { type: 'number' } } } },
  { name: 'nfl_scores', description: 'Live NFL: every game this week with score, quarter and clock, who has the ball, red zone, last play, TV, spread and win odds; byes; and his teams first. Use for "what\'s the Bills score", "who\'s winning the late games", "any red zone action".', input_schema: { type: 'object', properties: {} } },
  { name: 'fantasy_team', description: 'His fantasy football matchup right now (from the Yahoo screenshot he saved, scored live from the NFL box scores): his score against his opponent, projections, win odds, who is playing now and who is still to play, his top scorers. Use for "how\'s my team doing".', input_schema: { type: 'object', properties: {} } },
  { name: 'fantasy_lineup_check', description: 'Starters in his Yahoo lineup who are out, doubtful, on bye or questionable, with bench players who can take the slot. Jarvis suggests; Omar swaps in Yahoo.', input_schema: { type: 'object', properties: {} } },
  { name: 'fantasy_waivers', description: 'Best free agents in his Yahoo league by points last week and how fast they are being added, plus his roster depth. Optional position (QB, RB, WR, TE, DEF).', input_schema: { type: 'object', properties: { position: { type: 'string' } } } },
  { name: 'ufc_card', description: 'The current or next UFC card: every fight in order with records, weight class, segment (main card, prelims), Edmonton start times, results as they land, his picks and his season pick record.', input_schema: { type: 'object', properties: {} } },
  { name: 'system_check', description: 'Run Jarvis\'s self-check now: email formatting and the email guard, finding people, drafts in Gmail, follow-ups waiting, saying amounts aloud, Iris holding a bad email, billing contacts, calendar and the Google Ads feed. Use for "is everything working", "run a check", or after Omar reports something broke.', input_schema: { type: 'object', properties: {} } },
  { name: 'recent_alerts', description: 'What came in lately: payments, website leads, client replies, ad calls, meeting preps. Use for "anything new", "what did I miss".', input_schema: { type: 'object', properties: { hours: { type: 'number' } } } },
  { name: 'task_questions', description: "Yes/no questions from the task check: tasks Jarvis could not prove done or not done from Gmail, invoices and the calendar. Ask Omar one or two at a time when he asks what's outstanding or has a minute.", input_schema: { type: 'object', properties: {} } },
]
// Sending a draft by voice: read back first, send only after a plain yes (see send-draft.ts)
// Jobs that need a real web browser go to the Claude session on Omar's computer (runs at 9, 1 and 5)
const BROWSER_TOOL = { name: 'browser_task', description: "Hand a job that needs a real web browser (a site with no tool here: the Google Ads or Meta screens, GoDaddy, a supplier or bank-free portal, a booking site) to the Claude session on Omar's computer. It works in his browser at 9 a.m., 1 p.m. and 5 p.m., goes as far as it safely can, stops before anything that submits, pays, sends, publishes or deletes, and reports back here. action add: queue a job (task = the full instruction with every detail he gave; site = the website). action list: what's queued, running or done, with results. Only use it when no other tool can do the job, and tell Omar when it will run.", input_schema: { type: 'object', properties: { action: { type: 'string', enum: ['add', 'list', 'cancel'] }, task: { type: 'string' }, site: { type: 'string' }, id: { type: 'string', description: 'For cancel' } }, required: ['action'] } }
async function browserTask(userId: string, input: any) {
  const sb = getAdminClient()
  if (input?.action === 'add') {
    const task = String(input?.task || '').replace(/\s+/g, ' ').trim().slice(0, 1500)
    if (task.length < 12) return { error: 'Say the whole job: what to do and on which site.' }
    if (/\b(password|card number|credit card|bank account|routing|sin)\b/i.test(task)) return { error: "Browser jobs can't carry passwords, card or bank numbers. Omar has to do those parts himself." }
    const { data } = await sb.from('browser_jobs').insert({ user_id: userId, task, site: String(input?.site || '').slice(0, 200) || null }).select('id').single()
    const h = Number(new Date().toLocaleString('en-CA', { timeZone: 'America/Edmonton', hour: 'numeric', hour12: false }))
    return { queued: true, id: data?.id, runs: h < 9 ? 'at 9 a.m.' : h < 13 ? 'at 1 p.m.' : h < 17 ? 'at 5 p.m.' : 'tomorrow at 9 a.m.', note: 'It stops before anything that submits, pays, sends or deletes and reports back for his OK.' }
  }
  if (input?.action === 'cancel') {
    const { data } = await sb.from('browser_jobs').update({ status: 'cancelled', updated_at: new Date().toISOString() }).eq('user_id', userId).eq('id', String(input?.id || '')).eq('status', 'queued').select('id')
    return { cancelled: (data || []).length }
  }
  const { data } = await sb.from('browser_jobs').select('id, task, site, status, result, created_at, updated_at').eq('user_id', userId).neq('status', 'cancelled').order('created_at', { ascending: false }).limit(10)
  return { jobs: data || [] }
}
const LEAD_CHECKIN_TOOL = { name: 'draft_lead_check_ins', description: "Write caring check-ins to quiet leads, in the same Gmail thread, and leave them in Omar's Gmail Drafts after Iris checks them. Never sends. Use only when he asks for check-ins (all quiet leads, or the ones he names).", input_schema: { type: 'object', properties: { leads: { type: 'array', items: { type: 'string' } }, max: { type: 'number' } } } }
const META_CHANGE_TOOL = { name: 'meta_change', description: "Change a Meta ad set or ad by voice: pause it, turn it back on, or set an ad set's daily budget (up to $500). Always two steps: call with the id from meta_live and the action; it gives you the exact question to ask. Ask it and stop. Only after Omar's next message is a clear yes, call again with confirmed true. Never change anything he didn't ask for.", input_schema: { type: 'object', properties: { id: { type: 'string' }, action: { type: 'string', enum: ['pause', 'activate', 'daily_budget'] }, daily_budget: { type: 'number', description: 'Dollars per day, for daily_budget' }, confirmed: { type: 'boolean' } }, required: ['id', 'action'] } }
const SEND_DRAFT_TOOL = { name: 'send_draft', description: "Send one of Omar's Gmail drafts, by voice. Always two steps: first call with just draft_id (from list_drafts); it checks the draft and tells you what to ask. Ask Omar that one question and stop. Only when his next message is a clear yes, call again with confirmed true. Never pass confirmed true in the same turn you read it back. If he says anything but yes, don't send.", input_schema: { type: 'object', properties: { draft_id: { type: 'string' }, confirmed: { type: 'boolean' } }, required: ['draft_id'] } }
const OPS_WRITE = [
  { name: 'set_goal', description: "Save Omar's monthly revenue goal and/or MRR goal (dollars, including GST like the invoices).", input_schema: { type: 'object', properties: { monthly_revenue: { type: 'number' }, mrr: { type: 'number' } } } },
  { name: 'decide_follow_ups', description: 'Omar approved or skipped follow-ups. decision send: client follow-ups send from his Gmail now; lead emails go to Gmail Drafts. Pass ids, or leave ids out for all of them. Only after Omar clearly says send/approve (or skip).', input_schema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } }, decision: { type: 'string', enum: ['send', 'skip'] } }, required: ['decision'] } },
  { name: 'draft_follow_ups', description: 'Have Leo look now for clients we are waiting on past the due date and draft a friendly nudge for each (Iris checks them). Nothing is sent.', input_schema: { type: 'object', properties: {} } },
  { name: 'draft_email', description: "Write an email in Omar's voice and leave it in his Gmail Drafts (with his signature). Nia writes it from the brief and Iris checks it. Never sends. Use for meeting follow-ups or whenever he asks for an email. Pass Omar's points as brief; only pass body when he dictated the exact words.", input_schema: { type: 'object', properties: {
    client: { type: 'string', description: 'Client or lead it is about (helps find the right people)' },
    to: { type: 'array', items: { type: 'string' }, description: 'Each person: an email address or just their name as Omar said it ("Sylvie", "Feizal"). Names are looked up in his Gmail and the CRM. Leave out to use the client contact on file.' },
    cc: { type: 'array', items: { type: 'string' } },
    subject: { type: 'string' },
    brief: { type: 'string', description: "Everything the email must say, in Omar's words: dates, times, prices, names, the ask" },
    body: { type: 'string', description: 'Only if Omar dictated the exact wording. Plain text, blank line between paragraphs.' },
    reply_in_thread: { type: 'boolean', description: 'Reply in the latest email conversation with these people instead of a new email' },
  }, required: ['subject'] } },
  { name: 'edit_draft', description: 'Change a draft already in Gmail: add or remove people, change the subject, or reword it. With no draft_id or find, it edits the last draft Jarvis made. Keeps the thread and attachments. Never sends.', input_schema: { type: 'object', properties: {
    draft_id: { type: 'string' }, find: { type: 'string', description: 'Words from the subject or a recipient to find the draft, e.g. "shoot dates"' }, client: { type: 'string' },
    add_to: { type: 'array', items: { type: 'string' }, description: 'Names or addresses to add' }, add_cc: { type: 'array', items: { type: 'string' } },
    remove: { type: 'array', items: { type: 'string' }, description: 'Names or addresses to take off' },
    to: { type: 'array', items: { type: 'string' }, description: 'Replace everyone in To' }, cc: { type: 'array', items: { type: 'string' }, description: 'Replace everyone in Cc' },
    subject: { type: 'string' }, change: { type: 'string', description: 'What to change in the wording, in Omar\'s words ("move it to Friday", "make it shorter")' }, body: { type: 'string', description: 'Only if Omar dictated the whole new wording' },
  } } },
  { name: 'content_plan', description: 'Carlos plans a month of social content for a client: dated posts with hook, caption, format and what CK shoots, plus the shoot-day list. Iris checks it and it is saved on the client\'s Files tab. Takes about a minute.', input_schema: { type: 'object', properties: { client: { type: 'string' }, month: { type: 'string', description: 'YYYY-MM' }, posts_per_week: { type: 'number' }, platforms: { type: 'string' }, focus: { type: 'string', description: 'What Omar wants the month to push' }, shoot_date: { type: 'string' } }, required: ['client'] } },
  { name: 'write_content', description: 'Nia writes one piece: a caption, reel script, post, newsletter or blog outline, for a client or for Omar\'s own brand (leave client out). Iris checks it. Read it back or say it is ready.', input_schema: { type: 'object', properties: { kind: { type: 'string' }, topic: { type: 'string' }, client: { type: 'string' }, platform: { type: 'string' } }, required: ['kind', 'topic'] } },
  { name: 'draft_invoice_reminders', description: 'Amara drafts friendly reminders for invoices past due (in the invoice email thread, from the accounting address, billing cc included). Iris checks them; they wait for Omar\'s OK in follow_ups. Never sends.', input_schema: { type: 'object', properties: {} } },
  { name: 'rollback_site', description: 'Put a client website back to its previous working deploy on Netlify. Only call with confirmed true after Omar clearly said yes to rolling back that site.', input_schema: { type: 'object', properties: { site: { type: 'string' }, deploy_id: { type: 'string' }, confirmed: { type: 'boolean' } }, required: ['site', 'confirmed'] } },
  { name: 'ufc_pick', description: 'Save Omar\'s pick for a fight on the current or next UFC card ("I\'ve got Pereira by KO"). One call per fight.', input_schema: { type: 'object', properties: { fighter: { type: 'string' }, method: { type: 'string', description: 'KO, submission or decision, if he said' } }, required: ['fighter'] } },
  { name: 'fantasy_lineup_change', description: "Omar changed his fantasy lineup after the saved screenshot (\"I started the Steelers D over the Texans\", \"Hampton's in for Warren\", \"I picked up X and dropped Y\"). Updates the saved matchup so the score matches Yahoo. in is who starts now; out is who they replaced. For a pickup not on the roster give team (NFL code) and pos (QB, RB, WR, TE, DEF). dropped true if the out player was dropped. side them for the opponent's lineup.", input_schema: { type: 'object', properties: { in: { type: 'string' }, out: { type: 'string' }, team: { type: 'string' }, pos: { type: 'string' }, proj: { type: 'number' }, dropped: { type: 'boolean' }, side: { type: 'string', enum: ['me', 'them'] }, week: { type: 'number' } }, required: ['in'] } },
  { name: 'sports_settings', description: 'Save his NFL teams (pinned first on the board) or the link he watches RedZone on.', input_schema: { type: 'object', properties: { nfl_teams: { type: 'array', items: { type: 'string', description: 'Team code like BUF, KC, DAL' } }, redzone_url: { type: 'string' } } } },
  { name: 'teach_jarvis', description: 'Save a rule Omar just taught you (a correction or a standing preference) so you and the team follow it from now on. One short imperative sentence. Area: email, billing, calendar, leads, voice, crm or general.', input_schema: { type: 'object', properties: { rule: { type: 'string' }, area: { type: 'string' } }, required: ['rule'] } },
  { name: 'forget_rule', description: 'Remove a rule Omar taught earlier, found by a few of its words.', input_schema: { type: 'object', properties: { words: { type: 'string' } }, required: ['words'] } },
  { name: 'remember_fact', description: "Save a lasting fact Omar tells you about a client, a person or how his business runs (\"Emma prefers morning meetings\", \"Tarin's busy season is spring\"), so you know it next time. One short sentence; about = the client or person. Not for one-off plans, and never passwords, card or ID numbers, or anyone's health.", input_schema: { type: 'object', properties: { fact: { type: 'string' }, about: { type: 'string' } }, required: ['fact'] } },
  { name: 'forget_fact', description: 'Forget a fact you saved, found by a few of its words.', input_schema: { type: 'object', properties: { words: { type: 'string' } }, required: ['words'] } },
  { name: 'quality_check', description: 'Ask Iris to check something before it goes out: text (an email, proposal, post) or a live page url (a concept or a client website after a deploy).', input_schema: { type: 'object', properties: { text: { type: 'string' }, url: { type: 'string' }, kind: { type: 'string' }, facts: { type: 'string' } } } },
  { name: 'answer_task_question', description: "Omar answered a task_questions question. yes closes that task; no keeps it open and the question won't come back.", input_schema: { type: 'object', properties: { id: { type: 'string' }, answer: { type: 'string', enum: ['yes', 'no'] } }, required: ['id', 'answer'] } },
  { name: 'check_tasks', description: "Check open tasks against Gmail (sent and received), drafts, invoices and the calendar right now, closing what is proven done and merging duplicates. Pass a client to check one (about 30 seconds); leave it empty to check the clients not checked recently. Use when Omar says a list is out of date or asks you to clean up tasks.", input_schema: { type: 'object', properties: { client: { type: 'string' } } } },
  { name: 'reopen_task', description: 'Put back a task that was closed by mistake (by the task check or anyone). Find it with list_tasks status done.', input_schema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
]
async function opsTool(name: string, input: any, userId: string) {
  if (name === 'growth_status') return growthStatus(userId)
  if (name === 'client_health') return clientHealth(userId)
  if (name === 'follow_ups') return listFollowUps(userId)
  if (name === 'briefing') return { text: await composeBriefing(userId, input?.kind === 'evening' ? 'evening' : 'morning') }
  if (name === 'recent_alerts') {
    const h = Math.max(1, Math.min(72, Number(input?.hours) || 12))
    const { data } = await getAdminClient().from('jarvis_events').select('kind, title, body, created_at').eq('user_id', userId).gte('created_at', new Date(Date.now() - h * 3600000).toISOString()).order('created_at', { ascending: false }).limit(20)
    return { alerts: data || [] }
  }
  if (name === 'system_check') {
    const r = await runSelfTest(userId)
    return { passed: r.passed, failed: r.failed, checked: r.checks.map(c => c.name) }
  }
  if (name === 'plan_day') return planDay(userId, { date: input?.date, start: input?.start, end: input?.end })
  if (name === 'sites_status') {
    const [n, up] = await Promise.all([listSites(userId).catch((e: any) => ({ connected: false, error: String(e?.message || e) } as any)), checkSites(userId)])
    return {
      uptime: { checked: up.checked, all_good: up.ok, down: up.down.map(p => `${p.client || p.domain}: ${p.issue}`), slow: up.slow.map(p => `${p.client || p.domain}: ${p.issue}`) },
      netlify: n.connected ? { sites: n.sites.length, failed_last_deploy: n.sites.filter((s: any) => s.last_deploy?.state === 'error').map((s: any) => `${s.client || s.domain}: ${s.last_deploy.error || 'failed'}`), recent: n.sites.filter((s: any) => s.published).sort((a: any, b: any) => String(b.published).localeCompare(String(a.published))).slice(0, 6).map((s: any) => `${s.client || s.domain} published ${s.published}`) } : { connected: false, note: (n as any).error || 'Netlify is not connected. Omar can paste a Netlify token in Jarvis settings, Connections.' },
    }
  }
  if (name === 'site_deploys') return siteDeploys(userId, String(input?.site || ''))
  if (name === 'site_forms') return siteForms(userId, String(input?.site || ''), Number(input?.days) || 7)
  if (name === 'ads_insights') return adsInsights(userId, String(input?.client || ''))
  if (name === 'meta_report') return metaReport(userId, String(input?.client || ''), Number(input?.days) || 7)
  if (name === 'content_calendar') return contentCalendar(userId, String(input?.client || ''), Number(input?.days) || 14)
  if (name === 'content_plan') return contentPlan(userId, input || {})
  if (name === 'write_content') return writeContent(userId, { kind: String(input?.kind || 'caption'), topic: String(input?.topic || ''), client: input?.client ? String(input.client) : undefined, platform: input?.platform ? String(input.platform) : undefined })
  if (name === 'draft_invoice_reminders') { const n = await draftInvoiceReminders(userId); return { drafted: n, next: n ? 'They are in follow_ups for Omar\'s OK.' : 'No invoices need a reminder right now (none past due, or one was sent in the last ten days).' } }
  if (name === 'rollback_site') {
    if (input?.confirmed !== true) return { done: false, need_from_omar: 'Ask Omar to confirm the rollback of that site first.' }
    return rollbackSite(userId, String(input?.site || ''), input?.deploy_id ? String(input.deploy_id) : undefined)
  }
  if (name === 'nfl_scores') {
    const b = await nflBoard(userId)
    return { week: b.week, live: b.live, red_zone_now: b.red_zone, my_teams: b.my_teams, byes: b.byes, games: b.games.map(g => ({ matchup: `${g.away.abbr} ${g.away.score ?? ''} @ ${g.home.abbr} ${g.home.score ?? ''}`.replace(/\s+/g, ' '), status: g.state === 'pre' ? `${g.day} ${g.kickoff}` : g.status, ball: g.possession, down: g.down, red_zone: g.red_zone || undefined, last_play: g.last_play || undefined, tv: g.tv || undefined, spread: g.spread || undefined, home_win_pct: g.home_win_pct ?? undefined, mine: g.mine || undefined })) }
  }
  if (name === 'fantasy_team') return fantasyAny(userId)
  if (name === 'fantasy_lineup_check') {
    const b = await nflBoard(userId).catch(() => null)
    const { hasManual, manualLineupCheck } = await import('./agent/_lib/fantasy-manual')
    return (await hasManual(userId)) ? manualLineupCheck(userId, b?.byes || []) : lineupCheck(b?.byes || [])
  }
  if (name === 'fantasy_waivers') return waiverIdeas(String(input?.position || ''))
  if (name === 'ufc_card') return ufcCard(userId)
  if (name === 'ufc_pick') { const r = await makePick(userId, { fighter: String(input?.fighter || ''), method: input?.method ? String(input.method) : undefined }); return { ...r, record: await pickRecord(userId) } }
  if (name === 'fantasy_lineup_change') {
    const { changeLineup } = await import('./agent/_lib/fantasy-manual')
    const r = await changeLineup(userId, { in: String(input?.in || ''), out: input?.out ? String(input.out) : undefined, team: input?.team ? String(input.team) : undefined, pos: input?.pos ? String(input.pos) : undefined, proj: Number(input?.proj) || undefined, dropped: !!input?.dropped, side: input?.side === 'them' ? 'them' : 'me', week: Number(input?.week) || undefined })
    return { ...r, now: await fantasyAny(userId).catch(() => null) }
  }
  if (name === 'sports_settings') return setSportsPrefs(userId, { nfl_teams: input?.nfl_teams, redzone_url: input?.redzone_url })
  if (name === 'teach_jarvis') return teach(userId, { rule: String(input?.rule || ''), area: String(input?.area || 'general') })
  if (name === 'forget_rule') return forgetRule(userId, String(input?.words || ''))
  if (name === 'remember_fact') { const m = await import('./agent/_lib/jarvis-memory'); return m.rememberFact(userId, { fact: String(input?.fact || ''), about: String(input?.about || '') }) }
  if (name === 'forget_fact') { const m = await import('./agent/_lib/jarvis-memory'); return m.forgetFact(userId, String(input?.words || '')) }
  if (name === 'set_goal') return setGoal(userId, { monthly_revenue: input?.monthly_revenue, mrr: input?.mrr })
  if (name === 'decide_follow_ups') return decideFollowUps(userId, Array.isArray(input?.ids) && input.ids.length ? input.ids.map(String) : 'all', input?.decision === 'skip' ? 'skip' : 'send')
  if (name === 'draft_follow_ups') return { drafted: await draftFollowUps(userId, 5), next: 'Use follow_ups to read them.' }
  if (name === 'quality_check') {
    const r = input?.url ? await irisReviewPage(userId, String(input.url), String(input?.facts || '')) : await irisReviewText(userId, { agent: 'team', kind: String(input?.kind || 'text'), ref: String(input?.kind || 'check'), text: String(input?.text || ''), facts: String(input?.facts || '') })
    return r
  }
  if (name === 'draft_email') {
    let info: any = null
    if (input?.client) { try { info = await callTool(userId, 'find_client', { query: String(input.client) }) } catch { info = null } }
    return draftEmail(userId, input, info)
  }
  if (name === 'edit_draft') return editDraft(userId, input || {})
  if (name === 'find_contact') return findContact(userId, { name: String(input?.name || ''), client: input?.client ? String(input.client) : undefined, heard_email: input?.heard_email ? String(input.heard_email) : undefined })
  if (name === 'list_drafts') return listDrafts(userId, String(input?.find || ''))
  if (name === 'find_lead') { const { findLead } = await import('./agent/_lib/lead-lookup'); return findLead(userId, input || {}) }
  if (name === 'team_scores') { const { scoreboard } = await import('./agent/_lib/coaching'); return scoreboard(userId) }
  if (name === 'quiet_leads') { const { quietLeads } = await import('./agent/_lib/quiet-leads'); return quietLeads(userId, Number(input?.min_days) || 7) }
  if (name === 'meta_live') { const { metaLive } = await import('./agent/_lib/meta-live'); return metaLive(userId, input || {}) }
  if (name === 'meeting_brief') { const { previewMeetingPrep } = await import('./agent/_lib/pulse'); return previewMeetingPrep(userId, Number(input?.days) || 7) }
  if (name === 'client_snapshot') { const { clientSnapshot } = await import('./agent/_lib/watch'); return clientSnapshot(userId, String(input?.client || ''), !!input?.fresh) }
  if (name === 'client_watch') {
    const { watchList } = await import('./agent/_lib/watch')
    const w = await watchList(userId)
    return { needs_you: w.needs_you, sources: w.sources, clients: w.clients.map(c => ({ client: c.client, level: c.level, flags: (c.flags || []).filter((f: any) => f.level !== 'info').map((f: any) => `${f.level}: ${f.text}`).slice(0, 4), updated: c.updated_at })) }
  }
  if (name === 'task_questions') { const { taskQuestions } = await import('./agent/_lib/task-reconcile'); const q = await taskQuestions(userId); return q.length ? { questions: q } : { questions: [], note: 'No open questions.' } }
  if (name === 'answer_task_question') { const { answerTaskQuestion } = await import('./agent/_lib/task-reconcile'); return answerTaskQuestion(userId, String(input?.id || ''), input?.answer === 'yes' ? 'yes' : 'no') }
  if (name === 'reopen_task') { const { undoReconcile } = await import('./agent/_lib/task-reconcile'); return undoReconcile(userId, String(input?.task_id || '')) }
  if (name === 'check_tasks') {
    const { runReconcile } = await import('./agent/_lib/task-reconcile')
    let ids: string[] | undefined
    if (input?.client) { const c: any = await callTool(userId, 'find_client', { query: String(input.client) }); ids = c?.client?.id ? [c.client.id] : undefined }
    const r = await runReconcile(userId, { apply: true, clientIds: ids, force: !!ids, budgetMs: 150_000, parallel: 4 })
    return { closed: r.closed, merged: r.merged, updated: r.updated, questions: r.asked, checked: r.checked, left_for_later: r.left_for_next_run, changes: r.results.flatMap(x => x.decisions.filter((d: any) => d.action !== 'keep').map((d: any) => `${x.client}: ${d.action} "${d.task}" (${d.reason})${d.question ? ` Q: ${d.question}` : ''}`)).slice(0, 40), errors: r.errors }
  }
  if (name === 'search_email') return searchEmail(userId, String(input?.query || ''), Number(input?.max) || 10)
  if (name === 'read_email_thread') return readEmailThread(userId, String(input?.thread_id || ''))
  if (name === 'find_calendar_event') {
    const { listEvents } = await import('./agent/_lib/calendar-server')
    const day = (n: number) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Edmonton' })
    const from = /^\d{4}-\d{2}-\d{2}$/.test(String(input?.from || '')) ? String(input.from) : day(-30)
    const to = /^\d{4}-\d{2}-\d{2}$/.test(String(input?.to || '')) ? String(input.to) : day(120)
    const ev = await listEvents(userId, from, to, String(input?.query || '').slice(0, 80))
    return { searched: `${from} to ${to}`, query: input?.query, count: ev.length, events: ev.slice(0, 25).map((e: any) => ({ title: e.title, when: e.when, location: e.location })) }
  }
  return null
}

/** Fantasy from the saved screenshot (scored live) when there is one, else Yahoo's API. */
async function fantasyAny(userId: string) {
  const { hasManual, manualStatus } = await import('./agent/_lib/fantasy-manual')
  if (await hasManual(userId)) {
    const [st, rest] = await Promise.all([manualStatus(userId), restOfToday(userId)])
    return { ...st, calendar_rest_of_today: rest }
  }
  const b = await nflBoard(userId).catch(() => null)
  return fantasyStatus(liveMap(b))
}

const edm = (iso: string) => new Date(iso).toLocaleString('en-CA', { timeZone: 'America/Edmonton', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/** "2026-12-21" -> "Mon, Dec 21" (the weekday written in, never left to the model). */
const dayLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-CA', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })

/**
 * Open tasks as Jarvis hears them: counts first, then late, due today, waiting on others, the rest,
 * every due date with its weekday. A busy client (41 tasks with long details) used to overflow the
 * 12k tool slice, so Jarvis said "at least 29" and lost the tail. Details shrink to fit the list.
 */
function taskBrief(rows: any[], input: any) {
  if (input?.status && input.status !== 'open') return rows
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton' }).format(new Date())
  const room = Math.min(200, Math.floor(3000 / Math.max(1, rows.length)))
  const one = (t: any) => ({
    id: t.id, text: String(t.text || '').slice(0, 160),
    due: t.due ? `${dayLabel(t.due)} (${t.due})` : null,
    ...(t.priority && t.priority !== 'medium' ? { priority: t.priority } : {}),
    ...(t.client && !input?.client ? { client: t.client } : {}),
    ...(t.detail && room >= 40 ? { detail: String(t.detail).replace(/\s+/g, ' ').slice(0, room) } : {}),
  })
  const late = rows.filter(t => !t.waiting && t.due && t.due < today)
  const dueToday = rows.filter(t => !t.waiting && t.due === today)
  const waiting = rows.filter(t => t.waiting)
  const rest = rows.filter(t => !t.waiting && (!t.due || t.due > today))
  const limit = Math.min(Number(input?.limit) || 50, 200)
  return {
    total_open: rows.length,
    ...(rows.length >= limit ? { more: `Showing the first ${limit}; there may be more. Ask again with a higher limit for the full count.` } : {}),
    today: dayLabel(today),
    counts: { late_ours: late.length, due_today: dueToday.length, waiting_on_others: waiting.length, waiting_past_due: waiting.filter(t => t.due && t.due < today).length, upcoming_or_no_date: rest.length },
    late_ours: late.map(one), due_today: dueToday.map(one), waiting_on_others: waiting.map(one), upcoming_or_no_date: rest.map(one),
  }
}
const clean = (t: string) => String(t || '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')

/** Gmail search for Jarvis: newest first, compact. */
async function searchEmail(userId: string, query: string, max = 10) {
  if (!query.trim()) throw new Error('What should I search for?')
  const { searchMessageMeta, getThreadMeta } = await import('./agent/_lib/gmail-server')
  const msgs = await searchMessageMeta(userId, `${query} -in:drafts -in:spam -in:trash`, Math.min(15, Math.max(1, max)))
  msgs.sort((a, b) => b.internalDate.localeCompare(a.internalDate))
  // What happened after each match in its conversation, so "did I reply?" is answered from the thread, not guessed
  const threads = new Map<string, any[]>()
  await Promise.all([...new Set(msgs.map(m => m.threadId))].slice(0, 10).map(async id => { const t = await getThreadMeta(userId, id).catch(() => null); if (t) threads.set(id, t.filter(x => !x.labelIds.includes('DRAFT'))) }))
  return {
    query, count: msgs.length,
    messages: msgs.map(m => {
      const t = threads.get(m.threadId) || []
      const after = t.filter(x => x.internalDate > m.internalDate)
      const latest = t[t.length - 1]
      return {
        thread_id: m.threadId, when: edm(m.internalDate), from: m.from, to: m.to, cc: m.cc || undefined, subject: m.subject, preview: clean(m.snippet).slice(0, 220), sent_by_omar: m.labelIds.includes('SENT'),
        omar_replied_after: t.length ? after.some(x => x.labelIds.includes('SENT')) : undefined,
        they_replied_after: t.length ? after.some(x => !x.labelIds.includes('SENT')) : undefined,
        latest_in_thread: latest && latest.id !== m.id ? { from: latest.labelIds.includes('SENT') ? 'Omar' : latest.from, when: edm(latest.internalDate) } : undefined,
      }
    }),
    note: msgs.length ? undefined : 'Nothing matched. Try fewer or different words, a first name, or from:/to: with part of their address.',
  }
}

/** A whole Gmail conversation, newest message last, quoted replies trimmed. */
async function readEmailThread(userId: string, threadId: string) {
  if (!threadId) throw new Error('Which conversation? Search for it first.')
  const { getThreadMeta, getMessageContent } = await import('./agent/_lib/gmail-server')
  const meta = await getThreadMeta(userId, threadId)
  if (!meta) throw new Error('That conversation is gone.')
  const last = meta.slice(-6)
  const msgs = await Promise.all(last.map(async m => {
    const c = await getMessageContent(userId, m.id).catch(() => null)
    let body = clean(c?.bodyText || m.snippet || '')
    body = body.split(/\n(?:On .{5,120}wrote:|-{2,}\s*Original Message|From: .+\nSent: )/)[0].replace(/\n{3,}/g, '\n\n').trim()
    return { when: edm(m.internalDate), from: m.from, to: m.to, sent_by_omar: m.labelIds.includes('SENT'), subject: m.subject, text: body.slice(0, 1800) }
  }))
  return { thread_id: threadId, messages_in_thread: meta.length, showing: msgs.length, messages: msgs }
}

/** What is still on his calendar today (the dogs' reminders left out), for game-night banter. */
async function restOfToday(userId: string): Promise<string[] | null> {
  try {
    const { listEvents } = await import('./agent/_lib/calendar-server')
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Edmonton' })
    const ev = await listEvents(userId, today, today)
    const now = Date.now()
    return ev.filter((e: any) => e.start && new Date(e.end || e.start).getTime() > now && !/snax|opie/i.test(e.title)).map((e: any) => `${e.title} (${e.when})`)
  } catch { return null }
}

/** Team code to game state, so fantasy knows who has played. */
function liveMap(b: any): Record<string, 'pre' | 'in' | 'post'> {
  const m: Record<string, 'pre' | 'in' | 'post'> = {}
  for (const g of b?.games || []) { m[g.away.abbr] = g.state; m[g.home.abbr] = g.state }
  return m
}

const WEB_SEARCH = { type: 'web_search_20250305', name: 'web_search', max_uses: 3, user_location: { type: 'approximate', city: 'Sherwood Park', region: 'Alberta', country: 'CA', timezone: 'America/Edmonton' } }
type HereLoc = { lat: number; lon: number; acc: number } | null
async function lifeTool(name: string, input: any, userId: string, here: HereLoc = null) {
  if (name === 'team_schedule') return teamSchedule(input?.team)
  if (name === 'ads_report') return adsReport(userId, String(input?.client || ''), Number(input?.days) || 7)
  if (name === 'drive_time') { const { driveTime } = await import('./agent/_lib/traffic'); return driveTime(userId, input || {}, here) }
  if (name === 'heading_out') { const { headingOut } = await import('./agent/_lib/life'); return headingOut(userId, input || {}, here) }
  if (name === 'weather') { const ha = Number(input?.hours_ahead) || 48; return typeof input?.lat === 'number' && typeof input?.lon === 'number' ? weather(input.lat, input.lon, String(input.place || 'there'), ha) : here ? weather(here.lat, here.lon, 'where Omar is right now', ha) : weather(undefined, undefined, undefined, ha) }
  return null
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Yahoo Fantasy sends Omar back here after he signs in
  if (req.method === 'GET' && req.query.code && req.query.state) {
    const { yahooCallback } = await import('./agent/_lib/fantasy')
    const ok = await yahooCallback(String(req.query.code), String(req.query.state)).catch(() => false)
    res.setHeader('Location', `/?yahoo=${ok ? 'connected' : 'failed'}`)
    return res.status(302).end()
  }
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

  const b = (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body) || {}
  // Screen refreshes, alerts and voice audio don't count against the daily question limit
  const LIGHT = ['events', 'event_seen', 'push_key', 'push_subscribe', 'team', 'hud', 'nfl', 'ufc', 'fantasy', 'integrations_status', 'tts', 'voice_status', 'music_status', 'music_search', 'followups', 'pulse', 'watch_refresh']
  if (!LIGHT.includes(b.mode)) {
    const limit = await checkRateLimit(user.id, 'voice', 300)
    if (!limit.allowed) return res.status(429).json({ error: 'Daily voice limit reached.' })
  }
  // The server's own scheduler: look for payments, leads, replies, meetings, briefings, follow-ups
  if (b.mode === 'yahoo_diag') {
    try { const { yahooDiagnose } = await import('./agent/_lib/fantasy'); return res.status(200).json(await yahooDiagnose()) } catch (e: any) { return res.status(200).json({ error: String(e?.message || e).slice(0, 200) }) }
  }
  if (b.mode === 'guard_probe') {
    try { const { probeSent } = await import('./agent/_lib/selftest'); return res.status(200).json(await probeSent(user.id)) } catch (e: any) { return res.status(500).json({ error: String(e?.message || e).slice(0, 200) }) }
  }
  if (b.mode === 'selftest') {
    try { return res.status(200).json(await runSelfTest(user.id, { iris: b.iris !== false })) } catch (e: any) { return res.status(500).json({ error: String(e?.message || e).slice(0, 200) }) }
  }
  // Check phone listening end to end: speak a sentence with ElevenLabs, then transcribe it
  if (agentToken && b.mode === 'stt_selftest') {
    try {
      const key = await voiceKey()
      if (!key) return res.status(200).json({ ok: false, error: 'no key' })
      const say = String(b.text || 'Hey Jarvis, what is outstanding with Tetz Powell and Lemarchand today?').slice(0, 200)
      const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${DEFAULT_VOICE}?output_format=mp3_22050_32`, { method: 'POST', headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' }, body: JSON.stringify({ text: say, model_id: 'eleven_turbo_v2_5' }) })
      if (!r.ok) return res.status(200).json({ ok: false, error: `tts ${r.status}` })
      const t0 = Date.now()
      const probe = await sttReady(key)
      const out = await transcribe(user.id, { audio: Buffer.from(await r.arrayBuffer()).toString('base64'), mime: 'audio/mpeg' })
      return res.status(200).json({ ok: out.status === 200, said: say, heard: (out.body as any).text, error: (out.body as any).error, detail: (out.body as any).detail, probe, took_ms: Date.now() - t0 })
    } catch (e: any) { return res.status(500).json({ error: String(e?.message || e).slice(0, 200) }) }
  }
  // Nightly self-test: each question goes through the real Jarvis (read-only, with the same agent token), then gets checked
  if (agentToken && b.mode === 'self_test') {
    try {
      const { runSelfTest } = await import('./agent/_lib/jarvis-eval')
      const base = `https://${req.headers.host || 'app.growthehype.ca'}`
      const ask = async (question: string) => {
        const r = await fetch(`${base}/api/voice`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-agent-token': agentToken }, body: JSON.stringify({ question, persona: 'jarvis', ...(typeof b.think === 'boolean' ? { think: b.think } : {}), now: new Date().toLocaleString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Edmonton' }) }) })
        const j: any = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`)
        return { answer: String(j.answer || ''), took_ms: Number(j.took_ms) || 0 }
      }
      return res.status(200).json(await runSelfTest(user.id, ask, { max: Math.min(30, Number(b.max) || 30), report: b.report !== false, tag: typeof b.think === 'boolean' ? (b.think ? 'think' : 'nothink') : undefined }))
    } catch (e: any) { return res.status(500).json({ error: String(e?.message || e).slice(0, 300) }) }
  }
  // Nightly: scores, lessons from Omar's edits, retiring lessons that didn't help, hiring or letting go of helpers; Sundays, Iris's coaching
  if (agentToken && b.mode === 'team_nightly') {
    try { const { teamNightly } = await import('./agent/_lib/coaching'); return res.status(200).json(await teamNightly(user.id, { coach: b.coach === true })) } catch (e: any) { return res.status(500).json({ error: String(e?.message || e).slice(0, 300) }) }
  }
  if (agentToken && b.mode === 'team_coach') {
    try { const { coachTeam } = await import('./agent/_lib/coaching'); return res.status(200).json({ notes: await coachTeam(user.id, b.agent ? String(b.agent) : undefined) }) } catch (e: any) { return res.status(500).json({ error: String(e?.message || e).slice(0, 300) }) }
  }
  if (agentToken && b.mode === 'scoreboard') {
    const { scoreboard } = await import('./agent/_lib/coaching'); return res.status(200).json(await scoreboard(user.id))
  }
  if (agentToken && b.mode === 'quiet_leads') {
    try { const { quietLeads } = await import('./agent/_lib/quiet-leads'); return res.status(200).json(await quietLeads(user.id, Number(b.min_days) || 7)) } catch (e: any) { return res.status(200).json({ error: String(e?.message || e).slice(0, 300) }) }
  }
  // Test the ready-to-send check on a sample draft (nothing recorded, nothing drafted)
  if (agentToken && b.mode === 'ready_test') {
    const { makeReady } = await import('./agent/_lib/ready')
    const r = await makeReady(user.id, { agent: String(b.agent || 'leo'), kind: String(b.kind || 'client_follow_up'), ref: 'Ready test', to: b.to, subject: b.subject, text: String(b.text || ''), facts: String(b.facts || ''), record: false })
    return res.status(200).json({ ready: r.ready, rounds: r.rounds, fixed: r.fixed, text: r.text, issues: r.qa.issues })
  }
  if (agentToken && b.mode === 'meta_check') {
    try { const { metaLive } = await import('./agent/_lib/meta-live'); return res.status(200).json(await metaLive(user.id, { client: String(b.client || 'Jasper') })) } catch (e: any) { return res.status(200).json({ error: String(e?.message || e).slice(0, 300) }) }
  }
  if (agentToken && b.mode === 'prep_preview') {
    try { const { previewMeetingPrep } = await import('./agent/_lib/pulse'); return res.status(200).json(await previewMeetingPrep(user.id, Number(b.days) || 7)) } catch (e: any) { return res.status(500).json({ error: String(e?.message || e).slice(0, 200) }) }
  }
  if (agentToken && b.mode === 'pulse') {
    try { return res.status(200).json(await runPulse(user.id)) } catch (e: any) { return res.status(500).json({ error: String(e?.message || e).slice(0, 200) }) }
  }
  if (!agentToken) {
    try {
      // Light refresh for the game strip while a game is on
      if (b.mode === 'nfl') return res.status(200).json(await nflBoard(user.id).catch(() => null))
      if (b.mode === 'ufc') return res.status(200).json(await ufcCard(user.id).catch(() => null))
      if (b.mode === 'fantasy') {
        try { return res.status(200).json(await fantasyAny(user.id)) }
        catch (e: any) { return res.status(200).json({ error: String(e?.message || e).slice(0, 200) }) }
      }
      if (b.mode === 'fantasy_import') {
        try {
          const imgs = (Array.isArray(b.images) ? b.images : []).filter((i: any) => /^image\/(png|jpe?g|webp)$/.test(String(i?.media_type)) && typeof i?.data === 'string' && i.data.length < 3_500_000).slice(0, 3)
          const { importScreenshot } = await import('./agent/_lib/fantasy-manual')
          return res.status(200).json(await importScreenshot(user.id, imgs, Number(b.week) || undefined))
        } catch (e: any) { return res.status(400).json({ error: String(e?.message || e).slice(0, 200) }) }
      }
      if (b.mode === 'watch_refresh') {
        try {
          const w = await import('./agent/_lib/watch')
          if (b.client) { await w.clientSnapshot(user.id, String(b.client).slice(0, 80), true) } else { await w.refreshWatch(user.id) }
          return res.status(200).json(await w.watchList(user.id))
        } catch (e: any) { return res.status(400).json({ error: String(e?.message || e).slice(0, 200) }) }
      }
      if (b.mode === 'team') return res.status(200).json(await teamSchedule(String(b.team || 'EDM')).catch(() => null))
      if (b.mode === 'hud') {
        const { watchList } = await import('./agent/_lib/watch')
        const [h, oilers, wx, goal, health, fu, watch] = await Promise.all([hudData(user.id), teamSchedule('EDM').catch(() => null), weather().catch(() => null), growthStatus(user.id).catch(() => null), clientHealth(user.id).catch(() => null), listFollowUps(user.id).catch(() => null), watchList(user.id).catch(() => null)])
        return res.status(200).json({ ...h, oilers, weather: wx, goal, health: health ? { at_risk: health.at_risk.slice(0, 4), watch: health.watch.slice(0, 4), healthy_count: health.healthy_count, upsell_ready: health.upsell_ready.slice(0, 3) } : null, follow_ups: fu, client_watch: watch })
      }
      // Alerts for the Jarvis screen: newest events since a time, and marking them seen
      if (b.mode === 'events') {
        const since = typeof b.since === 'string' && !isNaN(Date.parse(b.since)) ? b.since : new Date(Date.now() - 24 * 3600000).toISOString()
        const { data } = await getAdminClient().from('jarvis_events').select('id, kind, title, body, data, created_at, seen_at').eq('user_id', user.id).gt('created_at', since).order('created_at', { ascending: true }).limit(30)
        return res.status(200).json({ events: data || [], now: new Date().toISOString() })
      }
      if (b.mode === 'event_seen') {
        const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).slice(0, 50)
        if (ids.length) await getAdminClient().from('jarvis_events').update({ seen_at: new Date().toISOString() }).eq('user_id', user.id).in('id', ids)
        return res.status(200).json({ ok: true })
      }
      if (b.mode === 'push_key') return res.status(200).json({ key: await pushPublicKey() })
      if (b.mode === 'push_subscribe') {
        const sub = b.sub || {}
        if (!/^https:\/\//.test(String(sub.endpoint || '')) || !sub.keys?.p256dh || !sub.keys?.auth) return res.status(400).json({ error: 'Bad subscription' })
        await getAdminClient().from('push_subscriptions').upsert({ user_id: user.id, endpoint: String(sub.endpoint), p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth), device: String(b.device || '').slice(0, 80) }, { onConflict: 'endpoint' })
        return res.status(200).json({ ok: true })
      }
      if (b.mode === 'briefing') {
        const kind = b.kind === 'evening' ? 'evening' : 'morning'
        const { composeBriefingFull } = await import('./agent/_lib/pulse')
        return res.status(200).json(await composeBriefingFull(user.id, kind))
      }
      // The phone/desktop reports when Jarvis's voice actually started, for the speed dashboard
      if (b.mode === 'metric') {
        const id = String(b.id || '')
        const ms = Math.round(Number(b.first_audio_ms))
        if (/^[0-9a-f-]{36}$/.test(id) && ms > 0 && ms < 120000) await getAdminClient().from('jarvis_metrics').update({ first_audio_ms: ms }).eq('id', id).eq('user_id', user.id)
        return res.status(200).json({ ok: true })
      }
      // Speed and accuracy, for the panel tucked in settings
      if (b.mode === 'metrics') {
        const sb = getAdminClient()
        const since = new Date(Date.now() - 7 * 86400000).toISOString()
        const [{ data: m }, { data: ev }] = await Promise.all([
          sb.from('jarvis_metrics').select('took_ms, first_text_ms, first_audio_ms, steps, tools, streamed, error, device, created_at').eq('user_id', user.id).eq('kind', 'ask').gte('created_at', since).order('created_at', { ascending: false }).limit(1000),
          sb.from('jarvis_evals').select('run_id, verdict, question, note, created_at').eq('user_id', user.id).order('created_at', { ascending: false }).limit(120),
        ])
        const rows = m || []
        const med = (xs: number[]) => { const a = xs.filter(x => x > 0).sort((p, q) => p - q); return a.length ? a[Math.floor(a.length / 2)] : null }
        const p90 = (xs: number[]) => { const a = xs.filter(x => x > 0).sort((p, q) => p - q); return a.length ? a[Math.min(a.length - 1, Math.floor(a.length * 0.9))] : null }
        const byTool = new Map<string, number[]>()
        for (const r of rows) for (const t of r.tools || []) byTool.set(t, [...(byTool.get(t) || []), r.took_ms])
        const lastRun = ev?.[0]?.run_id
        const run = (ev || []).filter(e => e.run_id === lastRun)
        return res.status(200).json({
          asks: rows.length,
          first_word_ms: med(rows.map(r => r.first_audio_ms || 0)),
          first_text_ms: med(rows.map(r => r.first_text_ms || 0)),
          answer_ms: med(rows.map(r => r.took_ms)),
          answer_p90_ms: p90(rows.map(r => r.took_ms)),
          errors: rows.filter(r => r.error).length,
          recent_errors: rows.filter(r => r.error).slice(0, 3).map(r => ({ at: r.created_at, error: r.error })),
          slow_tools: [...byTool.entries()].map(([t, xs]) => ({ tool: t, n: xs.length, ms: med(xs) })).filter(x => x.n >= 2).sort((a, b) => (b.ms || 0) - (a.ms || 0)).slice(0, 5),
          by_day: [...Array(7)].map((_, i) => { const d = new Date(Date.now() - (6 - i) * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Edmonton' }); const xs = rows.filter(r => new Date(r.created_at).toLocaleDateString('en-CA', { timeZone: 'America/Edmonton' }) === d); return { day: d, n: xs.length, ms: med(xs.map(r => r.took_ms)) } }),
          self_test: lastRun ? { at: run[0]?.created_at, total: run.length, right: run.filter(e => e.verdict === 'right').length, misses: run.filter(e => e.verdict === 'wrong' || e.verdict === 'partly').slice(0, 6).map(e => ({ q: e.question, note: e.note })) } : null,
        })
      }
      // "Hey Jarvis" heard or the mic tapped: refresh the day's snapshot while he's still talking
      if (b.mode === 'warm') {
        const m = await import('./agent/_lib/jarvis-snapshot')
        const s = await m.getSnapshot(user.id, 60000)
        if (s) return res.status(200).json({ ok: true, fresh: true })
        const n = await m.buildSnapshot(user.id)
        return res.status(200).json({ ok: true, took_ms: n.took_ms })
      }
      if (b.mode === 'memory_list') { const m = await import('./agent/_lib/jarvis-memory'); return res.status(200).json(await m.memoryList(user.id)) }
      if (b.mode === 'memory_delete') { const m = await import('./agent/_lib/jarvis-memory'); return res.status(200).json(await m.memoryDelete(user.id, b.kind === 'fact' ? 'fact' : b.kind === 'lesson' ? 'lesson' : 'rule', String(b.key || ''))) }
      if (b.mode === 'followups') return res.status(200).json(await listFollowUps(user.id))
      if (b.mode === 'set_goal') return res.status(200).json(await setGoal(user.id, { monthly_revenue: Number(b.monthly_revenue) || undefined, mrr: Number(b.mrr) || undefined }))
      if (b.mode === 'followups_decide') {
        const ids = b.ids === 'all' ? 'all' : (Array.isArray(b.ids) ? b.ids.map(String) : [])
        return res.status(200).json(await decideFollowUps(user.id, ids as any, b.decision === 'skip' ? 'skip' : 'send'))
      }
      // The ElevenLabs key is Omar's: only the account that owns the agency inbox may use or change it
      const voiceModes = ['transcribe', 'tts', 'voice_status', 'set_key', 'music_search', 'music_status', 'set_music_key', 'integrations_status', 'set_integration_key', 'set_home', 'yahoo_app', 'yahoo_auth']
      if (voiceModes.includes(b.mode)) {
        const { data: owner } = await getAdminClient().from('integrations').select('user_id').eq('provider', 'gmail').limit(1).maybeSingle()
        if (!owner || owner.user_id !== user.id) return res.status(403).json({ error: 'not_owner' })
      }
      if (b.mode === 'transcribe') {
        const t = await checkRateLimit(user.id, 'stt', 600)
        if (!t.allowed) return res.status(429).json({ error: 'Daily listening limit reached. Type instead.' })
        await incrementCounter(user.id, 'stt')
        const out = await transcribe(user.id, b)
        return res.status(out.status).json(out.body)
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
      if (b.mode === 'integrations_status') {
        const { mapsKey, homeAddress } = await import('./agent/_lib/traffic')
        const [n, m, ads, mk, home] = await Promise.all([netlifyToken(), metaToken(), getAdminClient().from('ads_accounts').select('account_cid', { count: 'exact', head: true }).eq('user_id', user.id), mapsKey().catch(() => null), homeAddress(user.id).catch(() => '')])
        const { yahooStatus } = await import('./agent/_lib/fantasy')
        const yh = await yahooStatus().catch(() => ({ app: false, connected: false }))
        return res.status(200).json({ netlify: !!n, meta: !!m, google_ads_accounts: ads.count || 0, yahoo_app: yh.app, yahoo: yh.connected, maps: !!mk, home })
      }
      if (b.mode === 'set_home') {
        const { setHomeAddress } = await import('./agent/_lib/traffic')
        return res.status(200).json(await setHomeAddress(user.id, String(b.address || '')))
      }
      if (b.mode === 'yahoo_app') {
        try { const { saveYahooApp } = await import('./agent/_lib/fantasy'); return res.status(200).json(await saveYahooApp(String(b.id || ''), String(b.secret || ''))) }
        catch (e: any) { return res.status(400).json({ error: String(e?.message || e).slice(0, 160) }) }
      }
      if (b.mode === 'yahoo_auth') {
        try { const { yahooAuthUrl } = await import('./agent/_lib/fantasy'); return res.status(200).json({ url: await yahooAuthUrl(user.id) }) }
        catch (e: any) { return res.status(400).json({ error: String(e?.message || e).slice(0, 160) }) }
      }
      if (b.mode === 'set_integration_key') {
        const name = b.name === 'meta' ? 'meta_token' : b.name === 'netlify' ? 'netlify_token' : b.name === 'maps' ? 'maps_key' : ''
        if (!name) return res.status(400).json({ error: 'Unknown connection' })
        const k = String(b.key || '').trim()
        if (k) {
          if (k.length < 20 || k.length > 600 || /\s/.test(k)) return res.status(400).json({ error: "That doesn't look like a token." })
          // Try it before saving, so a bad paste never replaces a working token
          if (name === 'maps_key') {
            const { testMapsKey } = await import('./agent/_lib/traffic')
            try { await testMapsKey(k) } catch (e: any) { return res.status(400).json({ error: String(e?.message || e).slice(0, 160) }) }
          } else {
            const ok = name === 'netlify_token'
              ? (await fetch('https://api.netlify.com/api/v1/user', { headers: { Authorization: `Bearer ${k}` } })).ok
              : (await fetch(`https://graph.facebook.com/v23.0/me/adaccounts?fields=account_id&limit=1&access_token=${encodeURIComponent(k)}`)).ok
            if (!ok) return res.status(400).json({ error: name === 'netlify_token' ? 'Netlify refused that token.' : 'Meta refused that token, or it has no ads_read access.' })
          }
        }
        const { error } = await getAdminClient().rpc('integration_key_set', { n: name, k })
        if (error) return res.status(500).json({ error: 'Could not save it.' })
        if (k && name === 'meta_token') { try { await syncMeta(user.id) } catch { /* the hourly sync will retry */ } }
        return res.status(200).json({ saved: !!k })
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
        const [r, stt] = await Promise.all([fetch('https://api.elevenlabs.io/v1/user/subscription', { headers: { 'xi-api-key': key } }), sttReady(key).catch(() => false)])
        const j: any = await r.json().catch(() => ({}))
        return res.status(200).json({ configured: true, ok: r.ok, tier: j.tier || null, used: j.character_count ?? null, limit: j.character_limit ?? null, from_env: !!process.env.ELEVENLABS_API_KEY, stt })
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
  // Where Omar is right now (his phone shares it with the question). Used for this answer only, never saved.
  const hl = b.here && typeof b.here === 'object' ? b.here : null
  const here = hl && Number.isFinite(+hl.lat) && Number.isFinite(+hl.lon) && Math.abs(+hl.lat) <= 90 && Math.abs(+hl.lon) <= 180 && Number(hl.acc || 0) < 5000 && Math.abs(Date.now() - Number(hl.at || 0)) < 15 * 60000
    ? { lat: +hl.lat, lon: +hl.lon, acc: Math.round(Number(hl.acc) || 0) } : null
  const history = Array.isArray(b.history) ? b.history.slice(-6).filter((m: any) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string').map((m: any) => ({ role: m.role, content: m.content.slice(0, 1500) })) : []

  // Spoken names arrive spelled by sound ("Tets Powell"); give Claude the real names to map them to
  const [{ data: cl }, memory, snap] = await Promise.all([
    getAdminClient().from('clients').select('name, status').eq('user_id', user.id).in('status', ['active', 'prospect']).order('name').limit(120),
    contextBlock(user.id).catch(() => ''),
    b.mode === 'rundown' || b.snapshot === false ? Promise.resolve(null) : import('./agent/_lib/jarvis-snapshot').then(m => m.getSnapshot(user.id)).catch(() => null),
  ])
  const roster = (cl || []).map(c => `${c.name}${c.status === 'prospect' ? ' (prospect)' : ''}`).join('; ')
  const names = roster ? `\n\nOmar's clients: ${roster}.\nHe is speaking, so names arrive spelled by sound ("Tets Powell" is Tetz Powell, "TNC" is T&C LLP, "Jasper Cairo" is Jasper Chiropractic). Always use the closest real name from this list without asking or pointing out the spelling. Ask only if two names are equally close.` : ''
  const stable = `${SYSTEM}${names}${(b.persona === 'claudia' || b.persona === 'jarvis') ? `\n\n${JARVIS}` : ''}${b.style === 'yard' ? `\n\n${YARD}` : ''}`
  const system = `${stable}\n\nRight now it is ${now} for Omar (Edmonton); anything on today's calendar later than that hasn't happened yet. Today's date is ${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton' }).format(new Date())}. Days ahead (use these for weekdays, never work them out): ${[...Array(15)].map((_, i) => new Date(Date.now() + i * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Edmonton', weekday: 'short', month: 'short', day: 'numeric' })).join('; ')}.${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton', month: 'numeric' }).format(new Date()) === '12' ? ' It is the Christmas season: a light festive touch now and then (a "Merry Christmas" in a greeting, a holiday nod on a quiet evening), never in every answer and never in client emails. On December 31 wish him a happy New Year.' : ''}${here ? `\nOmar's phone shared where he is right now (within about ${Math.max(10, here.acc)} m). drive_time, heading_out and weather start from there automatically, so "how long to get home?" is drive_time to "home". Never say you don't know where he is.` : ''}\nUse list_calendar for meetings and add_calendar_event to book things in his Google Calendar (with guests and a Google Meet link when he asks to invite people).${b.music ? `\nMusic player: ${b.music.active ? `${b.music.playing ? 'playing' : 'paused'} "${String(b.music.title || '').slice(0, 120)}"` : 'nothing loaded'}.` : ''}${events ? `\nCRM calendar items:\n${events}` : ''}`
  const { snapshotBlock } = await import('./agent/_lib/jarvis-snapshot')
  const systemFull = `${memory ? `${system}\n\n${memory}` : system}${snapshotBlock(snap)}`
  // A picture with the question: a frame of his shared screen, or a photo from his phone
  const img = b.image && typeof b.image.data === 'string' && /^image\/(jpeg|png|webp)$/.test(String(b.image.media_type)) && b.image.data.length < 4_000_000 && /^[A-Za-z0-9+/=]+$/.test(b.image.data.slice(0, 200)) ? { type: 'image', source: { type: 'base64', media_type: String(b.image.media_type), data: b.image.data } } : null
  const messages: any[] = [...history, { role: 'user', content: img ? [img, { type: 'text', text: `${question}\n\n(Omar is showing you the picture above: ${b.image?.from === 'camera' ? 'a photo he just took with his phone' : 'what is on his computer screen right now'}. Answer from what you can see, then use tools only if he asks for something beyond it.)` }] : question }]
  const changed: string[] = []
  // Everyday questions the snapshot covers get the quick model for the first step
  // The quick model was tested on everyday questions and wasn't faster to the first word than the writing model with its cached prompt, so it's only used when asked for (testing)
  const quick = !!snap && !img && b.fast === true
  // Plain questions (what, who, when, did...) answer without thinking first: it was costing a second or two before the first word.
  // Requests to do something (draft, book, plan) keep it.
  const noThink = b.think === false || (b.think !== true && !img && /^(hey |ok |okay )?(jarvis[, ]+)?(what|what's|whats|who|who's|when|when's|where|how many|how much|how are|how is|how's|do i|did|does|is|are|any|have|has)\b/i.test(question) && !/\b(draft|write|send|book|schedule|move|plan|create|add|make|change|update|why)\b/i.test(question))
  // Streaming: the reply is sent as it's written (event-stream), so Jarvis can start talking at once
  const streaming = b.stream === true
  const t0 = Date.now()
  let firstText = 0
  let spoken = ''
  let ackSent = false
  const sources: Source[] = []
  const used: string[] = []
  const send = (ev: string, d: any) => { if (streaming) { try { res.write(`event: ${ev}\ndata: ${JSON.stringify(d)}\n\n`) } catch { /* client left */ } } }
  if (streaming) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' })
    ;(res as any).flushHeaders?.()
    send('start', { at: t0 })
  }
  let metricId = ''
  const metric = (extra: { error?: string; steps?: number }) => getAdminClient().from('jarvis_metrics').insert({ user_id: user.id, kind: agentToken ? 'test' : 'ask', took_ms: Date.now() - t0, first_text_ms: firstText ? firstText - t0 : null, steps: extra.steps ?? null, tools: [...new Set(used)].slice(0, 20), streamed: streaming, error: extra.error ? extra.error.slice(0, 300) : null, device: String(b.device || '').slice(0, 20) || null }).select('id').single().then(({ data }) => { metricId = data?.id || '' }, () => {})
  // Text after ⟦ is the hidden list of sources used; it's never shown or spoken
  const cleanAnswer = (t: string) => t.split('⟦')[0].replace(/\s+/g, ' ').trim()
  const pickSources = (full: string, cites: any[]) => {
    const ids = new Set((full.match(/⟦([^⟧]*)⟧?/)?.[1] || '').split(/[,\s]+/).map(x => x.trim().toUpperCase()).filter(Boolean))
    const out: any[] = []
    for (const { id, ...r } of sources) if (ids.has(id) && !out.some(o => o.label === r.label && o.url === r.url && o.page === r.page)) out.push(r)
    for (const c of cites) if (c?.url && !out.some(o => o.url === c.url) && out.length < 6) out.push({ label: String(c.title || new URL(c.url).hostname).slice(0, 40), url: c.url })
    return out.slice(0, 6)
  }
  const tagSources = (name: string, input: any, out: any) => {
    const list = sourcesFor(name, input, out).map(x => ({ ...x, id: `S${sources.length + 1}` }))
    // assign one by one so ids stay unique when tools run at the same time
    const tagged = list.map(x => { const id = `S${sources.length + 1}`; sources.push({ ...x, id }); return `${id}=${x.label}` })
    return tagged.length ? `[sources: ${tagged.join('; ')}]\n` : ''
  }
  const finish = (payload: any, status = 200) => {
    if (streaming) { send(status === 200 ? 'done' : 'error', payload); try { res.end() } catch { /* gone */ } return }
    return res.status(status).json(payload)
  }

  try {
    const began = Date.now()
    const opsNames = new Set([...OPS_READ, ...OPS_WRITE].map(t => t.name))
    const crmTools = (agentToken ? anthropicTools.filter(t => READ_ONLY.has(t.name)) : anthropicTools).filter(t => !opsNames.has(t.name))
    let webOk = true
    const toolsNow = () => [...crmTools, ...LIFE_TOOLS, ...OPS_READ, ...(agentToken ? [] : [SCREEN_TOOL, MUSIC_TOOL, SEND_DRAFT_TOOL, BROWSER_TOOL, META_CHANGE_TOOL, LEAD_CHECKIN_TOOL, ...OPS_WRITE]), ...(webOk ? [WEB_SEARCH] : [])]
    const actions: ScreenAction[] = []
    // Always end with something spoken: if the work ran long or came back without words,
    // ask for a short wrap-up of what was done instead of "I didn't catch that".
    const wrapUp = async (why: string) => {
      const last = messages[messages.length - 1]
      if (last?.role === 'assistant') messages.push({ role: 'user', content: `(${why}) Tell Omar in two or three spoken sentences what you did and what is left, if anything.` })
      else if (Array.isArray(last?.content)) last.content.push({ type: 'text', text: `(${why}) Tell Omar in two or three spoken sentences what you did and what is left, if anything.` })
      try {
        const w = await askClaude({ systemPrompt: systemFull, messages, tools: toolsNow(), maxTokens: 600, tier: 'write', cache: { systemStable: stable } })
        return (w.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('').replace(/\s+/g, ' ').trim()
      } catch { return '' }
    }
    for (let i = 0; i < 16; i++) {
      if (Date.now() - began > 85000) break
      let r: any
      let hidden = false
      const onText = streaming ? (t: string) => {
        if (hidden) return
        const k = t.indexOf('⟦')
        if (k >= 0) { hidden = true; t = t.slice(0, k) }
        if (!t) return
        if (!firstText) firstText = Date.now()
        spoken += t
        send('delta', { text: t })
      } : undefined
      // The moment a tool call starts, say a short line (before the tool's details are even written)
      const onTool = streaming ? (name: string) => { if (!ackSent && !spoken.trim()) { const line = ackFor([name === 'web_search' ? 'search_web' : name]); if (line) { ackSent = true; send('ack', { text: name === 'web_search' ? 'Looking that up.' : line }) } } } : undefined
      try { r = await askClaude({ systemPrompt: systemFull, messages, tools: toolsNow(), maxTokens: 4000, tier: quick && i === 0 ? 'fast' : 'write', cache: { systemStable: stable }, onText, onTool, ...(noThink ? { thinking: false } : {}) }) }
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
        const full = content.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('')
        const cites = content.flatMap((c: any) => (c.type === 'text' && Array.isArray(c.citations) ? c.citations : []))
        let text = cleanAnswer(full)
        if (!text) { if (content.length) messages.push({ role: 'assistant', content }); text = cleanAnswer(await wrapUp('Your last reply had no words')); if (text) { spoken += ` ${text}`; send('delta', { text: ` ${text}` }) } }
        await incrementCounter(user.id, 'voice')
        const answer = (streaming ? cleanAnswer(spoken) : text) || 'Done. Ask me again if you want the details.'
        await metric({ steps: i + 1 })
        return finish({ answer, changed, actions, sources: pickSources(full, cites), took_ms: Date.now() - began, first_text_ms: firstText ? firstText - t0 : null, steps: i + 1, metric_id: metricId || undefined, ...(agentToken ? { diag: { usage: r.usage, snapshot: !!snap, no_think: noThink } } : {}) })
      }
      messages.push({ role: 'assistant', content })
      used.push(...uses.map((u: any) => String(u.name)))
      // Say something right away while the tools run (only if Jarvis hasn't already started talking)
      if (streaming && !ackSent && !spoken.trim()) { const line = ackFor(uses.map((u: any) => String(u.name))); if (line) { ackSent = true; send('ack', { text: line }) } }
      // Every tool in this step runs at the same time; results go back in the order asked
      const results = await Promise.all(uses.map(async (u: any) => {
        const results: any[] = []
        try {
          if (u.name === 'music') {
            actions.push({ kind: 'music', action: String(u.input?.action || ''), query: String(u.input?.query || '') } as any)
            results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify({ done: true, now: b.music || null }) })
            return results[0]
          }
          if (u.name === 'draft_lead_check_ins') {
            if (agentToken) throw new ToolError('Read only')
            const { draftLeadCheckIns } = await import('./agent/_lib/quiet-leads')
            const out = await draftLeadCheckIns(user.id, u.input || {})
            if (out.in_gmail_drafts.length) changed.push('draft_lead_check_ins')
            results.push({ type: 'tool_result', tool_use_id: u.id, content: tagSources('draft_email', {}, out) + JSON.stringify(out).slice(0, 4000) })
            return results[0]
          }
          if (u.name === 'meta_change') {
            if (agentToken) throw new ToolError('Read only')
            const { metaChange } = await import('./agent/_lib/meta-live')
            const out = await metaChange(user.id, u.input || {}, question)
            if ((out as any).done) changed.push('meta_change')
            results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(out).slice(0, 4000) })
            return results[0]
          }
          if (u.name === 'browser_task') {
            if (agentToken) throw new ToolError('Read only')
            const out = await browserTask(user.id, u.input || {})
            if ((out as any).queued) changed.push('browser_task')
            results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(out).slice(0, 6000) })
            return results[0]
          }
          if (u.name === 'send_draft') {
            if (agentToken) throw new ToolError('Read only')
            const { sendDraftTool } = await import('./agent/_lib/send-draft')
            const out = await sendDraftTool(user.id, u.input || {}, question)
            if ((out as any).sent) changed.push('send_draft')
            results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(out).slice(0, 4000) })
            return results[0]
          }
          if (u.name === 'screen_action') {
            const out = await screenAction(user.id, u.input || {})
            if (out.action) actions.push(out.action)
            results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(out.result).slice(0, 6000) })
            return results[0]
          }
          if ([...OPS_READ, ...OPS_WRITE].some(t => t.name === u.name)) {
            if (agentToken && OPS_WRITE.some(t => t.name === u.name)) throw new ToolError('Read only')
            const out = await opsTool(u.name, u.input || {}, user.id)
            if (OPS_WRITE.some(t => t.name === u.name)) { changed.push(u.name); await noteDone(user.id, u.name, u.input, out).catch(() => {}) }
            results.push({ type: 'tool_result', tool_use_id: u.id, content: tagSources(u.name, u.input, out) + JSON.stringify(out).slice(0, 12000) })
            return results[0]
          }
          if (LIFE_TOOLS.some(t => t.name === u.name)) {
            const feed = u.name === 'weather' ? 'weather' : u.name === 'ads_report' ? 'Google Ads' : u.name === 'team_schedule' ? 'NHL' : ''
            const out = await lifeTool(u.name, u.input || {}, user.id, here).catch((e: any) => { throw new ToolError(feed ? `The ${feed} feed didn't answer.${u.name === 'ads_report' ? '' : ' Try web_search instead.'}` : String(e?.message || e).slice(0, 300)) })
            results.push({ type: 'tool_result', tool_use_id: u.id, content: tagSources(u.name, u.input, out) + JSON.stringify(out).slice(0, 12000) })
            return results[0]
          }
          if (agentToken && !READ_ONLY.has(u.name)) throw new ToolError('Read only')
          let out = await callTool(user.id, u.name, u.input || {})
          if (u.name === 'list_tasks' && Array.isArray(out)) out = taskBrief(out, u.input || {})
          if (u.name === 'list_calendar' && Array.isArray(out?.events)) out = { count: out.events.length, events: out.events.map((e: any) => ({ title: e.title, when: e.when, location: e.location })) }
          if (!/^(get_|find_|list_|time_summary|business_recap|revenue_stats|agent_report|billing_check|revenue_by_month|project_balances)/.test(u.name)) { changed.push(u.name); if (!agentToken) await noteDone(user.id, u.name, u.input, out).catch(() => {}) }
          results.push({ type: 'tool_result', tool_use_id: u.id, content: tagSources(u.name, u.input, out) + JSON.stringify(out).slice(0, 12000) })
        } catch (e: any) {
          // Give Jarvis the real reason so he can fix it or tell Omar exactly what's wrong
          results.push({ type: 'tool_result', tool_use_id: u.id, is_error: true, content: e instanceof ToolError ? e.message : `${u.name} failed: ${String(e?.message || e).replace(/\s+/g, ' ').slice(0, 300)}` })
        }
        return results[0]
      }))
      messages.push({ role: 'user', content: results })
    }
    const text = cleanAnswer(await wrapUp('Time is up for this request'))
    if (text) { spoken += ` ${text}`; send('delta', { text: ` ${text}` }) }
    await incrementCounter(user.id, 'voice')
    await metric({ steps: 16 })
    return finish({ answer: (streaming ? cleanAnswer(spoken) : text) || 'That one took a lot of steps. Some of it may be done, so check the calendar before asking again.', changed, actions, sources: [] })
  } catch (e: any) {
    await metric({ error: String(e?.message || e) })
    return finish({ error: String(e?.message || e).slice(0, 200) }, 500)
  }
}
