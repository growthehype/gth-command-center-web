import { memo, useEffect, useRef, useState } from 'react'
import { Maximize2, Minimize2, RotateCcw } from 'lucide-react'
import AgentAvatar, { LOOKS, NICK, CREW_NAME, type AgentKey } from '../AgentAvatar'
import { ORDER, plan, actLabel, SHORT, jobAge, jobLine, type Act, type Job } from './sim'
import { IS_TOUCH_DEVICE } from '@/lib/device'
import type { OfficeEngine } from './engine'

export type Mate = { id: AgentKey; name: string; role: string; count: number; headline?: string; score?: number | null; job?: Job | null }
type Props = {
  team: Mate[]; now: Date; live: { id: AgentKey; text: string; now: boolean } | null; status: string; talking: AgentKey[]
  snowing: boolean; paused: boolean
  onOpen: (id: AgentKey) => void; onCore: () => void; onMode: (m: '2d' | '3d') => void; onSlow: () => void
}

/** The office in real 3D (three.js, loaded only when this view opens). */
function Office3D({ team, now, live, status, talking, snowing, paused, onOpen, onCore, onMode, onSlow }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const eng = useRef<OfficeEngine | null>(null)
  const cb = useRef({ onOpen, onCore, onSlow }); cb.current = { onOpen, onCore, onSlow }
  const [ready, setReady] = useState(false)
  // who's in, who's where, and what they're working on: opened from the numbers
  const [panel, setPanel] = useState<null | 'all' | 'now' | 'desk' | 'break' | 'week'>(null)
  // "Play a day": a whole workday in about 90 seconds
  const [demo, setDemo] = useState<number | null>(null)
  const [demoNow, setDemoNow] = useState<Date | null>(null)
  useEffect(() => {
    if (demo == null) { setDemoNow(null); return }
    const start = new Date(now); start.setHours(7, 0, 0, 0)
    if (start.getDay() === 0) start.setDate(start.getDate() + 1)
    if (start.getDay() === 6) start.setDate(start.getDate() + 2)
    const tick = () => { const t = new Date(start.getTime() + (performance.now() - demo) * 430); if (t.getHours() >= 20) { setDemo(null); return } setDemoNow(t) }
    tick(); const iv = setInterval(tick, 250); return () => clearInterval(iv)
  }, [demo]) // eslint-disable-line react-hooks/exhaustive-deps
  const t = demoNow || now
  // while a day is playing it's a show, so today's real jobs step aside
  const crew = demo != null ? team.map(m => ({ ...m, job: null })) : team

  useEffect(() => {
    let dead = false
    import('./engine').then(m => {
      if (dead || !host.current) return
      try {
        eng.current = new m.OfficeEngine(host.current, { touch: IS_TOUCH_DEVICE, onOpen: id => cb.current.onOpen(id), onCore: () => cb.current.onCore(), onSlow: () => cb.current.onSlow() })
        setReady(true)
      } catch { cb.current.onSlow() }
    }).catch(() => cb.current.onSlow())
    return () => { dead = true; eng.current?.dispose(); eng.current = null }
  }, [])
  useEffect(() => { eng.current?.set({ team: crew, t, speed: demo != null ? 5.2 : 1, live: null, status, talking, snowing, paused }) })

  const acts = crew.map(m => plan(m.id, t, m.job).act), desk = (a: Act) => a === 'desk' || a === 'work' || a === 'wrap'
  const onJob = crew.filter(m => m.job?.state === 'working').length, atDesk = acts.filter(desk).length, onBreak = acts.filter(a => a === 'lunch' || a === 'coffee').length
  const rank = (m: Mate) => (m.job?.state === 'working' ? 0 : m.job ? 1 : 2)
  const rows = crew.map((m, i) => ({ m, act: acts[i] as Act }))
    .filter(r => panel === 'now' ? !!r.m.job : panel === 'desk' ? desk(r.act) : panel === 'break' ? (r.act === 'lunch' || r.act === 'coffee') : true)
    .sort((a, b) => panel === 'week' ? (b.m.count || 0) - (a.m.count || 0) : rank(a.m) - rank(b.m) || ORDER.indexOf(a.m.id) - ORDER.indexOf(b.m.id))
  const TABS: [NonNullable<typeof panel>, string, number][] = [['all', 'Everyone', team.length], ['now', 'Working now', onJob], ['desk', 'At their desks', atDesk], ['break', 'On a break', onBreak], ['week', 'Most active', team.reduce((n, m) => n + (m.count || 0), 0)]]
  const clock = t.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' }).replace('a.m.', 'AM').replace('p.m.', 'PM')
  const day = t.toLocaleDateString('en-CA', { weekday: 'short' })
  void ORDER

  // full screen: the office takes the whole display (Esc or the button again to come back)
  const root = useRef<HTMLDivElement>(null)
  const [full, setFull] = useState(false)
  useEffect(() => { const on = () => setFull(document.fullscreenElement === root.current); document.addEventListener('fullscreenchange', on); return () => document.removeEventListener('fullscreenchange', on) }, [])
  const canFull = typeof document !== 'undefined' && !!document.fullscreenEnabled
  const toggleFull = () => { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); else root.current?.requestFullscreen?.().catch(() => {}) }

  return (
    <div className={`of is-3d${full ? ' is-full' : ''}`} ref={root}>
      <div className="of-hud">
        <div className="of-title">
          <em><i className={demo != null ? 'is-play' : ''} />{demo != null ? 'Playing a day' : 'Live'}</em>
          <b>GTH Headquarters</b>
          <span>Penthouse · Edmonton · {day} {clock}{snowing ? ' · snowing' : ''}</span>
          {live && !(live.now && demo != null) && <button type="button" className="o3-live" key={live.id + live.text} onClick={() => onOpen(live.id)} style={{ ['--ag' as any]: LOOKS[live.id].accent }}><AgentAvatar agent={live.id} size={22} /><em>{live.now ? 'Now' : 'Latest'}</em><b>{team.find(m => m.id === live.id)?.name}</b><span>{live.text}</span></button>}
        </div>
        <div className="of-stats">
          <button type="button" className={`of-stat${panel === 'now' ? ' is-on' : ''}${onJob ? ' is-live' : ''}`} onClick={() => setPanel(p => p === 'now' ? null : 'now')}><b>{onJob}</b><span>Working now</span></button>
          <button type="button" className={`of-stat${panel === 'desk' ? ' is-on' : ''}`} onClick={() => setPanel(p => p === 'desk' ? null : 'desk')}><b>{atDesk}</b><span>At their desks</span></button>
          <button type="button" className={`of-stat${panel === 'break' ? ' is-on' : ''}`} onClick={() => setPanel(p => p === 'break' ? null : 'break')}><b>{onBreak}</b><span>On a break</span></button>
          <button type="button" className={`of-stat${panel === 'week' ? ' is-on' : ''}`} onClick={() => setPanel(p => p === 'week' ? null : 'week')}><b>{team.reduce((n, m) => n + (m.count || 0), 0)}</b><span>Done this week</span></button>
          <button type="button" className="of-play" onClick={() => setDemo(d => (d == null ? performance.now() : null))}>{demo == null ? 'Play a day' : 'Back to live'}</button>
        </div>
      </div>
      <div className="of-scroll o3-stage" ref={host}>
        <div className="o3-scrim" />
        {!ready && <div className="o3-loading"><i /><span>Opening the office</span></div>}
        <div className="of-mode"><button className="is-on" type="button">3D</button><button type="button" onClick={() => onMode('2d')}>2D</button><button type="button" className="of-full" onClick={() => eng.current?.resetView()} aria-label="Front view" title="Front view"><RotateCcw size={13} /></button>{canFull && <button type="button" className="of-full" onClick={toggleFull} aria-label={full ? 'Exit full screen' : 'Full screen'} title={full ? 'Exit full screen' : 'Full screen'}>{full ? <Minimize2 size={13} /> : <Maximize2 size={13} />}</button>}</div>
        <button type="button" className={`o3-teambtn${panel ? ' is-on' : ''}`} onClick={() => setPanel(p => (p ? null : 'all'))}>{panel ? 'Close' : CREW_NAME}</button>
        {panel && (
          <aside className="o3-panel" aria-label="The team right now">
            <div className="o3-tabs">{TABS.map(([k, l, n]) => <button key={k} type="button" className={panel === k ? 'is-on' : ''} onClick={() => setPanel(k)}>{l}<em>{n}</em></button>)}</div>
            <ul>
              {rows.map(({ m, act }) => {
                const [lbl, dot] = actLabel(act, demoNow ?? now)
                return (
                  <li key={m.id}>
                    <button type="button" onClick={() => onOpen(m.id)} style={{ ['--ag' as any]: LOOKS[m.id].accent }}>
                      <AgentAvatar agent={m.id} size={38} />
                      <span className="o3-row">
                        <span className="o3-row-top"><b>{m.name}</b><i style={{ background: dot }} /><em>{lbl}</em></span>
                        <span className="o3-row-role">{SHORT[m.id]} · {m.count || 0} done this week{m.score != null ? ` · score ${m.score}` : ''}</span>
                        {m.job ? <span className="o3-row-now is-job"><small className={m.job.state === 'done' ? 'is-past' : undefined}>{m.job.state === 'working' ? m.job.mins < 1 ? 'Just started' : `On it for ${jobAge(m.job)}` : m.job.mins < 1 ? 'Just finished' : `Finished ${jobAge(m.job)} ago`}{m.job.more ? ` · +${m.job.more} more` : ''}</small>{jobLine(m.job)}</span> : m.headline && <span className="o3-row-now">{m.headline}</span>}
                      </span>
                    </button>
                  </li>
                )
              })}
              {!rows.length && <li className="o3-empty">{panel === 'now' ? 'Nobody is on a job this minute. When a chat starts client work, the agent doing it shows up here.' : 'Nobody right now.'}</li>}
            </ul>
          </aside>
        )}
      </div>
    </div>
  )
}

// Jarvis redraws every second for the clock; the office only when something in it changed
export default memo(Office3D)
