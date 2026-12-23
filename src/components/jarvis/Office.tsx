import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { LOOKS, type AgentKey } from './AgentAvatar'

/**
 * The GTH office: an isometric cutaway of the team's floor, drawn in SVG with no images.
 * Each agent has a glass office along the window wall, there's a café with an espresso bar,
 * an atrium where Jarvis lives as a hologram, and a boardroom. The team keeps office hours
 * (Edmonton time): they arrive, hold a stand-up at Jarvis, get coffee, eat lunch together,
 * Iris walks round reviewing work, and they head home. What's on their desks is real:
 * the live line is their latest real action from the Command Center.
 *
 * Built to stay smooth on a phone: no filters, no blur, nothing large that animates.
 */

export type OfficeMate = { id: AgentKey; name: string; role: string; count: number; headline?: string }
type Props = {
  team: OfficeMate[]
  now: Date
  live: { id: AgentKey; text: string } | null
  status: string
  needsVoice: boolean
  talking: AgentKey[]
  onOpen: (id: AgentKey) => void
  onCore: () => void
}

// ---------- isometric projection ----------
const S = 34, C = 0.8660254, HF = 0.42, WALL = 3.4, W = 26, D = 15
type Pt = [number, number]
const P = (x: number, y: number, z = 0): Pt => [(x - y) * C * S, (x + y) * HF * S - z * S]
const pts = (...v: number[][]) => v.map(([x, y, z = 0]) => { const p = P(x, y, z); return `${p[0].toFixed(1)},${p[1].toFixed(1)}` }).join(' ')
const ISO_RX = Math.SQRT2 * C * S, ISO_RY = Math.SQRT2 * HF * S

// ---------- colour ----------
const hx = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
const toHex = (c: number[]) => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')
const mix = (a: string, b: string, t: number) => { const A = hx(a), B = hx(b); return toHex(A.map((v, i) => v + (B[i] - v) * t)) }
const lit = (h: string, t: number) => mix(h, '#ffffff', t)
const dk = (h: string, t: number) => mix(h, '#000000', t)

const M = {
  walnut: '#2c2119', plank: '#21180f', carpet: '#1d1d21', marble: '#3b3732', marbleLine: '#46413a',
  wall: '#101116', cap: '#24252b', brass: '#c9a66b', glass: 'rgba(175,212,232,0.06)', glassLine: 'rgba(205,228,240,0.28)',
  desk: '#5b3e29', oak: '#8a6a49', stone: '#d9d3c8', black: '#17181c', leather: '#1a1a1e', boucle: '#d8d0c2',
  pot: '#d6cfc2', leaf: '#2f6b4a', leaf2: '#468f62',
}

// ---------- geometry pieces ----------
function Box({ x0, y0, z0 = 0, x1, y1, z1, c, top, edge }: { x0: number; y0: number; z0?: number; x1: number; y1: number; z1: number; c: string; top?: string; edge?: string }) {
  return (
    <g>
      <polygon points={pts([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1])} fill={c} />
      <polygon points={pts([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1])} fill={dk(c, 0.28)} />
      <polygon points={pts([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1])} fill={top || lit(c, 0.14)} />
      {edge && <polyline points={pts([x0, y1, z1], [x1, y1, z1], [x1, y0, z1])} fill="none" stroke={edge} strokeWidth={0.9} />}
    </g>
  )
}
function Disc({ x, y, z = 0, r, fill, stroke, sw = 1, op }: { x: number; y: number; z?: number; r: number; fill: string; stroke?: string; sw?: number; op?: number }) {
  const [cx, cy] = P(x, y, z)
  return <ellipse cx={cx} cy={cy} rx={r * ISO_RX} ry={r * ISO_RY} fill={fill} stroke={stroke} strokeWidth={sw} opacity={op} />
}
function Cyl({ x, y, z0 = 0, z1, r, c }: { x: number; y: number; z0?: number; z1: number; r: number; c: string }) {
  const [ax, ay] = P(x, y, z0), [, by] = P(x, y, z1), rx = r * ISO_RX, ry = r * ISO_RY
  return (
    <g>
      <path d={`M${ax - rx} ${by} L${ax - rx} ${ay} A${rx} ${ry} 0 0 0 ${ax + rx} ${ay} L${ax + rx} ${by} Z`} fill={dk(c, 0.18)} />
      <ellipse cx={ax} cy={by} rx={rx} ry={ry} fill={lit(c, 0.1)} />
    </g>
  )
}
function Plant({ x, y, big = false }: { x: number; y: number; big?: boolean }) {
  const [cx, cy] = P(x, y, big ? 0.55 : 0.42), k = big ? 1.35 : 1
  return (
    <g>
      <Cyl x={x} y={y} z1={big ? 0.55 : 0.42} r={big ? 0.3 : 0.22} c={M.pot} />
      <g transform={`translate(${cx} ${cy}) scale(${k})`}>
        <ellipse cx={-6} cy={-12} rx={8} ry={11} fill={M.leaf} transform="rotate(-24 -6 -12)" />
        <ellipse cx={7} cy={-14} rx={7} ry={12} fill={M.leaf2} transform="rotate(20 7 -14)" />
        <ellipse cx={0} cy={-22} rx={6.5} ry={13} fill={M.leaf} />
        <ellipse cx={-2} cy={-8} rx={9} ry={5} fill={M.leaf2} opacity={0.9} />
      </g>
    </g>
  )
}
function Chair({ x, y, back = 'n', c = M.leather }: { x: number; y: number; back?: 'n' | 's' | 'e' | 'w'; c?: string }) {
  // seat plus a backrest on one side (n = -y side, s = +y, w = -x, e = +x)
  const s = 0.24
  return (
    <g>
      <Box x0={x - s} y0={y - s} x1={x + s} y1={y + s} z0={0.38} z1={0.47} c={c} />
      {back === 'n' && <Box x0={x - s} y0={y - s - 0.06} x1={x + s} y1={y - s} z0={0.47} z1={1.02} c={c} />}
      {back === 'w' && <Box x0={x - s - 0.06} y0={y - s} x1={x - s} y1={y + s} z0={0.47} z1={1.0} c={c} />}
      {back === 'e' && <Box x0={x + s} y0={y - s} x1={x + s + 0.06} y1={y + s} z0={0.47} z1={1.0} c={c} />}
      {back === 's' && <Box x0={x - s} y0={y + s} x1={x + s} y1={y + s + 0.06} z0={0.47} z1={1.0} c={c} />}
    </g>
  )
}
// text lying on a wall facing the viewer's left (a y = const plane), reading along +x
const onY = (x: number, y: number, z: number) => { const [a, b] = P(x, y, z); return `matrix(${C} ${HF} 0 1 ${a.toFixed(1)} ${b.toFixed(1)})` }

// ---------- the floor plan ----------
const ORDER: AgentKey[] = ['fatima', 'amara', 'carlos', 'leo', 'nia', 'kenji', 'zara', 'iris']
const OFF: Record<AgentKey, { x0: number; x1: number }> = {
  fatima: { x0: 0, x1: 3 }, amara: { x0: 3, x1: 6 }, carlos: { x0: 6, x1: 9 }, leo: { x0: 9, x1: 12 },
  nia: { x0: 12, x1: 15 }, kenji: { x0: 15, x1: 18 }, zara: { x0: 18, x1: 21 }, iris: { x0: 21, x1: 26 },
}
const DEPTH = 4, CORR = 5.3
const HOLO: Pt = [14.5, 10.5]
const deskOf = (id: AgentKey) => { const o = OFF[id]; const xc = (o.x0 + o.x1) / 2; return { xc, x0: xc - (id === 'iris' ? 1 : 0.78), x1: xc + (id === 'iris' ? 1 : 0.78) } }

