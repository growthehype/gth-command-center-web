import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Mic, X, Settings2, Square, ArrowUp, Check, KeyRound, Radio } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAppStore } from '@/lib/store'
import { primeSpeech, listen, canListen, type ListenHandle } from '@/lib/voice'
import { speakJarvis, stopJarvis, primeAudio, voiceLevel, startWake, resetVoiceProblems, JARVIS_VOICES, savedJarvisVoice, saveJarvisVoice, type WakeHandle, type VoiceProblem } from '@/lib/jarvis-audio'
import Reactor, { type ReactorState } from '@/components/jarvis/Reactor'
import CountUp from '@/components/ui/CountUp'

type Hud = {
  today: string
  mrr: number; arr: number; paying_clients: number; mrr_by_client: { client: string; monthly: number; kind: string }[]
  collected_this_month: string; collected_since_start: number; first_month: string | null; monthly: { month: string; collected: number }[]
  wins_this_month: string[]; tasks_done_this_month: number
  needs_you: { text: string; client: string | null; overdue: boolean; priority: string | null }[]; needs_you_count: number; waiting_count: number
  unpaid: { count: number; total: number }
  active_clients: number; prospects: number
  events: { title: string; when: string; start: string | null }[]
  activity: { text: string; at: string }[]
}
type Turn = { role: 'user' | 'assistant'; content: string }
type VoiceStatus = { configured: boolean; ok?: boolean; tier?: string | null; used?: number | null; limit?: number | null; from_env?: boolean } | null

const PREF = 'gth_jarvis_prefs'
const loadPrefs = () => { try { return { wake: true, greet: true, ...JSON.parse(localStorage.getItem(PREF) || '{}') } } catch { return { wake: true, greet: true } } }
const savePrefs = (p: any) => { try { localStorage.setItem(PREF, JSON.stringify(p)) } catch { /* private mode */ } }

const SUGGESTIONS = ['Recap today', "What's on my calendar today?", "What's outstanding today?", "What's our MRR since starting?"]
const PROBLEM: Record<string, string> = {
  no_key: 'Using the device voice. Add your ElevenLabs key in settings for the Jarvis voice.',
  bad_key: 'ElevenLabs rejected the saved key. Paste a new one in settings.',
  out_of_credits: 'ElevenLabs credits are used up for this month. Using the device voice.',
  voice_needs_plan: 'That voice needs a paid ElevenLabs plan. Pick Daniel or George, or upgrade.',
  not_owner: 'The Jarvis voice is only set up for Omar\'s account.',
  tts_failed: 'ElevenLabs didn\'t answer. Using the device voice for now.',
}

