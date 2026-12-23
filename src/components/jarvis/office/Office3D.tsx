import { useEffect, useRef, useState } from 'react'
import type { AgentKey } from '../AgentAvatar'
import { ORDER, plan } from './sim'
import { IS_TOUCH_DEVICE } from '@/lib/device'
import type { OfficeEngine } from './engine'

export type Mate = { id: AgentKey; name: string; role: string; count: number; headline?: string; score?: number | null }
type Props = {
  team: Mate[]; now: Date; live: { id: AgentKey; text: string } | null; status: string; talking: AgentKey[]
  snowing: boolean; paused: boolean
  onOpen: (id: AgentKey) => void; onCore: () => void; onMode: (m: '2d' | '3d') => void; onSlow: () => void
}

/** The office in real 3D (three.js, loaded only when this view opens). */
export default function Office3D({ team, now, live, status, talking, snowing, paused, onOpen, onCore, onMode, onSlow }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const eng = useRef<OfficeEngine | null>(null)
  const cb = useRef({ onOpen, onCore, onSlow }); cb.current = { onOpen, onCore, onSlow }
  const [ready, setReady] = useState(false)
  // "Play a day": a whole workday in about 90 seconds
  const [demo, setDemo] = useState<number | null>(null)
  const [demoNow, setDemoNow] = useState<Date | null>(null)
  useEffect(() => {
    if (demo == null) { setDemoNow(null); return }
    const start = new Date(now); start.setHours(7, 40, 0, 0)
    if (start.getDay() === 0) start.setDate(start.getDate() + 1)
    if (start.getDay() === 6) start.setDate(start.getDate() + 2)
    const tick = () => { const t = new Date(start.getTime() + (performance.now() - demo) * 430); if (t.getHours() >= 19) { setDemo(null); return } setDemoNow(t) }
    tick(); const iv = setInterval(tick, 250); return () => clearInterval(iv)
  }, [demo]) // eslint-disable-line react-hooks/exhaustive-deps
  const t = demoNow || now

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
  useEffect(() => { eng.current?.set({ team, t, speed: demo != null ? 5.2 : 1, live, status, talking, snowing, paused }) })

  const acts = team.map(m => plan(m.id, t).act)
  const inCount = acts.filter(a => a !== 'away').length, atDesk = acts.filter(a => a === 'desk').length, onBreak = acts.filter(a => a === 'lunch' || a === 'coffee').length
  const clock = t.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' }).replace('a.m.', 'AM').replace('p.m.', 'PM')
  const day = t.toLocaleDateString('en-CA', { weekday: 'short' })
  void ORDER

  return (
    <div className="of is-3d">
      <div className="of-hud">
        <div className="of-title">
          <em><i className={demo != null ? 'is-play' : ''} />{demo != null ? 'Playing a day' : 'Live'}</em>
          <b>GTH Headquarters</b>
          <span>Penthouse · Edmonton · {day} {clock}{snowing ? ' · snowing' : ''}</span>
        </div>
        <div className="of-stats">
          <div><b>{inCount}</b><span>In the office</span></div>
          <div><b>{atDesk}</b><span>At their desks</span></div>
          <div><b>{onBreak}</b><span>On a break</span></div>
          <div><b>{team.reduce((n, m) => n + (m.count || 0), 0)}</b><span>Done this week</span></div>
          <button type="button" onClick={() => setDemo(d => (d == null ? performance.now() : null))}>{demo == null ? 'Play a day' : 'Back to live'}</button>
        </div>
      </div>
      <div className="of-scroll o3-stage" ref={host}>
        <div className="o3-scrim" />
        {!ready && <div className="o3-loading"><i /><span>Opening the office</span></div>}
        <div className="of-mode"><button className="is-on" type="button">3D</button><button type="button" onClick={() => onMode('2d')}>2D</button></div>
      </div>
    </div>
  )
}