type Zone = 'office' | 'cafe' | 'atrium' | 'board' | 'out'
type Spot = { key: string; x: number; y: number; zone: Zone; office?: AgentKey; pose: 'sit' | 'stand'; facing: 'front' | 'back'; cover?: 'desk' | 'cafe' | 'board' }
type Act = 'away' | 'desk' | 'standup' | 'coffee' | 'lunch' | 'review' | 'meet'

const CAFE_SEATS: Pt[] = [[2.72, 8.6], [2.72, 9.85], [2.72, 11.1], [2.72, 12.35], [5.08, 8.6], [5.08, 9.85], [5.08, 11.1], [5.08, 12.35]]
const BOARD_SEATS: Pt[] = [[21.6, 10.15], [22.85, 10.15], [24.1, 10.15], [21.6, 12.45], [22.85, 12.45], [24.1, 12.45]]

function spotFor(id: AgentKey, act: Act, target?: AgentKey): Spot {
  const k = ORDER.indexOf(id)
  if (act === 'desk') { const d = deskOf(id); return { key: `desk:${id}`, x: d.xc, y: 1.02, zone: 'office', office: id, pose: 'sit', facing: 'front', cover: 'desk' } }
  if (act === 'lunch') { const [x, y] = CAFE_SEATS[k]; const far = x < 4; return { key: `cafe:${k}`, x, y, zone: 'cafe', pose: 'sit', facing: far ? 'front' : 'back', cover: far ? 'cafe' : undefined } }
  if (act === 'coffee') return { key: `coffee:${k}`, x: 1.3 + (k % 2) * 0.55, y: 7.55 + k * 0.42, zone: 'cafe', pose: 'stand', facing: 'back' }
  if (act === 'standup') { const a = (k / 8) * Math.PI * 2 + 0.3, x = HOLO[0] + Math.cos(a) * 1.65, y = HOLO[1] + Math.sin(a) * 1.65; return { key: `standup:${k}`, x, y, zone: 'atrium', pose: 'stand', facing: x + y > HOLO[0] + HOLO[1] ? 'back' : 'front' } }
  if (act === 'review' && target) { const o = OFF[target]; return { key: `review:${target}`, x: (o.x0 + o.x1) / 2 + 0.55, y: 2.95, zone: 'office', office: target, pose: 'stand', facing: 'back' } }
  if (act === 'meet') { const i = ['amara', 'zara', 'nia'].indexOf(id); const [x, y] = BOARD_SEATS[Math.max(0, i)]; return { key: `board:${id}`, x, y, zone: 'board', pose: 'sit', facing: 'front', cover: 'board' } }
  return { key: 'out', x: 11.5, y: 16.8, zone: 'out', pose: 'stand', facing: 'front' }
}

// ---------- office hours ----------
const rnd = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) } return ((h >>> 0) % 10000) / 10000 }
function plan(id: AgentKey, t: Date): { act: Act; target?: AgentKey } {
  const m = t.getHours() * 60 + t.getMinutes(), wd = t.getDay(), weekend = wd === 0 || wd === 6
  const day = `${t.getFullYear()}-${t.getMonth()}-${t.getDate()}:${id}:`, r = (k: string) => rnd(day + k)
  // Kenji watches the sites around the clock (he checks them every hour), Iris runs the nightly exam
  if (id === 'kenji' && (m < 7 * 60 && m >= 60)) return { act: 'away' }
  if (id === 'iris' && m >= 3 * 60 + 30 && m < 4 * 60 + 30) return { act: 'desk' }
  if (weekend) return { act: id === 'kenji' ? 'desk' : 'away' }
  const arrive = 8 * 60 + Math.round(r('in') * 50)
  const leave = (id === 'leo' ? 19 * 60 + 10 : 17 * 60 + 10) + Math.round(r('out') * 65)
  if (id !== 'kenji' && (m < arrive || m >= leave)) return { act: 'away' }
  if (m >= 9 * 60 + 15 && m < 9 * 60 + 30 && (id === 'kenji' || m >= arrive)) return { act: 'standup' }
  const lunch = (ORDER.indexOf(id) % 2 ? 12 * 60 + 35 : 11 * 60 + 55) + Math.round(r('lunch') * 8)
  if (m >= lunch && m < lunch + 40) return { act: 'lunch' }
  const c1 = 10 * 60 + Math.round(r('c1') * 70), c2 = 14 * 60 + 15 + Math.round(r('c2') * 95)
  if ((m >= c1 && m < c1 + 9) || (m >= c2 && m < c2 + 9)) return { act: 'coffee' }
  if (['amara', 'zara', 'nia'].includes(id) && m >= 15 * 60 + 30 && m < 15 * 60 + 55 && wd >= 1 && wd <= 5) return { act: 'meet' }
  if (id === 'iris' && t.getHours() >= 10 && t.getHours() <= 16 && m % 60 >= 20 && m % 60 < 32) {
    const mates = ORDER.filter(x => x !== 'iris')
    return { act: 'review', target: mates[(t.getHours() + t.getDate()) % mates.length] }
  }
  return { act: 'desk' }
}

// ---------- walking ----------
function exitPath(s: Spot): Pt[] {
  if (s.zone === 'office') { const ox = OFF[s.office!].x0, dx = ox + 0.85; return s.y < 2.4 ? [[s.x, s.y], [ox + 0.42, s.y], [ox + 0.42, 3.3], [dx, 4.6], [dx, CORR]] : [[s.x, s.y], [dx, 3.3], [dx, 4.6], [dx, CORR]] }
  if (s.zone === 'cafe') return [[s.x, s.y], [s.x, 7.35], [6.3, 7.35], [6.3, 6.5], [6.3, CORR]]
  if (s.zone === 'atrium') { const lane = s.x > HOLO[0] - 0.4 ? 17 : 11.4; return [[s.x, s.y], [lane, s.y], [lane, 6.9], [lane, CORR]] }
  if (s.zone === 'board') return s.y > 11 ? [[s.x, s.y], [20.35, s.y], [20.35, 8.8], [20.1, 7.3], [20.1, CORR]] : [[s.x, s.y], [s.x, 8.8], [20.1, 8.8], [20.1, 7.3], [20.1, CORR]]
  return [[11.5, 16.8], [11.5, 14.9], [11.5, 6.6], [11.5, CORR]]
}
function route(a: Spot, b: Spot): Pt[] {
  if (a.zone === b.zone && a.office === b.office && a.zone !== 'out') return [[a.x, a.y], [b.x, b.y]]
  const p = [...exitPath(a), ...exitPath(b).reverse()]
  return p.filter((q, i) => i === 0 || Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) > 0.01)
}

// ---------- sky and light ----------
const SKY: [number, string, string, number][] = [ // hour, top, horizon, darkness
  [0, '#04070e', '#0c1730', 0.56], [5.5, '#05080f', '#111b34', 0.55], [7, '#27325a', '#e39b74', 0.3], [9, '#5d97cc', '#d2e4ef', 0.04],
  [16.5, '#5d97cc', '#d7e6ee', 0.05], [18.6, '#2a2552', '#ee8d5c', 0.24], [20.5, '#070b16', '#16203a', 0.5], [24, '#04070e', '#0c1730', 0.56],
]
function skyAt(h: number) {
  for (let i = 0; i < SKY.length - 1; i++) {
    const [h0, t0, b0, d0] = SKY[i], [h1, t1, b1, d1] = SKY[i + 1]
    if (h >= h0 && h <= h1) { const t = (h - h0) / (h1 - h0 || 1); return { top: mix(t0, t1, t), low: mix(b0, b1, t), dark: d0 + (d1 - d0) * t } }
  }
  return { top: SKY[0][1], low: SKY[0][2], dark: SKY[0][3] }
}

