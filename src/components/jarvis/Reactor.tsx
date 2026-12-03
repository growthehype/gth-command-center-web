import { useEffect, useRef } from 'react'

export type ReactorState = 'boot' | 'idle' | 'armed' | 'listening' | 'thinking' | 'speaking'

/**
 * The centre of the Jarvis screen. Rings, ticks and a particle halo drawn on a
 * canvas; the halo and core follow `level()` (Jarvis's voice when speaking,
 * the mic when listening), and the rings speed up while it thinks.
 */
export default function Reactor({ state, level }: { state: ReactorState; level: () => number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const stateRef = useRef(state)
  stateRef.current = state

  useEffect(() => {
    const cv = ref.current
    if (!cv) return
    const g = cv.getContext('2d')
    if (!g) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let raf = 0
    let w = 0, h = 0, dpr = 1
    const fit = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1)
      const r = cv.getBoundingClientRect()
      w = r.width; h = r.height
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr)
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(cv)

    const N = 180
    const seeds = Array.from({ length: N }, (_, i) => ({ a: (i / N) * Math.PI * 2, p: Math.random() * Math.PI * 2, s: 0.6 + Math.random() * 0.8 }))
    let t0 = performance.now()
    let spin = 0
    let lv = 0          // smoothed level
    let energy = 0.2    // smoothed state energy
    let boot = 0        // 0..1 power-up

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - t0) / 1000); t0 = now
      const st = stateRef.current
      const target = st === 'boot' ? 0.12 : st === 'idle' ? 0.32 : st === 'armed' ? 0.75 : st === 'listening' ? 0.7 : st === 'thinking' ? 0.9 : 0.8
      energy += (target - energy) * Math.min(1, dt * 3)
      boot += ((st === 'boot' ? 0.25 : 1) - boot) * Math.min(1, dt * 1.6)
      const raw = st === 'speaking' || st === 'listening' || st === 'armed' ? level() : 0
      lv += (raw - lv) * Math.min(1, dt * (raw > lv ? 18 : 6))
      spin += dt * (st === 'thinking' ? 1.9 : 0.22 + energy * 0.3)

      const cx = w / 2, cy = h / 2
      const R = Math.min(w, h) * 0.34
      g.clearRect(0, 0, w, h)
      g.globalCompositeOperation = 'lighter'
      const hue = st === 'armed' || st === 'listening' ? '228, 240, 255' : '90, 170, 255'
      const col = (a: number) => `rgba(${hue}, ${Math.max(0, Math.min(1, a * boot))})`

      // soft field
      const field = g.createRadialGradient(cx, cy, 0, cx, cy, R * 1.9)
      field.addColorStop(0, col(0.10 + lv * 0.12))
      field.addColorStop(0.5, col(0.03))
      field.addColorStop(1, 'rgba(0,0,0,0)')
      g.fillStyle = field
      g.fillRect(0, 0, w, h)

      // outer ticks
      g.save(); g.translate(cx, cy); g.rotate(spin * 0.18)
      for (let i = 0; i < 120; i++) {
        const a = (i / 120) * Math.PI * 2
        const long = i % 10 === 0
        const r1 = R * 1.42, r2 = R * (long ? 1.5 : 1.46)
        g.strokeStyle = col(long ? 0.55 : 0.18)
        g.lineWidth = long ? 1.2 : 0.8
        g.beginPath(); g.moveTo(Math.cos(a) * r1, Math.sin(a) * r1); g.lineTo(Math.cos(a) * r2, Math.sin(a) * r2); g.stroke()
      }
      g.restore()

      // rings and arcs
      const ring = (r: number, a: number, wdt: number) => { g.strokeStyle = col(a); g.lineWidth = wdt; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke() }
      ring(R * 1.32, 0.16, 1)
      ring(R * 1.08, 0.1, 1)
      const arc = (r: number, start: number, len: number, a: number, wdt: number) => { g.strokeStyle = col(a); g.lineWidth = wdt; g.lineCap = 'round'; g.beginPath(); g.arc(cx, cy, r, start, start + len); g.stroke() }
      for (let k = 0; k < 3; k++) arc(R * 1.32, spin * 0.9 + (k * Math.PI * 2) / 3, 0.9 + energy * 0.5, 0.75, 2.2)
      for (let k = 0; k < 2; k++) arc(R * 1.2, -spin * 1.4 + k * Math.PI, 0.5 + lv * 1.2, 0.5, 1.4)
      if (st === 'thinking') for (let k = 0; k < 4; k++) arc(R * 0.9, spin * 2.6 + (k * Math.PI) / 2, 0.35, 0.6, 1.6)

      // particle halo, displaced by the voice
      const tt = now / 1000
      g.fillStyle = col(0.85)
      for (const s of seeds) {
        const wob = Math.sin(tt * (1.3 + s.s) + s.p) * (2 + energy * 3)
        const push = lv * R * 0.22 * (0.5 + 0.5 * Math.sin(s.a * 6 + tt * 4 + s.p))
        const r = R + wob + push
        const x = cx + Math.cos(s.a + spin * 0.12) * r, y = cy + Math.sin(s.a + spin * 0.12) * r
        g.globalAlpha = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(tt * 2 + s.p))
        g.fillRect(x - 0.9, y - 0.9, 1.8, 1.8)
      }
      g.globalAlpha = 1

      // core
      const coreR = R * (0.46 + lv * 0.14 + energy * 0.04)
      const core = g.createRadialGradient(cx, cy, 0, cx, cy, coreR)
      core.addColorStop(0, col(0.95))
      core.addColorStop(0.18, col(0.6 + lv * 0.3))
      core.addColorStop(0.55, col(0.14 + lv * 0.12))
      core.addColorStop(1, 'rgba(0,0,0,0)')
      g.fillStyle = core
      g.beginPath(); g.arc(cx, cy, coreR, 0, Math.PI * 2); g.fill()
      ring(R * 0.62, 0.28 + lv * 0.3, 1)
      // hex lattice inside the core
      g.strokeStyle = col(0.12 + lv * 0.2); g.lineWidth = 0.8
      for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2 + spin * 0.3; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * R * 0.62, cy + Math.sin(a) * R * 0.62); g.stroke() }

      g.globalCompositeOperation = 'source-over'
      if (!reduce) raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    // Reduced motion: redraw slowly so state changes still show
    const slow = reduce ? window.setInterval(() => requestAnimationFrame(frame), 400) : 0
    return () => { cancelAnimationFrame(raf); if (slow) clearInterval(slow); ro.disconnect() }
  }, [level])

  return <canvas ref={ref} className="jv-reactor" aria-hidden="true" />
}
