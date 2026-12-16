// Jarvis's voice: ElevenLabs audio played through one shared <audio> element,
// measured by a WebAudio analyser so the reactor moves with the voice.
// Answers are spoken in short chunks; the first chunk starts as soon as it is
// ready and the next ones are fetched while it plays. If ElevenLabs is not set
// up (or fails), the device voice reads the answer instead.
import { supabase } from '@/lib/supabase'
import { speak as deviceSpeak, stopSpeaking as stopDevice } from '@/lib/voice'

export type JarvisVoice = { id: string; name: string; note: string; paid?: boolean; style?: 'yard' }
export const JARVIS_VOICES: JarvisVoice[] = [
  { id: 'qZQ5qVAuBqvx4xEMcI6C', name: 'Yard', note: 'Warm, playful Jamaican. Talks with a bit of patois', style: 'yard' },
  { id: 'onwK4e9ZLuTAKqWW03F9', name: 'Daniel', note: 'Steady, composed British' },
  { id: 'wiF43F1vngB3iRFsbWhJ', name: 'Nathaniel', note: 'Crisp, precise British' },
  { id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George', note: 'Warmer, older British' },
  { id: 'Kvz8PYxEASZVHoP2dkYm', name: 'Sam', note: 'Calm, reassuring British' },
]
const FALLBACK_VOICE = 'onwK4e9ZLuTAKqWW03F9' // Daniel: free on every plan
const VOICE_KEY = 'gth_jarvis_voice_v7'
export const savedJarvisVoice = () => { try { return localStorage.getItem(VOICE_KEY) || JARVIS_VOICES[0].id } catch { return JARVIS_VOICES[0].id } }
export const saveJarvisVoice = (id: string) => { try { localStorage.setItem(VOICE_KEY, id) } catch { /* private mode */ } }

let ctx: AudioContext | null = null
let analyser: AnalyserNode | null = null
let el: HTMLAudioElement | null = null
let session = 0
let urls: string[] = []
let elevenOff = ''
const voiceSwap: Record<string, string> = {} // reason ElevenLabs is skipped for this page visit (no key, out of credits)

function graph() {
  if (!el) {
    el = new Audio()
    el.preload = 'auto'
    el.setAttribute('playsinline', '')
  }
  if (!ctx) {
    const AC = window.AudioContext || (window as any).webkitAudioContext
    if (AC) {
      ctx = new AC()
      const src = ctx.createMediaElementSource(el)
      analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      analyser.smoothingTimeConstant = 0.72
      src.connect(analyser)
      analyser.connect(ctx.destination)
    }
  }
  return el
}

/** A tenth of a second of silence, used to unlock audio on the first tap. */
function silentWav() {
  const n = 800, b = new ArrayBuffer(44 + n * 2), v = new DataView(b)
  const w = (o: number, t: string) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)) }
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true)
  let bin = ''; new Uint8Array(b).forEach(x => { bin += String.fromCharCode(x) })
  return 'data:audio/wav;base64,' + btoa(bin)
}

/** Call from a tap: browsers only allow audio that starts from a user gesture. */
export function primeAudio() {
  const a = graph()
  ctx?.resume?.()
  try { a.muted = true; a.src = silentWav(); a.play().catch(() => {}).finally(() => { a.muted = false }) } catch { /* ignore */ }
}

/** 0..1 loudness of whatever Jarvis is saying right now. */
const buf = new Uint8Array(256)
export function voiceLevel(): number {
  if (!analyser || !el || el.paused) return 0
  analyser.getByteTimeDomainData(buf)
  let sum = 0
  for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v }
  return Math.min(1, Math.sqrt(sum / buf.length) * 3.2)
}

export function stopJarvis() {
  session++
  if (el) { try { el.pause(); el.removeAttribute('src'); el.load() } catch { /* ignore */ } }
  urls.forEach(u => URL.revokeObjectURL(u)); urls = []
  stopDevice()
}