// ---------- people ----------
function Hair({ id, back }: { id: AgentKey; back: boolean }) {
  const L = LOOKS[id], h = L.hair, hi = L.hairHi
  const cap = <path d="M-6.9 -54.5 Q-7.2 -62.6 0 -62.9 Q7.2 -62.6 6.9 -54.5 Q4.6 -59.2 0 -59.4 Q-4.6 -59.2 -6.9 -54.5 Z" fill={h} />
  if (back) {
    if (L.hairStyle === 'hijab') return <path d="M-8 -54 Q-8.2 -63.5 0 -63.8 Q8.2 -63.5 8 -54 Q8.4 -46 10 -43 L-10 -43 Q-8.4 -46 -8 -54 Z" fill={h} />
    return (
      <g>
        {L.hairStyle === 'puff' && <circle cx={0} cy={-63} r={6} fill={h} />}
        <circle cx={0} cy={-54.6} r={6.9} fill={h} />
        {(L.hairStyle === 'waves') && <path d="M-6.8 -55 Q-8 -45 -6 -41 L6 -41 Q8 -45 6.8 -55 Z" fill={h} />}
        {(L.hairStyle === 'bob') && <path d="M-7 -55 Q-7.6 -48 -5.6 -47.4 L5.6 -47.4 Q7.6 -48 7 -55 Z" fill={h} />}
        <path d="M-3 -60 Q0 -62 3 -60" stroke={hi} strokeWidth={1.2} fill="none" opacity={0.6} />
      </g>
    )
  }
  switch (L.hairStyle) {
    case 'hijab': return null
    case 'puff': return <g><path d="M-6.9 -55 Q-7.4 -61 -4 -62.4 Q0 -63.6 4 -62.4 Q7.4 -61 6.9 -55 Q4.4 -58.8 0 -59 Q-4.4 -58.8 -6.9 -55 Z" fill={h} /></g>
    case 'quiff': return <g>{cap}<path d="M-5 -60 Q-1 -66.5 6.8 -62 Q3 -60.5 -0.5 -59.2 Z" fill={h} /><path d="M-1 -63 Q2 -64.6 5 -62.6" stroke={hi} strokeWidth={1} fill="none" /></g>
    case 'messy': return <g>{cap}<path d="M-6.5 -58.8 L-5.4 -64.2 L-2.7 -60.6 L-0.4 -65.4 L1.9 -60.7 L4.8 -64.4 L6.4 -58.6 Z" fill={h} /></g>
    case 'bob': return <g>{cap}<path d="M-6.9 -55 Q-7.6 -48.6 -5.2 -47.6 L-5 -55.5 Z M6.9 -55 Q7.6 -48.6 5.2 -47.6 L5 -55.5 Z" fill={h} /><path d="M-6.4 -57.2 Q-1 -60.8 6.4 -57.2 Q2 -58.6 -6.4 -57.2 Z" fill={h} /></g>
    case 'undercut': return <g><path d="M-6.9 -56 Q-6.9 -63 0 -63.2 Q6.9 -63 6.9 -56 Q3 -59 -6.9 -56 Z" fill={h} /></g>
    case 'waves': return <g><path d="M-7.2 -54 Q-8.4 -45 -6.4 -41.6 L-4.8 -41.6 L-5.3 -54 Z M7.2 -54 Q8.4 -45 6.4 -41.6 L4.8 -41.6 L5.3 -54 Z" fill={h} />{cap}<path d="M-6.6 -56.4 Q0 -61.6 6.6 -56.4 Q1 -58.4 -6.6 -56.4 Z" fill={h} /></g>
  }
  return cap
}
const h0 = (L: { hair: string }) => L.hair
function Person({ id, pose, facing, typing }: { id: AgentKey; pose: 'sit' | 'stand' | 'walk'; facing: 'front' | 'back'; typing?: boolean }) {
  const L = LOOKS[id], sit = pose === 'sit', back = facing === 'back'
  const trouser = id === 'iris' ? '#2a2c33' : '#1b1e26', sleeve = dk(L.outfit, 0.12)
  const hijab = L.hairStyle === 'hijab'
  return (
    <g className={`of-p${pose === 'walk' ? ' is-walk' : ''}${typing ? ' is-typing' : ''}`} transform="scale(1.22)">
      <ellipse rx={sit ? 11 : 8.5} ry={sit ? 3.8 : 3.1} fill="rgba(0,0,0,0.4)" />
      {!sit && (
        <g>
          <rect className="of-leg of-leg-l" x={-4.9} y={-25} width={4.3} height={25} rx={2.1} fill={trouser} />
          <rect className="of-leg of-leg-r" x={0.6} y={-25} width={4.3} height={25} rx={2.1} fill={dk(trouser, 0.15)} />
        </g>
      )}
      <g transform={sit ? 'translate(0 13)' : undefined}>
        <g className="of-body">
          {back && <Hair id={id} back />}
          {/* arms behind the torso when typing */}
          <rect className="of-arm of-arm-l" x={-11.4} y={-44.5} width={3.7} height={19.5} rx={1.85} fill={sleeve} />
          <rect className="of-arm of-arm-r" x={7.7} y={-44.5} width={3.7} height={19.5} rx={1.85} fill={sleeve} />
          {!back && <><circle cx={-9.5} cy={-25.4} r={1.9} fill={L.skin} /><circle cx={9.5} cy={-25.4} r={1.9} fill={L.skin} /></>}
          <path d="M-9 -24 L-8.2 -40.5 Q-8 -45.6 -3 -46.4 L3 -46.4 Q8 -45.6 8.2 -40.5 L9 -24 Z" fill={L.outfit} />
          <path d="M-9 -24 L-8.2 -40.5 Q-8 -45.6 -3 -46.4 L0 -46.4 L0 -24 Z" fill={L.outfitHi} opacity={0.42} />
          {!back && !hijab && <path d="M-2.6 -46.2 L0 -41.2 L2.6 -46.2 Z" fill={L.inner} />}
          {L.collar === 'turtleneck' && !back && <rect x={-2.8} y={-48.4} width={5.6} height={3.4} rx={1.4} fill={dk(L.outfit, 0.08)} />}
          <rect x={-1.6} y={-49} width={3.2} height={3.6} fill={L.skinShade} />
          {hijab && <path d="M-8.3 -54 Q-8.6 -63.6 0 -63.9 Q8.6 -63.6 8.3 -54 Q8.6 -47.5 11 -43.6 L-11 -43.6 Q-8.6 -47.5 -8.3 -54 Z" fill={L.hair} />}
          {!back && L.hairStyle === 'puff' && <><circle cx={0} cy={-63.4} r={6.4} fill={h0(L)} /><circle cx={-2} cy={-65.4} r={2.2} fill={L.hairHi} opacity={0.45} /></>}
          {!back && <circle cx={0} cy={-54.2} r={hijab ? 5.6 : 6.6} fill={L.skin} />}
          {!back && !hijab && <><circle cx={-6.6} cy={-53.8} r={1.4} fill={L.skinShade} /><circle cx={6.6} cy={-53.8} r={1.4} fill={L.skinShade} /></>}
          {!back && <Hair id={id} back={false} />}
          {!back && (
            <g>
              <circle cx={-2.3} cy={-54.4} r={0.8} fill="#1f140d" />
              <circle cx={2.3} cy={-54.4} r={0.8} fill="#1f140d" />
              <path d="M-1.5 -51.1 Q0 -50 1.5 -51.1" stroke={dk(L.skinShade, 0.2)} strokeWidth={0.7} fill="none" strokeLinecap="round" />
              {L.beard && <path d="M-6 -53 Q-5.6 -47.6 0 -47 Q5.6 -47.6 6 -53 Q3 -50 0 -50.2 Q-3 -50 -6 -53 Z" fill={L.hair} opacity={0.9} />}
              {L.glasses && <g fill="none" stroke="#111" strokeWidth={0.6}><circle cx={-2.3} cy={-54.4} r={1.9} /><circle cx={2.3} cy={-54.4} r={1.9} /><path d="M-0.4 -54.4 L0.4 -54.4" /></g>}
              {L.earrings && <><circle cx={-6.6} cy={-51.6} r={0.8} fill={L.accent} /><circle cx={6.6} cy={-51.6} r={0.8} fill={L.accent} /></>}
            </g>
          )}
          {L.headset && <g fill="none" stroke="#24242a" strokeWidth={1.3}><path d="M-6.8 -54 Q-7 -63.8 0 -64 Q7 -63.8 6.8 -54" /><path d="M-6.6 -52.5 Q-4.4 -48.6 -1.5 -49.6" strokeWidth={0.8} /></g>}
        </g>
      </g>
    </g>
  )
}

