// Which microphone the CRM listens through. Browsers use the system default unless
// told otherwise, which is often a webcam mic. Omar can pick one in Jarvis settings;
// until he does, a proper mic (a HyperX, a headset, a USB mic) wins over a webcam.
const KEY = 'gth_mic_device'

export type Mic = { id: string; label: string }

export function savedMicId(): string {
  try { return localStorage.getItem(KEY) || '' } catch { return '' }
}
export function saveMicId(id: string) {
  try { if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY) } catch { /* private window */ }
  window.dispatchEvent(new Event('gth-mic-changed'))
}

const PREFERRED = /hyperx|quadcast|solocast|duocast/i
const GOOD = /headset|usb|yeti|shure|rode|blue|fifine|wave|at2020|podmic|focusrite|scarlett|audio interface/i
const WEBCAM = /webcam|camera|\bcam\b|brio|c9\d\d|c6\d\d|kiyo|facecam|integrated|built-in|macbook/i

/** Audio inputs the browser can see. Names only show once the mic has been allowed. */
export async function listMics(): Promise<Mic[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return []
  const all = await navigator.mediaDevices.enumerateDevices().catch(() => [] as MediaDeviceInfo[])
  return all.filter(d => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'communications')
    .map(d => ({ id: d.deviceId, label: d.label || 'Microphone' }))
}

/** The device to use: Omar's pick if it is plugged in, otherwise the best one we can find. */
export async function chosenMicId(): Promise<string> {
  const mics = await listMics()
  const saved = savedMicId()
  if (saved && mics.some(m => m.id === saved)) return saved
  const real = mics.filter(m => m.id !== 'default')
  const best = real.find(m => PREFERRED.test(m.label)) || real.find(m => GOOD.test(m.label) && !WEBCAM.test(m.label))
  return best?.id || ''
}

/** Open the chosen microphone. Falls back to the system default if that device is gone. */
export async function openMic(extra: MediaTrackConstraints = {}): Promise<MediaStream> {
  const id = await chosenMicId()
  if (id) {
    try { return await navigator.mediaDevices.getUserMedia({ audio: { ...extra, deviceId: { exact: id } } }) }
    catch { /* unplugged or busy: use the default below */ }
  }
  return navigator.mediaDevices.getUserMedia({ audio: extra })
}

/**
 * Start a SpeechRecognition through the chosen mic. Newer Chrome and Edge can listen
 * through a specific mic track; older browsers ignore it and use the default mic.
 * Returns a function that releases the mic.
 */
const PHONE = typeof navigator !== 'undefined' && (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || ((navigator as any).maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent)))

export async function startRecognition(rec: any, track?: MediaStreamTrack | null): Promise<() => void> {
  let own: MediaStream | null = null
  let t = track && track.readyState === 'live' ? track : null
  // Phones: start right away, inside the tap (iPhone refuses to listen if we wait for anything first),
  // and leave the mic choice to the phone (one mic, or whatever is plugged in)
  if (PHONE && !t) { rec.start(); return () => {} }
  if (!t) {
    try { if (await chosenMicId()) { own = await openMic({ echoCancellation: true, noiseSuppression: true }); t = own.getAudioTracks()[0] || null } }
    catch { t = null }
  }
  const release = () => { own?.getTracks().forEach(x => x.stop()); own = null }
  try { if (t) rec.start(t); else rec.start() }
  catch (e) {
    if (!t) { release(); throw e }
    release()
    rec.start()  // this browser can't take a track: plain default mic
  }
  return release
}
