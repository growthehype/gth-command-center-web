import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GameBoard, GameDayChips, type NflBoard, type UfcCard } from '../components/jarvis/GameBoard'
import { WatchList, WatchSheet, type WatchData, type WatchRow } from '../components/jarvis/ClientWatch'
import { createPortal } from 'react-dom'
import { Mic, X, Settings2, Square, ArrowUp, Check, KeyRound, Radio, LayoutGrid, ArrowUpRight, Building2, Kanban, CheckSquare, Calendar, Inbox, Send, Bot, Receipt, Server, TrendingUp, Clock, HardDrive, Settings as Cog, Home, Music2, Play, Pause, SkipForward, SkipBack, Heart, ListMusic, Trash2, Monitor, Camera, Sun, Moon, Cloud, CloudSun, CloudMoon, CloudFog, CloudRain, CloudSnow, CloudDrizzle, CloudLightning, Wind, Bell, Sunrise, Target, HeartPulse, Lock, LockOpen, EyeOff } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAppStore } from '@/lib/store'
import { primeSpeech, listen, canListen, type ListenHandle } from '@/lib/voice'
import { IS_TOUCH_DEVICE } from '@/lib/device'
import Office from '@/components/jarvis/Office'
import Office3D from '@/components/jarvis/office/Office3D'
import { jobAge, jobLine, type Job } from '@/components/jarvis/office/sim'
import { recordListen, canRecord, primeRecorder } from '@/lib/record-listen'
import { listMics, chosenMicId, savedMicId, saveMicId, openMic, type Mic as MicDevice } from '@/lib/mic'
import { speakJarvis, speakStream, warmQuickLines, stopJarvis, primeAudio, voiceLevel, startWake, resetVoiceProblems, setVoiceEconomy, JARVIS_VOICES, savedJarvisVoice, saveJarvisVoice, VOICE_SPEEDS, savedVoiceSpeed, saveVoiceSpeed, type VoiceSpeed, type WakeHandle, type VoiceProblem } from '@/lib/jarvis-audio'
import Reactor, { type ReactorState } from '@/components/jarvis/Reactor'
import AgentAvatar, { LOOKS, NICK, type AgentKey } from '@/components/jarvis/AgentAvatar'
import CountUp from '@/components/ui/CountUp'
import { hereNow, primeHere, locationOn, setLocationOn, askLocationPermission } from '@/lib/here'
import { JarvisMusic, musicCommand, quickMusic, spokenTitle, type MusicState, type MusicCommand, type Track } from '@/lib/jarvis-music'

type Hud = {
  today: string
  mrr: number; annual_recurring: number; paying_monthly: number; mrr_by_client: { client: string; monthly: number; what: string }[]
  yearly_hosting_total: number; yearly_hosting_count: number; next_renewal: { client: string; yearly: number; renews: string | null } | null
  collected_this_month: string; collected_this_year: number; collected_since_start: number; first_month: string | null; monthly: { month: string; collected: number }[]
  wins_this_month: string[]; tasks_done_this_month: number
  needs_you: { text: string; client: string | null; overdue: boolean; priority: string | null }[]; needs_you_count: number
  waiting: { text: string; client: string | null; due: string | null }[]; waiting_count: number
  unpaid: { count: number; total: number; overdue: number }; drafts: { count: number; total: number }
  active_clients: number; prospects: number; leads_contacted: number; emails_to_approve: number
  events: { title: string; when: string; start: string | null }[]
  activity: { text: string; at: string }[]
  revenue_months?: { month: string; label: string; total: number; paid: number; owing: number; recurring: number; projects: number; invoices: number; by_client: { client: string; total: number; paid: number; kind: string; invoices: string[] }[]; drafts_not_sent: { num: string; client: string | null; amount: number }[] }[]
  contracts?: { projects: { client: string; project: string; status: string; contract_total: number; paid: number; owing: number; drafted: number; still_to_bill: number; balance_due_when: string | null; pct_paid: number }[]; totals: { contract_value: number; paid: number; owing: number; drafted_not_sent: number; still_to_bill: number } } | null
  finance_alerts?: { text: string; client: string | null; kind: string }[]
  goal?: { month: string; day: number; days_in_month: number; days_left: number; goal: { monthly_revenue: number | null; mrr: number | null }; collected: number; booked: number; drafted_not_sent: number; on_pace_for: number; gap: number | null; pct_of_goal: number | null; mrr_now: number | null; mrr_gap: number | null; pipeline: { drafts_ready_to_send: number; contract_balances_still_to_bill: number; warm_leads: { name: string; value: number }[] } } | null
  client_watch?: WatchData | null
  health?: { at_risk: HealthRow[]; watch: HealthRow[]; healthy_count: number; upsell_ready: { client: string; why: string }[] } | null
  follow_ups?: { clients: FollowUp[]; leads: FollowUp[] } | null
  oilers?: { team: string; today: Game | null; next: Game | null; upcoming?: Game[]; recent: Game[]; standing: { record: string; points: number; division_place: number; division: string; streak: string | null } | null } | null
  weather?: { place: string; now: { temp: number; feels_like: number; sky: string }; days: { date: string; high: number; low: number; sky: string }[] } | null
  team?: { id: AgentKey; name: string; role: string; count: number; headline: string; done: string[]; stats: Record<string, string | number>; growth?: Growth | null }[]
}
type HealthRow = { client: string; score: number; status: string; reasons: string[] }
type FollowUp = { id: string; kind: 'client' | 'lead'; client?: string; lead?: string; to: string; subject: string; body: string; about?: string; held?: boolean; iris?: string[] }
type JEvent = { id: string; kind: string; title: string; body: string | null; data: any; created_at: string; seen_at: string | null }
type Game = { id?: number; date: string; when: string; start: string; state: string; home: boolean; opponent: string; opponent_abbrev: string; us: number | null; them: number | null; result: string | null; tv: string[]; venue?: string; us_abbrev?: string; us_logo?: string; opp_logo?: string; live?: { period: string; clock: string } | null }
type Turn = { role: 'user' | 'assistant'; content: string }
type VoiceStatus = { configured: boolean; ok?: boolean; tier?: string | null; used?: number | null; limit?: number | null; from_env?: boolean; stt?: boolean } | null

// Each device keeps its own Jarvis settings, with defaults that suit it: the computer
// listens for "Hey Jarvis"; the phone uses the mic button (Android beeps on every
// always-listening restart and only hears while the screen is on).
const IS_PHONE = IS_TOUCH_DEVICE
const PREF = IS_PHONE ? 'gth_jarvis_prefs_phone_v1' : 'gth_jarvis_prefs_v2'
// Jarvis only talks when spoken to: alerts show on screen and go to the bell, silently
const DEFAULT_PREFS = { wake: !IS_PHONE, followUp: true, bargeIn: !IS_PHONE, economy: false, speakAlerts2: false, briefings: true }
const loadPrefs = () => { try { return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREF) || '{}') } } catch { return { ...DEFAULT_PREFS } } }
const savePrefs = (p: any) => { try { localStorage.setItem(PREF, JSON.stringify(p)) } catch { /* private mode */ } }

const SECTIONS: [string, string, any][] = [
  ['home', 'Overview', Home], ['clients', 'Clients', Building2], ['projects', 'Projects', Kanban], ['tasks', 'Tasks', CheckSquare],
  ['calendar', 'Calendar', Calendar], ['gmail', 'Inbox', Inbox], ['outreach', 'Leads & outreach', Send], ['agents', 'AI agents', Bot],
  ['invoices', 'Invoices', Receipt], ['hosting', 'Hosting', Server], ['financials', 'Financials', TrendingUp], ['profitability', 'Time & profit', Clock],
  ['drive', 'Files', HardDrive], ['settings', 'Settings', Cog],
]
const NAV_WORDS: [RegExp, string][] = [
  [/clients?|customers?/, 'clients'], [/projects?/, 'projects'], [/tasks?|to ?dos?/, 'tasks'], [/calendar|schedule|meetings?/, 'calendar'],
  [/inbox|e-?mails?/, 'gmail'], [/leads?|outreach|prospects?/, 'outreach'], [/agents?/, 'agents'], [/invoices?|billing/, 'invoices'],
  [/hosting/, 'hosting'], [/financials?|finances?|revenue/, 'financials'], [/time|profit/, 'profitability'], [/files?|documents?|drive/, 'drive'],
  [/settings?/, 'settings'], [/overview|dashboard|home/, 'home'],
]
/** "Open invoices", "take me to my clients", "show the calendar": go there without asking the server. */
function navTarget(q: string): string | null {
  const m = q.toLowerCase().replace(/^(hey |ok |okay )?(jarvis|claudia)[,\s]*/, '').match(/^(?:please\s+)?(?:open|show(?: me)?|go to|take me to|pull up|bring up|switch to)\s+(?:the\s+|my\s+|our\s+)?([a-z &-]{3,30}?)(?:\s+(?:page|section|tab|screen))?[.!?]*$/)
  if (!m) return null
  const hit = NAV_WORDS.find(([re]) => re.test(m[1]))
  return hit ? hit[1] : null
}
/** "Thanks, we're good", "that's all", "perfect, thank you": a wrap-up, not a new request. */
const CLOSER = /\b(thanks?|thank you|thx|cheers|appreciate it|we'?re good|we are good|i'?m good|all good|that'?s (all|it|everything)|nothing else|no worries|not to worry|never ?mind|sounds good|got it|perfect|good stuff|that'?s great|awesome)\b/i
const ASKS = /\b(what|what's|how|when|where|who|which|why|can you|could you|would you|will you|please|add|mark|send|create|draft|email|schedule|book|update|change|remind|move|cancel|delete|remove|set|log|play|open|show|tell me|check|find|give me|make)\b/i
export function isCloser(q: string) {
  const t = q.toLowerCase().replace(/^(hey |ok |okay )?(jarvis|claudia)[,\s]*/, '').trim()
  return t.split(/\s+/).length <= 12 && CLOSER.test(t) && !ASKS.test(t)
}
const CLOSER_REPLIES = ['Anytime, sir.', "You're welcome. I'll be here.", 'Very good, sir.', 'Of course. Standing by.', 'Glad to help.']

/** Daily routines (Snax and Opie) show as one line, not five rows. */
const isRoutine = (t: string) => /^(snax|opie)\b/i.test(t || '')
/** Phones (Android especially) let only one thing use the mic at a time, so the sound meter stays off there. */
const MOBILE = IS_TOUCH_DEVICE
// Phones record the question and transcribe it on the server (far more reliable than the
// phone browser's own speech recognition). Settings can switch back to the browser's.
const PHONE_LISTEN_KEY = 'gth_phone_listen'
const phoneListenPref = () => { try { return localStorage.getItem(PHONE_LISTEN_KEY) || 'accurate' } catch { return 'accurate' } }
// null until the server says whether the ElevenLabs key may transcribe; false falls back to the browser
let sttOk: boolean | null = null
function phoneListening() { return canRecord() && sttOk !== false && ((MOBILE && phoneListenPref() !== 'browser') || !canListen()) }
// One word each so the whole team fits in one row; the full title is on each teammate's card
const SHORT_ROLE: Record<string, string> = { fatima: 'Assistant', amara: 'Finance', carlos: 'Creative', leo: 'Growth', nia: 'Comms', kenji: 'Tech', zara: 'Accounts', iris: 'Quality' }
// Shown on screen, often with people around: nothing here answers with private money numbers
const SUGGESTIONS = ['Recap today', "What's on my calendar today?", "What needs me today?", 'What did the team do this week?', 'Are the Oilers playing tonight?', 'Play some Drake']
const PROBLEM: Record<string, string> = {
  no_key: "Using the device voice. Add your ElevenLabs key in settings for Jarvis's voice.",
  bad_key: 'ElevenLabs rejected the saved key. Paste a new one in settings.',
  out_of_credits: 'ElevenLabs credits are used up for this month. Using the device voice.',
  voice_needs_plan: 'That voice needs a paid ElevenLabs plan, so Jarvis is using Daniel for now.',
  not_owner: "Jarvis's voice is only set up for Omar's account.",
  tts_failed: 'ElevenLabs didn\'t answer. Using the device voice for now.',
}

const cents = (n: number) => '$' + Number(n).toLocaleString('en-CA', { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 })
const money = (n: number) => '$' + Math.round(n).toLocaleString('en-CA')
/** $6.2k: fits a narrow tab without cutting the number off */
const kMoney = (n: number) => n >= 10000 ? `$${Math.round(n / 1000)}k` : n >= 1000 ? `$${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : money(n)
/** Private mode hides dollar amounts in running text (the live line, an agent's log) */
const hideMoney = (t: string) => t.replace(/\$\s?\d[\d,]*(?:\.\d+)?k?/gi, '$ ••••')
/** How long the private numbers stay showing before they hide again on their own */
const SHOW_FOR_MS = 3 * 60 * 1000
const timeOf = (iso: string | null, when: string) => iso ? new Date(iso).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Edmonton' }).replace('a.m.', 'am').replace('p.m.', 'pm') : /all day/.test(when) ? 'All day' : when

const ago = (iso: string, now: Date) => { const m = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago` }
const shortDate = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })
function countdown(start: string, now: Date) {
  const m = Math.round((new Date(start).getTime() - now.getTime()) / 60000)
  if (m <= 0) return 'Now'
  if (m < 60) return `In ${m} min`
  const h = Math.floor(m / 60), r = m % 60
  return `In ${h} h${r ? ` ${r} min` : ''}`
}
/** "Healthy Bedroom: Service agreement signed Dec 3, 2026 by …" -> "Healthy Bedroom · Service agreement signed" */
const winLine = (w: string) => {
  const [who, ...rest] = w.split(':')
  const what = rest.join(':').trim().split(/[.;]/)[0].replace(/\s+(on|by)\s+.*$/i, '').trim()
  return rest.length ? `${who.trim()} · ${what}` : w.slice(0, 90)
}

async function api(body: any) {
  const { data: { session } } = await supabase.auth.getSession()
  const r = await fetch('/api/voice', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'Command Center did not answer.')
  return j
}

/** Lines Jarvis says while he works. Kept ready so they play the moment they're needed. */
const QUICK_LINES = ['Checking your inbox.', 'Looking at your calendar.', 'Pulling up the numbers.', 'Writing that now.', 'Checking the ads.', 'Checking the scores.', 'Checking the sites.', 'On it.', 'Checking the Command Center.', 'One second.', 'Looking that up.', 'Checking your tasks.', 'Checking the weather.', 'Checking the traffic.']
type Src = { label: string; url?: string; page?: string; client_id?: string }
type Growth = { score: number | null; basis: string | null; week_change: number | null; trend: number[]; helper: { kind: string; status: string; baseline: number | null; started_at: string } | null; lessons: number; playbook_since: string | null; best?: number | null; last_fired?: string | null }
type Pic = { data: string; media_type: string; url: string; from: 'screen' | 'camera' }
// Words that mean "look at what I'm showing you"
const LOOK = /\b(screen|look(ing)? at|see (this|that|it)|what'?s (this|that|on here)|what is (this|that)|read (this|that|it)|on here|this page|this email|this error|this photo|this picture)\b/i

/** A picture small enough to send quickly: longest side 1600px, JPEG. */
function shrink(src: CanvasImageSource, w: number, h: number): string {
  const k = Math.min(1, 1600 / Math.max(w, h))
  const c = document.createElement('canvas')
  c.width = Math.round(w * k); c.height = Math.round(h * k)
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.82)
}
// Questions where where he is matters (drives, weather, nearby places)
const PLACE_Q = /\b(home|house|drive|driving|traffic|get to|get there|how long|how far|leave|leaving|heading|going|run|running|walk|jog|weather|cold|warm|outside|dress|wear|jacket|where am i|near|nearby|close by|around here|gas|eta|minutes away)\b/i
const DEVICE = IS_TOUCH_DEVICE ? (/android/i.test(navigator.userAgent) || /Linux/.test(navigator.userAgent) ? 'android' : 'iphone') : 'desktop'

// Get the day's snapshot fresh on the server while he's still talking (at most every 45 seconds)
let warmedAt = 0
function warmServer() {
  primeHere()
  if (Date.now() - warmedAt < 45000) return
  warmedAt = Date.now()
  api({ mode: 'warm' }).catch(() => { warmedAt = 0 })
}