// ---------- static furniture used as covers too ----------
const Desk = ({ id }: { id: AgentKey }) => {
  const d = deskOf(id), a = LOOKS[id].accent, mid = d.xc + (id === 'iris' ? 0.55 : 0.42)
  return (
    <g>
      <Box x0={d.x0} y0={1.55} x1={d.x1} y1={2.2} z0={0} z1={0.74} c={M.desk} edge={M.brass} />
      <Box x0={mid - 0.3} y0={1.62} x1={mid + 0.3} y1={1.68} z0={0.84} z1={1.22} c="#14161b" top="#2a2d35" />
      <polyline points={pts([mid - 0.28, 1.69, 1.2], [mid + 0.28, 1.69, 1.2])} stroke={a} strokeWidth={1.2} opacity={0.8} />
      <Box x0={mid - 0.04} y0={1.66} x1={mid + 0.04} y1={1.72} z0={0.74} z1={0.84} c="#2a2d35" />
      <Box x0={d.x0 + 0.14} y0={1.78} x1={d.x0 + 0.42} y1={2.02} z0={0.74} z1={0.78} c={M.stone} />
    </g>
  )
}
const CafeTable = () => <Box x0={3.2} y0={8.05} x1={4.6} y1={13.1} z0={0} z1={0.76} c={M.oak} edge={M.brass} />
const BoardTable = () => <Box x0={20.9} y0={10.6} x1={24.9} y1={12} z0={0} z1={0.76} c="#4a3324" top="#6a4a33" edge={M.brass} />

function Signature({ id }: { id: AgentKey }) {
  const o = OFF[id], a = LOOKS[id].accent, x = o.x1 - 0.62, y = 0.9
  switch (id) {
    case 'fatima': { const [cx, cy] = P(x, y, 1.55); return <g><Box x0={x - 0.18} y0={y - 0.14} x1={x + 0.18} y1={y + 0.14} z0={0} z1={1.9} c={M.desk} edge={M.brass} /><circle cx={cx - 4} cy={cy} r={7} fill="#efe7d6" stroke={M.brass} strokeWidth={1.2} /><path d={`M${cx - 4} ${cy} L${cx - 4} ${cy - 5} M${cx - 4} ${cy} L${cx} ${cy + 1}`} stroke="#222" strokeWidth={1} /></g> }
    case 'amara': return <g><Box x0={x - 0.3} y0={y - 0.25} x1={x + 0.3} y1={y + 0.25} z1={0.85} c="#6b5630" top={lit(M.brass, 0.1)} edge={lit(M.brass, 0.3)} /><Disc x={x + 0.31} y={y} z={0.45} r={0.08} fill={M.brass} /></g>
    case 'carlos': { const [bx, by] = P(x, y, 0); return <g><path d={`M${bx - 8} ${by} L${bx} ${by - 50} L${bx + 8} ${by}`} stroke={M.oak} strokeWidth={2} fill="none" /><g transform={onY(x - 0.35, y + 0.05, 1.75)}><rect width={0.7 * S} height={0.62 * S} fill="#f3ede2" /><rect x={3} y={4} width={9} height={0.62 * S - 8} fill={a} opacity={0.9} /><rect x={14} y={4} width={6} height={0.62 * S - 8} fill="#7c9cff" opacity={0.8} /><circle cx={0.52 * S} cy={9} r={4.5} fill="#f5c451" /></g></g> }
    case 'leo': { const [gx, gy] = P(x, y, 1.15); return <g><Cyl x={x} y={y} z1={0.85} r={0.06} c={M.brass} /><Disc x={x} y={y} r={0.22} fill={M.brass} /><circle cx={gx} cy={gy} r={10} fill="#2f6aa6" /><path d={`M${gx - 6} ${gy - 4} q4 -3 7 1 q2 3 -2 5 q-4 1 -5 -2z M${gx + 2} ${gy + 3} q4 -1 5 2 q-2 3 -5 1z`} fill="#5fae6e" /><circle cx={gx} cy={gy} r={10} fill="none" stroke={M.brass} strokeWidth={1.3} /></g> }
    case 'nia': return <g><Box x0={x - 0.2} y0={y - 0.06} x1={x + 0.2} y1={y + 0.02} z0={0.9} z1={1.9} c="#e9e2d4" />{[0, 1, 2].map(i => <g key={i} transform={onY(x - 0.16 + i * 0.1, y + 0.03, 1.8 - i * 0.28)}><rect width={9} height={6} rx={1.5} fill={i === 1 ? a : lit(a, 0.45)} /></g>)}<Cyl x={x} y={y} z1={0.9} r={0.05} c="#2a2a2e" /></g>
    case 'kenji': return <g><Box x0={x - 0.32} y0={y - 0.3} x1={x + 0.32} y1={y + 0.3} z1={1.95} c="#16181d" top="#252830" />{[0, 1, 2, 3, 4, 5].map(i => { const [lx, ly] = P(x - 0.2, y + 0.31, 1.72 - i * 0.26); return <g key={i}><polyline points={pts([x - 0.3, y + 0.31, 1.62 - i * 0.26], [x + 0.3, y + 0.31, 1.62 - i * 0.26])} stroke="#2c3038" strokeWidth={1.2} /><circle className={`of-led${i % 3 === 0 ? ' is-slow' : ''}`} cx={lx} cy={ly} r={1.1} fill={i % 2 ? a : '#5ee0a0'} /></g> })}</g>
    case 'zara': return <g><Box x0={x - 0.38} y0={y - 0.16} x1={x + 0.38} y1={y + 0.16} z1={1.7} c={M.desk} edge={M.brass} />{[0, 1, 2].map(r => <g key={r}>{[0, 1, 2, 3, 4].map(b => <Box key={b} x0={x - 0.32 + b * 0.13} y0={y + 0.08} x1={x - 0.22 + b * 0.13} y1={y + 0.17} z0={0.18 + r * 0.52} z1={0.55 + r * 0.52} c={[a, '#e9e2d4', '#7c9cff', '#f5c451', '#ff7a59'][(b + r) % 5]} />)}</g>)}</g>
    case 'iris': return <g><Box x0={22.0} y0={0.55} x1={22.75} y1={1.25} z0={0.32} z1={0.52} c={M.boucle} /><Box x0={22.0} y0={0.5} x1={22.75} y1={0.62} z0={0.52} z1={1.15} c={M.boucle} /><Cyl x={25.4} y={0.7} z1={1.75} r={0.03} c={M.brass} /><Cyl x={25.4} y={0.7} z0={1.62} z1={1.85} r={0.2} c="#efe5cf" /><Plant x={25.4} y={3.3} big /></g>
  }
  return null
}