/** Split into speakable chunks: the first sentence alone (fast start), then about two sentences each. */
export function chunks(text: string): string[] {
  const clean = text.replace(/(^|\s)[-•]\s+(?=\S)/g, '$1').replace(/[*_#`>]/g, '').replace(/\s+/g, ' ').trim()
  const s = clean.split(/(?<=[.!?]["')\]]*)\s+/).map(p => p.trim()).filter(Boolean)
  const out: string[] = []
  let cur = ''
  s.forEach((x, i) => {
    if (i === 0) { out.push(x); return }
    if (cur && (cur + ' ' + x).length > 230) { out.push(cur); cur = x } else cur = cur ? `${cur} ${x}` : x
  })
  if (cur) out.push(cur)
  return out
}

export type SpeakResult = 'done' | 'stopped' | 'device' | 'blocked'
export type VoiceProblem = 'no_key' | 'bad_key' | 'out_of_credits' | 'voice_needs_plan' | 'not_owner' | 'tts_failed' | ''

let economy = false
/** Cheaper, faster ElevenLabs model (half the credits). */
export const setVoiceEconomy = (on: boolean) => { economy = on }
// How fast Jarvis talks. ElevenLabs speeds the voice up to 1.2x naturally; "Fastest" adds a little playback speed on top.
export const VOICE_SPEEDS = [
  { id: 'normal', label: 'Normal', note: 'Relaxed pace', tts: 1.0, play: 1.0 },
  { id: 'fast', label: 'Fast', note: 'Brisk, still natural', tts: 1.15, play: 1.0 },
  { id: 'fastest', label: 'Fastest', note: 'Gets to the point', tts: 1.2, play: 1.1 },
] as const
export type VoiceSpeed = typeof VOICE_SPEEDS[number]['id']
const SPEED_KEY = 'gth_jarvis_speed'
export function savedVoiceSpeed(): VoiceSpeed {
  try { const v = localStorage.getItem(SPEED_KEY); if (VOICE_SPEEDS.some(x => x.id === v)) return v as VoiceSpeed } catch { /* private mode */ }
  return 'fast'
}
export function saveVoiceSpeed(id: VoiceSpeed) { try { localStorage.setItem(SPEED_KEY, id) } catch { /* private mode */ } }
const speedOf = () => VOICE_SPEEDS.find(x => x.id === savedVoiceSpeed()) || VOICE_SPEEDS[1]

async function fetchChunk(text: string, prev: string, next: string, voiceId: string, keep = false): Promise<{ url?: string; problem?: VoiceProblem }> {
  const { data: { session: s } } = await supabase.auth.getSession()
  const r = await fetch('/api/voice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s?.access_token || ''}` },
    body: JSON.stringify({ mode: 'tts', text, previous_text: prev, next_text: next, voice_id: voiceId, economy, speed: speedOf().tts }),
  })
  if (!r.ok) { const j = await r.json().catch(() => ({})); return { problem: (j.error || 'tts_failed') as VoiceProblem } }
  const blob = await r.blob()
  const url = URL.createObjectURL(blob)
  if (!keep) urls.push(url)
  return { url }
}

/**
 * Speak with Jarvis's voice. onChunk reports which chunk is playing so the
 * answer text can follow along. onProblem says why the device voice was used.
 */
export async function speakJarvis(text: string, opts: { voiceId?: string; onStart?: () => void; onChunk?: (i: number, parts: string[]) => void; onProblem?: (p: VoiceProblem) => void } = {}): Promise<SpeakResult> {
  stopJarvis()
  const my = session
  const parts = chunks(text)
  if (!parts.length) return 'done'
  const useDevice = async (problem: VoiceProblem) => {
    if (problem) opts.onProblem?.(problem)
    if (my !== session) return 'stopped' as const
    const r = await deviceSpeak(text, { onStart: opts.onStart, onSentence: i => opts.onChunk?.(i, parts) })
    return r === 'done' ? 'device' as const : 'stopped' as const
  }
  if (elevenOff) return useDevice(elevenOff as VoiceProblem)
  let voiceId = voiceSwap[opts.voiceId || savedJarvisVoice()] || opts.voiceId || savedJarvisVoice()
  const a = graph()
  ctx?.resume?.()
  // Fetch chunk i, keeping up to two requests ahead of playback
  const pending: Promise<{ url?: string; problem?: VoiceProblem }>[] = []
  const want = (i: number) => {
    if (i < parts.length && !pending[i]) pending[i] = fetchChunk(parts[i], parts.slice(Math.max(0, i - 1), i).join(' '), parts[i + 1] || '', voiceId)
    return pending[i]
  }
  want(0); want(1)
  for (let i = 0; i < parts.length; i++) {
    const got = await want(i)
    if (my !== session) return 'stopped'
    if (!got.url && got.problem === 'voice_needs_plan' && voiceId !== FALLBACK_VOICE && i === 0) {
      // This voice needs a paid ElevenLabs plan: use Daniel instead, for the rest of this visit
      voiceSwap[voiceId] = FALLBACK_VOICE
      opts.onProblem?.('voice_needs_plan')
      return speakJarvis(text, { ...opts, voiceId: FALLBACK_VOICE })
    }
    if (!got.url) {
      if (got.problem === 'no_key' || got.problem === 'bad_key' || got.problem === 'out_of_credits' || got.problem === 'not_owner') elevenOff = got.problem
      if (i === 0) return useDevice(got.problem || 'tts_failed')
      opts.onProblem?.(got.problem || 'tts_failed')
      // Finish the rest with the device voice
      const rest = parts.slice(i).join(' ')
      const r = await deviceSpeak(rest, { onSentence: () => opts.onChunk?.(i, parts) })
      return r === 'done' ? 'device' : 'stopped'
    }
    want(i + 1); want(i + 2)
    if (i === 0) opts.onStart?.()
    opts.onChunk?.(i, parts)
    const ok = await new Promise<boolean | 'blocked'>(resolve => {
      a.onended = () => resolve(true)
      a.onerror = () => resolve(false)
      a.src = got.url!
      a.playbackRate = speedOf().play
      try { (a as any).preservesPitch = true } catch { /* older browsers */ }
      a.play().catch((err: any) => resolve(err?.name === 'NotAllowedError' ? 'blocked' : false))
    })
    if (my !== session) return 'stopped'
    if (ok === 'blocked') return 'blocked'
    if (!ok) return useDevice('tts_failed')
  }
  return 'done'
}

// ── Streaming speech: talk while the answer is still being written ──
const ABBR = /\b(?:Dr|Mr|Mrs|Ms|St|Ave|Inc|Ltd|vs|etc|e\.g|i\.e|No|approx)\.$/i
/** Short lines said while Jarvis works ("Checking your inbox."), fetched once and kept for the visit. */
const quick = new Map<string, Promise<{ url?: string; problem?: VoiceProblem }>>()
// Kept in the browser's cache too, so opening the app again doesn't spend voice credits on them
async function cachedLine(k: string, text: string, voiceId: string): Promise<{ url?: string; problem?: VoiceProblem }> {
  const key = `/__jarvis-line/${encodeURIComponent(k)}`
  let box: Cache | null = null
  try { box = await caches.open('jarvis-lines-v1'); const hit = await box.match(key); if (hit) return { url: URL.createObjectURL(await hit.blob()) } } catch { /* no cache storage here */ }
  const r = await fetchChunk(text, '', '', voiceId, true)
  if (r.url && box) { try { const blob = await (await fetch(r.url)).blob(); await box.put(key, new Response(blob, { headers: { 'Content-Type': blob.type || 'audio/mpeg' } })) } catch { /* fine without */ } }
  return r
}
function quickLine(text: string, voiceId: string) {
  const k = `${voiceId}|${savedVoiceSpeed()}|${economy ? 'e' : 'q'}|${text}`
  if (!quick.has(k)) quick.set(k, cachedLine(k, text, voiceId).then(r => { if (!r.url) quick.delete(k); return r }))
  return quick.get(k)!
}
/** Warm the short lines so they play the instant they're needed. */
export function warmQuickLines(lines: string[], voiceId = savedJarvisVoice()) {
  if (elevenOff) return
  lines.forEach((l, i) => setTimeout(() => { quickLine(l, voiceSwap[voiceId] || voiceId) }, i * 400))
}

export type SpeakStream = {
  /** More of the answer as it arrives */
  push: (text: string) => void
  /** A whole line to say on its own right now (the acknowledgment) */
  line: (text: string) => void
  /** No more text is coming */
  end: () => void
  done: Promise<SpeakResult>
}

export function speakStream(opts: { voiceId?: string; onStart?: () => void; onChunk?: (i: number, parts: string[]) => void; onProblem?: (p: VoiceProblem) => void } = {}): SpeakStream {
  stopJarvis()
  const my = session
  let voiceId = voiceSwap[opts.voiceId || savedJarvisVoice()] || opts.voiceId || savedJarvisVoice()
  const parts: string[] = []
  const isQuick: boolean[] = []
  let buf = ''
  let ended = false
  let wake: (() => void) | null = null
  const nudge = () => { const w = wake; wake = null; w?.() }
  const pending: Promise<{ url?: string; problem?: VoiceProblem }>[] = []
  const want = (i: number) => {
    if (i < parts.length && !pending[i]) pending[i] = isQuick[i] ? quickLine(parts[i], voiceId) : fetchChunk(parts[i], parts.slice(Math.max(0, i - 1), i).join(' '), '', voiceId)
    return pending[i]
  }
  const add = (p: string, q = false) => { const t = p.replace(/(^|\s)[-•]\s+(?=\S)/g, '$1').replace(/[*_#`>]/g, '').replace(/\s+/g, ' ').trim(); if (!t) return; parts.push(t); isQuick.push(q); want(parts.length - 1); nudge() }
  // Cut finished sentences off the front of the buffer: the first one alone (fast start), then about two at a time
  const carve = (final: boolean) => {
    for (;;) {
      const re = /[.!?]["')\]]*(?=\s)/g
      let m: RegExpExecArray | null, cut = -1
      const spokenSoFar = parts.filter((_, i) => !isQuick[i]).length
      while ((m = re.exec(buf))) {
        const upto = buf.slice(0, m.index + m[0].length)
        if (ABBR.test(upto) || /\d\.$/.test(upto) && /^\s*\d/.test(buf.slice(m.index + m[0].length))) continue
        cut = m.index + m[0].length
        if (spokenSoFar === 0 || cut >= 140) break
      }
      if (cut < 0 || (spokenSoFar > 0 && cut < 140 && !final)) break
      add(buf.slice(0, cut)); buf = buf.slice(cut)
    }
    if (final && buf.trim()) { add(buf); buf = '' }
  }
  const done = (async (): Promise<SpeakResult> => {
    const a = graph()
    ctx?.resume?.()
    let started = false
    let device = !!elevenOff
    if (elevenOff) opts.onProblem?.(elevenOff as VoiceProblem)
    for (let i = 0; ; i++) {
      while (i >= parts.length && !ended) { await new Promise<void>(r => { wake = r }); if (my !== session) return 'stopped' }
      if (my !== session) return 'stopped'
      if (i >= parts.length) break
      if (!started) { started = true; opts.onStart?.() }
      opts.onChunk?.(i, parts)
      if (device) { const r = await deviceSpeak(parts[i], {}); if (r !== 'done') return 'stopped'; continue }
      const got = await want(i)
      if (my !== session) return 'stopped'
      if (!got.url) {
        if (got.problem === 'voice_needs_plan' && voiceId !== FALLBACK_VOICE) {
          // This voice needs a paid ElevenLabs plan: use Daniel instead, for the rest of this visit
          voiceSwap[voiceId] = FALLBACK_VOICE; voiceId = FALLBACK_VOICE
          pending.length = i
          opts.onProblem?.('voice_needs_plan'); i--; continue
        }
        if (got.problem === 'no_key' || got.problem === 'bad_key' || got.problem === 'out_of_credits' || got.problem === 'not_owner') elevenOff = got.problem
        opts.onProblem?.(got.problem || 'tts_failed')
        device = true; i--; continue
      }
      want(i + 1); want(i + 2)
      const ok = await new Promise<boolean | 'blocked'>(resolve => {
        a.onended = () => resolve(true)
        a.onerror = () => resolve(false)
        a.src = got.url!
        a.playbackRate = speedOf().play
        try { (a as any).preservesPitch = true } catch { /* older browsers */ }
        a.play().catch((err: any) => resolve(err?.name === 'NotAllowedError' ? 'blocked' : false))
      })
      if (my !== session) return 'stopped'
      if (ok === 'blocked') return 'blocked'
      if (!ok) { device = true; i--; continue }
    }
    return device ? 'device' : 'done'
  })()
  return {
    push: t => { if (my !== session || ended) return; buf += t; carve(false) },
    line: t => { if (my !== session || ended) return; add(t, true) },
    end: () => { if (ended) return; carve(true); ended = true; nudge() },
    done,
  }
}

/** Let ElevenLabs be tried again (after saving a new key). */
export function resetVoiceProblems() { elevenOff = '' }

// ── "Hey Jarvis" wake word ──
export type WakeHandle = { stop: () => void; pause: () => void; resume: () => void; /** Listen for a reply without the wake word, for a few seconds. */ arm: (ms: number) => void }

/**
 * Listens in the background for "Jarvis". Whatever is said after it, until a
 * short pause, is the command. "Hey Jarvis" on its own opens the mic for up
 * to eight seconds. Paused while Jarvis is talking so it never hears itself.
 */
export function startWake(opts: {
  onArmed: (on: boolean) => void; onHeard: (text: string) => void; onCommand: (text: string) => void; onError: (msg: string) => void
  /** A finished short command ("pause", "next song") to run right away, without waiting for silence. */
  quick?: (text: string) => string | null
  /** Something like "Jarvis" was just heard: a chance to turn music down before the command. */
  onHint?: () => void
  /** Music is playing, so silence never comes. */
  busy?: () => boolean
  /** Already a complete short command ("play"): end it after a brief pause instead of the long one. */
  settled?: (text: string) => boolean
  /** Live mic loudness 0..1, used to tell Omar's voice from quieter voices in the room. */
  level?: () => number
  /** An echo-cancelled microphone track to listen through, when the browser supports it. */
  track?: () => MediaStreamTrack | null
}): WakeHandle {
  const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
  if (!SR) { opts.onError('"Hey Jarvis" needs Chrome or Edge on a computer. Tap the mic instead.'); return { stop() {}, pause() {}, resume() {}, arm() {} } }
  // "Hey Jarvis" (or ok/yo/hi Jarvis), or "Jarvis" as the very first word heard. A bare "Jarvis"
  // in the middle of a conversation in the room doesn't wake him.
  const WAKE = /(?:^\s*|\b(?:hey|hi|okay|ok|yo)[\s,]+)(?:jarvis|jervis|jarvas|charvis|javis|jarvise)\b[\s,.!?]*/i
  let rec: any = null
  let stopped = false
  let paused = false
  let full = ''        // everything heard in the current recognition session
  let consumed = 0     // part of `full` already used by an earlier command
  let wakeIdx = -1     // where the command starts in `full`, -1 when not armed
  let carry = ''       // command words heard before the browser restarted the session
  let command = ''
  let armedAt = 0
  let lastWord = 0
  let restartTimer: number | undefined
  let armWindow = 0
  let langNow = 'en-CA'
  // Loudness gate: remember how loud Omar was when he said "Jarvis", then ignore
  // speech that is much quieter (a whisper next to him, a TV, someone across the room).
  const samples: { t: number; v: number }[] = []
  let voiceLevel = 0
  const peak = (ms: number) => { const since = Date.now() - ms; let m = 0; for (const x of samples) if (x.t >= since && x.v > m) m = x.v; return m }
  const sampler = opts.level ? window.setInterval(() => {
    const now = Date.now()
    samples.push({ t: now, v: opts.level!() })
    while (samples.length && samples[0].t < now - 2500) samples.shift()
  }, 50) : 0
  let trackBad = false     // the echo-cancelled track didn't work here: use the normal mic
  let usedTrack = false, sessionStart = 0, quickEnds = 0, heardSome = false  // a reply window after Jarvis answers; 0 means the normal wake-word wait

  const disarm = () => { armWindow = 0; armedAt = 0; wakeIdx = -1; carry = ''; command = ''; consumed = full.length; opts.onArmed(false) }
  const tick = window.setInterval(() => {
    if (!armedAt) return
    const now = Date.now()
    // Room to think mid-sentence: a command ends after 3.5 s of quiet. Over music the
    // room is never quiet, so then it also ends 10 s after "Hey Jarvis".
    const busy = opts.busy?.() || false
    const gap = opts.settled?.(command) ? 1500 : 3500
    if (command && (now - lastWord > gap || (busy && now - armedAt > 10000))) { const t = command; disarm(); opts.onCommand(t) }
    else if (!command && now - armedAt > (armWindow || 12000)) disarm()
  }, 150)

  const start = () => {
    if (stopped || paused) return
    full = ''; consumed = 0
    if (armedAt) { carry = command; wakeIdx = 0 }
    rec = new SR()
    rec.lang = langNow
    rec.continuous = true
    rec.interimResults = true
    rec.onresult = (e: any) => {
      // Android repeats earlier phrases inside later results: keep only results that add new words
      let out = ''
      for (let i = 0; i < e.results.length; i++) {
        const t = String(e.results[i][0].transcript || '').trim()
        if (!t) continue
        if (out && t.toLowerCase().startsWith(out.toLowerCase())) out = t
        else if (!out.toLowerCase().endsWith(t.toLowerCase())) out = `${out} ${t}`.trim()
      }
      full = out
      heardSome = true
      const prevWord = lastWord
      lastWord = Date.now()
      if (!armedAt) {
        const rest = full.slice(consumed)
        if (opts.onHint && /\b(?:jar|jer|charv|javi)/i.test(rest.slice(-40))) opts.onHint()
        const m = rest.match(WAKE)
        if (!m) return
        armedAt = Date.now()
        // No reliable reading (meter asleep, music playing): don't gate this command
        voiceLevel = samples.length && samples[samples.length - 1].v >= 0 ? Math.min(Math.max(peak(1500), 0.06), 0.5) : 0
        wakeIdx = consumed + (m.index || 0) + m[0].length
        opts.onArmed(true)
      }
      // Words that arrive while the room is much quieter than Omar's own voice are someone else
      if (opts.level && voiceLevel && command && samples.length && samples[samples.length - 1].v >= 0 && peak(800) < voiceLevel * 0.3) { lastWord = prevWord; return }
      command = `${carry} ${full.slice(Math.max(0, wakeIdx))}`.replace(/\s+/g, ' ').replace(/^[\s,.!?]+/, '').trim()
      opts.onHeard(command)
      const q = command && opts.quick?.(command)
      if (q) { disarm(); opts.onCommand(q) }
    }
    rec.onerror = (e: any) => {
      if (e?.error === 'language-not-supported') langNow = 'en-US'
      if (usedTrack && !['no-speech', 'aborted'].includes(e?.error)) trackBad = true
      if (e?.error === 'not-allowed' || e?.error === 'service-not-allowed') { stopped = true; opts.onError('Allow microphone access for this site to use "Hey Jarvis".') }
    }
    rec.onend = () => {
      // A track session that keeps dying straight away without hearing anything: fall back to the plain mic
      if (usedTrack && !heardSome && Date.now() - sessionStart < 1500) { if (++quickEnds >= 2) trackBad = true } else quickEnds = 0
      rec = null; if (!stopped && !paused) restartTimer = window.setTimeout(start, 200) }
    // Newer Chrome can listen through an echo-cancelled mic track, which filters out
    // sound the computer itself is playing (music, Jarvis). Older browsers ignore it.
    const track = trackBad ? null : opts.track?.() || null
    usedTrack = !!track; sessionStart = Date.now(); heardSome = false
    try { if (track) rec.start(track); else rec.start() }
    catch {
      try { rec.start() } catch { restartTimer = window.setTimeout(start, 800) }
    }
  }
  start()
  return {
    stop() { stopped = true; clearInterval(tick); if (sampler) clearInterval(sampler); clearTimeout(restartTimer); try { rec?.abort() } catch { /* */ } },
    pause() { paused = true; if (armedAt) { armedAt = 0; wakeIdx = -1; carry = ''; command = ''; opts.onArmed(false) } clearTimeout(restartTimer); try { rec?.abort() } catch { /* */ } },
    resume() { if (stopped || !paused) return; paused = false; if (!rec) start() },
    arm(ms: number) {
      if (stopped || paused || armedAt) return
      armWindow = ms; armedAt = Date.now(); lastWord = armedAt
      voiceLevel = voiceLevel ? Math.max(voiceLevel * 0.8, 0.06) : 0
      wakeIdx = full.length; consumed = full.length; carry = ''; command = ''
      opts.onArmed(true)
    },
  }
}
