// Phone listening. The browser's own speech recognition is unreliable on phones: on
// iPhone it often won't run at all from a home-screen app, and on Android it stops
// and restarts (with a beep) every few seconds. So on a phone Jarvis records the
// question himself, notices when Omar stops talking, and has it transcribed on the
// server (ElevenLabs Scribe, which also knows the client names).
import type { ListenHandle } from './voice'

const MAX_MS = 45000          // longest question
const WAIT_FOR_SPEECH_MS = 9000
const END_SILENCE_MS = 1150   // quiet this long after speaking = done
const THINK_SILENCE_MS = 2200 // a short phrase so far: allow a longer pause to think

let sharedCtx: AudioContext | null = null
function audioCtx(): AudioContext | null {
  const AC = window.AudioContext || (window as any).webkitAudioContext
  if (!AC) return null
  if (!sharedCtx || sharedCtx.state === 'closed') sharedCtx = new AC()
  sharedCtx.resume?.().catch(() => {})
  return sharedCtx
}
/** Call from a tap so the phone lets us measure the mic later (follow-up questions). */
export function primeRecorder() { audioCtx() }

export function canRecord() {
  return typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof (window as any).MediaRecorder !== 'undefined'
}

function pickMime() {
  const MR = (window as any).MediaRecorder
  for (const m of ['audio/webm;codecs=opus', 'audio/mp4', 'audio/mp4;codecs=mp4a.40.2', 'audio/aac', 'audio/ogg;codecs=opus', 'audio/webm']) {
    try { if (MR.isTypeSupported?.(m)) return m } catch { /* keep looking */ }
  }
  return ''
}

async function toBase64(blob: Blob) {
  const buf = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
  return btoa(bin)
}

/**
 * Record one question. onUpdate shows a placeholder while recording; onCaptured fires
 * when he has stopped talking (the app can show "thinking"); onDone gets the text.
 */
export function recordListen(opts: {
  onUpdate: (text: string, msLeft: number) => void
  onDone: (text: string) => void
  onError: (msg: string) => void
  onCaptured?: () => void
  onLevel?: (v: number) => void
  transcribe: (audioBase64: string, mime: string) => Promise<string>
  /** how long to wait for him to start talking */
  waitMs?: number
}): ListenHandle {
  let finished = false
  let stream: MediaStream | null = null
  let rec: MediaRecorder | null = null
  let tick: number | undefined
  let src: MediaStreamAudioSourceNode | null = null
  const chunks: Blob[] = []
  const started = Date.now()
  let sendIt = true
  let heardSpeech = false
  let forced = false   // Omar tapped Done: send whatever was recorded

  const cleanup = () => {
    if (tick) clearInterval(tick)
    try { src?.disconnect() } catch { /* */ }
    // Release the mic right away: on iPhone an open mic makes Jarvis's voice quiet
    stream?.getTracks().forEach(t => t.stop())
    stream = null
  }
  const fail = (msg: string) => { if (finished) return; finished = true; cleanup(); opts.onError(msg) }

  const stop = (send = true) => {
    if (finished) return
    sendIt = send
    if (rec && rec.state !== 'inactive') { try { rec.stop() } catch { cleanup(); finished = true; opts.onDone('') } }
    else { finished = true; cleanup(); opts.onDone('') }
  }

  // Ask for the mic inside the tap (iPhone needs that the first time)
  const ctx = audioCtx()
  navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then(s => {
    if (finished) { s.getTracks().forEach(t => t.stop()); return }
    stream = s
    const mime = pickMime()
    try { rec = mime ? new MediaRecorder(s, { mimeType: mime }) : new MediaRecorder(s) }
    catch { return fail('This phone could not start recording. Update the browser and try again.') }
    rec.ondataavailable = e => { if (e.data?.size) chunks.push(e.data) }
    rec.onstop = async () => {
      if (finished) return
      cleanup()
      const type = rec?.mimeType || mime || 'audio/webm'
      const blob = new Blob(chunks, { type })
      if (!sendIt || !(heardSpeech || forced) || blob.size < 1500) { finished = true; opts.onDone(''); return }
      opts.onCaptured?.()
      try {
        const text = await opts.transcribe(await toBase64(blob), type)
        finished = true
        opts.onDone(text.trim())
      } catch (e: any) { finished = true; opts.onError(e?.message || 'Could not hear that. Try again.') }
    }
    rec.start(250)

    // Voice detection: learn the room's noise for a moment, then watch for speech and the pause after it
    let analyser: AnalyserNode | null = null
    const data = new Float32Array(1024)
    if (ctx) {
      try {
        src = ctx.createMediaStreamSource(s)
        analyser = ctx.createAnalyser(); analyser.fftSize = 1024
        src.connect(analyser)
      } catch { analyser = null }
    }
    let floor = 0, floorN = 0
    let voiced = 0
    let lastVoice = 0
    tick = window.setInterval(() => {
      const now = Date.now()
      const left = MAX_MS - (now - started)
      opts.onUpdate('', Math.max(0, left))
      if (left <= 0) return stop(true)
      let level = -1
      if (analyser && ctx?.state === 'running') {
        analyser.getFloatTimeDomainData(data)
        let sum = 0; for (let i = 0; i < data.length; i++) sum += data[i] * data[i]
        level = Math.sqrt(sum / data.length)
      }
      if (level < 0) {
        // Can't measure here: assume speech and stop on the Done tap or the time limit
        heardSpeech = true
        return
      }
      opts.onLevel?.(Math.min(1, level * 8))
      if (now - started < 350) { floor = (floor * floorN + level) / ++floorN; return }
      const threshold = Math.max(floor * 2.6, 0.012)
      if (level > threshold) { voiced += 50; lastVoice = now; if (voiced >= 150) heardSpeech = true }
      else if (!heardSpeech) { voiced = Math.max(0, voiced - 25); floor = floor * 0.98 + level * 0.02 }
      if (!heardSpeech && now - started > (opts.waitMs || WAIT_FOR_SPEECH_MS)) return stop(false)
      const spoke = lastVoice - started
      if (heardSpeech && lastVoice && now - lastVoice > (spoke < 2500 ? THINK_SILENCE_MS : END_SILENCE_MS)) return stop(true)
    }, 50)
  }).catch((e: any) => {
    const n = String(e?.name || '')
    fail(n === 'NotAllowedError' || n === 'SecurityError'
      ? 'Allow the microphone for this site (Settings, then the browser, then Microphone), then tap the mic again.'
      : n === 'NotFoundError' ? 'No microphone found on this phone.' : 'The microphone is busy. Close other apps using it and try again.')
  })

  return { stop: (send = true) => { forced = send; stop(send) } }
}