const Static = memo(function Static({ onOpen }: { onOpen: (id: AgentKey) => void }) {
  const planks = []
  for (let y = 0.3; y < D; y += 0.34) planks.push(<polyline key={y} points={pts([0, y], [W, y])} />)
  const mull = (n: number, step: number) => Array.from({ length: Math.floor(n / step) + 1 }, (_, i) => i * step)
  const towers = (seed: string, len: number) => {
    const out: { u: number; w: number; h: number; lit: Pt[] }[] = []
    for (let u = 0, i = 0; u < len; i++) {
      const w = 0.5 + rnd(seed + i) * 1.1, h = 0.35 + rnd(seed + 'h' + i) * 2.3, lit: Pt[] = []
      for (let r = 0; 0.5 + r * 0.3 < 0.32 + h - 0.15; r++) for (let c = 0; c < 3; c++) if (rnd(`${seed}${i}:${r}:${c}`) > 0.62) lit.push([u + 0.1 + c * (w - 0.2) / 2.6, 0.5 + r * 0.3])
      out.push({ u, w, h, lit }); u += w + rnd(seed + 'g' + i) * 0.25
    }
    return out
  }
  const tR = towers('east', W), tL = towers('west', D)
  const wall = (len: number, list: typeof tR, id: string) => (
    <>
      <defs>
        <clipPath id={`of-pane-${id}`}>{mull(len, 1.3).map(u => <rect key={u} x={u + 0.05} y={0.32} width={1.2} height={2.86} />)}</clipPath>
      </defs>
      <rect x={0} y={0} width={len} height={WALL} fill={M.wall} />
      <g clipPath={`url(#of-pane-${id})`}>
        <rect x={0} y={0} width={len} height={WALL} fill="url(#of-sky)" />
        {list.map((t, i) => <rect key={i} className="of-tower" x={t.u} y={0.32} width={t.w} height={t.h} />)}
        <g className="of-wins">{list.map((t, i) => t.lit.map(([u, v], k) => <rect key={i + '-' + k} x={u} y={v} width={0.08} height={0.07} />))}</g>
      </g>
      {mull(len, 1.3).map(u => <rect key={u} x={u} y={0.32} width={0.05} height={2.86} fill={M.cap} />)}
      <rect x={0} y={0.28} width={len} height={0.05} fill={M.brass} opacity={0.55} />
    </>
  )
  return (
    <g>
      <defs>
        <radialGradient id="of-rug"><stop offset="0" stopColor="#d9d1c3" /><stop offset="1" stopColor="#c2b8a7" /></radialGradient>
        <linearGradient id="of-spill-r" gradientUnits="userSpaceOnUse" x1={P(13, 0)[0]} y1={P(13, 0)[1]} x2={P(13, 2.6)[0]} y2={P(13, 2.6)[1]}><stop offset="0" stopColor="#fff4dd" stopOpacity="0.1" /><stop offset="1" stopColor="#fff4dd" stopOpacity="0" /></linearGradient>
        <linearGradient id="of-spill-l" gradientUnits="userSpaceOnUse" x1={P(0, 7)[0]} y1={P(0, 7)[1]} x2={P(2.6, 7)[0]} y2={P(2.6, 7)[1]}><stop offset="0" stopColor="#fff4dd" stopOpacity="0.1" /><stop offset="1" stopColor="#fff4dd" stopOpacity="0" /></linearGradient>
        <linearGradient id="of-beam" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#8fc4ff" stopOpacity="0.32" /><stop offset="1" stopColor="#8fc4ff" stopOpacity="0" /></linearGradient>
      </defs>
      {/* slab */}
      <polygon points={pts([0, D, -0.4], [W, D, -0.4], [W, D, 0], [0, D, 0])} fill="#0c0c0f" />
      <polygon points={pts([W, 0, -0.4], [W, D, -0.4], [W, D, 0], [W, 0, 0])} fill="#08080a" />
      <polyline points={pts([0, D, 0], [W, D, 0], [W, 0, 0])} fill="none" stroke={M.brass} strokeWidth={1} opacity={0.5} />
      {/* walls with windows: drawn in each wall's own plane */}
      <polygon points={pts([-0.22, -0.22, WALL + 0.06], [W, -0.22, WALL + 0.06], [W, 0, WALL + 0.06], [0, 0, WALL + 0.06], [0, D, WALL + 0.06], [-0.22, D, WALL + 0.06])} fill={M.cap} />
      <g transform={`matrix(${C * S} ${HF * S} 0 ${-S} 0 0)`}>{wall(W, tR, 'r')}</g>
      <g transform={`matrix(${-C * S} ${HF * S} 0 ${-S} 0 0)`}>{wall(D, tL, 'l')}</g>
      {/* floors */}
      <polygon points={pts([0, 0], [W, 0], [W, D], [0, D])} fill={M.walnut} />
      <g stroke={M.plank} strokeWidth={0.7}>{planks}</g>
      {ORDER.map(id => { const o = OFF[id]; return <polygon key={id} points={pts([o.x0 + 0.05, 0.05], [o.x1 - 0.05, 0.05], [o.x1 - 0.05, DEPTH - 0.05], [o.x0 + 0.05, DEPTH - 0.05])} fill={M.carpet} /> })}
      <polygon points={pts([0, 6.2], [8.4, 6.2], [8.4, D], [0, D])} fill={M.marble} />
      <g stroke={M.marbleLine} strokeWidth={0.6}>{[7.4, 8.6, 9.8, 11, 12.2, 13.4, 14.6].map(y => <polyline key={y} points={pts([0, y], [8.4, y])} />)}{[1.2, 2.4, 3.6, 4.8, 6, 7.2].map(x => <polyline key={x} points={pts([x, 6.2], [x, D])} />)}</g>
      <polygon points={pts([19, 8], [W, 8], [W, D], [19, D])} fill={M.carpet} />
      <polygon points={pts([20.2, 9.6], [25.6, 9.6], [25.6, 13.2], [20.2, 13.2])} fill="#2a2622" />
      {/* daylight falling in from the windows */}
      <polygon className="of-spill" points={pts([0, 0], [W, 0], [W, 2.6], [0, 2.6])} fill="url(#of-spill-r)" />
      <polygon className="of-spill" points={pts([0, 0], [0, D], [2.6, D], [2.6, 0])} fill="url(#of-spill-l)" />

      {/* offices */}
      {ORDER.map((id, i) => {
        const o = OFF[id], d = deskOf(id)
        return (
          <g key={id} className="of-room" onClick={() => onOpen(id)}>
            {i > 0 && <polygon points={pts([o.x0, 0, 0], [o.x0, DEPTH, 0], [o.x0, DEPTH, 3.0], [o.x0, 0, 3.0])} fill={M.glass} stroke={M.glassLine} strokeWidth={0.8} />}
            <polygon points={pts([d.x0 - 0.2, 0.75], [d.x1 + 0.2, 0.75], [d.x1 + 0.2, 3.1], [d.x0 - 0.2, 3.1])} fill={dk(LOOKS[id].accent, 0.78)} opacity={0.55} />
            <Box x0={o.x0 + 0.25} y0={0.04} x1={o.x0 + (id === 'iris' ? 1.6 : 1.45)} y1={0.42} z1={0.6} c={M.desk} edge={M.brass} />
            <Signature id={id} />
            {id !== 'iris' && <Plant x={o.x1 - 0.42} y={3.5} />}
            <Chair x={d.xc} y={0.9} back="n" />
            <Desk id={id} />
          </g>
        )
      })}

      {/* café and espresso bar */}
      <g>
        <Box x0={0} y0={6.7} x1={0.78} y1={11.4} z1={1.02} c="#2a2724" top={M.stone} edge={M.brass} />
        <Box x0={0.12} y0={8.1} x1={0.62} y1={8.95} z0={1.02} z1={1.46} c="#b9b6b0" top="#d6d3cd" edge={M.brass} />
        <Box x0={0.15} y0={9.6} x1={0.55} y1={10.5} z0={1.02} z1={1.14} c={M.oak} />
        {[7.3, 9.9, 10.8].map(y => <Cyl key={y} x={0.4} y={y} z0={1.02} z1={1.12} r={0.06} c="#f1ece3" />)}
        {[7.2, 8.6, 10.0].map(y => <g key={y}><polyline points={pts([0.95, y, WALL], [0.95, y, 2.55])} stroke={M.brass} strokeWidth={0.6} /><Cyl x={0.95} y={y} z0={2.38} z1={2.56} r={0.13} c={M.brass} /></g>)}
        {CAFE_SEATS.filter(([x]) => x < 4).map(([x, y]) => <Chair key={y} x={x} y={y} back="w" c="#2f2a25" />)}
        <CafeTable />
        {[0, 1, 2].map(i => <g key={i}><Cyl x={3.9} y={9 + i * 1.6} z0={0.76} z1={0.79} r={0.12} c="#efe8dc" /></g>)}
        {CAFE_SEATS.filter(([x]) => x > 4).map(([x, y]) => <Chair key={y} x={x} y={y} back="e" c="#2f2a25" />)}
        {[8.9, 10.6, 12.3].map(y => <g key={y}><polyline points={pts([3.9, y, WALL + 0.2], [3.9, y, 2.25])} stroke={M.brass} strokeWidth={0.6} /><Disc x={3.9} y={y} z={2.25} r={0.2} fill={lit(M.brass, 0.25)} /></g>)}
        <Plant x={0.7} y={14.2} big />
        <Plant x={7.8} y={6.7} />
      </g>

      {/* atrium: rug, sofas, Jarvis's plinth */}
      <g>
        <Disc x={HOLO[0]} y={HOLO[1]} r={2.7} fill="url(#of-rug)" />
        <Disc x={HOLO[0]} y={HOLO[1]} r={2.45} fill="none" stroke={M.brass} sw={1.1} op={0.7} />
        <Box x0={11.9} y0={9.1} x1={12.6} y1={12.0} z1={0.42} c={M.boucle} />
        <Box x0={11.75} y0={9.1} x1={11.95} y1={12.0} z1={0.85} c={M.boucle} />
        <Box x0={13.2} y0={7.85} x1={16.1} y1={8.55} z1={0.42} c={M.boucle} />
        <Box x0={13.2} y0={7.7} x1={16.1} y1={7.9} z1={0.85} c={M.boucle} />
        <Plant x={11.9} y={7.6} big />
        <Plant x={17.4} y={13.4} />
      </g>

      {/* boardroom */}
      <g>
        <polygon points={pts([19, 8, 0], [19, D, 0], [19, D, 3.0], [19, 8, 3.0])} fill={M.glass} stroke={M.glassLine} strokeWidth={0.8} />
        <polygon points={pts([20.7, 8, 0], [W, 8, 0], [W, 8, 3.0], [20.7, 8, 3.0])} fill={M.glass} stroke={M.glassLine} strokeWidth={0.8} />
        <polygon points={pts([19, 8, 0], [19.55, 8, 0], [19.55, 8, 3.0], [19, 8, 3.0])} fill={M.glass} stroke={M.glassLine} strokeWidth={0.8} />
        <polygon points={pts([22, 8.03, 1.15], [25.2, 8.03, 1.15], [25.2, 8.03, 2.75], [22, 8.03, 2.75])} fill="#0b0d12" stroke="#2a2d35" strokeWidth={1} />
        <g transform={onY(22.25, 8.05, 2.42)} className="of-screen"><text fontSize={10} fontWeight={700} fill="#e9e4da" letterSpacing={0.4}>GTH TEAM</text><text y={14} fontSize={7.5} fill={M.brass} letterSpacing={1.2}>STAND-UP 9:15 AT JARVIS</text></g>
        {BOARD_SEATS.slice(0, 3).map(([x, y]) => <Chair key={x} x={x} y={y} back="n" />)}
        <BoardTable />
        {BOARD_SEATS.slice(3).map(([x, y]) => <Chair key={x} x={x} y={y} back="s" />)}
        <Plant x={25.5} y={14.5} big />
        <polyline points={pts([21.4, 11.3, 2.35], [24.4, 11.3, 2.35])} stroke={lit(M.brass, 0.2)} strokeWidth={3} strokeLinecap="round" />
        {[21.6, 24.2].map(x => <polyline key={x} points={pts([x, 11.3, WALL], [x, 11.3, 2.35])} stroke={M.brass} strokeWidth={0.6} />)}
      </g>

      {/* reception and the way in */}
      <g>
        <Box x0={15.6} y0={13.7} x1={18.3} y1={14.45} z1={1.05} c="#121317" top={M.stone} edge={M.brass} />
        <g transform={onY(15.85, 14.46, 0.72)}><text fontSize={9.5} fontWeight={800} fill={M.brass} letterSpacing={2.4}>GROW THE HYPE</text></g>
        <Box x0={10.55} y0={14.85} x1={10.75} y1={15.05} z1={3.0} c="#1c1d22" />
        <Box x0={12.25} y0={14.85} x1={12.45} y1={15.05} z1={3.0} c="#1c1d22" />
        <polygon points={pts([10.75, 14.95, 2.82], [12.25, 14.95, 2.82], [12.25, 14.95, 3.0], [10.75, 14.95, 3.0])} fill={M.brass} opacity={0.8} />
        <polygon points={pts([10.8, 14.2], [12.2, 14.2], [12.2, 15], [10.8, 15])} fill="#151517" />
      </g>
    </g>
  )
})