const money = (n: number) => '$' + Math.round(n).toLocaleString('en-CA')
const timeOf = (iso: string | null, when: string) => iso ? new Date(iso).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Edmonton' }).replace('a.m.', 'am').replace('p.m.', 'pm') : /all day/.test(when) ? 'All day' : when
const greetingWord = () => { const h = Number(new Intl.DateTimeFormat('en-CA', { hour: 'numeric', hour12: false, timeZone: 'America/Edmonton' }).format(new Date())); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening' }

async function api(body: any) {
  const { data: { session } } = await supabase.auth.getSession()
  const r = await fetch('/api/voice', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'Command Center did not answer.')
  return j
}

export default function Jarvis() {
  const store = useAppStore() as any
  const [state, setState] = useState<ReactorState>('boot')
  const [hud, setHud] = useState<Hud | null>(null)
  const [hudErr, setHudErr] = useState('')
  const [heard, setHeard] = useState('')
  const [answer, setAnswer] = useState('')
  const [chunk, setChunk] = useState<{ i: number; parts: string[] }>({ i: -1, parts: [] })
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [history, setHistory] = useState<Turn[]>([])
  const [typed, setTyped] = useState('')
  const [prefs, setPrefs] = useState(loadPrefs)
  const [voiceId, setVoiceId] = useState(savedJarvisVoice)
  const [settings, setSettings] = useState(false)
  const [vstatus, setVstatus] = useState<VoiceStatus>(null)
  const [keyInput, setKeyInput] = useState('')
  const [keyMsg, setKeyMsg] = useState('')
  const [wakeOn, setWakeOn] = useState(false)
  const [clock, setClock] = useState(new Date())
  const wakeRef = useRef<WakeHandle | null>(null)
  const listenRef = useRef<ListenHandle | null>(null)
  const reqRef = useRef(0)
  const micLevel = useRef(0)
  const micStop = useRef<() => void>(() => {})
  const stateRef = useRef(state)
  stateRef.current = state

  const close = useCallback(() => store.setCurrentPage?.('home'), [store])

  const loadHud = useCallback(() => api({ mode: 'hud' }).then(setHud).then(() => setHudErr('')).catch(e => setHudErr(e.message)), [])
  useEffect(() => { loadHud(); const t = setInterval(loadHud, 120000); return () => clearInterval(t) }, [loadHud])
  useEffect(() => { const t = setInterval(() => setClock(new Date()), 1000); return () => clearInterval(t) }, [])
  useEffect(() => { api({ mode: 'voice_status' }).then(setVstatus).catch(() => setVstatus(null)) }, [])

  // Teardown
  useEffect(() => () => { reqRef.current++; stopJarvis(); wakeRef.current?.stop(); listenRef.current?.stop(false); micStop.current() }, [])

  const level = useCallback(() => (stateRef.current === 'speaking' ? voiceLevel() : micLevel.current), [])

  /** Mic loudness for the reactor while listening. Purely visual. */
  const openMicMeter = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      const AC = window.AudioContext || (window as any).webkitAudioContext
      const ac = new AC()
      const an = ac.createAnalyser(); an.fftSize = 512
      ac.createMediaStreamSource(stream).connect(an)
      const buf = new Uint8Array(an.fftSize)
      let raf = 0
      const loop = () => {
        an.getByteTimeDomainData(buf)
        let s = 0; for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; s += v * v }
        micLevel.current = Math.min(1, Math.sqrt(s / buf.length) * 5)
        raf = requestAnimationFrame(loop)
      }
      loop()
      micStop.current = () => { cancelAnimationFrame(raf); stream.getTracks().forEach(t => t.stop()); ac.close().catch(() => {}) }
    } catch { /* meter is optional */ }
  }

  const backToIdle = useCallback(() => {
    setState('idle')
    if (wakeRef.current) wakeRef.current.resume()
  }, [])

  const say = useCallback(async (text: string) => {
    wakeRef.current?.pause()
    setChunk({ i: -1, parts: [] })
    const r = await speakJarvis(text, {
      voiceId,
      onStart: () => setState('speaking'),
      onChunk: (i, parts) => setChunk({ i, parts }),
      onProblem: p => setNote(PROBLEM[p as Exclude<VoiceProblem, ''>] || ''),
    })
    if (r !== 'stopped') { setChunk(c => ({ ...c, i: c.parts.length })); backToIdle() }
  }, [voiceId, backToIdle])

  const halt = useCallback(() => {
    reqRef.current++
    stopJarvis()
    listenRef.current?.stop(false); listenRef.current = null
    setChunk(c => ({ ...c, i: c.parts.length }))
    backToIdle()
  }, [backToIdle])

  const ask = useCallback(async (question: string) => {
    const q = question.trim()
    if (!q) return
    stopJarvis(); listenRef.current?.stop(false); listenRef.current = null
    wakeRef.current?.pause()
    const my = ++reqRef.current
    setError(''); setNote(n => (n.startsWith('Using the device') || n.startsWith('That voice') ? n : '')); setHeard(q); setAnswer(''); setChunk({ i: -1, parts: [] }); setState('thinking')
    try {
      const j = await api({ question: q, persona: 'jarvis', history, now: new Date().toLocaleString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Edmonton' }) })
      if (my !== reqRef.current) return
      setAnswer(j.answer)
      setHistory(h => [...h, { role: 'user' as const, content: q }, { role: 'assistant' as const, content: j.answer }].slice(-8))
      if (j.changed?.length) { store.refreshTasks?.(); store.refreshProjects?.(); store.refreshActivity?.(); store.refreshClients?.(); loadHud() }
      await say(j.answer)
    } catch (e: any) {
      if (my !== reqRef.current) return
      setError(e.message); backToIdle()
    }
  }, [history, say, store, loadHud, backToIdle])

  const askRef = useRef(ask)
  askRef.current = ask
  const startWakeWord = useCallback(() => {
    if (wakeRef.current) return
    wakeRef.current = startWake({
      onArmed: on => { if (on) { stopJarvis(); setHeard(''); setState('armed') } else if (stateRef.current === 'armed') setState('idle') },
      onHeard: t => setHeard(t),
      onCommand: t => askRef.current(t),
      onError: m => { setNote(m); wakeRef.current?.stop(); wakeRef.current = null; setWakeOn(false) },
    })
    setWakeOn(true)
  }, [])
  const stopWakeWord = () => { wakeRef.current?.stop(); wakeRef.current = null; setWakeOn(false) }

  const pushToTalk = () => {
    if (state === 'listening') { listenRef.current?.stop(true); return }
    if (!canListen()) { setNote('Voice input needs Chrome, Edge or Safari. Type below instead.'); return }
    stopJarvis(); reqRef.current++
    wakeRef.current?.pause()
    primeAudio(); primeSpeech()
    setError(''); setHeard(''); setState('listening')
    listenRef.current = listen({
      onUpdate: t => setHeard(t),
      onDone: t => { listenRef.current = null; if (t) ask(t); else backToIdle() },
      onError: m => { listenRef.current = null; setError(m); backToIdle() },
    })
  }

  /** First tap: unlock audio and mic, then greet. */
  const powerUp = async () => {
    primeAudio(); primeSpeech()
    setState('idle')
    openMicMeter()
    if (prefs.wake) startWakeWord()
    if (prefs.greet) {
      const h = hud
      const bits: string[] = []
      if (h) {
        const today = h.events.length
        bits.push(today ? `You have ${today} ${today === 1 ? 'meeting' : 'meetings'} today` : 'Your calendar is clear today')
        bits.push(h.needs_you_count ? `and ${h.needs_you_count} ${h.needs_you_count === 1 ? 'thing needs' : 'things need'} you.` : 'and nothing urgent needs you.')
      }
      const line = `${greetingWord()}, Omar. All systems are online. ${bits.join(' ')}`.trim()
      setAnswer(line); setHeard('')
      await say(line)
    }
  }

  // Keyboard: space to talk, Escape to stop or leave
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.key === 'Escape') { if (settings) setSettings(false); else if (stateRef.current === 'idle' || stateRef.current === 'boot') close(); else halt() }
      if (e.code === 'Space' && stateRef.current !== 'boot') { e.preventDefault(); pushToTalk() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const pickVoice = (id: string) => { setVoiceId(id); saveJarvisVoice(id); resetVoiceProblems(); setNote('') }
  const sample = (id: string) => { pickVoice(id); speakJarvis('Good afternoon, Omar. Your rundown is ready whenever you are.', { voiceId: id, onProblem: p => setNote(PROBLEM[p as Exclude<VoiceProblem, ''>] || '') }) }
  const saveKey = async (clear = false) => {
    setKeyMsg('')
    try {
      const j = await api({ mode: 'set_key', key: clear ? '' : keyInput.trim() })
      setKeyInput(''); resetVoiceProblems(); setNote('')
      setKeyMsg(j.saved ? 'Saved. Jarvis will use your ElevenLabs voice.' : 'Key removed.')
      api({ mode: 'voice_status' }).then(setVstatus).catch(() => {})
    } catch (e: any) { setKeyMsg(e.message) }
  }
  const setPref = (k: 'wake' | 'greet', v: boolean) => {
    const p = { ...prefs, [k]: v }; setPrefs(p); savePrefs(p)
    if (k === 'wake') { if (v && state !== 'boot') startWakeWord(); if (!v) stopWakeWord() }
  }

  const statusLabel = state === 'boot' ? 'Standing by' : state === 'armed' ? 'Listening' : state === 'listening' ? 'Listening' : state === 'thinking' ? 'Checking the Command Center' : state === 'speaking' ? 'Speaking' : wakeOn ? 'Say "Hey Jarvis"' : 'Tap the mic or press space'
  const parts = chunk.parts.length ? chunk.parts : answer ? [answer] : []
  const maxMonth = useMemo(() => Math.max(1, ...(hud?.monthly || []).map(m => m.collected)), [hud])
  const usedPct = vstatus?.limit ? Math.min(100, Math.round(((vstatus.used || 0) / vstatus.limit) * 100)) : null
  const voiceName = JARVIS_VOICES.find(v => v.id === voiceId)?.name || 'Daniel'
  const date = clock.toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'America/Edmonton' })
  const time = clock.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: 'America/Edmonton' }).replace('a.m.', 'AM').replace('p.m.', 'PM')

  const screen = (
    <div className={`jv is-${state}`} role="dialog" aria-modal="true" aria-label="Jarvis">
      <div className="jv-grid" aria-hidden="true" />
      <header className="jv-top">
        <div className="jv-brand">
          <span className="jv-mark">J.A.R.V.I.S.</span>
          <span className="jv-sub">Grow The Hype · Command Center</span>
        </div>
        <div className="jv-clock"><span>{time}</span><em>{date}</em></div>
        <div className="jv-topr">
          <span className={`jv-chip ${vstatus?.configured && vstatus.ok !== false ? 'is-ok' : ''}`}><i />Voice · {vstatus?.configured && vstatus.ok !== false ? voiceName : 'Device'}</span>
          <span className={`jv-chip ${wakeOn ? 'is-ok' : ''}`}><i />Wake word · {wakeOn ? 'On' : 'Off'}</span>
          <button className="jv-icon" onClick={() => setSettings(s => !s)} aria-label="Jarvis settings"><Settings2 size={16} /></button>
          <button className="jv-icon" onClick={close} aria-label="Close Jarvis"><X size={17} /></button>
        </div>
      </header>

      <main className="jv-main">
        <aside className="jv-col">
          <Panel label="Today" meta={hud ? `${hud.events.length} on calendar` : ''}>
            {!hud ? <Skel /> : hud.events.length ? (
              <ul className="jv-list">{hud.events.slice(0, 6).map((e, i) => <li key={i}><b>{timeOf(e.start, e.when)}</b><span>{e.title}</span></li>)}</ul>
            ) : <p className="jv-quiet">Nothing on the calendar today.</p>}
          </Panel>
          <Panel label="Needs you" meta={hud ? `${hud.needs_you_count} due · ${hud.waiting_count} waiting` : ''}>
            {!hud ? <Skel /> : hud.needs_you.length ? (
              <ul className="jv-list is-tasks">{hud.needs_you.map((t, i) => <li key={i} className={t.overdue ? 'is-late' : ''}><b>{t.overdue ? 'Late' : 'Today'}</b><span>{t.text}{t.client && <em>{t.client}</em>}</span></li>)}</ul>
            ) : <p className="jv-quiet">You're clear for today.</p>}
          </Panel>
        </aside>

        <section className="jv-centre">
          <div className="jv-reactor-wrap">
            <Reactor state={state} level={level} />
            {state === 'boot' && (
              <button className="jv-power" onClick={powerUp}>
                <span>Initialize</span>
                <em>Turns on voice and the "Hey Jarvis" wake word</em>
              </button>
            )}
          </div>
          <p className="jv-status" aria-live="polite"><Radio size={12} /> {statusLabel}</p>
          <div className="jv-dialog">
            {heard && <p className="jv-heard">“{heard}”</p>}
            {state === 'thinking' && <div className="jv-scan"><i /></div>}
            {parts.length > 0 && state !== 'thinking' && (
              <p className="jv-answer">{parts.map((p, i) => <span key={i} className={state === 'speaking' ? (i === chunk.i ? 'is-now' : i > chunk.i ? 'is-next' : '') : ''}>{p} </span>)}</p>
            )}
            {error && <p className="jv-err">{error}</p>}
            {note && !error && <p className="jv-note">{note}</p>}
          </div>
        </section>

        <aside className="jv-col">
          <Panel label="Recurring revenue" meta={hud ? `${hud.paying_clients} paying clients` : ''}>
            {!hud ? <Skel /> : <>
              <div className="jv-big"><CountUp value={hud.mrr} format={money} /><em>/ month</em></div>
              <div className="jv-row"><span>Annual run rate</span><b>{money(hud.arr)}</b></div>
              <div className="jv-row"><span>Collected since {hud.first_month ? new Date(hud.first_month + '-15').toLocaleDateString('en-CA', { month: 'short', year: 'numeric' }) : 'the start'}</span><b>{money(hud.collected_since_start)}</b></div>
              {hud.monthly.length > 1 && (
                <div className="jv-bars" role="img" aria-label="Money collected each month">
                  {hud.monthly.map(m => <span key={m.month} title={`${m.month}: ${money(m.collected)}`}><i style={{ height: `${Math.max(3, (m.collected / maxMonth) * 100)}%` }} /><em>{new Date(m.month + '-15').toLocaleDateString('en-CA', { month: 'narrow' })}</em></span>)}
                </div>
              )}
            </>}
          </Panel>
          <Panel label="This month" meta={hud ? `${hud.collected_this_month} collected` : ''}>
            {!hud ? <Skel /> : <>
              <div className="jv-stats">
                <div><b>{hud.tasks_done_this_month}</b><span>Tasks done</span></div>
                <div><b>{hud.active_clients}</b><span>Active clients</span></div>
                <div><b>{hud.unpaid.count ? money(hud.unpaid.total) : '$0'}</b><span>Awaiting payment</span></div>
              </div>
              {hud.wins_this_month.length > 0 && <ul className="jv-wins">{hud.wins_this_month.slice(0, 3).map((w, i) => <li key={i}>{w.replace(/^([^:]+):\s*/, '$1 · ').slice(0, 120)}</li>)}</ul>}
            </>}
          </Panel>
        </aside>
      </main>

      <footer className="jv-dock">
        <div className="jv-suggest">{SUGGESTIONS.map(s => <button key={s} disabled={state === 'boot'} onClick={() => ask(s)}>{s}</button>)}</div>
        <div className="jv-controls">
          {(state === 'speaking' || state === 'thinking') && <button className="jv-stop" onClick={halt}><Square size={12} /> Stop</button>}
          <button className={`jv-mic ${state === 'listening' || state === 'armed' ? 'is-on' : ''}`} onClick={pushToTalk} disabled={state === 'boot'} aria-label={state === 'listening' ? 'Done talking' : 'Talk to Jarvis'}><Mic size={20} /></button>
          <form className="jv-type" onSubmit={e => { e.preventDefault(); const q = typed; setTyped(''); primeAudio(); ask(q) }}>
            <input value={typed} onChange={e => setTyped(e.target.value)} placeholder="Or type to Jarvis" aria-label="Type to Jarvis" disabled={state === 'boot'} />
            <button type="submit" disabled={!typed.trim()} aria-label="Send"><ArrowUp size={15} /></button>
          </form>
        </div>
        {hudErr && <p className="jv-err jv-hud-err">{hudErr}</p>}
      </footer>

      {settings && (
        <div className="jv-settings" role="dialog" aria-label="Jarvis settings">
          <div className="jv-set-head"><span>Settings</span><button className="jv-icon" onClick={() => setSettings(false)} aria-label="Close settings"><X size={15} /></button></div>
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
          <h4>Behaviour</h4>
          <label className="jv-toggle"><input type="checkbox" checked={prefs.wake} onChange={e => setPref('wake', e.target.checked)} /><span>Listen for "Hey Jarvis"</span></label>
          <label className="jv-toggle"><input type="checkbox" checked={prefs.greet} onChange={e => setPref('greet', e.target.checked)} /><span>Greet me when Jarvis starts</span></label>
          <p className="jv-hint">Space bar to talk. Escape to stop.</p>
        </div>
      )}
    </div>
  )
  return createPortal(screen, document.body)
}

function Panel({ label, meta, children }: { label: string; meta?: string; children: React.ReactNode }) {
  return (
    <section className="jv-panel">
      <header><span>{label}</span>{meta && <em>{meta}</em>}</header>
      {children}
    </section>
  )
}
const Skel = () => <div className="jv-skel"><i /><i /><i /></div>