/** Ask with the answer streamed back as it's written, so Jarvis can start talking straight away. */
async function askStream(body: any, on: { ack: (t: string) => void; delta: (t: string) => void }, signal: AbortSignal) {
  const { data: { session } } = await supabase.auth.getSession()
  const r = await fetch('/api/voice', { method: 'POST', signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` }, body: JSON.stringify({ ...body, stream: true, device: DEVICE }) })
  if (!/event-stream/.test(r.headers.get('content-type') || '') || !r.body) {
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(j.error || 'Command Center did not answer.')
    if (j.answer) on.delta(j.answer)
    return j
  }
  const reader = r.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  let done: any = null
  for (;;) {
    const { value, done: end } = await reader.read()
    if (end) break
    buf += dec.decode(value, { stream: true })
    let k: number
    while ((k = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, k); buf = buf.slice(k + 2)
      const ev = block.match(/^event: (.*)$/m)?.[1]
      const data = block.match(/^data: (.*)$/m)?.[1]
      if (!ev || !data) continue
      let d: any
      try { d = JSON.parse(data) } catch { continue }
      if (ev === 'ack') on.ack(String(d.text || ''))
      else if (ev === 'delta') on.delta(String(d.text || ''))
      else if (ev === 'done') done = d
      else if (ev === 'error') throw new Error(d.error || 'Command Center did not answer.')
    }
  }
  if (!done) throw new Error('The answer got cut off. Ask me again.')
  return done
}

export default function Jarvis() {
  const store = useAppStore() as any
  const [state, setState] = useState<ReactorState>('idle')
  const [hud, setHud] = useState<Hud | null>(null)
  const [hudErr, setHudErr] = useState('')
  const [heard, setHeard] = useState('')
  const [answer, setAnswer] = useState('')
  const [chunk, setChunk] = useState<{ i: number; parts: string[] }>({ i: -1, parts: [] })
  const [ack, setAck] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [sources, setSources] = useState<Src[]>([])
  const [mem, setMem] = useState<{ rules: { rule: string; area: string }[]; facts: { id: string; fact: string; about: string }[]; lessons?: { lesson: string }[] } | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const sayBriefRef = useRef<(t: string, q?: { id: string; question: string }[]) => Promise<void>>(async () => {})
  // Jarvis's eyes: a shared screen (desktop) or a photo (phone camera)
  const screenRef = useRef<{ stream: MediaStream; video: HTMLVideoElement } | null>(null)
  const [screenOn, setScreenOn] = useState(false)
  const [pic, setPic] = useState<Pic | null>(null)
  const picRef = useRef<Pic | null>(null)
  picRef.current = pic
  const camInput = useRef<HTMLInputElement | null>(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [history, setHistory] = useState<Turn[]>([])
  const [typed, setTyped] = useState('')
  const [prefs, setPrefs] = useState(loadPrefs)
  const prefsRef = useRef(prefs)
  setVoiceEconomy(!!prefs.economy)
  prefsRef.current = prefs
  const [voiceId, setVoiceId] = useState(savedJarvisVoice)
  const [settings, setSettings] = useState(false)
  const [vstatus, setVstatus] = useState<VoiceStatus>(null)
  const [keyInput, setKeyInput] = useState('')
  const [keyMsg, setKeyMsg] = useState('')
  const [wakeOn, setWakeOn] = useState(false)
  const [clock, setClock] = useState(new Date())
  const [agentOpen, setAgentOpen] = useState<AgentKey | null>(null)
  // Office: the team at work in their office. Command: the dashboard panels.
  const [view, setView] = useState<'office' | 'command'>(() => { try { return localStorage.getItem('gth_jarvis_view') === 'command' ? 'command' : 'office' } catch { return 'office' } })
  const pickView = (v: 'office' | 'command') => { setView(v); try { localStorage.setItem('gth_jarvis_view', v) } catch { /* private mode */ } }
  // The office in 3D when the device can draw it; 2D if it can't or runs slow
  const [officeMode, setOfficeMode] = useState<'2d' | '3d'>(() => {
    try { const m = localStorage.getItem('gth_office_mode'); if (m === '2d' || m === '3d') return m } catch { /* private mode */ }
    try { const c = document.createElement('canvas'); return c.getContext('webgl2') || c.getContext('webgl') ? '3d' : '2d' } catch { return '2d' }
  })
  const pickOfficeMode = (m: '2d' | '3d') => { setOfficeMode(m); try { localStorage.setItem('gth_office_mode', m) } catch { /* private mode */ } }
  const [menu, setMenu] = useState(false)
  const [needsMic, setNeedsMic] = useState(false)
  const needsMicRef = useRef(false)
  needsMicRef.current = needsMic
  const activateVoiceRef = useRef<(() => void) | null>(null)
  const voiceOn = useRef(false)
  const audioOk = useRef(false)
  const pendingSay = useRef('')
  const [revMonth, setRevMonth] = useState('')
  // Private by default: MRR, ARR, collected and the money panels stay hidden until Omar taps to show them,
  // because he opens this screen in front of people. They hide again after 3 minutes or when he leaves the tab.
  const [priv, setPriv] = useState(true)
  const [shownAt, setShownAt] = useState(0)
  const showMoney = () => { setPriv(false); setShownAt(Date.now()) }
  const hideNow = () => setPriv(true)
  useEffect(() => {
    if (priv) return
    const t = window.setTimeout(() => setPriv(true), Math.max(1000, SHOW_FOR_MS - (Date.now() - shownAt)))
    const away = () => { if (document.hidden) setPriv(true) }
    document.addEventListener('visibilitychange', away)
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', away) }
  }, [priv, shownAt])
  const [music, setMusic] = useState<MusicState | null>(null)
  const [mstatus, setMstatus] = useState<{ configured: boolean } | null>(null)
  const [ytInput, setYtInput] = useState('')
  const [integ, setInteg] = useState<{ netlify: boolean; meta: boolean; google_ads_accounts: number; yahoo_app?: boolean; yahoo?: boolean; maps?: boolean; home?: string } | null>(null)
  const [mapsInput, setMapsInput] = useState('')
  const [homeInput, setHomeInput] = useState<string | null>(null)
  const [nfInput, setNfInput] = useState('')
  const [metaInput, setMetaInput] = useState('')
  const [integMsg, setIntegMsg] = useState('')
  const [yhId, setYhId] = useState('')
  const [yhSecret, setYhSecret] = useState('')
  const [ytMsg, setYtMsg] = useState('')
  const musicRef = useRef<JarvisMusic | null>(null)
  const musicHost = useRef<HTMLDivElement | null>(null)
  const hintTimer = useRef<number | undefined>(undefined)
  type Saved = Track & { playlist: string }
  const [saved, setSaved] = useState<Saved[]>([])
  const [lists, setLists] = useState(false)
  const [card, setCard] = useState<any | null>(null)
  const [watchOpen, setWatchOpen] = useState<WatchRow | null>(null)
  const [watchBusy, setWatchBusy] = useState(false)
  const [links, setLinks] = useState<{ url: string; label: string }[]>([])
  const [live, setLive] = useState<Hud['oilers'] | null>(null)
  const [gameOpen, setGameOpen] = useState(false)
  const [nfl, setNfl] = useState<NflBoard | null>(null)
  const [ufc, setUfc] = useState<UfcCard | null>(null)
  const [boardTab, setBoardTab] = useState<'nfl' | 'fantasy' | 'ufc' | null>(null)
  const [wxOpen, setWxOpen] = useState(false)
  const [alerts, setAlerts] = useState<JEvent[]>([])
  const [bellOpen, setBellOpen] = useState(false)
  const [toasts, setToasts] = useState<JEvent[]>([])
  const [fuOpen, setFuOpen] = useState<string | null>(null)
  const [fuBusy, setFuBusy] = useState(false)
  const [goalInput, setGoalInput] = useState('')
  const [pushState, setPushState] = useState<'unknown' | 'on' | 'off' | 'blocked' | 'unsupported'>('unknown')
  const sports = live || hud?.oilers || null
  // While a game is on (or about to start), refresh the score every 30 seconds
  const gameSoon = !!sports?.today && !sports.today.result && new Date(sports.today.start).getTime() - Date.now() < 20 * 60000
  useEffect(() => {
    if (!gameSoon) return
    const pull = () => api({ mode: 'team', team: 'EDM' }).then(j => j && setLive(j)).catch(() => {})
    pull(); const t = setInterval(pull, 30000)
    return () => clearInterval(t)
  }, [gameSoon])
  const tick = Math.floor(clock.getTime() / 7000)
  const wakeRef = useRef<WakeHandle | null>(null)
  const listenRef = useRef<ListenHandle | null>(null)
  const reqRef = useRef(0)
  const micLevel = useRef(0)
  const micStop = useRef<() => void>(() => {})
  const micTrack = useRef<MediaStreamTrack | null>(null)
  const micAt = useRef(0)
  const stateRef = useRef(state)
  stateRef.current = state

  const close = useCallback(() => store.setCurrentPage?.('home'), [store])
  /** Leave Jarvis for a CRM section. */
  const go = useCallback((page: string) => { stopJarvis(); store.setCurrentPage?.(page) }, [store])

  const loadHud = useCallback(() => api({ mode: 'hud' }).then(setHud).then(() => setHudErr('')).catch(e => setHudErr(e.message)), [])
  useEffect(() => { loadHud(); const t = setInterval(loadHud, 120000); return () => clearInterval(t) }, [loadHud])

  // ── Who on the team is on a real job right now. The database tells us the moment a work clock
  // starts or stops; a slow check catches anything missed and clears jobs that have gone quiet ──
  const [jobs, setJobs] = useState<{ agent: AgentKey; state: 'working' | 'done'; client: string; text: string; since: string }[]>([])
  useEffect(() => {
    let stop = false, wait = 0
    const pull = () => { if (!document.hidden) api({ mode: 'working' }).then(j => { if (!stop && Array.isArray(j.now)) setJobs(o => (JSON.stringify(o) === JSON.stringify(j.now) ? o : j.now)) }).catch(() => {}) }
    const soon = () => { clearTimeout(wait); wait = window.setTimeout(pull, 400) }
    pull()
    const t = setInterval(pull, 60000)
    document.addEventListener('visibilitychange', soon)
    const ch = supabase.channel('office-live').on('postgres_changes', { event: '*', schema: 'public', table: 'time_entries' }, soon).subscribe()
    return () => { stop = true; clearInterval(t); clearTimeout(wait); document.removeEventListener('visibilitychange', soon); supabase.removeChannel(ch) }
  }, [])

  // ── Live alerts: payments, website leads, client replies, ad calls, meeting prep, briefings ──
  const SINCE_KEY = IS_PHONE ? 'gth_jarvis_events_since_phone' : 'gth_jarvis_events_since'
  const spokenRef = useRef<Set<string>>(new Set())
  const alertQueue = useRef<JEvent[]>([])
  const handleEvents = useCallback((evs: JEvent[], first: boolean) => {
    if (!evs.length) return
    setAlerts(a => [...evs.slice().reverse(), ...a.filter(x => !evs.some(e => e.id === x.id))].slice(0, 30))
    const fresh = evs.filter(e => !e.seen_at && Date.now() - Date.parse(e.created_at) < (e.kind.startsWith('briefing') ? 6 * 3600000 : 20 * 60000))
    if (fresh.length) {
      // Cards only for things worth a glance right now; everything lands in the bell
      const card = fresh.filter(e => ['payment', 'lead', 'ads', 'meeting_prep', 'site_down'].includes(e.kind))
      if (card.length) setToasts(t => [...card, ...t].slice(0, 2))
      card.forEach(e => window.setTimeout(() => setToasts(t => t.filter(x => x.id !== e.id)), e.kind === 'meeting_prep' ? 45000 : 12000))
      // While the window is in the background, a desktop notification
      if (document.hidden && 'Notification' in window && Notification.permission === 'granted') fresh.forEach(e => { try { new Notification(e.title, { body: (e.body || '').slice(0, 160), icon: '/icons/gth-white-192.png', tag: e.id }) } catch { /* not allowed */ } })
      if (prefsRef.current.speakAlerts2) for (const e of fresh) if (!spokenRef.current.has(e.id) && (prefsRef.current.briefings || !e.kind.startsWith('briefing'))) alertQueue.current.push(e)
      if (fresh.some(e => ['payment', 'follow_ups', 'ads'].includes(e.kind))) loadHud()
      api({ mode: 'event_seen', ids: fresh.map(e => e.id) }).catch(() => {})
    }
    void first
  }, [loadHud])
  useEffect(() => {
    let stop = false, first = true
    const pull = async () => {
      let since = ''
      try { since = localStorage.getItem(SINCE_KEY) || '' } catch { /* private */ }
      if (!since || Date.now() - Date.parse(since) > 24 * 3600000) since = new Date(Date.now() - 12 * 3600000).toISOString()
      try {
        const j = await api({ mode: 'events', since })
        if (stop) return
        const evs: JEvent[] = j.events || []
        if (evs.length) { try { localStorage.setItem(SINCE_KEY, evs[evs.length - 1].created_at) } catch { /* private */ } }
        handleEvents(evs, first)
      } catch { /* offline */ }
      first = false
    }
    pull()
    const t = setInterval(pull, 30000)
    return () => { stop = true; clearInterval(t) }
  }, [handleEvents, SINCE_KEY])
  // Speak queued alerts when Jarvis is free
  useEffect(() => {
    if (state !== 'idle' || !audioOk.current || !alertQueue.current.length) return
    const e = alertQueue.current.shift()!
    spokenRef.current.add(e.id)
    const long = e.kind.startsWith('briefing') || e.kind === 'meeting_prep'
    if (long) sayBriefRef.current(e.body || e.title, e.data?.questions)
    else sayRef.current(`${e.title}.${e.kind === 'payment' && e.data?.invoice ? ` It matches ${e.data.invoice}.` : ''}`)
  }, [state, alerts])

  // Phone and desktop notifications through the browser's push service
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) { setPushState('unsupported'); return }
    if (Notification.permission === 'denied') { setPushState('blocked'); return }
    navigator.serviceWorker.ready.then(r => r.pushManager.getSubscription()).then(s => setPushState(s ? 'on' : 'off')).catch(() => setPushState('off'))
  }, [])
  const enablePush = async () => {
    try {
      const perm = await Notification.requestPermission()
      if (perm !== 'granted') { setPushState(perm === 'denied' ? 'blocked' : 'off'); return }
      const { key } = await api({ mode: 'push_key' })
      if (!key) throw new Error('Alerts are not set up on the server yet.')
      const pad = '='.repeat((4 - (key.length % 4)) % 4)
      const raw = atob((key + pad).replace(/-/g, '+').replace(/_/g, '/'))
      const appKey = Uint8Array.from([...raw].map(ch => ch.charCodeAt(0)))
      const reg = await navigator.serviceWorker.ready
      const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey })
      await api({ mode: 'push_subscribe', sub: sub.toJSON(), device: IS_PHONE ? 'phone' : 'computer' })
      setPushState('on')
    } catch (e: any) { setError(e.message || 'Could not turn on alerts') }
  }
  /** Read a briefing. When it ends with yes/no task questions, Jarvis keeps listening so "yes" or "no" closes them. */
  const sayBrief = async (text: string, questions?: { id: string; question: string }[]) => {
    setAnswer(text)
    if (questions?.length) setHistory(h => [...h, { role: 'assistant' as const, content: `${text}\n(These were task questions. When Omar answers, call answer_task_question for each: ${questions.map(q => `id ${q.id} = "${q.question}"`).join('; ')}.)` }].slice(-8))
    const my = reqRef.current
    await sayRef.current(text)
    if (!questions?.length || !prefsRef.current.followUp) return
    window.setTimeout(() => {
      if (stateRef.current !== 'idle' || my !== reqRef.current) return
      if (wakeRef.current) wakeRef.current.arm(9000); else if ((canListen() || phoneListening()) && audioOk.current) pushToTalkRef.current?.(true)
    }, 300)
  }
  sayBriefRef.current = sayBrief
  const playBriefing = async (kind?: 'morning' | 'evening') => {
    primeAudio(); primeSpeech()
    const k = kind || (new Date().getHours() >= 15 ? 'evening' : 'morning')
    setError(''); setHeard(k === 'morning' ? 'Morning briefing' : 'End-of-day wrap'); setAnswer(''); setState('thinking')
    try { const j = await api({ mode: 'briefing', kind: k }); await sayBrief(j.text, j.questions) } catch (e: any) { setError(e.message); backToIdle() }
  }
  const decideFu = async (ids: string[] | 'all', decision: 'send' | 'skip') => {
    setFuBusy(true)
    try { const j = await api({ mode: 'followups_decide', ids, decision }); setNote((j.done || []).join('. ')); loadHud() } catch (e: any) { setError(e.message) } finally { setFuBusy(false) }
  }
  const saveGoal = async () => {
    const n = Number(goalInput.replace(/[$,\s]/g, ''))
    if (!n) return
    try { await api({ mode: 'set_goal', monthly_revenue: n }); setGoalInput(''); loadHud() } catch (e: any) { setError(e.message) }
  }
  useEffect(() => { const t = setInterval(() => setClock(new Date()), 1000); return () => clearInterval(t) }, [])
  useEffect(() => { if (vstatus) sttOk = vstatus.configured ? vstatus.stt !== false : false }, [vstatus])
  useEffect(() => { api({ mode: 'voice_status' }).then(setVstatus).catch(() => setVstatus(null)); api({ mode: 'music_status' }).then(setMstatus).catch(() => setMstatus(null)); api({ mode: 'integrations_status' }).then(setInteg).catch(() => setInteg(null)) }, [])
  // Game days: NFL every 30 seconds while games are on (or the board is open), otherwise every 5 minutes; UFC every 2 minutes during a card
  useEffect(() => {
    let alive = true, t = 0
    const tick = async () => {
      const j = await api({ mode: 'nfl' }).catch(() => null)
      if (!alive) return
      if (j) setNfl(j)
      t = window.setTimeout(tick, (j?.live || boardTab) ? 30000 : 300000)
    }
    tick()
    return () => { alive = false; clearTimeout(t) }
  }, [boardTab])
  useEffect(() => {
    let alive = true, t = 0
    const tick = async () => {
      const j = await api({ mode: 'ufc' }).catch(() => null)
      if (!alive) return
      if (j) setUfc(j)
      t = window.setTimeout(tick, j?.event?.state === 'in' ? 120000 : 900000)
    }
    tick()
    return () => { alive = false; clearTimeout(t) }
  }, [])
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('yahoo')
    if (!q) return
    setSettings(true)
    setIntegMsg(q === 'connected' ? 'Yahoo Fantasy connected. Ask "how\'s my team doing?"' : 'Yahoo sign-in did not finish. Try Connect again.')
    window.history.replaceState({}, '', window.location.pathname)
  }, [])
  useEffect(() => {
    const m = new JarvisMusic(setMusic)
    musicRef.current = m
    if (musicHost.current) m.mount(musicHost.current)
    return () => { m.destroy(); musicRef.current = null }
  }, [])
  const loadSaved = useCallback(async () => {
    const { data } = await supabase.from('music_tracks').select('playlist, video_id, title, channel, thumb').order('added_at', { ascending: true }).limit(2000)
    setSaved((data || []).map((r: any) => ({ playlist: r.playlist, id: r.video_id, title: r.title, channel: r.channel, thumb: r.thumb })))
  }, [])
  useEffect(() => { loadSaved() }, [loadSaved])
  const playlists = useMemo(() => {
    const m = new Map<string, Saved[]>()
    for (const t of saved) m.set(t.playlist, [...(m.get(t.playlist) || []), t])
    return [...m.entries()].sort((a, b) => (a[0] === 'Saved' ? -1 : b[0] === 'Saved' ? 1 : a[0].localeCompare(b[0])))
  }, [saved])
  const saveTrack = async (t: Track, playlist: string) => {
    const { error } = await supabase.from('music_tracks').upsert({ playlist, video_id: t.id, title: t.title, channel: t.channel, thumb: t.thumb }, { onConflict: 'user_id,playlist,video_id', ignoreDuplicates: true })
    if (error) throw new Error('Could not save that song.')
    await loadSaved()
  }
  const unsaveTrack = async (id: string, playlist: string) => {
    await supabase.from('music_tracks').delete().eq('video_id', id).eq('playlist', playlist)
    await loadSaved()
  }
  const playList = async (name: string) => {
    const tracks = saved.filter(t => t.playlist.toLowerCase() === name.toLowerCase())
    if (!tracks.length) return false
    setLists(false)
    await musicRef.current?.play(tracks, name, true)
    return true
  }
  // Music dips while Jarvis listens or talks
  // While Jarvis listens, the music goes silent so the mic hears only Omar (not the lyrics).
  // While Jarvis talks, it dips under the voice. Then it comes straight back.
  useEffect(() => {
    const m = musicRef.current
    if (!m) return
    const listening = state === 'armed' || state === 'listening'
    m.hush(listening)
    m.duck(state === 'speaking' || state === 'thinking')
    if (!listening) clearTimeout(hintTimer.current)
  }, [state])

  // Teardown
  useEffect(() => () => { reqRef.current++; stopJarvis(); musicRef.current?.stop(); wakeRef.current?.stop(); listenRef.current?.stop(false); micStop.current() }, [])

  const level = useCallback(() => (stateRef.current === 'speaking' ? voiceLevel() : micLevel.current), [])

  /** Mic loudness for the reactor while listening. Purely visual. */
  const openMicMeter = async () => {
    try {
      const stream = await openMic({ echoCancellation: true, noiseSuppression: true })
      const AC = window.AudioContext || (window as any).webkitAudioContext
      const ac = new AC()
      const an = ac.createAnalyser(); an.fftSize = 512
      ac.createMediaStreamSource(stream).connect(an)
      const buf = new Uint8Array(an.fftSize)
      // A timer, not animation frames, so the level keeps updating when the window is in the background
      const read = () => {
        an.getByteTimeDomainData(buf)
        let s = 0; for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; s += v * v }
        micLevel.current = Math.min(1, Math.sqrt(s / buf.length) * 5)
        micAt.current = Date.now()
      }
      read()
      const raf = window.setInterval(read, 40)
      micTrack.current = stream.getAudioTracks()[0] || null
      micStop.current = () => { clearInterval(raf); stream.getTracks().forEach(t => t.stop()); ac.close().catch(() => {}) }
    } catch { /* meter is optional */ }
  }

  const backToIdle = useCallback(() => {
    setState('idle')
    if (wakeRef.current) wakeRef.current.resume()
  }, [])
  const backToIdleRef = useRef(backToIdle)
  backToIdleRef.current = backToIdle

  const say = useCallback(async (text: string) => {
    wakeRef.current?.pause()
    setChunk({ i: -1, parts: [] }); setSources([]); setStreaming(false)
    const r = await speakJarvis(text, {
      voiceId,
      onStart: () => setState('speaking'),
      onChunk: (i, parts) => setChunk({ i, parts }),
      onProblem: p => setNote(PROBLEM[p as Exclude<VoiceProblem, ''>] || ''),
    })
    if (r === 'blocked') { pendingSay.current = text; setNote('Click anywhere once and Jarvis will read this out. (Browsers need one click before a page can play sound.)'); setChunk(c => ({ ...c, i: c.parts.length })); backToIdle(); return }
    if (r !== 'stopped') { setChunk(c => ({ ...c, i: c.parts.length })); backToIdle() }
  }, [voiceId, backToIdle])

  const sayRef = useRef(say)
  sayRef.current = say
  const halt = useCallback(() => {
    reqRef.current++
    abortRef.current?.abort(); abortRef.current = null
    setStreaming(false)
    stopJarvis()
    listenRef.current?.stop(false); listenRef.current = null
    setChunk(c => ({ ...c, i: c.parts.length }))
    backToIdle()
  }, [backToIdle])

  const ask = useCallback(async (question: string) => {
    const q = question.trim()
    if (!q) return
    const nav = navTarget(q)
    if (nav) { go(nav); return }
    const mc = musicCommand(q, !!musicRef.current?.active())
    if (mc) { runMusic(mc, q); return }
    if (/^(close|hide|dismiss|clear)( that| it| this| the card| the client)?[.!]*$/i.test(q.replace(/^(hey |ok |okay )?jarvis[,\s]*/i, '').trim()) && (card || links.length)) { setCard(null); setLinks([]); setHeard(''); return }
    // "Never mind", "cancel": drop it quietly
    if (/^(never ?mind|cancel|cancel that|forget it|forget that|nothing|stop listening|not you|i wasn'?t talking to you)[.!]*$/i.test(q.replace(/^(hey |ok |okay )?jarvis[,\s]*/i, '').trim())) { stopJarvis(); setHeard(''); setAnswer(''); backToIdle(); return }
    if (isCloser(q)) {
      // A thank-you gets a short reply, no lookups and no new topics
      const line = CLOSER_REPLIES[Math.floor(Math.random() * CLOSER_REPLIES.length)]
      stopJarvis(); wakeRef.current?.pause()
      setError(''); setHeard(q); setAnswer(line); setChunk({ i: -1, parts: [] })
      setHistory(h => [...h, { role: 'user' as const, content: q }, { role: 'assistant' as const, content: line }].slice(-8))
      await say(line)
      return
    }
    stopJarvis(); listenRef.current?.stop(false); listenRef.current = null
    abortRef.current?.abort()
    wakeRef.current?.pause()
    const my = ++reqRef.current
    const ctl = new AbortController(); abortRef.current = ctl
    setError(''); setNote(n => (n.startsWith('Using the device') || n.startsWith('That voice') ? n : '')); setHeard(q); setAnswer(''); setAck(''); setSources([]); setChunk({ i: -1, parts: [] }); setState('thinking')
    const t0 = performance.now()
    let firstAudio = 0
    let shown = ''
    let lineSaid = ''
    // Jarvis talks while the answer is still being written
    const voice = speakStream({
      voiceId,
      onStart: () => { if (my !== reqRef.current) return; if (!firstAudio) firstAudio = Math.round(performance.now() - t0); setState('speaking') },
      onChunk: (i, parts) => { if (my === reqRef.current) setChunk({ i, parts }) },
      onProblem: p => setNote(PROBLEM[p as Exclude<VoiceProblem, ''>] || ''),
    })
    setStreaming(true)
    // A photo he just took goes with this question; a shared screen goes when he asks about it
    let image: { data: string; media_type: string; from: 'screen' | 'camera' } | undefined
    const held = picRef.current
    if (held) { image = { data: held.data, media_type: held.media_type, from: held.from }; setPic(null) }
    else if (screenRef.current && LOOK.test(q)) {
      const v = screenRef.current.video
      try { const url = shrink(v, v.videoWidth, v.videoHeight); image = { data: url.split(',')[1], media_type: 'image/jpeg', from: 'screen' } } catch { /* frame not ready */ }
    }
    // Where he is, for drives, weather and anything nearby: waits briefly only when the question needs it
    const here = await hereNow(PLACE_Q.test(q) ? 1500 : 0).catch(() => null)
    try {
      const mcur = musicRef.current
      const j = await askStream({ here, question: q, music: mcur ? { active: mcur.active(), playing: mcur.state.playing, title: mcur.current()?.title || '' } : null, persona: 'jarvis', style: JARVIS_VOICES.find(v => v.id === voiceId)?.style, history, image, now: new Date().toLocaleString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Edmonton' }) }, {
        ack: t => { if (my !== reqRef.current || !t || shown) return; lineSaid = t; setAck(t); voice.line(t) },
        delta: t => {
          if (my !== reqRef.current) return
          const c = t.replace(/\s*\n+\s*/g, ' ')
          if (!shown) { const lead = c.replace(/^\s+/, ''); shown = lead; voice.push(lead) } else { shown += c; voice.push(c) }
          setAnswer(shown)
        },
      }, ctl.signal)
      if (my !== reqRef.current) return
      const final = String(j.answer || shown).trim()
      if (!shown.trim()) voice.push(final)
      voice.end()
      setStreaming(false)
      setAnswer(final)
      setSources(Array.isArray(j.sources) ? j.sources : [])
      setHistory(h => [...h, { role: 'user' as const, content: q }, { role: 'assistant' as const, content: final }].slice(-8))
      if (j.changed?.length) { store.refreshTasks?.(); store.refreshProjects?.(); store.refreshActivity?.(); store.refreshClients?.(); loadHud() }
      runActions(j.actions || [])
      const r = await voice.done
      if (my !== reqRef.current) return
      if (firstAudio && j.metric_id) api({ mode: 'metric', id: j.metric_id, first_audio_ms: firstAudio }).catch(() => {})
      if (r === 'blocked') { pendingSay.current = final; setNote('Click anywhere once and Jarvis will read this out. (Browsers need one click before a page can play sound.)'); setChunk(c => ({ ...c, i: c.parts.length })); backToIdle(); return }
      setChunk(c => ({ ...c, i: c.parts.length }))
      backToIdle()
      // Conversation mode: keep listening for a few seconds after each answer, no "Hey Jarvis" needed
      const asked = /\?\s*["')\]]*\s*$/.test(final)
      if (prefsRef.current.followUp) window.setTimeout(() => {
        if (stateRef.current !== 'idle' || my !== reqRef.current) return
        if (wakeRef.current) wakeRef.current.arm(asked ? 9000 : 7000)
        else if ((canListen() || phoneListening()) && audioOk.current) pushToTalkRef.current?.(true, !asked)
      }, 300)
      void lineSaid
    } catch (e: any) {
      voice.end(); stopJarvis(); setStreaming(false)
      if (my !== reqRef.current || e?.name === 'AbortError') return
      setError(e.message); backToIdle()
    } finally {
      if (abortRef.current === ctl) abortRef.current = null
    }
  }, [history, say, store, loadHud, backToIdle, go, voiceId])

  /** Things Jarvis did on screen: open a site, show a client card, jump to a section. */
  const runActions = (acts: any[]) => {
    const blocked: { url: string; label: string }[] = []
    for (const a of acts) {
      if (a.kind === 'open') {
        // Works hands-free once pop-ups are allowed for this site; otherwise a one-tap button shows
        let w: Window | null = null
        try { w = window.open(a.url, '_blank'); if (w) w.opener = null } catch { w = null }
        if (!w) blocked.push({ url: a.url, label: a.label })
      } else if (a.kind === 'client') { setCard(a.data); setLists(false); setMenu(false); setSettings(false) }
      else if (a.kind === 'close') { setCard(null); setBoardTab(null) }
      else if (a.kind === 'board') { setWxOpen(false); setGameOpen(false); setBoardTab(a.which) }
      else if (a.kind === 'music') {
        const act = a.action as string, qy = String(a.query || '')
        const cmd: any = act === 'play' ? { kind: 'play', query: qy || 'feel good hits' } : act === 'save' ? { kind: 'save', playlist: qy || 'Saved' } : act === 'playlist' ? { kind: 'playlist', playlist: qy || 'Saved' } : { kind: act }
        window.setTimeout(() => runMusicQuietRef.current?.(cmd), 0)
      }
      else if (a.kind === 'section') { if (a.client_id) store.setSelectedClientId?.(a.client_id); go(a.page) }
    }
    setLinks(blocked)
  }

  /** "Play some Drake", "pause", "next song", "turn it up": handled here, fast, without the server. */
  /** Music asked for through Jarvis's answer: Jarvis already said it, so just do it. */
  const runMusicQuiet = async (c: any) => {
    const m = musicRef.current
    if (!m) return
    try {
      if (c.kind === 'pause') m.pause(); else if (c.kind === 'resume') { if (m.active()) m.resume(); else c = { kind: 'play', query: 'feel good hits' } }
      if (c.kind === 'next') m.next(); else if (c.kind === 'prev') m.prev(); else if (c.kind === 'stop') m.stop(); else if (c.kind === 'louder') m.louder(); else if (c.kind === 'quieter') m.quieter()
      else if (c.kind === 'save') { const t = m.current(); if (t) await saveTrack(t, c.playlist) }
      else if (c.kind === 'playlist') { if (!(await playList(c.playlist))) c = { kind: 'play', query: `${c.playlist} playlist` } }
      if (c.kind === 'play') {
        const j = await api({ mode: 'music_search', q: c.query })
        if (j.tracks?.length) await m.play(j.tracks, c.query)
        else if (j.error === 'no_music_key') setSettings(true)
      }
    } catch (e: any) { setError(e.message) }
  }
  const runMusicQuietRef = useRef(runMusicQuiet)
  runMusicQuietRef.current = runMusicQuiet

  const runMusic = async (cmd: MusicCommand, q: string) => {
    let c = cmd
    const m = musicRef.current
    if (!m) return
    wakeRef.current?.pause()
    setError(''); setHeard(q); setChunk({ i: -1, parts: [] })
    if (c.kind === 'save' || c.kind === 'unsave') {
      const t = m.current()
      if (!t) { backToIdle(); return }
      try {
        if (c.kind === 'save') await saveTrack(t, c.playlist); else await unsaveTrack(t.id, c.playlist)
        const where = c.playlist === 'Saved' ? 'your saved songs' : `your ${c.playlist} playlist`
        const line = c.kind === 'save' ? `Saved to ${where}.` : `Taken off ${where}.`
        setAnswer(line); await say(line)
      } catch (e: any) { setError(e.message); backToIdle() }
      return
    }
    if (c.kind === 'playlist') {
      if (await playList(c.playlist)) { const line = c.playlist === 'Saved' ? 'Playing your saved songs.' : `Playing your ${c.playlist} playlist.`; setAnswer(line); await say(line); return }
      // No saved list by that name: treat it as a search ("play my drake playlist")
      c = { kind: 'play', query: c.playlist === 'Saved' ? 'feel good hits' : `${c.playlist} playlist` }
    }
    if (c.kind !== 'play') {
      if (c.kind === 'pause') m.pause(); else if (c.kind === 'resume') m.resume(); else if (c.kind === 'next') m.next(); else if (c.kind === 'prev') m.prev(); else if (c.kind === 'stop') m.stop(); else if (c.kind === 'louder') m.louder(); else if (c.kind === 'quieter') m.quieter()
      setAnswer(''); backToIdle(); return
    }
    const my = ++reqRef.current
    setAnswer(''); setState('thinking')
    try {
      const j = await api({ mode: 'music_search', q: c.query })
      if (my !== reqRef.current) return
      if (j.error === 'no_music_key' || j.error === 'bad_music_key') {
        const msg = j.error === 'no_music_key' ? 'I need a YouTube key before I can play music in here. It takes two minutes, the steps are in settings.' : 'Google turned down the YouTube key. Check it in settings.'
        setAnswer(msg); setSettings(true); await say(msg); return
      }
      if (j.error || !j.tracks?.length) { const msg = `I couldn't find anything for ${c.query}. Try another way.`; setAnswer(msg); await say(msg); return }
      const first = j.tracks[0]
      const line = `Playing ${spokenTitle(first)}.`
      setAnswer(line)
      await m.play(j.tracks, c.query)
      await say(line)
    } catch (e: any) {
      if (my !== reqRef.current) return
      setError(e.message); backToIdle()
    }
  }

  const saveYtKey = async (clear = false) => {
    setYtMsg('')
    try {
      const j = await api({ mode: 'set_music_key', key: clear ? '' : ytInput.trim() })
      setYtInput(''); setYtMsg(j.saved ? 'Saved. Try "Hey Jarvis, play some Drake".' : 'Key removed.')
      api({ mode: 'music_status' }).then(setMstatus).catch(() => {})
    } catch (e: any) { setYtMsg(e.message) }
  }

  const saveIntegration = async (name: 'netlify' | 'meta' | 'maps', clear = false) => {
    setIntegMsg('')
    try {
      const j = await api({ mode: 'set_integration_key', name, key: clear ? '' : (name === 'netlify' ? nfInput : name === 'maps' ? mapsInput : metaInput).trim() })
      if (name === 'netlify') setNfInput(''); else if (name === 'maps') setMapsInput(''); else setMetaInput('')
      setIntegMsg(j.saved ? `${name === 'netlify' ? 'Netlify' : name === 'maps' ? 'Google Maps' : 'Meta'} connected.` : 'Removed.')
      api({ mode: 'integrations_status' }).then(setInteg).catch(() => {})
    } catch (e: any) { setIntegMsg(e.message) }
  }

  const saveYahoo = async () => {
    setIntegMsg('')
    try { await api({ mode: 'yahoo_app', id: yhId.trim(), secret: yhSecret.trim() }); setYhId(''); setYhSecret(''); setIntegMsg('Yahoo app saved. Now press Connect Yahoo Fantasy.'); api({ mode: 'integrations_status' }).then(setInteg).catch(() => {}) }
    catch (e: any) { setIntegMsg(e.message) }
  }
  const connectYahoo = async () => {
    setIntegMsg('')
    try { const j = await api({ mode: 'yahoo_auth' }); window.location.href = j.url } catch (e: any) { setIntegMsg(e.message) }
  }

  /** Share the screen once; after that, "look at my screen" sends Jarvis a frame of it. */
  const toggleScreen = async () => {
    if (screenRef.current) { screenRef.current.stream.getTracks().forEach(t => t.stop()); screenRef.current = null; setScreenOn(false); return }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 2 }, audio: false })
      const video = document.createElement('video')
      video.muted = true; video.playsInline = true; video.srcObject = stream
      await video.play().catch(() => {})
      screenRef.current = { stream, video }
      stream.getVideoTracks()[0]?.addEventListener('ended', () => { screenRef.current = null; setScreenOn(false) })
      setScreenOn(true)
      setNote('Jarvis can see the screen you shared. Ask "what\'s on my screen" or "look at this email".')
    } catch { /* he cancelled */ }
  }
  useEffect(() => () => { screenRef.current?.stream.getTracks().forEach(t => t.stop()) }, [])
  /** A photo from the phone camera: Jarvis looks at it with the next question. */
  const onPhoto = (f?: File | null) => {
    if (!f) return
    const img = new Image()
    const url = URL.createObjectURL(f)
    img.onload = () => {
      const data = shrink(img, img.naturalWidth, img.naturalHeight)
      setPic({ data: data.split(',')[1], media_type: 'image/jpeg', url: data, from: 'camera' })
      URL.revokeObjectURL(url)
      // Ask about it straight away: listen for the question
      if (phoneListening() || canListen()) pushToTalkRef.current?.(true)
    }
    img.src = url
  }

  const pushToTalkRef = useRef<((f?: boolean, strict?: boolean) => void) | null>(null)
  const askRef = useRef(ask)
  askRef.current = ask
  const startWakeWord = useCallback(() => {
    if (wakeRef.current) return
    wakeRef.current = startWake({
      onArmed: on => { if (on) { warmServer(); stopJarvis(); setHeard(''); setState('armed') } else if (stateRef.current === 'armed') setState('idle') },
      onHeard: t => setHeard(t),
      onCommand: t => {
        const words = t.replace(/[^\w\s']/g, ' ').trim().split(/\s+/).filter(Boolean)
        // A word or two of room chatter after "Jarvis" isn't a request; stay quiet
        if (words.length < 2 && !musicCommand(t, !!musicRef.current?.active()) && !isCloser(t)) { backToIdleRef.current?.(); return }
        askRef.current(t)
      },
      onError: m => { setNote(m); wakeRef.current?.stop(); wakeRef.current = null; setWakeOn(false) },
      quick: t => (musicRef.current?.active() ? quickMusic(t) : null),
      busy: () => !!musicRef.current?.state.playing,
      level: () => (Date.now() - micAt.current > 400 || musicRef.current?.state.playing ? -1 : micLevel.current),
      track: () => (micTrack.current && micTrack.current.readyState === 'live' ? micTrack.current : null),
      settled: t => !!musicCommand(t, !!musicRef.current?.active()) && t.split(/\s+/).length <= 3,
      onHint: () => {
        const m = musicRef.current
        if (!m?.active()) return
        // Sounded like "Jarvis": cut the music now, before the command starts
        m.hush(true)
        clearTimeout(hintTimer.current)
        hintTimer.current = window.setTimeout(() => { if (stateRef.current === 'idle') m.hush(false) }, 3000)
      },
    })
    setWakeOn(true)
  }, [])
  const stopWakeWord = () => { wakeRef.current?.stop(); wakeRef.current = null; setWakeOn(false) }

  // Microphone choice: reopen the mic and restart "Hey Jarvis" on the new one
  const [mics, setMics] = useState<MicDevice[]>([])
  const [speed, setSpeed] = useState<VoiceSpeed>(savedVoiceSpeed())
  const [micPick, setMicPick] = useState(savedMicId())
  const [micUsing, setMicUsing] = useState('')
  const [micLive, setMicLive] = useState(0)
  const refreshMics = useCallback(async () => { setMics(await listMics()); setMicUsing(await chosenMicId()); setMicPick(savedMicId()) }, [])
  useEffect(() => {
    const switchMic = async () => {
      refreshMics()
      if (!voiceOn.current || MOBILE) return
      const hadWake = !!wakeRef.current
      wakeRef.current?.stop(); wakeRef.current = null
      micStop.current(); micStop.current = () => {}; micTrack.current = null
      await openMicMeter()
      if (hadWake) startWakeWord()
    }
    window.addEventListener('gth-mic-changed', switchMic)
    navigator.mediaDevices?.addEventListener?.('devicechange', switchMic)
    return () => { window.removeEventListener('gth-mic-changed', switchMic); navigator.mediaDevices?.removeEventListener?.('devicechange', switchMic) }
  }, [refreshMics, startWakeWord])
  const [perf, setPerf] = useState<any | null>(null)
  useEffect(() => { if (settings) { api({ mode: 'memory_list' }).then(setMem).catch(() => setMem(null)); api({ mode: 'metrics' }).then(setPerf).catch(() => setPerf(null)) } }, [settings])
  const forgetMem = async (kind: 'rule' | 'fact' | 'lesson', key: string) => {
    setMem(m => m && ({ rules: kind === 'rule' ? m.rules.filter(r => r.rule !== key) : m.rules, facts: kind === 'fact' ? m.facts.filter(f => f.id !== key) : m.facts, lessons: kind === 'lesson' ? (m.lessons || []).filter(l => l.lesson !== key) : m.lessons }))
    await api({ mode: 'memory_delete', kind, key }).catch(() => api({ mode: 'memory_list' }).then(setMem).catch(() => {}))
  }
  useEffect(() => {
    if (!settings) return
    refreshMics()
    const t = window.setInterval(() => setMicLive(Date.now() - micAt.current < 500 ? micLevel.current : 0), 120)
    return () => clearInterval(t)
  }, [settings, refreshMics])
  const pickMic = (id: string) => { setMicPick(id); saveMicId(id) }

  /** strict: a follow-up after a plain answer, so a word or two of room noise is ignored */
  const pushToTalk = (followUp = false, strict = false) => {
    const worthIt = (t: string) => !strict || t.replace(/[^\w\s']/g, ' ').trim().split(/\s+/).filter(Boolean).length >= 2 || isCloser(t)
    if (!followUp && state === 'listening') { listenRef.current?.stop(true); return }
    const phone = phoneListening()
    if (!phone && !canListen()) { setNote('Voice input needs Chrome, Edge or Safari. Type below instead.'); return }
    stopJarvis(); reqRef.current++
    wakeRef.current?.pause()
    warmServer()
    primeAudio(); primeSpeech(); primeRecorder()
    setError(''); setHeard(''); setState('listening')
    // Phones need a moment to hand the mic over from the "Hey Jarvis" listener
    const my = reqRef.current
    const begin = () => { if (my !== reqRef.current) return; listenRef.current = phone ? recordListen({
      onUpdate: () => {},
      onLevel: v => { micLevel.current = v; micAt.current = Date.now() },
      onCaptured: () => { if (my === reqRef.current) { setHeard('…'); setState('thinking') } },
      onDone: t => { listenRef.current = null; if (my !== reqRef.current) return; if (t && worthIt(t)) ask(t); else { setHeard(''); backToIdle() } },
      onError: m => { listenRef.current = null; if (/not allowed to transcribe|ElevenLabs key|transcription credits/i.test(m)) sttOk = false; if (my !== reqRef.current) return; setHeard(''); setError(m); backToIdle() },
      transcribe: async (audio, mime) => (await api({ mode: 'transcribe', audio, mime })).text || '',
      waitMs: followUp ? 8000 : undefined,
    }) : listen({
      onUpdate: t => setHeard(t),
      onDone: t => { listenRef.current = null; if (t && worthIt(t)) ask(t); else { if (strict) setHeard(''); backToIdle() } },
      onError: m => { listenRef.current = null; setError(m); backToIdle() },
      track: () => (micTrack.current && micTrack.current.readyState === 'live' ? micTrack.current : null),
      waitMs: followUp ? 8000 : undefined,
    }) }
    if (MOBILE && wakeRef.current) window.setTimeout(begin, 350); else begin()
  }
  pushToTalkRef.current = pushToTalk

  /** Turn on the mic meter and "Hey Jarvis". Runs on its own once the mic was allowed before. */
  const activateVoice = useCallback(() => {
    if (voiceOn.current) return
    voiceOn.current = true
    setNeedsMic(false)
    warmQuickLines(QUICK_LINES)
    warmServer()
    if (!MOBILE) openMicMeter()
    if (loadPrefs().wake) startWakeWord()
  }, [startWakeWord])
  activateVoiceRef.current = activateVoice

  // Opened from a home screen shortcut: listen right away, or ask the question it stands for
  const launched = useRef(false)
  useEffect(() => {
    if (launched.current) return
    const p = new URLSearchParams(window.location.search)
    const what = p.get('jarvis')
    if (!what) return
    launched.current = true
    p.delete('jarvis')
    window.history.replaceState(null, '', `${window.location.pathname}${p.toString() ? `?${p}` : ''}${window.location.hash}`)
    const go = () => {
      primeAudio(); audioOk.current = true
      if (what === 'talk') pushToTalkRef.current?.()
      else if (what === 'today') askRef.current("What's on today?")
      else if (what === 'money') askRef.current('Who owes us money?')
    }
    window.setTimeout(go, 600)
  }, [])

  // No button to press: if the mic was allowed before, start listening for "Hey Jarvis" straight away
  useEffect(() => {
    let cancelled = false
    const q = (navigator as any).permissions?.query?.({ name: 'microphone' })
    if (!q) { setNeedsMic(true); return }
    q.then((p: any) => {
      if (cancelled) return
      if (p.state === 'granted') activateVoice(); else setNeedsMic(true)
      p.onchange = () => { if (p.state === 'granted') activateVoice() }
    }).catch(() => setNeedsMic(true))
    return () => { cancelled = true }
  }, [activateVoice])

  // Browsers only play sound after you have clicked or typed on the page once. The first
  // click or key anywhere unlocks it, and anything Jarvis wanted to say is read out then.
  useEffect(() => {
    const unlock = () => {
      primeAudio(); primeSpeech()
      audioOk.current = true
      // New computer or browser: the first click anywhere also switches the mic on, so
      // "Hey Jarvis" works from then on without hunting for a button
      if (needsMicRef.current) activateVoiceRef.current?.()
      const pending = pendingSay.current
      pendingSay.current = ''
      if (pending) { setNote(''); sayRef.current(pending) }
    }
    window.addEventListener('pointerdown', unlock, { once: true })
    window.addEventListener('keydown', unlock, { once: true })
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock) }
  }, [])

  // Keyboard: space to talk, Escape to stop or leave
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.key === 'Escape') { if (boardTab) setBoardTab(null); else if (bellOpen) setBellOpen(false); else if (wxOpen) setWxOpen(false); else if (gameOpen) setGameOpen(false); else if (watchOpen) setWatchOpen(null); else if (card) setCard(null); else if (menu) setMenu(false); else if (agentOpen) setAgentOpen(null); else if (settings) setSettings(false); else if (stateRef.current === 'idle' || stateRef.current === 'boot') close(); else halt() }
      if (e.code === 'Space' && stateRef.current !== 'boot') { e.preventDefault(); pushToTalk() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const pickVoice = (id: string) => { setVoiceId(id); saveJarvisVoice(id); resetVoiceProblems(); setNote('') }
  const sample = (id: string) => { pickVoice(id); speakJarvis(JARVIS_VOICES.find(v => v.id === id)?.style === 'yard' ? 'Wah gwan, boss! Healthy Bedroom signed for $24,150, and Jasper still owes $2,598.75 at launch. Everyting criss.' : 'Good afternoon, sir. Healthy Bedroom signed for $24,150, and Jasper still owes $2,598.75 at launch. Monthly recurring sits at $1,247.50.', { voiceId: id, onProblem: p => setNote(PROBLEM[p as Exclude<VoiceProblem, ''>] || '') }) }
  const saveKey = async (clear = false) => {
    setKeyMsg('')
    try {
      const j = await api({ mode: 'set_key', key: clear ? '' : keyInput.trim() })
      setKeyInput(''); resetVoiceProblems(); setNote('')
      setKeyMsg(j.saved ? 'Saved. Jarvis will use your ElevenLabs voice.' : 'Key removed.')
      api({ mode: 'voice_status' }).then(setVstatus).catch(() => {})
    } catch (e: any) { setKeyMsg(e.message) }
  }
  // Interrupt by talking: if Omar starts speaking while Jarvis talks, Jarvis stops and listens.
  // The first moment of each answer measures how much of Jarvis's own voice the mic picks up,
  // so speakers without a headset don't set it off.
  useEffect(() => {
    if (state !== 'speaking' || MOBILE || prefs.bargeIn === false || !voiceOn.current) return
    const began = Date.now()
    let bleed = 0, hot = 0
    const t = window.setInterval(() => {
      if (Date.now() - micAt.current > 300) return
      const mic = micLevel.current, out = voiceLevel()
      if (Date.now() - began < 700) { if (out > 0.05) bleed = Math.max(bleed, Math.min(2, mic / out)); return }
      const need = Math.max(0.32, out * bleed * 1.5 + 0.12)
      hot = mic > need ? hot + 1 : 0
      if (hot >= 6) { clearInterval(t); halt(); pushToTalkRef.current?.(true) }
    }, 50)
    return () => clearInterval(t)
  }, [state, prefs.bargeIn, halt])

  const setPref = (k: 'wake' | 'followUp' | 'bargeIn' | 'economy' | 'speakAlerts2' | 'briefings', v: boolean) => {
    const p = { ...prefs, [k]: v }; setPrefs(p); savePrefs(p)
    if (k === 'wake') { if (v && voiceOn.current) startWakeWord(); if (!v) stopWakeWord() }
  }

  const talkingAbout = useMemo(() => {
    const t = `${heard} ${answer}`.toLowerCase()
    const esc = (x: string) => x.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return (hud?.team || []).filter(a => [a.name, NICK[a.id as AgentKey], a.id].filter(Boolean).some(n => new RegExp(`(^|[^a-z])${esc(n as string)}([^a-z]|$)`).test(t))).map(a => a.id)
  }, [heard, answer, hud])
  // The live line: whoever is on a real job right now, taking turns; when nobody is, each teammate's latest move
  const minuteKey = Math.floor(clock.getTime() / 60000)
  const jobsOf = useMemo(() => {
    const m: Partial<Record<AgentKey, { state: 'working' | 'done'; client: string; text: string; mins: number }[]>> = {}
    for (const j of jobs) (m[j.agent] ||= []).push({ state: j.state, client: j.client, text: priv ? hideMoney(j.text) : j.text, mins: Math.max(0, Math.floor((Date.now() - Date.parse(j.since)) / 60000)) })
    return m
  }, [jobs, priv, minuteKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const crew = useMemo(() => (hud?.team || []).map(a => {
    const list = jobsOf[a.id] || [], top = list[0], job: Job | null = top ? { ...top, more: list.filter(j => j.state === top.state).length - 1 } : null
    return { id: a.id, name: NICK[a.id as AgentKey] || a.name, role: a.role, count: a.count, headline: priv ? hideMoney(a.headline) : a.headline, score: a.growth?.score != null ? Math.round(a.growth.score) : null, job }
  }), [hud?.team, jobsOf, priv])
  const onJob = crew.filter(a => a.job?.state === 'working'), crewWith = onJob.length ? onJob : crew.filter(a => a.headline)
  const crewNow = crewWith.length ? crewWith[tick % crewWith.length] : null
  const liveId = crewNow?.id, liveText = crewNow ? (onJob.length ? jobLine(crewNow.job!) : crewNow.headline) : '', liveNow = onJob.length > 0
  const officeLive = useMemo(() => (liveId ? { id: liveId, text: liveText, now: liveNow } : null), [liveId, liveText, liveNow])
  // stable handlers and a minute clock, so the office isn't redrawn every second along with the header clock
  const officeNow = useMemo(() => clock, [minuteKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const officeAct = useRef({ core: () => {}, mode: (_: '2d' | '3d') => {} })
  officeAct.current = { core: () => { primeAudio(); if (needsMic) activateVoice(); else pushToTalk() }, mode: pickOfficeMode }
  const openMate = useCallback((id: AgentKey) => setAgentOpen(id), [])
  const officeCore = useCallback(() => officeAct.current.core(), [])
  const officeSwitch = useCallback((m: '2d' | '3d') => officeAct.current.mode(m), [])
  const officeSlow = useCallback(() => officeAct.current.mode('2d'), [])
  const statusLabel = state === 'boot' ? 'Standing by' : state === 'armed' ? 'Listening, go ahead' : state === 'listening' ? 'Listening' : state === 'thinking' ? (ack ? ack.replace(/\.$/, '') : 'Checking the Command Center') : state === 'speaking' ? 'Speaking' : needsMic ? 'Click anywhere to turn on voice' : wakeOn ? 'Say "Hey Jarvis"' : 'Tap the mic or press space'
  // While the answer is still arriving, show it as it comes; once it's all in, follow along with the voice
  const parts: { t: string; i: number }[] = streaming || !chunk.parts.length ? (answer ? [{ t: answer, i: -2 }] : []) : chunk.parts.map((t, i) => ({ t, i })).filter(x => x.t !== ack)
  const maxMonth = useMemo(() => Math.max(1, ...(hud?.monthly || []).map(m => m.collected)), [hud])
  const usedPct = vstatus?.limit ? Math.min(100, Math.round(((vstatus.used || 0) / vstatus.limit) * 100)) : null
  const voiceName = JARVIS_VOICES.find(v => v.id === voiceId)?.name || 'Yard'
  const date = clock.toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'America/Edmonton' })
  const time = clock.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: 'America/Edmonton' }).replace('a.m.', 'AM').replace('p.m.', 'PM')

  const screen = (
    <div className={`jv is-${state}${(answer || heard) && state !== 'boot' ? ' has-dialog' : ''}${agentOpen ? ' has-sheet' : ''}${view === 'office' ? ' is-office' : ''}${IS_TOUCH_DEVICE ? ' is-touch' : ''}`} role="dialog" aria-modal="true" aria-label="Jarvis">
      <div className="jv-wall" aria-hidden="true" />
      <div className="jv-grid" aria-hidden="true" />
      <header className="jv-top">
        <div className="jv-brand">
          <img src="/icons/gth-white-192.png" alt="" className="jv-logo" />
          <span className="jv-brand-t"><span className="jv-mark">Jarvis</span><span className="jv-sub">Grow The Hype · Command Center</span></span>
        </div>
        <div className="jv-clock"><span>{time}</span><em>{date}</em></div>
        <div className="jv-topr">
          <div className="jv-viewtog" role="tablist" aria-label="Screen">
            <button role="tab" aria-selected={view === 'office'} className={view === 'office' ? 'is-on' : ''} onClick={() => pickView('office')}>Office</button>
            <button role="tab" aria-selected={view === 'command'} className={view === 'command' ? 'is-on' : ''} onClick={() => pickView('command')}>Command</button>
          </div>
          {hud?.weather && <WeatherChip w={hud.weather} open={wxOpen} onToggle={() => { setGameOpen(false); setWxOpen(v => !v) }} />}
          {sports && <GameStrip o={sports} onOpen={() => { setWxOpen(false); setGameOpen(v => !v) }} />}
          <GameDayChips nfl={nfl} ufc={ufc} onOpen={tab => { setWxOpen(false); setGameOpen(false); setBoardTab(b => b === tab ? null : tab) }} />
          <span className={`jv-chip ${vstatus?.configured && vstatus.ok !== false ? 'is-ok' : ''}`}><i />Voice · {vstatus?.configured && vstatus.ok !== false ? voiceName : 'Device'}</span>
          <span className={`jv-chip ${wakeOn ? 'is-ok' : ''}`}><i />Wake word · {wakeOn ? 'On' : 'Off'}</span>
          <button className="jv-icon" onClick={() => playBriefing()} aria-label="Play my briefing" title="Briefing"><Sunrise size={16} /></button>
          <button className={`jv-icon jv-bell ${alerts.some(a => !a.seen_at) ? 'has-new' : ''}`} onClick={() => { setBellOpen(o => !o); setMenu(false); setSettings(false) }} aria-label="Alerts" aria-expanded={bellOpen}><Bell size={16} />{alerts.length > 0 && <i>{Math.min(alerts.length, 9)}</i>}</button>
          <button className="jv-icon" onClick={() => { setMenu(m => !m); setSettings(false) }} aria-label="Open a section" aria-expanded={menu}><LayoutGrid size={16} /></button>
          <button className="jv-icon" onClick={() => { setSettings(s => !s); setMenu(false) }} aria-label="Jarvis settings"><Settings2 size={16} /></button>
        </div>
      </header>

      <section className={`jv-kpis ${priv ? 'is-private' : ''}`} aria-label="Key numbers">
        <Kpi label={hud?.unpaid.overdue ? `Awaiting payment · ${hud.unpaid.overdue} late` : 'Awaiting payment'} value={hud?.unpaid.total} money tone={hud?.unpaid.overdue ? 'warn' : ''} onClick={() => go('invoices')} />
        <Kpi label="Still to collect" value={hud ? (hud.contracts?.totals.still_to_bill || 0) + hud.unpaid.total + hud.drafts.total : undefined} money tone="hot" onClick={() => go('invoices')} />
        <Kpi label="Emails to approve" value={hud?.emails_to_approve} tone={hud?.emails_to_approve ? 'hot' : ''} onClick={() => go('outreach')} />
        <Kpi label={hud?.drafts.count && !priv ? `Invoice drafts · ${money(hud.drafts.total)}` : 'Invoice drafts'} value={hud?.drafts.count} onClick={() => go('invoices')} />
        <div className="jv-vault" role="group" aria-label="Private numbers">
          <button className="jv-vault-key" onClick={() => (priv ? showMoney() : hideNow())} aria-pressed={!priv} aria-label={priv ? 'Show private numbers' : 'Hide private numbers'} title={priv ? 'Show for 3 minutes' : 'Hide now'}>
            {priv ? <Lock size={14} /> : <LockOpen size={14} />}<span>{priv ? 'Private' : 'Hide'}</span>
          </button>
          <Kpi label="Monthly recurring" value={hud?.mrr} money hidden={priv} onClick={() => (priv ? showMoney() : go('financials'))} />
          <Kpi label="Annual recurring" value={hud?.annual_recurring} money hidden={priv} onClick={() => (priv ? showMoney() : go('hosting'))} />
          <Kpi label="Collected this year" value={hud?.collected_this_year} money hidden={priv} onClick={() => (priv ? showMoney() : go('financials'))} />
        </div>
      </section>

      {view === 'command' && <nav className="jv-crew" aria-label="Your AI team">
        <div className="jv-crew-row">
          {(hud?.team || []).map(a => {
            const score = a.growth?.score != null ? Math.max(0, Math.min(100, Math.round(a.growth.score))) : null
            const on = talkingAbout.includes(a.id)
            return (
              <button key={a.id} className={`jv-mate ${on ? 'is-on' : ''} ${agentOpen === a.id ? 'is-open' : ''} ${a.id === 'iris' ? 'is-iris' : ''} ${crewNow?.id === a.id ? 'is-live' : ''}`} style={{ ['--ag' as any]: LOOKS[a.id].accent }} onClick={() => setAgentOpen(o => (o === a.id ? null : a.id))} aria-label={`${a.name}, ${a.role}${score != null ? `, score ${score}` : ''}, ${a.count} this week`}>
                <span className="jv-mate-av">
                  <svg className="jv-mate-ring" viewBox="0 0 52 52" aria-hidden="true">
                    <circle cx="26" cy="26" r="24" className="is-track" />
                    {score != null && <circle cx="26" cy="26" r="24" className="is-score" pathLength={100} strokeDasharray={`${score} 100`} />}
                  </svg>
                  <AgentAvatar agent={a.id} size={40} speaking={on && state === 'speaking'} />
                  {a.count > 0 && <i className="jv-mate-n">{a.count}</i>}
                </span>
                <span className="jv-mate-t"><b>{NICK[a.id as AgentKey] || a.name}{score != null && <s>{score}</s>}</b><em>{SHORT_ROLE[a.id] || a.role}</em></span>
              </button>
            )
          })}
          {!hud && <div className="jv-skel is-row"><i /><i /><i /></div>}
        </div>
        {crewNow && (
          <button className="jv-crew-live" style={{ ['--ag' as any]: LOOKS[crewNow.id].accent }} onClick={() => setAgentOpen(crewNow.id)} aria-live="off">
            <i aria-hidden="true" /><b>{NICK[crewNow.id as AgentKey] || crewNow.name}</b><span key={crewNow.id}>{liveText}</span>
          </button>
        )}
      </nav>}

      <main className={`jv-main${view === 'office' ? ' is-office' : ''}`}>
        <aside className="jv-col">
          <Panel label="Today" to={() => go('calendar')} meta={hud ? `${hud.events.filter(e => !isRoutine(e.title)).length} on calendar` : ''}>
            {(() => { if (!hud) return null; const pets = hud.events.filter(e => isRoutine(e.title)); const nx = pets.find(e => e.start && new Date(e.start).getTime() > clock.getTime() - 10 * 60000); return nx ? <p className="jv-pets"><b>{timeOf(nx.start, nx.when)}</b><span>{nx.title}<em>{countdown(nx.start!, clock)}</em></span></p> : null })()}
            {!hud ? <Skel /> : hud.events.filter(e => !isRoutine(e.title)).length ? (
              <ul className="jv-list">{hud.events.filter(e => !isRoutine(e.title)).slice(0, 5).map((e, i, evs) => {
                const nextIdx = evs.findIndex(x => x.start && new Date(x.start).getTime() > clock.getTime() - 30 * 60000)
                return <li key={i} className={i === nextIdx ? 'is-next' : e.start && new Date(e.start).getTime() < clock.getTime() - 30 * 60000 ? 'is-past' : ''}><b>{timeOf(e.start, e.when)}</b><span>{e.title}{i === nextIdx && e.start && <em className="jv-count">{countdown(e.start, clock)}</em>}</span></li>
              })}</ul>
            ) : <p className="jv-quiet">No meetings today.</p>}
          </Panel>
          <Panel label="Needs you" to={() => go('tasks')} meta={hud ? `${hud.needs_you_count} due today` : ''}>
            {(() => {
              const fus = [...(hud?.follow_ups?.clients || []), ...(hud?.follow_ups?.leads || [])]
              if (!fus.length) return null
              const ready = fus.filter(f => !f.held)
              return (
                <div className="jv-fu">
                  <div className="jv-fu-head"><b><AgentAvatar agent="leo" size={18} />Ready for your OK</b><em>{ready.length} follow-up{ready.length === 1 ? '' : 's'}</em>
                    {ready.length > 1 && <button disabled={fuBusy} onClick={() => decideFu('all', 'send')}><Send size={11} /> Approve all</button>}</div>
                  <ul>{fus.slice(0, 4).map(f => (
                    <li key={f.id} className={f.held ? 'is-held' : ''}>
                      <button className="jv-fu-row" onClick={() => setFuOpen(o => o === f.id ? null : f.id)} aria-expanded={fuOpen === f.id}>
                        <span>{f.client || f.lead}<em>{f.kind === 'lead' ? 'Lead email' : f.about}</em></span>
                        {f.held ? <i className="jv-fu-tag">Held by Notorious Q.C.</i> : null}
                      </button>
                      {fuOpen === f.id && <div className="jv-fu-body"><p className="jv-fu-subj">{f.subject}</p><p>{f.body}</p>{f.held && f.iris?.length ? <p className="jv-fu-iris">Notorious Q.C.: {f.iris.join(' ')}</p> : null}
                        <div className="jv-fu-acts">{!f.held && <button disabled={fuBusy} className="is-main" onClick={() => decideFu([f.id], 'send')}>{f.kind === 'lead' ? 'Approve to Gmail Drafts' : 'Send now'}</button>}<button disabled={fuBusy} onClick={() => decideFu([f.id], 'skip')}>Skip</button></div></div>}
                    </li>
                  ))}</ul>
                </div>
              )
            })()}
            {!hud ? <Skel /> : hud.needs_you.length || hud.finance_alerts?.length ? <>
              {!!hud.finance_alerts?.length && <ul className="jv-list is-tasks is-money">{hud.finance_alerts.slice(0, 2).map((t, i) => <li key={'m' + i} onClick={() => go('invoices')}><b><AgentAvatar agent="amara" size={18} />Money</b><span>{t.text}{t.client && <em>{t.client}</em>}</span></li>)}</ul>}
              <ul className="jv-list is-tasks">{hud.needs_you.slice(0, hud.finance_alerts?.length ? 2 : 3).map((t, i) => <li key={i} className={t.overdue ? 'is-late' : ''}><b>{t.overdue ? 'Late' : 'Today'}</b><span>{t.text}{t.client && <em>{t.client}</em>}</span></li>)}</ul>
              {(() => { const shown = Math.min(hud.needs_you.length, hud.finance_alerts?.length ? 2 : 3) + Math.min(2, hud.finance_alerts?.length || 0); const all = hud.needs_you_count + (hud.finance_alerts?.length || 0); return all > shown ? <p className="jv-more">+{all - shown} more</p> : null })()}
            </> : <p className="jv-quiet">You're clear for today.</p>}
          </Panel>
          <Panel label="Waiting on" to={() => go('tasks')} meta={hud ? `${hud.waiting_count} open` : ''}>
            {!hud ? <Skel /> : hud.waiting.length ? (
              <ul className="jv-list is-tasks">{hud.waiting.slice(0, 3).map((t, i) => <li key={i}><b>{t.due ? shortDate(t.due) : 'Open'}</b><span>{t.text.replace(/^Waiting on /i, '')}{t.client && <em>{t.client}</em>}</span></li>)}</ul>
            ) : <p className="jv-quiet">Nobody owes you anything.</p>}
          </Panel>
        </aside>

        <section className="jv-centre">
          {view === 'office' ? (
            <div className="jv-office">
              {officeMode === '3d' ? (
                <Office3D
                  team={crew}
                  now={officeNow}
                  live={officeLive}
                  status={needsMic ? 'Tap me to turn on voice' : statusLabel}
                  talking={talkingAbout}
                  snowing={/snow/i.test(String(hud?.weather?.now?.sky || ''))}
                  paused={!!agentOpen || view !== 'office'}
                  onOpen={openMate}
                  onCore={officeCore}
                  onMode={officeSwitch}
                  onSlow={officeSlow}
                />
              ) : <Office
                team={crew}
                now={officeNow}
                live={officeLive}
                status={statusLabel}
                needsVoice={needsMic}
                talking={talkingAbout}
                onOpen={openMate}
                onCore={officeCore}
                onMode={officeSwitch}
              />}
            </div>
          ) : <>
          <div className="jv-reactor-wrap">
            <Reactor state={state} level={level} />
            {!needsMic && <img className="jv-core-logo" src="/icons/gth-white-512.png" alt="" aria-hidden="true" />}
            {needsMic && (
              <button className="jv-power" onClick={() => { primeAudio(); activateVoice() }}>
                <span>Turn on voice</span>
                <em>One time only</em>
              </button>
            )}
          </div>
          <p className="jv-status" aria-live="polite"><Radio size={12} /> {statusLabel}</p>
          <div className="jv-reminder" aria-hidden="true"><em>Daily Reminder</em><b>Good things</b><em>are coming.</em></div>
          </>}
          <div className="jv-dialog">
            {pic && <div className="jv-pic"><img src={pic.url} alt="Photo for Jarvis" /><span>Ask about this photo</span><button className="jv-icon" aria-label="Remove photo" onClick={() => setPic(null)}><X size={13} /></button></div>}
            {heard && <p className="jv-heard">“{heard.replace(/^["“”']+|["“”']+$/g, '')}”</p>}
            {state === 'thinking' && !answer && <div className="jv-scan"><i /></div>}
            {parts.length > 0 && (
              <p className={`jv-answer${streaming ? ' is-live' : ''}`}>{parts.map(p => <span key={p.i} className={state === 'speaking' && p.i >= 0 ? (p.i === chunk.i ? 'is-now' : p.i > chunk.i ? 'is-next' : '') : ''}>{p.t} </span>)}</p>
            )}
            {sources.length > 0 && !streaming && (
              <div className="jv-sources" aria-label="Where this came from">
                {sources.map((x, i) => x.url
                  ? <a key={i} href={x.url} target="_blank" rel="noreferrer">{x.label} <ArrowUpRight size={11} /></a>
                  : <button key={i} onClick={() => { if (x.client_id) store.setSelectedClientId?.(x.client_id); if (x.page) go(x.page) }}>{x.label} <ArrowUpRight size={11} /></button>)}
              </div>
            )}
            {error && <p className="jv-err">{error}</p>}
            {note && !error && <p className="jv-note">{note}</p>}
            {links.length > 0 && (
              <div className="jv-links">
                {links.map(l => <a key={l.url} href={l.url} target="_blank" rel="noreferrer" onClick={() => setLinks(ls => ls.filter(x => x.url !== l.url))}>Open {l.label} <ArrowUpRight size={13} /></a>)}
                <em>To open these hands-free next time, allow pop-ups for this site (the icon at the right of the address bar).</em>
              </div>
            )}
          </div>
          {!music?.tracks.length && playlists.length > 0 && <button className="jv-music-open" onClick={() => setLists(l => !l)}><ListMusic size={13} /> Your playlists</button>}
          {lists && (
            <div className="jv-lists" role="dialog" aria-label="Your playlists">
              <div className="jv-set-head"><span>Playlists</span><button className="jv-icon" onClick={() => setLists(false)} aria-label="Close playlists"><X size={15} /></button></div>
              {music?.tracks.length ? (() => { const t = music.tracks[music.index]; const names = Array.from(new Set(['Saved', ...playlists.map(p => p[0])])); return (
                <div className="jv-lists-add"><em>Add "{t.title.slice(0, 40)}" to</em>
                  <div>{names.map(n => { const has = saved.some(x => x.id === t.id && x.playlist === n); return <button key={n} className={has ? 'is-on' : ''} onClick={() => (has ? unsaveTrack(t.id, n) : saveTrack(t, n)).catch(e => setError(e.message))}>{has ? <Check size={11} /> : null}{n}</button> })}
                    <form onSubmit={e => { e.preventDefault(); const f = e.currentTarget; const v = (f.elements.namedItem('pl') as HTMLInputElement).value.trim(); if (v) { saveTrack(t, v.slice(0, 40)).catch(er => setError(er.message)); f.reset() } }}><input name="pl" placeholder="New playlist" aria-label="New playlist name" /></form>
                  </div>
                </div>) })() : null}
              {playlists.length ? playlists.map(([name, tracks]) => (
                <details key={name} className="jv-list-pl">
                  <summary><span><b>{name}</b><em>{tracks.length} {tracks.length === 1 ? 'song' : 'songs'}</em></span><button onClick={e => { e.preventDefault(); playList(name) }} aria-label={`Play ${name}`}><Play size={13} /></button></summary>
                  <ul>{tracks.map(tr => <li key={tr.id}><button className="jv-pl-song" onClick={() => musicRef.current?.play([tr, ...tracks.filter(x => x.id !== tr.id)], name)}>{tr.title}</button><button onClick={() => unsaveTrack(tr.id, name)} aria-label="Remove from playlist"><Trash2 size={12} /></button></li>)}</ul>
                </details>
              )) : <p className="jv-hint">Nothing saved yet. Tap the heart while a song plays, or say "Jarvis, add this to my gym playlist".</p>}
              <p className="jv-hint">Say "play my saved songs" or "play my gym playlist".</p>
            </div>
          )}
          <div className={`jv-music ${music?.tracks.length ? 'is-on' : ''}`} aria-hidden={!music?.tracks.length}>
            <div className="jv-music-vid" ref={el => { musicHost.current = el; if (el && musicRef.current) musicRef.current.mount(el) }} />
            {music && music.tracks.length > 0 && (() => {
              const t = music.tracks[music.index]
              return <>
                <span className="jv-music-t"><em><Music2 size={11} /> {music.playing ? 'Now playing' : 'Paused'}</em><b>{t.title}</b><i>{t.channel.replace(/VEVO$|\s*-\s*Topic$/i, '')}</i></span>
                <span className="jv-music-c">
                  {(() => { const on = saved.some(x => x.id === t.id && x.playlist === 'Saved'); return <button className={on ? 'is-fav' : ''} onClick={() => (on ? unsaveTrack(t.id, 'Saved') : saveTrack(t, 'Saved')).catch(e => setError(e.message))} aria-label={on ? 'Remove from saved songs' : 'Save this song'} title={on ? 'Saved' : 'Save this song'}><Heart size={14} fill={on ? 'currentColor' : 'none'} /></button> })()}
                  <button onClick={() => musicRef.current?.prev()} aria-label="Previous song"><SkipBack size={14} /></button>
                  <button className="is-main" onClick={() => musicRef.current?.toggle()} aria-label={music.playing ? 'Pause' : 'Play'}>{music.playing ? <Pause size={15} /> : <Play size={15} />}</button>
                  <button onClick={() => musicRef.current?.next()} aria-label="Next song"><SkipForward size={14} /></button>
                  <button onClick={() => musicRef.current?.stop()} aria-label="Stop music"><X size={14} /></button>
                </span>
                <button className={`jv-music-lists ${lists ? 'is-on' : ''}`} onClick={() => setLists(l => !l)} aria-label="Playlists" aria-expanded={lists}><ListMusic size={15} /></button>
                <input className="jv-music-vol" type="range" min={5} max={100} value={music.volume} onChange={e => musicRef.current?.setVolume(Number(e.target.value))} aria-label="Music volume" />
              </>
            })()}
          </div>
        </section>

        <aside className="jv-col">
          {priv ? (
            <section className="jv-panel jv-vault-card">
              <span className="jv-vault-ico"><Lock size={18} /></span>
              <h3>Finances are private</h3>
              <p>This month, revenue, balances and recurring stay hidden while people can see your screen.</p>
              <button onClick={showMoney}><EyeOff size={13} /> Show for 3 minutes</button>
            </section>
          ) : <>
          <Panel label="This month" to={() => go('financials')} meta={hud?.goal ? `${hud.goal.days_left} days left` : ''}>
            {!hud ? <Skel /> : hud.goal?.goal.monthly_revenue ? (() => {
              const g = hud.goal!, target = g.goal.monthly_revenue!
              const pc = (n: number) => `${Math.min(100, Math.max(0, (n / target) * 100))}%`
              return <div className="jv-goal">
                <div className="jv-goal-top"><b>{money(g.booked)}</b><span>of {money(target)}</span><em className={g.on_pace_for >= target ? 'is-ok' : ''}>{g.on_pace_for >= target ? 'On pace' : `Pace ${money(g.on_pace_for)}`}</em></div>
                <div className="jv-goal-bar" aria-hidden="true"><i className="is-paid" style={{ width: pc(g.collected) }} /><i className="is-booked" style={{ left: pc(g.collected), width: `calc(${pc(g.booked)} - ${pc(g.collected)})` }} /></div>
                <p className="jv-goal-legend"><span><i className="is-paid" />Collected {money(g.collected)}</span><span><i className="is-booked" />Sent, unpaid {money(Math.max(0, g.booked - g.collected))}</span></p>
                {g.gap ? <p className="jv-goal-gap"><Target size={12} /> {money(g.gap)} to go.{g.pipeline.drafts_ready_to_send ? ` ${money(g.pipeline.drafts_ready_to_send)} is drafted and ready to send.` : ''}{g.pipeline.contract_balances_still_to_bill ? ` ${money(g.pipeline.contract_balances_still_to_bill)} still to bill on contracts.` : ''}</p> : <p className="jv-goal-gap is-ok"><Target size={12} /> Goal reached. Nice work.</p>}
              </div>
            })() : (
              <form className="jv-goal-set" onSubmit={e => { e.preventDefault(); saveGoal() }}>
                <p>Set a monthly revenue goal and Jarvis tracks your pace, the gap and how to close it.</p>
                <div><input value={goalInput} onChange={e => setGoalInput(e.target.value)} inputMode="numeric" placeholder="e.g. 15000" aria-label="Monthly revenue goal" /><button type="submit" disabled={!goalInput.trim()}>Set goal</button></div>
              </form>
            )}
          </Panel>
          </>}
          <Panel label="Client watch" to={() => go('clients')} meta={hud?.client_watch ? (hud.client_watch.needs_you ? `${hud.client_watch.needs_you} to check` : 'All good') : ''}>
            {!hud ? <Skel /> : <>
              <WatchList w={hud.client_watch} onOpen={r => { setCard(null); setWatchOpen(r) }} />
              {hud.health && hud.health.upsell_ready.length > 0 && <p className="jv-upsell"><b>Ready for more:</b> {hud.health.upsell_ready.map(u => u.client).join(', ')}</p>}
            </>}
          </Panel>
          {!priv && <>
          <Panel label="Revenue" to={() => go('financials')} meta={hud?.revenue_months?.length ? `Last ${hud.revenue_months.length} months` : ''}>
            {!hud ? <Skel /> : (() => {
              const ms = hud.revenue_months || []
              if (!ms.length) return <p className="jv-quiet">No invoices yet.</p>
              const sel = ms.find(m => m.month === revMonth) || ms[ms.length - 1]
              const maxM = Math.max(1, ...ms.map(m => m.total))
              return <>
                <div className="jv-rev-tabs" role="tablist">
                  {ms.map(m => (
                    <button key={m.month} role="tab" aria-selected={m.month === sel.month} className={m.month === sel.month ? 'is-on' : ''} onClick={() => setRevMonth(m.month)}>
                      <i style={{ height: `${Math.max(6, (m.total / maxM) * 100)}%` }} />
                      <span>{new Date(m.month + '-15').toLocaleDateString('en-CA', { month: 'short' })}</span>
                      <b>{kMoney(m.total)}</b>
                    </button>
                  ))}
                </div>
                <div className="jv-rev-split" aria-label={`${money(sel.paid)} paid, ${money(sel.owing)} owing`}>
                  <i style={{ width: `${sel.total ? (sel.paid / sel.total) * 100 : 0}%` }} />
                </div>
                <div className="jv-rev-legend"><span><em className="is-paid" />Paid {money(sel.paid)}</span>{sel.owing > 0 && <span><em />Owing {money(sel.owing)}</span>}<span className="jv-rev-kind">Recurring {money(sel.recurring)} · Projects {money(sel.projects)}</span></div>
                <ul className="jv-mrr jv-rev-list">{sel.by_client.slice(0, 4).map(c => (
                  <li key={c.client}><span>{c.client}<em>{c.kind === 'project' ? 'Project' : c.kind === 'hosting' ? 'Hosting' : c.kind === 'retainer' ? 'Retainer' : c.kind.replace(/\b\w/g, x => x.toUpperCase())} · {c.invoices.join(', ')}</em></span><b>{money(c.total)}</b></li>
                ))}{!sel.by_client.length && <li><span>Nothing invoiced in {sel.label} yet.</span></li>}</ul>
                {sel.by_client.length > 4 && <p className="jv-more is-flush">+{sel.by_client.length - 4} more clients</p>}
                {sel.drafts_not_sent.length > 0 && (
                  <div className="jv-rev-pending">
                    <span>Not counted yet: drafted, not sent</span>
                    {sel.drafts_not_sent.slice(0, 3).map(d => <p key={d.num}><b>{d.num}</b>{d.client || ''}<em>{money(d.amount)}</em></p>)}
                  </div>
                )}
                <div className="jv-row"><span>Collected since {hud.first_month ? new Date(hud.first_month + '-15').toLocaleDateString('en-CA', { month: 'short', year: 'numeric' }) : 'the start'}</span><b>{money(hud.collected_since_start)}</b></div>
              </>
            })()}
          </Panel>
          <Panel label="Balances" to={() => go('projects')} meta={hud?.contracts ? `${money(hud.contracts.totals.still_to_bill)} still to bill` : ''}>
            {!hud ? <Skel /> : !hud.contracts?.projects.length ? <p className="jv-quiet">Tell Jarvis a project's price and deposit and it will track the balance.</p> : (
              <ul className="jv-con">{hud.contracts.projects.slice(0, 4).map(c => (
                <li key={c.client + c.project}>
                  <div className="jv-con-top"><span>{c.client}<em>{c.project}</em></span><b>{cents(c.contract_total)}</b></div>
                  <div className="jv-con-bar"><i style={{ width: `${Math.min(100, c.pct_paid)}%` }} />{c.drafted > 0 && <s style={{ left: `${Math.min(100, c.pct_paid)}%`, width: `${Math.min(100 - c.pct_paid, (c.drafted / c.contract_total) * 100)}%` }} />}</div>
                  <p>Paid {cents(c.paid)}{c.drafted > 0 ? ` · ${cents(c.drafted)} drafted` : ''}{c.owing > 0 ? ` · ${cents(c.owing)} owing` : ''}{c.still_to_bill > 0 ? <> · <strong>{cents(c.still_to_bill)} left{c.balance_due_when ? ` ${c.balance_due_when}` : ''}</strong></> : ' · fully billed'}</p>
                </li>
              ))}</ul>
            )}
          </Panel>
          <Panel label="Recurring" to={() => go('hosting')} meta={hud ? `${hud.paying_monthly} monthly · ${hud.yearly_hosting_count} yearly` : ''}>
            {!hud ? <Skel /> : <>
              <ul className="jv-mrr">{hud.mrr_by_client.slice(0, 4).map(r => (
                <li key={r.client + r.what}><span>{r.client}<em>{r.what}</em></span><b>{money(r.monthly)}</b><i style={{ width: `${Math.max(4, (r.monthly / Math.max(1, hud.mrr)) * 100)}%` }} /></li>
              ))}</ul>
              <div className="jv-row"><span>Yearly hosting · {hud.yearly_hosting_count} {hud.yearly_hosting_count === 1 ? 'client' : 'clients'}</span><b>{money(hud.yearly_hosting_total)} / yr</b></div>
              {hud.next_renewal?.renews && <div className="jv-row"><span>Next renewal · {hud.next_renewal.client}</span><b>{shortDate(hud.next_renewal.renews)}</b></div>}
            </>}
          </Panel>
          </>}
        </aside>
      </main>

      <footer className="jv-dock">
        <div className="jv-suggest">{SUGGESTIONS.map(s => <button key={s} disabled={state === 'boot'} onClick={() => ask(s)}>{s}</button>)}</div>
        <div className="jv-controls">
          {(state === 'speaking' || state === 'thinking') && <button className="jv-stop" onClick={halt}><Square size={12} /> Stop</button>}
          {IS_PHONE
            ? <button className={`jv-eye ${pic ? 'is-on' : ''}`} onClick={() => camInput.current?.click()} aria-label="Show Jarvis something with the camera"><Camera size={17} /></button>
            : typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia && <button className={`jv-eye ${screenOn ? 'is-on' : ''}`} onClick={toggleScreen} aria-label={screenOn ? 'Stop sharing your screen with Jarvis' : 'Let Jarvis see your screen'} title={screenOn ? 'Jarvis can see your screen. Click to stop.' : 'Let Jarvis see your screen'}><Monitor size={17} /></button>}
          <input ref={camInput} type="file" accept="image/*" capture="environment" hidden onChange={e => { onPhoto(e.target.files?.[0]); e.target.value = '' }} />
          <button className={`jv-mic ${state === 'listening' || state === 'armed' ? 'is-on' : ''}`} onClick={() => pushToTalk()} disabled={state === 'boot'} aria-label={state === 'listening' ? 'Done talking' : 'Talk to Jarvis'}><Mic size={20} /></button>
          <form className="jv-type" onSubmit={e => { e.preventDefault(); const q = typed; setTyped(''); primeAudio(); ask(q) }}>
            <input value={typed} onChange={e => setTyped(e.target.value)} placeholder="Or type to Jarvis" aria-label="Type to Jarvis" disabled={state === 'boot'} />
            <button type="submit" disabled={!typed.trim()} aria-label="Send"><ArrowUp size={15} /></button>
          </form>
        </div>
        {hud && hud.activity.length > 0 && (
          <p className="jv-ticker" aria-live="off"><b>Live</b><span key={tick}>{priv ? hideMoney(hud.activity[tick % hud.activity.length].text) : hud.activity[tick % hud.activity.length].text}</span><em>{ago(hud.activity[tick % hud.activity.length].at, clock)}</em></p>
        )}
        {hudErr && <p className="jv-err jv-hud-err">{hudErr}</p>}
      </footer>

      {agentOpen && hud?.team && (() => {
        const a = hud.team.find(x => x.id === agentOpen)
        if (!a) return null
        const look = LOOKS[a.id]
        const stats = Object.entries(a.stats).filter(([, v]) => v !== 0 && v !== '$0').map(([k, v]) => [k, priv && /\$/.test(String(v)) ? '$ ••••' : v] as [string, string | number])
        return (
          <>
          <div className="jv-sheet-scrim" onClick={() => setAgentOpen(null)} aria-hidden="true" />
          <div className="jv-agent-sheet" role="dialog" aria-label={`${NICK[a.id as AgentKey] || a.name}, ${a.role}`} style={{ ['--ag' as any]: look.accent }}>
            <button className="jv-icon jv-agent-x" onClick={() => setAgentOpen(null)} aria-label="Close"><X size={15} /></button>
            <div className="jv-agent-hero">
              <AgentAvatar agent={a.id} size={112} ring speaking={talkingAbout.includes(a.id) && state === 'speaking'} />
              <div><h3>{NICK[a.id as AgentKey] || a.name}</h3><p>{a.role}</p><span>{a.count} {a.count === 1 ? 'action' : 'actions'} this week</span></div>
            </div>
            {!!jobsOf[a.id]?.length && (
              <div className="jv-agent-now">
                <h4>{jobsOf[a.id]!.some(j => j.state === 'working') ? 'Working on now' : 'Just finished'}</h4>
                <ul>{jobsOf[a.id]!.map((j, i) => <li key={i} className={j.state === 'working' ? 'is-on' : ''}><b>{j.client}</b><span>{j.text}</span><em>{j.state === 'working' ? (j.mins < 1 ? 'Just started' : `${jobAge({ ...j, more: 0 })} in`) : j.mins < 1 ? 'Just finished' : `Finished ${jobAge({ ...j, more: 0 })} ago`}</em></li>)}</ul>
              </div>
            )}
            {a.growth && (a.growth.score != null || a.growth.lessons > 0) && (
              <div className="jv-agent-growth">
                {a.growth.score != null && <div className="jv-growth-score"><b>{Math.round(a.growth.score)}</b><span>score{a.growth.week_change != null && <em className={a.growth.week_change >= 0 ? 'is-up' : 'is-down'}>{a.growth.week_change >= 0 ? '+' : ''}{a.growth.week_change} this week</em>}</span></div>}
                {a.growth.trend.length > 1 && (() => { const t = a.growth!.trend, lo = Math.min(...t), hi = Math.max(...t), span = Math.max(1, hi - lo); return <svg className="jv-growth-spark" viewBox={`0 0 ${(t.length - 1) * 10} 30`} preserveAspectRatio="none" aria-hidden="true"><polyline points={t.map((v, i) => `${i * 10},${28 - ((v - lo) / span) * 26}`).join(' ')} /></svg> })()}
                <ul>
                  {a.growth.basis && <li>{a.growth.basis}</li>}
                  {a.growth.best != null && <li>Best so far: {Math.round(a.growth.best)}. If {NICK[a.id as AgentKey] || a.name} slips 8 points below it two nights running, that version is fired and the best one comes back.</li>}
                  {a.growth.last_fired && <li>Last rolled back to the best version on {new Date(a.growth.last_fired).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}</li>}
                  <li>{a.growth.lessons} lesson{a.growth.lessons === 1 ? '' : 's'} on file{a.growth.playbook_since ? `, playbook updated ${new Date(a.growth.playbook_since).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}` : ''}</li>
                  {a.growth.helper && <li>Has a {a.growth.helper.kind}{a.growth.helper.status === 'trial' ? ` on a 7-day trial since ${new Date(a.growth.helper.started_at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}` : ' on staff'}</li>}
                </ul>
              </div>
            )}
            {stats.length > 0 && <div className="jv-agent-stats">{stats.slice(0, 4).map(([k, v]) => <div key={k}><b>{String(v)}</b><em>{k.replace(/_/g, ' ')}</em></div>)}</div>}
            <h4>This week</h4>
            {a.done.length ? <ul className="jv-agent-log">{a.done.map((d, i) => <li key={i}>{priv ? hideMoney(d) : d}</li>)}</ul> : <p className="jv-hint">Nothing logged for {NICK[a.id as AgentKey] || a.name} yet this week.</p>}
            <button className="jv-agent-ask" disabled={state === 'boot'} onClick={() => { primeAudio(); setAgentOpen(null); ask(`What has ${NICK[a.id as AgentKey] || a.name} done this week?`) }}><Mic size={14} /> Ask Jarvis about {NICK[a.id as AgentKey] || a.name}</button>
          </div>
          </>
        )
      })()}

      {toasts.length > 0 && (
        <div className="jv-toasts" aria-live="polite">
          {toasts.map(t => (
            <div key={t.id} className={`jv-toast is-${t.kind}`}>
              <b>{t.title}</b>{t.body && <span>{t.body.length > 220 && !t.kind.startsWith('briefing') && t.kind !== 'meeting_prep' ? t.body.slice(0, 220) + '…' : t.body}</span>}
              <div>{t.kind === 'payment' && t.data?.invoice && <button onClick={() => { setToasts(x => x.filter(y => y.id !== t.id)); primeAudio(); ask(`Mark invoice ${t.data.invoice} paid today`) }}>Mark {t.data.invoice} paid</button>}
                {(t.kind.startsWith('briefing') || t.kind === 'meeting_prep') && <button onClick={() => { primeAudio(); sayBrief(t.body || t.title, t.data?.questions) }}>Play</button>}
                <button onClick={() => setToasts(x => x.filter(y => y.id !== t.id))}>Dismiss</button></div>
            </div>
          ))}
        </div>
      )}
      {bellOpen && (
        <div className="jv-bellpanel" role="dialog" aria-label="Alerts">
          <div className="jv-set-head"><span>Alerts</span><button className="jv-icon" onClick={() => setBellOpen(false)} aria-label="Close alerts"><X size={15} /></button></div>
          {alerts.length ? <ul>{alerts.map(a => (
            <li key={a.id} className={`is-${a.kind}`}><b>{a.title}</b>{a.body && <span>{a.body.slice(0, 260)}</span>}<em>{new Date(a.created_at).toLocaleString('en-CA', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</em>
              {(a.kind.startsWith('briefing') || a.kind === 'meeting_prep') && <button onClick={() => { primeAudio(); sayBrief(a.body || a.title, a.data?.questions) }}>Play</button>}</li>
          ))}</ul> : <p className="jv-hint">Nothing yet. Payments, website leads, client replies, ad calls and meeting prep show up here and Jarvis tells you as they happen.</p>}
        </div>
      )}
      {wxOpen && hud?.weather && <WeatherSheet w={hud.weather} onClose={() => setWxOpen(false)} onAsk={q => { setWxOpen(false); primeAudio(); ask(q) }} />}
      {boardTab && <GameBoard tab={boardTab} nfl={nfl} ufc={ufc} api={api} onClose={() => setBoardTab(null)} onAsk={q => { primeAudio(); ask(q) }} />}
      {gameOpen && sports && <GameSheet o={sports} now={clock} onClose={() => setGameOpen(false)} onAsk={q => { setGameOpen(false); primeAudio(); ask(q) }} />}

      {watchOpen && <WatchSheet r={watchOpen} busy={watchBusy} onClose={() => setWatchOpen(null)} onAsk={q => { setWatchOpen(null); primeAudio(); ask(q) }} onRefresh={async () => {
        setWatchBusy(true)
        try { const w: WatchData = await api({ mode: 'watch_refresh', client: watchOpen.client }); const fresh = w.clients.find(c => c.client_id === watchOpen.client_id); if (fresh) setWatchOpen(fresh); setHud(h => h ? { ...h, client_watch: w } : h) } catch (e: any) { setError(e.message) } finally { setWatchBusy(false) }
      }} />}
      {card && (() => {
        const c = card.client, open = card.open_tasks || [], pr = card.projects || [], inv = card.recent_invoices || [], docs = card.documents || [], people = card.contacts || []
        const site = c.website ? (/^https?:/.test(c.website) ? c.website : `https://${c.website}`) : ''
        return (
          <div className="jv-card" role="dialog" aria-label={c.name}>
            <button className="jv-icon jv-agent-x" onClick={() => setCard(null)} aria-label="Close"><X size={15} /></button>
            <div className="jv-card-head">
              <span className="jv-card-mono">{c.name.split(/\s+/).slice(0, 2).map((w: string) => w[0]).join('').toUpperCase()}</span>
              <div><h3>{c.name}</h3><p>{[c.status, c.service].filter(Boolean).join(' · ')}</p></div>
            </div>
            <div className="jv-card-acts">
              {site && <a href={site} target="_blank" rel="noreferrer">Website <ArrowUpRight size={12} /></a>}
              {c.email && <a href={`mailto:${c.email}`}>Email</a>}
              {c.phone && <a href={`tel:${c.phone}`}>Call</a>}
              <button onClick={() => { store.setSelectedClientId?.(c.id); go('clients') }}>Open in CRM <ArrowUpRight size={12} /></button>
            </div>
            {people.length > 0 && <><h4>People</h4><ul className="jv-card-list">{people.slice(0, 3).map((p: any, i: number) => <li key={i}><b>{p.name}</b><em>{[p.role, p.email || p.phone].filter(Boolean).join(' · ')}</em></li>)}</ul></>}
            <h4>Open tasks · {open.length}</h4>
            {open.length ? <ul className="jv-card-list">{open.slice(0, 5).map((t: any) => <li key={t.id}><b>{t.text}</b>{t.due && <em>{shortDate(t.due)}</em>}</li>)}</ul> : <p className="jv-hint">Nothing open.</p>}
            {pr.length > 0 && <><h4>Projects</h4><ul className="jv-card-list">{pr.slice(0, 3).map((p: any) => <li key={p.id}><b>{p.title}</b><em>{p.status}</em></li>)}</ul></>}
            {inv.length > 0 && <><h4>Invoices</h4><ul className="jv-card-list">{inv.slice(0, 4).map((x: any) => <li key={x.num}><b>{x.num} · {x.amount}</b><em>{x.status}{x.due_date ? ` · due ${shortDate(x.due_date)}` : ''}</em></li>)}</ul></>}
            {card.hosting && <p className="jv-hint">Hosting: {card.hosting.amount} {card.hosting.cadence}{card.hosting.next_date ? `, next ${shortDate(card.hosting.next_date)}` : ''}</p>}
            {docs.length > 0 && <><h4>Files</h4><ul className="jv-card-list">{docs.slice(0, 3).map((d: any, i: number) => <li key={i}><b>{d.name}</b><em>{d.category}</em></li>)}</ul></>}
          </div>
        )
      })()}

      {menu && (
        <div className="jv-menu" role="menu" aria-label="Sections">
          {SECTIONS.map(([id, label, Icon]) => (
            <button key={id} role="menuitem" onClick={() => go(id)}><Icon size={17} /><span>{label}</span></button>
          ))}
          <p className="jv-hint">Or say "Jarvis, open invoices".</p>
        </div>
      )}

      {settings && (
        <div className="jv-settings" role="dialog" aria-label="Jarvis settings">
          <div className="jv-set-head"><span>Settings</span><button className="jv-icon" onClick={() => setSettings(false)} aria-label="Close settings"><X size={15} /></button></div>
          {MOBILE && canRecord() && (
            <label className="jv-toggle"><input type="checkbox" defaultChecked={phoneListenPref() !== 'browser'} onChange={e => { try { localStorage.setItem(PHONE_LISTEN_KEY, e.target.checked ? 'accurate' : 'browser') } catch { /* private mode */ } }} /><span>Accurate phone listening: records your question and transcribes it with ElevenLabs (better with names, works from the home screen app)</span></label>
          )}
          {MOBILE && vstatus?.configured && vstatus.stt === false && <p className="jv-hint">Accurate listening is waiting on one ElevenLabs setting: in ElevenLabs, open Developers, API keys, edit this key and set Speech to Text to Access. Until then Jarvis uses the phone's own listening.</p>}
          <h4><Mic size={12} /> Microphone</h4>
          {mics.length > 0 ? (
            <ul className="jv-voices">
              <li>
                <button className={!micPick ? 'is-on' : ''} onClick={() => pickMic('')}>
                  <span><b>Automatic</b><em>{micUsing ? `Using ${mics.find(m => m.id === micUsing)?.label || 'your best mic'}` : 'Your system default'}</em></span>{!micPick && <Check size={14} />}
                </button>
              </li>
              {mics.filter(m => m.id !== 'default').map(m => (
                <li key={m.id}>
                  <button className={micPick === m.id ? 'is-on' : ''} onClick={() => pickMic(m.id)}>
                    <span><b>{m.label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '')}</b></span>{micPick === m.id && <Check size={14} />}
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="jv-hint">Allow the microphone for this site to choose one.</p>}
          <div className="jv-meter" aria-label="Microphone level"><i style={{ width: `${Math.round(micLive * 100)}%` }} /></div>
          <p className="jv-hint">Talk and the bar should move. Your choice is saved on this computer.</p>
          <h4>Voice</h4>
          <ul className="jv-voices">
            {JARVIS_VOICES.map(v => (
              <li key={v.id}>
                <button className={voiceId === v.id ? 'is-on' : ''} onClick={() => sample(v.id)}>
                  <span><b>{v.name}</b><em>{v.note}{v.paid ? ' · paid plan' : ''}</em></span>{voiceId === v.id && <Check size={14} />}
                </button>
              </li>
            ))}
          </ul>
          <p className="jv-hint">Tapping a voice plays a short sample.</p>
          <h4>Speaking speed</h4>
          <ul className="jv-voices is-row">
            {VOICE_SPEEDS.map(v => (
              <li key={v.id}>
                <button className={speed === v.id ? 'is-on' : ''} onClick={() => { saveVoiceSpeed(v.id); setSpeed(v.id); sample(voiceId) }}>
                  <span><b>{v.label}</b><em>{v.note}</em></span>{speed === v.id && <Check size={14} />}
                </button>
              </li>
            ))}
          </ul>
          <h4><KeyRound size={12} /> ElevenLabs</h4>
          {vstatus?.configured ? (
            <p className="jv-hint">{vstatus.ok === false ? 'Key saved, but ElevenLabs rejected it.' : `Connected${vstatus.tier ? ` · ${vstatus.tier} plan` : ''}${usedPct != null ? ` · ${usedPct}% of this month's characters used` : ''}`}</p>
          ) : <p className="jv-hint">Paste your API key from ElevenLabs (Developers, API keys). It's stored encrypted and never shown again.</p>}
          {usedPct != null && <div className="jv-meter"><i style={{ width: `${usedPct}%` }} /></div>}
          {!vstatus?.from_env && (
            <form className="jv-key" onSubmit={e => { e.preventDefault(); if (keyInput.trim()) saveKey() }}>
              <input type="password" autoComplete="off" value={keyInput} onChange={e => setKeyInput(e.target.value)} placeholder={vstatus?.configured ? 'Replace key' : 'sk_…'} aria-label="ElevenLabs API key" />
              <button type="submit" disabled={!keyInput.trim()}>Save</button>
            </form>
          )}
          {vstatus?.configured && !vstatus.from_env && <button className="jv-link" onClick={() => saveKey(true)}>Remove key</button>}
          {keyMsg && <p className="jv-hint">{keyMsg}</p>}
          <h4><Music2 size={12} /> Music</h4>
          {mstatus?.configured ? <p className="jv-hint">YouTube connected. Say "Hey Jarvis, play some Drake", then "pause", "next song" or "turn it up".</p> : (
            <ol className="jv-steps">
              <li>Open <a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noreferrer">YouTube Data API v3</a> in Google Cloud (any project) and press Enable.</li>
              <li>Go to <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer">Credentials</a>, Create credentials, API key.</li>
              <li>Edit the key, restrict it to YouTube Data API v3, save, and paste it here.</li>
            </ol>
          )}
          <form className="jv-key" onSubmit={e => { e.preventDefault(); if (ytInput.trim()) saveYtKey() }}>
            <input type="password" autoComplete="off" value={ytInput} onChange={e => setYtInput(e.target.value)} placeholder={mstatus?.configured ? 'Replace YouTube key' : 'AIza…'} aria-label="YouTube API key" />
            <button type="submit" disabled={!ytInput.trim()}>Save</button>
          </form>
          {mstatus?.configured && <button className="jv-link" onClick={() => saveYtKey(true)}>Remove key</button>}
          {ytMsg && <p className="jv-hint">{ytMsg}</p>}
          <h4>Connections</h4>
          <p className="jv-hint">Google: Gmail and Calendar{hud?.client_watch?.sources?.ga4 && hud.client_watch.sources.ga4 !== 'needs_reconnect' ? `, Analytics (${hud.client_watch.sources.ga4}) and Search Console (${hud.client_watch.sources.search_console})` : '. Reconnect once to add Analytics and Search Console (read only) for the client watch.'}</p>
          <button className="jv-link" onClick={() => { window.location.href = '/api/google-auth?returnPage=jarvis' }}>Reconnect Google</button>
          <p className="jv-hint">Google Ads: {integ?.google_ads_accounts ? `${integ.google_ads_accounts} account${integ.google_ads_accounts === 1 ? '' : 's'} sending numbers.` : 'no accounts yet.'}</p>
          <p className="jv-hint">Netlify {integ?.netlify ? 'connected: Jarvis sees deploys, failed builds and form leads.' : <>not connected. In Netlify, <a href="https://app.netlify.com/user/applications#personal-access-tokens" target="_blank" rel="noreferrer">User settings, Applications</a>, New access token, then paste it here.</>}</p>
          <form className="jv-key" onSubmit={e => { e.preventDefault(); if (nfInput.trim()) saveIntegration('netlify') }}>
            <input type="password" autoComplete="off" value={nfInput} onChange={e => setNfInput(e.target.value)} placeholder={integ?.netlify ? 'Replace Netlify token' : 'Netlify token'} aria-label="Netlify token" />
            <button type="submit" disabled={!nfInput.trim()}>Save</button>
          </form>
          {integ?.netlify && <button className="jv-link" onClick={() => saveIntegration('netlify', true)}>Disconnect Netlify</button>}
          <p className="jv-hint">Meta ads {integ?.meta ? 'connected: results sync every hour.' : <>not connected. In <a href="https://business.facebook.com/settings/system-users" target="_blank" rel="noreferrer">Business settings, System users</a>, generate a token with ads_read for your ad accounts, then paste it here. It can only read.</>}</p>
          <form className="jv-key" onSubmit={e => { e.preventDefault(); if (metaInput.trim()) saveIntegration('meta') }}>
            <input type="password" autoComplete="off" value={metaInput} onChange={e => setMetaInput(e.target.value)} placeholder={integ?.meta ? 'Replace Meta token' : 'Meta token'} aria-label="Meta token" />
            <button type="submit" disabled={!metaInput.trim()}>Save</button>
          </form>
          {integ?.meta && <button className="jv-link" onClick={() => saveIntegration('meta', true)}>Disconnect Meta</button>}
          <p className="jv-hint">Drive times with traffic (Google Maps) {integ?.maps ? 'connected: ask "how long to Sherwood Park Mall?"' : <>not connected. In <a href="https://console.cloud.google.com/apis/library/routes.googleapis.com" target="_blank" rel="noreferrer">Google Cloud</a>, enable the Routes API, create an API key limited to it, set a daily limit of 100 requests, then paste the key here. The first 5,000 traffic lookups a month are free.</>}</p>
          <form className="jv-key" onSubmit={e => { e.preventDefault(); if (mapsInput.trim()) saveIntegration('maps') }}>
            <input type="password" autoComplete="off" value={mapsInput} onChange={e => setMapsInput(e.target.value)} placeholder={integ?.maps ? 'Replace Google Maps key' : 'Google Maps key (AIza…)'} aria-label="Google Maps key" />
            <button type="submit" disabled={!mapsInput.trim()}>Save</button>
          </form>
          {integ?.maps && <button className="jv-link" onClick={() => saveIntegration('maps', true)}>Disconnect Google Maps</button>}
          <form className="jv-key" onSubmit={async e => { e.preventDefault(); const v = (homeInput ?? integ?.home ?? '').trim(); try { await api({ mode: 'set_home', address: v }); setIntegMsg(v ? 'Home address saved. Drive times start from there.' : 'Home address removed.'); setHomeInput(null); api({ mode: 'integrations_status' }).then(setInteg).catch(() => {}) } catch (err: any) { setIntegMsg(err.message) } }}>
            <input type="text" autoComplete="street-address" value={homeInput ?? integ?.home ?? ''} onChange={e => setHomeInput(e.target.value)} placeholder="Home address (where drives start)" aria-label="Home address" />
            <button type="submit" disabled={homeInput === null}>Save</button>
          </form>
          <label className="jv-toggle"><input type="checkbox" defaultChecked={locationOn()} onChange={async e => { if (e.target.checked) { const r = await askLocationPermission(); setIntegMsg(r === 'granted' ? 'Location on. Drive times and weather now start from where you are.' : r === 'denied' ? 'Your browser blocked location. Allow it for app.growthehype.ca in the browser\'s site settings, then try again.' : 'This browser can\'t share location.') } else { setLocationOn(false); setIntegMsg('Location off. Drive times start from home.') } }} /><span>Use my location: drive times and weather start from where you are right now (used for that answer only, never saved)</span></label>
          <p className="jv-hint">Yahoo Fantasy {integ?.yahoo ? 'connected: ask "how\'s my team doing?"' : integ?.yahoo_app ? 'app saved. Press Connect and sign in to Yahoo.' : <>not connected. At <a href="https://developer.yahoo.com/apps/create/" target="_blank" rel="noreferrer">Yahoo Developer, Create an App</a>: type Web Application, redirect URI <code>https://app.growthehype.ca/api/voice</code>, API permissions Fantasy Sports Read. Paste the Client ID and Client Secret here.</>}</p>
          {!integ?.yahoo && (
            <form className="jv-key jv-key-2" onSubmit={e => { e.preventDefault(); saveYahoo() }}>
              <input type="password" autoComplete="off" value={yhId} onChange={e => setYhId(e.target.value)} placeholder={integ?.yahoo_app ? 'Replace Client ID' : 'Client ID'} aria-label="Yahoo Client ID" />
              <input type="password" autoComplete="off" value={yhSecret} onChange={e => setYhSecret(e.target.value)} placeholder="Client Secret" aria-label="Yahoo Client Secret" />
              <button type="submit" disabled={!yhId.trim() || !yhSecret.trim()}>Save</button>
            </form>
          )}
          {integ?.yahoo_app && !integ?.yahoo && <button className="jv-link" onClick={connectYahoo}>Connect Yahoo Fantasy</button>}
          {integ?.yahoo && <button className="jv-link" onClick={async () => { await api({ mode: 'yahoo_app', id: '', secret: '' }).catch(() => {}); api({ mode: 'integrations_status' }).then(setInteg).catch(() => {}) }}>Disconnect Yahoo</button>}
          {integMsg && <p className="jv-hint">{integMsg}</p>}
          <h4>Alerts</h4>
          <label className="jv-toggle"><input type="checkbox" checked={!!prefs.speakAlerts2} onChange={e => setPref('speakAlerts2', e.target.checked)} /><span>Say alerts out loud as they come in (off: Jarvis only talks when you ask)</span></label>
          <label className="jv-toggle"><input type="checkbox" checked={!!prefs.briefings} onChange={e => setPref('briefings', e.target.checked)} /><span>Read the morning briefing and end-of-day wrap out loud when they're ready (needs the setting above)</span></label>
          {pushState === 'on' ? <p className="jv-hint">Notifications are on for this {IS_PHONE ? 'phone' : 'computer'}.</p>
            : pushState === 'blocked' ? <p className="jv-hint">Notifications are blocked for this site. Allow them in the browser's site settings, then come back here.</p>
            : pushState === 'unsupported' ? <p className="jv-hint">This browser can't receive notifications. On iPhone, add the app to your home screen first.</p>
            : <button className="jv-link" onClick={enablePush}>Turn on notifications for this {IS_PHONE ? 'phone' : 'computer'}</button>}
          <h4>Speed and accuracy</h4>
          {!perf ? <p className="jv-hint">Loading…</p> : (
            <div className="jv-perf">
              <div className="jv-perf-row">
                <div><b>{perf.first_word_ms ? (perf.first_word_ms / 1000).toFixed(1) + 's' : '—'}</b><em>to first word</em></div>
                <div><b>{perf.answer_ms ? (perf.answer_ms / 1000).toFixed(1) + 's' : '—'}</b><em>full answer</em></div>
                <div><b>{perf.asks}</b><em>asks this week</em></div>
                <div><b className={perf.errors ? 'is-bad' : ''}>{perf.errors}</b><em>errors</em></div>
              </div>
              {perf.asks > 0 && (() => { const mx = Math.max(1, ...perf.by_day.map((d: any) => d.ms || 0)); return (
                <div className="jv-perf-days" aria-label="Typical answer time by day">
                  {perf.by_day.map((d: any) => <span key={d.day} title={`${d.day}: ${d.n} asks${d.ms ? `, ${(d.ms / 1000).toFixed(1)}s typical` : ''}`}><i style={{ height: `${d.ms ? Math.max(8, (d.ms / mx) * 100) : 4}%` }} /><em>{new Date(d.day + 'T12:00:00').toLocaleDateString('en-CA', { weekday: 'narrow' })}</em></span>)}
                </div>) })()}
              {perf.answer_p90_ms && <p className="jv-hint">9 in 10 answers finish within {(perf.answer_p90_ms / 1000).toFixed(1)}s.{perf.slow_tools?.[0] ? ` Slowest: ${perf.slow_tools.slice(0, 2).map((t: any) => t.tool.replace(/_/g, ' ')).join(', ')}.` : ''}</p>}
              {perf.self_test ? (
                <div className="jv-perf-test">
                  <p><b>Self-test:</b> {perf.self_test.right} of {perf.self_test.total} right <span>({new Date(perf.self_test.at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })})</span></p>
                  {perf.self_test.misses.map((x: any, i: number) => <p key={i} className="jv-hint">“{x.q}” {x.note}</p>)}
                </div>
              ) : <p className="jv-hint">The nightly self-test runs at 3 a.m.; results show here.</p>}
            </div>
          )}
          <h4>What Jarvis remembers</h4>
          {!mem ? <p className="jv-hint">Loading…</p> : !mem.rules.length && !mem.facts.length && !mem.lessons?.length ? <p className="jv-hint">Nothing yet. Tell him how you like things done ("always cc Lana on Healthy Bedroom invoices") or something that stays true ("Emma prefers mornings") and he keeps it.</p> : (
            <ul className="jv-mem">
              {mem.rules.map(r => <li key={'r' + r.rule}><span><em>Rule</em>{r.rule}</span><button className="jv-icon" aria-label="Forget this rule" onClick={() => forgetMem('rule', r.rule)}><Trash2 size={13} /></button></li>)}
              {(mem.lessons || []).map(l => <li key={'l' + l.lesson}><span><em>Learned from self-test</em>{l.lesson}</span><button className="jv-icon" aria-label="Forget this lesson" onClick={() => forgetMem('lesson', l.lesson)}><Trash2 size={13} /></button></li>)}
              {mem.facts.map(f => <li key={f.id}><span><em>{f.about && f.about !== 'general' ? f.about : 'Fact'}</em>{f.fact}</span><button className="jv-icon" aria-label="Forget this" onClick={() => forgetMem('fact', f.id)}><Trash2 size={13} /></button></li>)}
            </ul>
          )}
          <h4>Behaviour</h4>
          <label className="jv-toggle"><input type="checkbox" checked={prefs.wake} onChange={e => setPref('wake', e.target.checked)} /><span>Listen for "Hey Jarvis"</span></label>
          <label className="jv-toggle"><input type="checkbox" checked={prefs.followUp} onChange={e => setPref('followUp', e.target.checked)} /><span>Keep the conversation going: after each answer, listen a few more seconds so you can reply without "Hey Jarvis"</span></label>
          {!IS_PHONE && <label className="jv-toggle"><input type="checkbox" checked={prefs.bargeIn !== false} onChange={e => setPref('bargeIn', e.target.checked)} /><span>Interrupt by talking: start speaking while Jarvis talks and he stops to listen (best with a headset)</span></label>}
          <label className="jv-toggle"><input type="checkbox" checked={!!prefs.economy} onChange={e => setPref('economy', e.target.checked)} /><span>Save voice credits (half the cost, slightly flatter voice)</span></label>
          <p className="jv-hint">{IS_PHONE ? 'Tap the mic to talk. These settings are for this phone only.' : 'Space bar to talk. Escape to stop. These settings are for this computer only; your phone keeps its own.'}</p>
        </div>
      )}
    </div>
  )
  return createPortal(screen, document.body)
}

function Kpi({ label, value, money: isMoney, tone, onClick, hidden }: { label: string; value: number | undefined; money?: boolean; tone?: string; onClick?: () => void; hidden?: boolean }) {
  return (
    <div className={`jv-kpi ${tone ? `is-${tone}` : ''} ${hidden ? 'is-hidden' : ''}`} role="button" tabIndex={0} onClick={onClick} onKeyDown={e => { if (e.key === 'Enter') onClick?.() }} aria-label={hidden ? `${label}, hidden. Tap to show.` : undefined}>
      <b>{hidden ? <span className="jv-mask" aria-hidden="true">$<i /><i /><i /><i /></span> : value == null ? '—' : <CountUp value={value} format={isMoney ? money : (n: number) => String(Math.round(n))} />}</b>
      <em>{label}</em>
    </div>
  )
}

function Panel({ label, meta, children, to }: { label: string; meta?: string; children: React.ReactNode; to?: () => void }) {
  return (
    <section className="jv-panel">
      <header>{to ? <button className="jv-panel-link" onClick={to}>{label}<ArrowUpRight size={12} /></button> : <span>{label}</span>}{meta && <em>{meta}</em>}</header>
      {children}
    </section>
  )
}
const Skel = () => <div className="jv-skel"><i /><i /><i /></div>


type Sports = NonNullable<Hud['oilers']>
const gameTime = (g: Game) => new Date(g.start).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Edmonton' }).replace('a.m.', 'AM').replace('p.m.', 'PM')
const gameDay = (g: Game) => {
  const d = new Date(g.start), t = new Date()
  const key = (x: Date) => x.toLocaleDateString('en-CA', { timeZone: 'America/Edmonton' })
  const tm = new Date(t.getTime() + 86400000)
  return key(d) === key(t) ? 'Tonight' : key(d) === key(tm) ? 'Tomorrow' : d.toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/Edmonton' })
}
const liveLabel = (g: Game) => g.live ? (g.live.clock === 'intermission' ? `${g.live.period.replace('period ', 'P')} · INT` : `${g.live.period.replace('period ', 'P').replace('overtime', 'OT').replace('shootout', 'SO')}${g.live.clock ? ` · ${g.live.clock}` : ''}`) : ''
/** Team logo on a light plate, so dark logos (the Oilers' navy) stay readable on black. Uses the NHL's full-colour file. */
function Logo({ src, abbr, size = 22 }: { src?: string; abbr: string; size?: number }) {
  const full = (src || '').replace(/_dark\.svg$/, '_light.svg')
  const [failed, setFailed] = useState(0)
  // Try the full-colour file, then the original, then the team code. React state only, never DOM swaps.
  const url = failed === 0 ? full : failed === 1 && src && src !== full ? src : ''
  return (
    <span className="jv-tplate" style={{ width: size, height: size }} title={abbr}>
      {url ? <img key={url} src={url} alt={abbr} loading="lazy" decoding="async" onError={() => setFailed(f => f + 1)} /> : <b>{abbr}</b>}
    </span>
  )
}

/** The header scoreboard: tonight's game, the live score, or the next game. */
export function GameStrip({ o, onOpen }: { o: Sports; onOpen: () => void }) {
  const g = o.today && (o.today.live || !o.today.result) ? o.today : o.today?.result ? o.today : o.next
  if (!g) return null
  const isLive = !!g.live || ['LIVE', 'CRIT'].includes(g.state)
  const away = g.home ? { a: g.opponent_abbrev, l: g.opp_logo, s: g.them } : { a: g.us_abbrev || o.team, l: g.us_logo, s: g.us }
  const home = g.home ? { a: g.us_abbrev || o.team, l: g.us_logo, s: g.us } : { a: g.opponent_abbrev, l: g.opp_logo, s: g.them }
  const scored = isLive || !!g.result
  return (
    <button className={`jv-game ${isLive ? 'is-live' : ''}`} onClick={onOpen} title="Game details">
      <Logo src={away.l} abbr={away.a} size={24} />
      {scored ? <b className="jv-game-score">{away.s ?? 0}<i>–</i>{home.s ?? 0}</b> : <span className="jv-game-at">@</span>}
      <Logo src={home.l} abbr={home.a} size={24} />
      <span className="jv-game-meta">{isLive ? <><i className="jv-live-dot" />{liveLabel(g) || 'Live'}</> : g.result ? 'Final' : `${gameDay(g)} ${gameTime(g)}`}</span>
    </button>
  )
}

/** Tap the scoreboard: matchup, score or countdown, form, standings, what's next. */
export function GameSheet({ o, now, onClose, onAsk }: { o: Sports; now: Date; onClose: () => void; onAsk: (q: string) => void }) {
  const g = o.today || o.next
  const isLive = !!g?.live || (!!g && ['LIVE', 'CRIT'].includes(g.state))
  const side = (us: boolean) => g ? (us ? { a: g.us_abbrev || o.team, l: g.us_logo, s: g.us, n: 'Oilers' } : { a: g.opponent_abbrev, l: g.opp_logo, s: g.them, n: g.opponent.split(' ').slice(-1)[0] }) : null
  const left = g ? side(!g.home) : null, right = g ? side(g.home) : null
  const mins = g ? Math.round((new Date(g.start).getTime() - now.getTime()) / 60000) : 0
  return (
    <div className="jv-gsheet" role="dialog" aria-label="Oilers">
      <button className="jv-icon jv-agent-x" onClick={onClose} aria-label="Close"><X size={15} /></button>
      {g && left && right && (
        <div className="jv-gs-match">
          <div className="jv-gs-team"><Logo src={left.l} abbr={left.a} size={64} /><b>{left.n}</b><em>{g.home ? 'Away' : 'Away'}</em></div>
          <div className="jv-gs-mid">
            {isLive || g.result ? <strong>{left.s ?? 0}<i>–</i>{right.s ?? 0}</strong> : <strong className="is-time">{gameTime(g)}</strong>}
            <span className={isLive ? 'is-live' : ''}>{isLive ? <><i className="jv-live-dot" />{liveLabel(g) || 'Live'}</> : g.result ? `Final · ${g.result}` : mins > 0 && mins < 600 ? `Puck drop in ${mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`}` : gameDay(g)}</span>
            {(g.tv.length > 0 || g.venue) && <em>{[g.tv.join(', '), g.venue].filter(Boolean).join(' · ')}</em>}
          </div>
          <div className="jv-gs-team"><Logo src={right.l} abbr={right.a} size={64} /><b>{right.n}</b><em>Home</em></div>
        </div>
      )}
      {o.standing && (
        <div className="jv-gs-stats">
          <div><b>{o.standing.record}</b><em>Record</em></div>
          <div><b>{o.standing.points}</b><em>Points</em></div>
          <div><b>{o.standing.division_place}{(['th', 'st', 'nd', 'rd'] as const)[(o.standing.division_place % 100 > 10 && o.standing.division_place % 100 < 14) ? 0 : Math.min(o.standing.division_place % 10, 4) % 4] || 'th'}</b><em>{o.standing.division}</em></div>
          {o.standing.streak && <div><b>{o.standing.streak}</b><em>Streak</em></div>}
        </div>
      )}
      {o.recent.length > 0 && <>
        <h4>Last {o.recent.length}</h4>
        <ul className="jv-gs-form">{o.recent.map((r, i) => <li key={i} className={/^Won/.test(r.result || '') ? 'is-w' : 'is-l'} title={`${r.home ? 'vs' : '@'} ${r.opponent}: ${r.result}`}><Logo src={r.opp_logo} abbr={r.opponent_abbrev} size={22} /><b>{/^Won/.test(r.result || '') ? 'W' : 'L'}</b><em>{r.us}–{r.them}</em></li>)}</ul>
      </>}
      {(o as any).upcoming?.length > 0 && <>
        <h4>Coming up</h4>
        <ul className="jv-card-list">{((o as any).upcoming as Game[]).filter(x => x !== o.today && x.start !== o.today?.start).slice(0, 3).map((x, i) => <li key={i}><b className="jv-gs-up"><Logo src={x.opp_logo} abbr={x.opponent_abbrev} size={18} />{x.home ? 'vs' : '@'} {x.opponent}</b><em>{gameDay(x)} · {gameTime(x)}</em></li>)}</ul>
      </>}
      <div className="jv-card-acts jv-gs-acts">
        <button onClick={() => onAsk("What's the betting line for the Oilers' next game?")}>Betting line</button>
        <button onClick={() => onAsk('Give me a quick Oilers preview for the next game')}>Preview</button>
        <a href="https://www.nhl.com/oilers/schedule" target="_blank" rel="noreferrer">NHL.com <ArrowUpRight size={12} /></a>
      </div>
    </div>
  )
}


type Wx = NonNullable<Hud['weather']>
/** A weather icon from the sky words; night icons after dark. */
function WxIcon({ sky, size = 16, night = false }: { sky: string; size?: number; night?: boolean }) {
  const k = (sky || '').toLowerCase()
  const I = /thunder/.test(k) ? CloudLightning : /snow/.test(k) ? CloudSnow : /drizzle/.test(k) ? CloudDrizzle : /rain|shower/.test(k) ? CloudRain : /fog/.test(k) ? CloudFog
    : /partly|mostly clear/.test(k) ? (night ? CloudMoon : CloudSun) : /cloud/.test(k) ? Cloud : night ? Moon : Sun
  return <I size={size} strokeWidth={1.6} />
}
const isNight = () => { const h = Number(new Date().toLocaleString('en-CA', { hour: 'numeric', hour12: false, timeZone: 'America/Edmonton' })); return h < 7 || h >= 17 }
const deg = (n: number) => `${n < 0 ? '−' : ''}${Math.abs(n)}°`
const cap = (t: string) => t ? t[0].toUpperCase() + t.slice(1) : t

export function WeatherChip({ w, open, onToggle }: { w: Wx; open: boolean; onToggle: () => void }) {
  const today = w.days[0]
  return (
    <button className={`jv-wx ${open ? 'is-open' : ''}`} onClick={onToggle} aria-expanded={open} aria-label={`${deg(w.now.temp)}, ${w.now.sky}. Forecast`}>
      <span className="jv-wx-ic"><WxIcon sky={w.now.sky} size={17} night={isNight()} /></span>
      <b>{deg(w.now.temp)}</b>
      <span className="jv-wx-t">{cap(w.now.sky)}{today && <em>H {deg(today.high)} · L {deg(today.low)}</em>}</span>
    </button>
  )
}

export function WeatherSheet({ w, onClose, onAsk }: { w: Wx; onClose: () => void; onAsk: (q: string) => void }) {
  const today = w.days[0]
  const all = w.days.flatMap(d => [d.high, d.low])
  const lo = Math.min(...all), hi = Math.max(...all), span = Math.max(1, hi - lo)
  return (
    <div className="jv-wsheet" role="dialog" aria-label={`Weather in ${w.place}`}>
      <button className="jv-icon jv-agent-x" onClick={onClose} aria-label="Close"><X size={15} /></button>
      <p className="jv-ws-place">{w.place}</p>
      <div className="jv-ws-now">
        <span className="jv-ws-ic"><WxIcon sky={w.now.sky} size={44} night={isNight()} /></span>
        <strong>{deg(w.now.temp)}</strong>
        <div><b>{cap(w.now.sky)}</b><em>Feels like {deg(w.now.feels_like)}</em>{typeof (w.now as any).wind_kmh === 'number' && <em><Wind size={11} /> {(w.now as any).wind_kmh} km/h</em>}</div>
      </div>
      {today && <p className="jv-ws-today">Today {deg(today.high)} / {deg(today.low)}{(today as any).snow_cm ? ` · ${(today as any).snow_cm} cm snow` : ''}{(today as any).chance_of_precip ? ` · ${(today as any).chance_of_precip}% chance of precipitation` : ''}</p>}
      <ul className="jv-ws-days">
        {w.days.map((d, i) => (
          <li key={d.date}>
            <span>{i === 0 ? 'Today' : new Date(d.date + 'T12:00:00').toLocaleDateString('en-CA', { weekday: 'short' })}</span>
            <WxIcon sky={d.sky} size={18} />
            <em>{deg(d.low)}</em>
            <i className="jv-ws-bar"><s style={{ left: `${((d.low - lo) / span) * 100}%`, right: `${100 - ((d.high - lo) / span) * 100}%` }} /></i>
            <b>{deg(d.high)}</b>
          </li>
        ))}
      </ul>
      <div className="jv-card-acts jv-gs-acts">
        <button onClick={() => onAsk("What's the weather looking like this weekend?")}>Weekend</button>
        <button onClick={() => onAsk('Do I need to plan around the weather this week?')}>Plan my week</button>
        <a href="https://www.theweathernetwork.com/en/city/ca/alberta/sherwood-park/current" target="_blank" rel="noreferrer">Full forecast <ArrowUpRight size={12} /></a>
      </div>
    </div>
  )
}