// the front glass of the offices, drawn over everything in the rooms
const FrontGlass = memo(function FrontGlass() {
  return (
    <g pointerEvents="none" className="of-front">
      {ORDER.map(id => {
        const o = OFF[id], dx = o.x0 + 0.35
        return (
          <g key={id}>
            <polygon points={pts([o.x0, DEPTH, 0], [dx, DEPTH, 0], [dx, DEPTH, 3], [o.x0, DEPTH, 3])} fill={M.glass} stroke={M.glassLine} strokeWidth={0.7} />
            <polygon points={pts([dx + 1.0, DEPTH, 0], [o.x1, DEPTH, 0], [o.x1, DEPTH, 3], [dx + 1.0, DEPTH, 3])} fill={M.glass} stroke={M.glassLine} strokeWidth={0.7} />
            <polyline points={pts([o.x0, DEPTH, 3], [o.x1, DEPTH, 3])} stroke={M.brass} strokeWidth={1} opacity={0.7} />
            <g transform={onY(dx + 1.12, DEPTH + 0.01, 2.5)}>
              <text fontSize={9} fontWeight={700} fill="#f0ebe2" letterSpacing={0.3}>{id[0].toUpperCase() + id.slice(1)}</text>
            </g>
          </g>
        )
      })}
    </g>
  )
})

