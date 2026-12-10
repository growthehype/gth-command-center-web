// Christmas on the Jarvis screen: a winter night behind everything, falling snow and
// a string of lights under the header. On for December (Edmonton time) and off by
// itself at midnight on New Year's Day. Omar can switch it off in Jarvis settings.
import { useEffect, useRef } from 'react'

/** December in Edmonton. Turns itself off at 12:00 a.m. on January 1. */
export function isChristmasSeason(now = new Date()) {
  const m = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton', month: 'numeric' }).format(now))
  return m === 12
}

const OFF_KEY = 'jv_xmas_off'
/** Off only for the season he switched it off in, so next December it comes back on its own. */
export function xmasOff(now = new Date()) {
  try { return localStorage.getItem(OFF_KEY) === String(now.getFullYear()) } catch { return false }
}
export function setXmasOff(off: boolean, now = new Date()) {
  try { off ? localStorage.setItem(OFF_KEY, String(now.getFullYear())) : localStorage.removeItem(OFF_KEY) } catch { /* private window */ }
}

function Snow() {
  const ref = useRef<HTMLCanvasElement | null>(null)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    const ctx = c.getContext('2d')
    if (!ctx) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let w = 0, h = 0, raf = 0
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    type F = { x: number; y: number; r: number; vy: number; vx: number; ph: number; a: number }
    let flakes: F[] = []
    const make = (top = false): F => ({ x: Math.random() * w, y: top ? -10 : Math.random() * h, r: 0.6 + Math.random() * 2.2, vy: 0.25 + Math.random() * 0.75, vx: (Math.random() - 0.5) * 0.25, ph: Math.random() * Math.PI * 2, a: 0.35 + Math.random() * 0.55 })
    const size = () => {
      w = c.clientWidth; h = c.clientHeight
      c.width = w * dpr; c.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const n = Math.round(Math.min(170, (w * h) / 11000) * (reduce ? 0.35 : 1))
      flakes = Array.from({ length: n }, () => make())
    }
    const draw = () => {
      ctx.clearRect(0, 0, w, h)
      for (const f of flakes) {
        ctx.globalAlpha = f.a
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill()
      }
      ctx.globalAlpha = 1
    }
    const tick = (t: number) => {
      for (const f of flakes) {
        f.y += f.vy * (0.6 + f.r / 3)
        f.x += f.vx + Math.sin(t / 1600 + f.ph) * 0.25
        if (f.y > h + 6) Object.assign(f, make(true))
        if (f.x > w + 6) f.x = -6; else if (f.x < -6) f.x = w + 6
      }
      draw()
      raf = requestAnimationFrame(tick)
    }
    size()
    if (reduce) draw(); else raf = requestAnimationFrame(tick)
    const onVis = () => { cancelAnimationFrame(raf); if (!document.hidden && !reduce) raf = requestAnimationFrame(tick) }
    window.addEventListener('resize', size)
    document.addEventListener('visibilitychange', onVis)
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', size); document.removeEventListener('visibilitychange', onVis) }
  }, [])
  return <canvas ref={ref} className="jv-xmas-snow" aria-hidden="true" />
}

/** The winter night and snow, behind the whole screen. */
export function XmasBackdrop() {
  return <>
    <div className="jv-xmas-bg" aria-hidden="true" />
    <Snow />
  </>
}

const BULBS = ['#ff4d4d', '#ffd166', '#3ddc84', '#5aaaff', '#ff8fd1']
/** A string of lights that sags between hooks, under the header. */
export function XmasLights() {
  const n = 34
  return (
    <svg className="jv-xmas-lights" viewBox={`0 0 ${n * 40} 26`} preserveAspectRatio="none" aria-hidden="true">
      <path d={Array.from({ length: n / 2 }, (_, i) => `${i === 0 ? 'M' : ''}${i * 80} 2 Q ${i * 80 + 40} 16 ${i * 80 + 80} 2`).join(' ')} fill="none" stroke="rgba(255,255,255,.22)" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
      {Array.from({ length: n * 2 }, (_, i) => {
        const x = i * 20 + 10
        const t = (x % 80) / 80
        const y = 2 + 28 * t * (1 - t) + 5 // the wire is a curve between hooks; each bulb hangs just below it
        return <ellipse key={i} cx={x} cy={y} rx="3.6" ry="5" fill={BULBS[i % BULBS.length]} style={{ animationDelay: `${(i * 0.37) % 3}s` }} />
      })}
    </svg>
  )
}