// ---------- the live layer ----------
type Sim = { spot: Spot; pos: Pt; path: Pt[] | null; seg: number; flip: boolean }

export default function Office({ team, now, live, status, needsVoice, talking, onOpen: openProp, onCore }: Props) {
  const openRef = useRef(openProp); openRef.current = openProp
  const [onOpen] = useState(() => (id: AgentKey) => openRef.current(id))
  const present = useMemo(() => new Set(team.map(t => t.id)), [team])
  const byId = useMemo(() => Object.fromEntries(team.map(t => [t.id, t])) as Record<AgentKey, OfficeMate>, [team])
  // "Play a day": the whole day in about 90 seconds, for showing the office off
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
  const minute = `${t.getHours()}:${t.getMinutes()}`

  const sim = useRef<Partial<Record<AgentKey, Sim>>>({})
  const walkers = useRef<Partial<Record<AgentKey, SVGGElement | null>>>({})
  const flips = useRef<Partial<Record<AgentKey, SVGGElement | null>>>({})
  const [ver, setVer] = useState(0)
  const raf = useRef<number | null>(null)
  const speed = demo != null ? 7 : 1.35

  const step = useRef<(ms: number) => boolean>(() => false)
  step.current = (dt: number) => {
    let moving = false, arrived = false
    for (const id of ORDER) {
      const s = sim.current[id]
      if (!s || !s.path) continue
      moving = true
      let left = (speed * dt) / 1000
      while (left > 0 && s.path) {
        const b = s.path[s.seg + 1]
        if (!b) { s.pos = [s.spot.x, s.spot.y]; s.path = null; arrived = true; break }
        const dx = b[0] - s.pos[0], dy = b[1] - s.pos[1], dist = Math.hypot(dx, dy)
        if (dist <= left) { s.pos = [b[0], b[1]]; s.seg++; left -= dist }
        else { s.pos = [s.pos[0] + (dx / dist) * left, s.pos[1] + (dy / dist) * left]; left = 0 }
        const sdx = (dx - dy) // screen x direction
        if (Math.abs(sdx) > 0.001) s.flip = sdx < 0
      }
      const el = walkers.current[id]
      if (el) { const [x, y] = P(s.pos[0], s.pos[1]); el.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`); el.style.opacity = s.pos[1] > 15.2 ? String(Math.max(0, 1 - (s.pos[1] - 15.2) / 1.2)) : '1' }
      const f = flips.current[id]
      if (f) f.setAttribute('transform', s.flip ? 'scale(-1 1)' : '')
    }
    if (arrived) setVer(v => v + 1)
    return moving
  }
  const run = () => {
    if (raf.current != null) return
    let last = performance.now()
    const loop = (ts: number) => { const dt = Math.min(100, ts - last); last = ts; const more = step.current(dt); raf.current = more ? requestAnimationFrame(loop) : null }
    raf.current = requestAnimationFrame(loop)
  }
  useEffect(() => () => { if (raf.current != null) cancelAnimationFrame(raf.current) }, [])

  // where everyone should be right now
  const plans = useMemo(() => {
    const out: Partial<Record<AgentKey, { spot: Spot; act: Act; target?: AgentKey }>> = {}
    for (const id of ORDER) { if (!present.has(id)) continue; const p = plan(id, t); out[id] = { ...p, spot: spotFor(id, p.act, p.target) } }
    return out
  }, [minute, present]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let started = false
    for (const id of ORDER) {
      const want = plans[id]
      if (!want) { delete sim.current[id]; continue }
      const cur = sim.current[id]
      if (!cur) { sim.current[id] = { spot: want.spot, pos: [want.spot.x, want.spot.y], path: null, seg: 0, flip: false }; continue }
      if (cur.spot.key === want.spot.key) continue
      const from: Spot = cur.path ? { ...cur.spot, key: 'mid', x: cur.pos[0], y: cur.pos[1], zone: 'atrium' } : cur.spot
      const path = cur.path ? [[cur.pos[0], cur.pos[1]] as Pt, [11.6, CORR] as Pt, ...exitPath(want.spot).reverse()] : route(from, want.spot)
      cur.spot = want.spot; cur.path = path; cur.seg = 0; cur.pos = [path[0][0], path[0][1]]
      started = true
    }
    setVer(v => v + 1)
    if (started) run()
  }, [plans]) // eslint-disable-line react-hooks/exhaustive-deps

  const sky = skyAt(t.getHours() + t.getMinutes() / 60)
  const people = ORDER.map(id => ({ id, s: sim.current[id], plan: plans[id] })).filter(p => p.s) as { id: AgentKey; s: Sim; plan: { act: Act } }[]
  const seated = people.filter(p => !p.s.path && p.s.spot.zone !== 'out').sort((a, b) => (a.s.pos[0] + a.s.pos[1]) - (b.s.pos[0] + b.s.pos[1]))
  const walking = people.filter(p => p.s.path)
  const inCount = people.filter(p => p.s.spot.zone !== 'out').length
  const onBreak = people.filter(p => ['coffee', 'lunch'].includes(p.plan.act)).length
  const atDesk = people.filter(p => p.plan.act === 'desk' && !p.s.path).length
  void ver

  const cover = (p: { id: AgentKey; s: Sim }) => p.s.spot.cover === 'desk' ? <Desk id={p.s.spot.office!} /> : p.s.spot.cover === 'cafe' ? <CafeTable /> : p.s.spot.cover === 'board' ? <BoardTable /> : null
  const bubbleFor = live && byId[live.id] ? live : null
  const bubbleAt = (() => {
    if (!bubbleFor) return null
    const s = sim.current[bubbleFor.id]
    if (s && s.spot.zone !== 'out' && !s.path) { const [x, y] = P(s.pos[0], s.pos[1]); return [x, y - (s.spot.pose === 'sit' ? 66 : 84)] as Pt }
    const o = OFF[bubbleFor.id]; const [x, y] = P((o.x0 + o.x1) / 2, 2, 2.4); return [x, y] as Pt
  })()
  const clock = t.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' }).replace('a.m.', 'AM').replace('p.m.', 'PM')
  const day = t.toLocaleDateString('en-CA', { weekday: 'short' })
  const holoState = /listening/i.test(status) ? 'is-listening' : /speaking/i.test(status) ? 'is-speaking' : /checking|thinking/i.test(status) ? 'is-thinking' : ''
  const [hx, hy] = P(HOLO[0], HOLO[1], 0)

  return (
    <div className="of" style={{ ['--sky-top' as any]: sky.top, ['--sky-low' as any]: sky.low }}>
      <div className="of-hud">
        <div className="of-hud-l"><b>The office</b><span>{day} {clock}{demo != null ? ' · playing a day' : ''}</span></div>
        <div className="of-hud-r">
          <span><i className="is-in" />{inCount} in{atDesk ? ` · ${atDesk} at their desks` : ''}{onBreak ? ` · ${onBreak} on a break` : ''}</span>
          <button type="button" onClick={() => setDemo(d => (d == null ? performance.now() : null))}>{demo == null ? 'Play a day' : 'Back to live'}</button>
        </div>
      </div>
      <div className="of-scroll" ref={el => { if (el && !el.dataset.c && el.scrollWidth > el.clientWidth) { el.dataset.c = '1'; el.scrollLeft = (el.scrollWidth - el.clientWidth) * 0.6 } }}>
        <svg className={`of-svg${sky.dark > 0.3 ? ' is-night' : ''}`} viewBox="-458 -150 1238 768" preserveAspectRatio="xMidYMid meet" role="img" aria-label="The GTH office with the team at work">
          <defs>
            <linearGradient id="of-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={sky.low} /><stop offset="1" stopColor={sky.top} /></linearGradient>
            <radialGradient id="of-pool"><stop offset="0" stopColor="#ffd59a" stopOpacity="0.5" /><stop offset="1" stopColor="#ffd59a" stopOpacity="0" /></radialGradient>
            <radialGradient id="of-holo-pool"><stop offset="0" stopColor="#5aaaff" stopOpacity="0.45" /><stop offset="1" stopColor="#5aaaff" stopOpacity="0" /></radialGradient>
          </defs>
          <Static onOpen={onOpen} />
          {/* evening: the room dims, lamps and pendants carry the light */}
          <polygon points={pts([0, D, WALL + 0.1], [-0.25, -0.25, WALL + 0.1], [W, -0.25, WALL + 0.1], [W, 0, -0.4], [W, D, -0.4], [0, D, -0.4])} fill="#03060e" opacity={sky.dark} pointerEvents="none" />
          <g pointerEvents="none" className="of-lights">
            {ORDER.filter(id => plans[id]?.act === 'desk' || plans[id]?.act === 'review').map(id => { const d = deskOf(id); const [x, y] = P(d.xc, 1.9); return <ellipse key={id} cx={x} cy={y} rx={70} ry={38} fill="url(#of-pool)" opacity={0.35 + sky.dark} /> })}
            {[8.9, 10.6, 12.3].map(yy => { const [x, y] = P(3.9, yy); return <ellipse key={yy} cx={x} cy={y} rx={46} ry={24} fill="url(#of-pool)" opacity={0.25 + sky.dark} /> })}
            <ellipse cx={hx} cy={hy} rx={120} ry={66} fill="url(#of-holo-pool)" opacity={0.55 + sky.dark * 0.6} />
          </g>

          {/* Jarvis */}
          <g className={`of-holo ${holoState}`} onClick={onCore} role="button" aria-label={needsVoice ? 'Turn on voice' : 'Talk to Jarvis'}>
            <Cyl x={HOLO[0]} y={HOLO[1]} z1={0.5} r={0.62} c="#1a1c22" />
            <Disc x={HOLO[0]} y={HOLO[1]} z={0.5} r={0.62} fill="none" stroke={M.brass} sw={1.2} />
            <polygon points={pts([HOLO[0] - 0.42, HOLO[1] + 0.42, 0.5], [HOLO[0] + 0.42, HOLO[1] - 0.42, 0.5], [HOLO[0] + 0.3, HOLO[1] - 0.3, 2.45], [HOLO[0] - 0.3, HOLO[1] + 0.3, 2.45])} fill="url(#of-beam)" />
            <g className="of-rings">
              <Disc x={HOLO[0]} y={HOLO[1]} z={1.05} r={0.75} fill="none" stroke="#8fc4ff" sw={1.2} op={0.7} />
              <ellipse className="of-ring-a" cx={P(HOLO[0], HOLO[1], 1.45)[0]} cy={P(HOLO[0], HOLO[1], 1.45)[1]} rx={0.95 * ISO_RX} ry={0.95 * ISO_RY} fill="none" stroke="#5aaaff" strokeWidth={1.6} strokeDasharray="14 10" />
              <ellipse className="of-ring-b" cx={P(HOLO[0], HOLO[1], 1.9)[0]} cy={P(HOLO[0], HOLO[1], 1.9)[1]} rx={0.6 * ISO_RX} ry={0.6 * ISO_RY} fill="none" stroke="#b9dcff" strokeWidth={1} strokeDasharray="4 6" />
            </g>
            <g className="of-core" transform={`translate(${P(HOLO[0], HOLO[1], 1.62)[0]} ${P(HOLO[0], HOLO[1], 1.62)[1]})`}>
              <image href="/icons/gth-white-192.png" x={-15} y={-15} width={30} height={30} />
            </g>
            {needsVoice && <g transform={`translate(${hx} ${hy + 30})`}><rect x={-58} y={-11} width={116} height={22} rx={11} fill="#0d1118" stroke="#5aaaff" strokeWidth={1} /><text textAnchor="middle" y={4} fontSize={10} fontWeight={600} fill="#cfe6ff">Tap to turn on voice</text></g>}
          </g>

          {/* the team */}
          {seated.map(p => {
            const [x, y] = P(p.s.pos[0], p.s.pos[1])
            const working = p.plan.act === 'desk' && p.s.spot.cover === 'desk'
            return (
              <g key={p.id} className={`of-mate${talking.includes(p.id) ? ' is-talked' : ''}`} onClick={() => onOpen(p.id)} style={{ ['--ag' as any]: LOOKS[p.id].accent }}>
                <g transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`}>
                  <title>{`${byId[p.id]?.name || p.id}, ${byId[p.id]?.role || ''}`}</title>
                  <Person id={p.id} pose={p.s.spot.pose} facing={p.s.spot.facing} typing={working} />
                </g>
                {cover(p)}
              </g>
            )
          })}
          {walking.map(p => {
            const [x, y] = P(p.s.pos[0], p.s.pos[1])
            return (
              <g key={p.id} ref={el => { walkers.current[p.id] = el }} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`} className="of-mate" onClick={() => onOpen(p.id)}>
                <g ref={el => { flips.current[p.id] = el }} transform={p.s.flip ? 'scale(-1 1)' : undefined}>
                  <Person id={p.id} pose="walk" facing={(() => { const n = p.s.path?.[p.s.seg + 1]; return n && n[0] + n[1] < p.s.pos[0] + p.s.pos[1] - 0.01 ? 'back' : 'front' })()} />
                </g>
              </g>
            )
          })}
          <FrontGlass />

          {/* their latest real work */}
          {bubbleFor && bubbleAt && (() => {
            const txt = bubbleFor.text.length > 58 ? bubbleFor.text.slice(0, 56) + '…' : bubbleFor.text
            const name = byId[bubbleFor.id]?.name || ''
            const w = Math.min(330, Math.max(120, txt.length * 5.6 + 24))
            const [bx, by] = bubbleAt
            const left = Math.max(-460, Math.min(780 - w, bx - w / 2))
            return (
              <g key={bubbleFor.id + txt} className="of-bubble" style={{ ['--ag' as any]: LOOKS[bubbleFor.id].accent }} onClick={() => onOpen(bubbleFor.id)}>
                <path d={`M${bx - 6} ${by - 6} L${bx} ${by + 2} L${bx + 6} ${by - 6} Z`} fill="#0b0e13" stroke={LOOKS[bubbleFor.id].accent} strokeWidth={1} />
                <rect x={left} y={by - 42} width={w} height={36} rx={10} fill="#0b0e13" stroke={LOOKS[bubbleFor.id].accent} strokeWidth={1} />
                <rect x={bx - 5.4} y={by - 7.2} width={10.8} height={2} fill="#0b0e13" />
                <text x={left + 12} y={by - 26.5} fontSize={9} fontWeight={700} fill={LOOKS[bubbleFor.id].accent} letterSpacing={0.6}>{name.toUpperCase()}</text>
                <text x={left + 12} y={by - 13} fontSize={10} fill="#ece8e1">{txt}</text>
              </g>
            )
          })()}
        </svg>
      </div>
    </div>
  )
}
