import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { CSS2DRenderer, CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { LOOKS, NICK, JARVIS_NICK, type AgentKey } from '../AgentAvatar'
import { jobAge, type Job, W, D, WALL, ORDER, OFF, DEPTH, CORR, HOLO, deskOf, spotFor, plan, route, exitPath, skyAt, rnd, SHORT, ACT_LABEL, actLabel, MEALS, type Pt, type Spot, type Act } from './sim'

/**
 * GTH Headquarters in real 3D. A penthouse floor floating over a city at the team's real
 * office hours: glass offices, a café, a boardroom and Jarvis as a light column in the atrium.
 * Everything is built from code (no models, no images but the GTH mark).
 *
 * Phones get a lighter build: no shadows, no bloom, a capped frame rate and a lower resolution,
 * and the renderer drops resolution again (then asks for the 2D office) if frames run slow.
 */

export type Mate3D = { id: AgentKey; name: string; role: string; count: number; score?: number | null; job?: Job | null }
export type EngineState = { team: Mate3D[]; t: Date; speed: number; live: { id: AgentKey; text: string } | null; status: string; talking: AgentKey[]; snowing: boolean; paused: boolean }
type Opts = { touch: boolean; onOpen: (id: AgentKey) => void; onCore: () => void; onSlow: () => void }

// world metres (x along the window wall, y into the room, z up) to three.js
const V = (x: number, y: number, z = 0) => new THREE.Vector3(x - W / 2, z, y - D / 2)
const OUT_Y = 14.9 // people step in through the portal at the front

// ---------- procedural textures ----------
function canvas(w: number, h: number) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')!] as const }
function tex(c: HTMLCanvasElement, repeat?: [number, number]) {
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]) }
  return t
}
function radial(color: string, inner = 0.0) {
  const [c, g] = canvas(256, 256)
  const r = g.createRadialGradient(128, 128, inner * 128, 128, 128, 128); r.addColorStop(0, color); r.addColorStop(1, 'rgba(0,0,0,0)')
  g.fillStyle = r; g.fillRect(0, 0, 256, 256)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t
}
function vertical(stops: [number, string][], w = 4, h = 256) {
  const [c, g] = canvas(w, h)
  const l = g.createLinearGradient(0, 0, 0, h); stops.forEach(([o, col]) => l.addColorStop(o, col))
  g.fillStyle = l; g.fillRect(0, 0, w, h)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t
}
function textTex(lines: { t: string; font: string; color: string; y: number; x?: number; align?: CanvasTextAlign; spacing?: number }[], w: number, h: number, bg?: string) {
  const [c, g] = canvas(w, h)
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h) }
  for (const l of lines) {
    g.font = l.font; g.fillStyle = l.color; g.textAlign = l.align || 'left'; g.textBaseline = 'alphabetic'
    if (l.spacing) (g as any).letterSpacing = `${l.spacing}px`
    g.fillText(l.t, l.x ?? 0, l.y)
  }
  return tex(c)
}
// chevron walnut: planks meeting in a V, the floor of a custom build
function chevron(rep: [number, number] = [W / 3.2, D / 3.2]) {
  const [c, g] = canvas(1024, 1024)
  const cw = 128, h = 40
  g.fillStyle = '#2a1c12'; g.fillRect(0, 0, 1024, 1024)
  for (let col = 0; col < 8; col++) {
    const x0 = col * cw, dir = col % 2 ? 1 : -1
    for (let k = -4; k < 1024 / h + 6; k++) {
      const y = k * h, s = dir * cw * 0.7, t = rnd(`cv${col}:${k}`)
      const base = [86 + t * 26, 58 + t * 16, 36 + t * 10]
      g.fillStyle = `rgb(${base.map(Math.round).join(',')})`
      g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + cw, y + s); g.lineTo(x0 + cw, y + s + h - 2); g.lineTo(x0, y + h - 2); g.closePath(); g.fill()
      g.save(); g.clip(); g.globalAlpha = 0.16
      for (let j = 0; j < 7; j++) { g.strokeStyle = j % 2 ? '#2b1a0f' : '#a77b55'; g.lineWidth = 0.8 + rnd(`cg${col}${k}${j}`) * 1.4; g.beginPath(); const yy = y + 4 + j * (h - 8) / 6; g.moveTo(x0, yy); g.bezierCurveTo(x0 + cw * 0.3, yy + s * 0.3 + 2, x0 + cw * 0.7, yy + s * 0.7 - 2, x0 + cw, yy + s); g.stroke() }
      g.restore()
    }
  }
  return tex(c, rep)
}
// Calacatta-style marble: warm white with grey and gold veining
function calacatta(rep: [number, number] = [2, 2]) {
  const [c, g] = canvas(1024, 1024)
  const bg = g.createLinearGradient(0, 0, 1024, 1024); bg.addColorStop(0, '#dcd5ca'); bg.addColorStop(1, '#cfc7ba')
  g.fillStyle = bg; g.fillRect(0, 0, 1024, 1024)
  for (let i = 0; i < 14; i++) {
    const gold = i % 4 === 0
    g.strokeStyle = gold ? 'rgba(176,140,85,0.55)' : `rgba(110,106,100,${0.25 + rnd('va' + i) * 0.35})`
    g.lineWidth = (i < 4 ? 5 : 1.2) + rnd('vw' + i) * (i < 4 ? 6 : 2)
    g.beginPath(); let x = rnd('vx' + i) * 1024, y = -20; g.moveTo(x, y)
    for (let k = 0; k < 9; k++) { const nx = x + (rnd(`vd${i}${k}`) - 0.45) * 220, ny = y + 130; g.bezierCurveTo(x + 40, y + 50, nx - 40, ny - 50, nx, ny); x = nx; y = ny }
    g.stroke()
  }
  return tex(c, rep)
}
function rugTex(accent: string, round = false) {
  const [c, g] = canvas(512, 512)
  const base = new THREE.Color(accent).lerp(new THREE.Color('#1a1714'), 0.78).getStyle(), line = new THREE.Color(accent).lerp(new THREE.Color('#e9dcc4'), 0.35).getStyle()
  if (round) { g.fillStyle = '#d6cfc3'; g.beginPath(); g.arc(256, 256, 254, 0, 7); g.fill(); g.strokeStyle = '#c9a66b'; g.lineWidth = 10; g.beginPath(); g.arc(256, 256, 226, 0, 7); g.stroke(); g.lineWidth = 2; for (let r = 60; r < 210; r += 30) { g.strokeStyle = `rgba(40,38,36,${0.1 + (r % 60 ? 0.04 : 0.1)})`; g.beginPath(); g.arc(256, 256, r, 0, 7); g.stroke() } return tex(c) }
  // plush greige wool with a hairline in the agent's colour
  void base; void line
  g.fillStyle = '#857b6f'; g.fillRect(0, 0, 512, 512)
  for (let i = 0; i < 9000; i++) { g.fillStyle = rnd('rg' + i) > 0.5 ? 'rgba(255,248,236,0.05)' : 'rgba(40,32,24,0.07)'; g.fillRect(rnd('rx' + i) * 512, rnd('ry' + i) * 512, 2, 2) }
  g.strokeStyle = new THREE.Color(accent).getStyle(); g.globalAlpha = 0.75; g.lineWidth = 3; g.strokeRect(30, 30, 452, 452)
  g.globalAlpha = 0.35; g.strokeStyle = '#efe6d6'; g.lineWidth = 1.5; g.strokeRect(42, 42, 428, 428); g.globalAlpha = 1
  return tex(c)
}
function artTex(accent: string, seed: string) {
  const [c, g] = canvas(512, 400)
  g.fillStyle = '#efe8dc'; g.fillRect(0, 0, 512, 400)
  const cols = [accent, '#1d1f24', '#c9a66b', new THREE.Color(accent).lerp(new THREE.Color('#ffffff'), 0.5).getStyle()]
  for (let i = 0; i < 6; i++) {
    g.fillStyle = cols[i % cols.length]; g.globalAlpha = 0.85
    const x = rnd(seed + 'x' + i) * 420, y = rnd(seed + 'y' + i) * 320, r = 40 + rnd(seed + 'r' + i) * 120
    if (i % 3 === 0) { g.beginPath(); g.arc(x, y, r * 0.6, 0, 7); g.fill() } else if (i % 3 === 1) g.fillRect(x, y, r, r * 0.4); else { g.beginPath(); g.moveTo(x, y); g.lineTo(x + r, y + r * 0.2); g.lineTo(x + r * 0.3, y + r); g.closePath(); g.fill() }
  }
  g.globalAlpha = 1; g.strokeStyle = '#1d1f24'; g.lineWidth = 3; g.beginPath(); g.moveTo(30, 320 - rnd(seed) * 100); g.bezierCurveTo(180, 120, 300, 380, 490, 90); g.stroke()
  return tex(c)
}
function onyxTex() {
  const [c, g] = canvas(512, 256)
  const bg = g.createLinearGradient(0, 0, 0, 256); bg.addColorStop(0, '#ffcf8a'); bg.addColorStop(1, '#c97a2c')
  g.fillStyle = bg; g.fillRect(0, 0, 512, 256)
  for (let i = 0; i < 40; i++) { g.strokeStyle = `rgba(255,240,210,${0.2 + rnd('ox' + i) * 0.4})`; g.lineWidth = 1 + rnd('ow' + i) * 6; g.beginPath(); const y = rnd('oy' + i) * 256; g.moveTo(0, y); g.bezierCurveTo(170, y + (rnd('o1' + i) - 0.5) * 120, 340, y + (rnd('o2' + i) - 0.5) * 120, 512, y + (rnd('o3' + i) - 0.5) * 60); g.stroke() }
  return tex(c)
}
function boardRug() {
  const [c, g] = canvas(512, 512)
  g.fillStyle = '#26231f'; g.fillRect(0, 0, 512, 512)
  for (let i = 0; i < 2600; i++) { g.fillStyle = rnd('br' + i) > 0.5 ? 'rgba(255,245,230,0.035)' : 'rgba(0,0,0,0.08)'; g.fillRect(rnd('bx' + i) * 512, rnd('by' + i) * 512, 2, 2) }
  g.strokeStyle = '#cdbfa6'; g.lineWidth = 3; g.strokeRect(26, 26, 460, 460)
  g.strokeStyle = 'rgba(205,191,166,0.35)'; g.lineWidth = 1; g.strokeRect(40, 40, 432, 432)
  return tex(c)
}
// blue merle coat: silver grey with black patches
function merleTex() {
  // blue merle as in Omar's photo: silvery white base, soft blue-grey marbling, fine grey ticking, a few ragged black patches
  const [c, g] = canvas(512, 512)
  g.fillStyle = '#cdd2d8'; g.fillRect(0, 0, 512, 512)
  g.filter = 'blur(7px)'
  for (let i = 0; i < 70; i++) { const v = 128 + rnd('mg' + i) * 40; g.fillStyle = `rgba(${v},${v + 9},${v + 22},0.4)`; g.beginPath(); const x = rnd('mgx' + i) * 512, y = rnd('mgy' + i) * 512, r = 22 + rnd('mgr' + i) * 50; g.ellipse(x, y, r, r * (0.4 + rnd('mge' + i) * 0.6), rnd('mga' + i) * 3, 0, 7); g.fill() }
  g.filter = 'none'
  for (let i = 0; i < 600; i++) { const v = 105 + rnd('mt' + i) * 50; g.fillStyle = `rgba(${v},${v + 8},${v + 18},0.3)`; g.beginPath(); g.ellipse(rnd('mtx' + i) * 512, rnd('mty' + i) * 512, 1 + rnd('mtr' + i) * 2.2, 0.8 + rnd('mts' + i) * 1.4, rnd('mta' + i) * 3, 0, 7); g.fill() }
  // ragged black patches built from clustered blobs, plus a scatter of small black spots
  for (let p = 0; p < 5; p++) { const cx = rnd('mpx' + p) * 512, cy = rnd('mpy' + p) * 512, size = 24 + rnd('mps' + p) * 30; g.fillStyle = '#1b1c1f'; for (let k = 0; k < 9; k++) { g.beginPath(); g.ellipse(cx + (rnd(`mk${p}${k}`) - 0.5) * size * 2.2, cy + (rnd(`ml${p}${k}`) - 0.5) * size * 1.4, size * (0.3 + rnd(`mm${p}${k}`) * 0.4), size * (0.2 + rnd(`mn${p}${k}`) * 0.3), rnd(`mo${p}${k}`) * 3, 0, 7); g.fill() } }
  for (let i = 0; i < 10; i++) { g.fillStyle = '#1e1f22'; g.beginPath(); const r = 3 + rnd('mbr' + i) * 7; g.ellipse(rnd('mbx' + i) * 512, rnd('mby' + i) * 512, r, r * (0.6 + rnd('mbe' + i) * 0.5), rnd('mba' + i) * 3, 0, 7); g.fill() }
  return tex(c, [1, 1])
}
// silver dapple: near-black coat with silver grey dapples
function dappleTex() {
  // dark coat covered in small silver dapples
  const [c, g] = canvas(256, 256)
  g.fillStyle = '#232327'; g.fillRect(0, 0, 256, 256)
  for (let i = 0; i < 150; i++) { const v = 175 + rnd('dv' + i) * 55; g.fillStyle = `rgba(${v},${v + 3},${v + 8},${0.7 + rnd('da' + i) * 0.3})`; g.beginPath(); const x = rnd('dx' + i) * 256, y = rnd('dy' + i) * 256, r = 2.5 + rnd('dr' + i) * 7; g.ellipse(x, y, r, r * (0.6 + rnd('de' + i) * 0.6), rnd('dang' + i) * 3, 0, 7); g.fill() }
  return tex(c, [1.6, 1.6])
}
// fluted oak: warm vertical ribs with soft shading between them
function flutedOak() {
  const [c, g] = canvas(256, 256)
  for (let x = 0; x < 256; x += 8) { const gr = g.createLinearGradient(x, 0, x + 8, 0); gr.addColorStop(0, '#8a5d36'); gr.addColorStop(0.5, '#d6a46c'); gr.addColorStop(1, '#8a5d36'); g.fillStyle = gr; g.fillRect(x, 0, 8, 256) }
  g.globalAlpha = 0.18; for (let i = 0; i < 60; i++) { g.strokeStyle = rnd('fo' + i) > 0.5 ? '#5a3a20' : '#f0c890'; g.lineWidth = 1; g.beginPath(); const x = rnd('fx' + i) * 256; g.moveTo(x, 0); g.lineTo(x + (rnd('fd' + i) - 0.5) * 6, 256); g.stroke() } g.globalAlpha = 1
  return tex(c, [6, 1])
}
// a calm dark dashboard for the pod screens, tinted with the agent's colour
function screenTex(accent: string) {
  const [c, g] = canvas(512, 160)
  g.fillStyle = '#0a0d14'; g.fillRect(0, 0, 512, 160)
  g.fillStyle = accent; g.globalAlpha = 0.9; g.fillRect(18, 18, 90, 6); g.globalAlpha = 0.35
  for (let r = 0; r < 6; r++) g.fillRect(18, 40 + r * 18, 120 + rnd('sl' + accent + r) * 140, 5)
  g.globalAlpha = 0.85; for (let b = 0; b < 9; b++) { const h = 20 + rnd('sb' + accent + b) * 70; g.fillRect(320 + b * 18, 140 - h, 11, h) }
  g.globalAlpha = 0.5; g.strokeStyle = accent; g.lineWidth = 2; g.beginPath(); for (let k = 0; k < 10; k++) g.lineTo(300 + k * 20, 60 - rnd('sp' + accent + k) * 40); g.stroke()
  const t = tex(c); return t
}
// warm grey microcement with a soft trowelled cloud
function microcement() {
  const [c, g] = canvas(512, 512)
  g.fillStyle = '#c6b9a6'; g.fillRect(0, 0, 512, 512)
  for (let i = 0; i < 140; i++) { const x = rnd('mc' + i) * 512, y = rnd('md' + i) * 512, r = 30 + rnd('mr' + i) * 90, gr = g.createRadialGradient(x, y, 0, x, y, r); const d = rnd('mv' + i) > 0.5; gr.addColorStop(0, d ? 'rgba(140,124,104,0.06)' : 'rgba(236,226,210,0.1)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2) }
  for (let i = 0; i < 6000; i++) { g.fillStyle = rnd('ms' + i) > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)'; g.fillRect(rnd('mx' + i) * 512, rnd('my' + i) * 512, 1.5, 1.5) }
  return tex(c, [2, 2])
}
// wide warm oak boards
function oakBoards() {
  const [c, g] = canvas(512, 512)
  for (let b = 0; b < 4; b++) { g.fillStyle = ['#7d5c40', '#86644a', '#795a3f', '#82614a'][b]; g.fillRect(b * 128, 0, 128, 512); g.globalAlpha = 0.25; for (let i = 0; i < 26; i++) { g.strokeStyle = rnd(`ob${b}${i}`) > 0.5 ? '#5a3f2b' : '#a07a58'; g.lineWidth = 1 + rnd(`ow${b}${i}`) * 2; g.beginPath(); const x = b * 128 + rnd(`ox${b}${i}`) * 128; g.moveTo(x, 0); for (let y = 0; y <= 512; y += 32) g.lineTo(x + Math.sin(y / 60 + i) * 3, y); g.stroke() } g.globalAlpha = 1; g.fillStyle = 'rgba(30,20,12,0.6)'; g.fillRect(b * 128, 0, 2, 512) }
  return tex(c, [2, 1])
}
// rough cleft stone: light, chunky and shadowed, for the backlit panels
function roughStone(bump = false) {
  const [c, g] = canvas(256, 512)
  g.fillStyle = bump ? '#808080' : '#d9cfbf'; g.fillRect(0, 0, 256, 512)
  for (let i = 0; i < 220; i++) { const x = rnd('rs' + i) * 256, y = rnd('rt' + i) * 512, r = 8 + rnd('rr' + i) * 34, light = rnd('rl' + i) > 0.5; const gr = g.createRadialGradient(x - r * 0.3, y - r * 0.3, 0, x, y, r); gr.addColorStop(0, bump ? (light ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.3)') : (light ? 'rgba(255,250,242,0.5)' : 'rgba(170,158,140,0.22)')); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.beginPath(); g.ellipse(x, y, r, r * (0.6 + rnd('re' + i) * 0.8), rnd('ra' + i) * 3, 0, 7); g.fill() }
  const t = tex(c, [1, 1]); if (bump) t.colorSpace = THREE.NoColorSpace; return t
}
function chevronless() {
  const [c, g] = canvas(512, 512)
  g.fillStyle = '#6b4530'; g.fillRect(0, 0, 512, 512)
  for (let i = 0; i < 90; i++) { g.strokeStyle = `rgba(${rnd('wg' + i) > 0.5 ? '40,22,12' : '150,104,70'},${0.15 + rnd('wa' + i) * 0.25})`; g.lineWidth = 1 + rnd('ww' + i) * 3; g.beginPath(); const y = rnd('wy' + i) * 512; g.moveTo(0, y); for (let x = 0; x <= 512; x += 32) g.lineTo(x, y + Math.sin(x / 70 + i) * 4); g.stroke() }
  return tex(c, [1, 1])
}
export function isHolidays(d: Date) { const m = d.getMonth(), day = d.getDate(); return (m === 11) || (m === 0 && day <= 6) }
// black marble with white veining
function nero(rep: [number, number] = [2, 2]) {
  const [c, g] = canvas(1024, 1024)
  g.fillStyle = '#111113'; g.fillRect(0, 0, 1024, 1024)
  for (let i = 0; i < 18; i++) {
    g.strokeStyle = `rgba(235,232,226,${0.12 + rnd('nv' + i) * 0.45})`; g.lineWidth = 0.6 + rnd('nw' + i) * (i < 5 ? 3 : 1.2)
    g.beginPath(); let x = rnd('nx' + i) * 1024, y = -20; g.moveTo(x, y)
    for (let k = 0; k < 9; k++) { const nx = x + (rnd(`nd${i}${k}`) - 0.5) * 240, ny = y + 130; g.bezierCurveTo(x + 50, y + 40, nx - 50, ny - 40, nx, ny); x = nx; y = ny }
    g.stroke()
  }
  return tex(c, rep)
}
// polished white marble, bright, with soft grey veins
function whiteMarble(rep: [number, number] = [2, 2]) {
  const [c, g] = canvas(1024, 1024)
  g.fillStyle = '#f2efea'; g.fillRect(0, 0, 1024, 1024)
  for (let i = 0; i < 12; i++) {
    g.strokeStyle = i % 5 === 0 ? 'rgba(186,160,118,0.35)' : `rgba(120,118,114,${0.12 + rnd('wa' + i) * 0.22})`; g.lineWidth = (i < 3 ? 3 : 0.8) + rnd('ww' + i) * (i < 3 ? 4 : 1.4)
    g.beginPath(); let x = rnd('wx' + i) * 1024, y = -20; g.moveTo(x, y)
    for (let k = 0; k < 9; k++) { const nx = x + (rnd(`wd${i}${k}`) - 0.45) * 200, ny = y + 130; g.bezierCurveTo(x + 40, y + 50, nx - 40, ny - 50, nx, ny); x = nx; y = ny }
    g.stroke()
  }
  g.strokeStyle = 'rgba(60,58,54,0.22)'; g.lineWidth = 1.5; g.strokeRect(0, 0, 1024, 1024)
  return tex(c, rep)
}
// black and white marble laid on the diagonal
function checker(rep: [number, number]) {
  const [c, g] = canvas(1024, 1024)
  const n = 4, s = 1024 / n
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const dark = (i + j) % 2 === 0
    g.fillStyle = dark ? '#121214' : '#efebe5'; g.fillRect(i * s, j * s, s, s)
    g.save(); g.beginPath(); g.rect(i * s, j * s, s, s); g.clip()
    for (let v = 0; v < 4; v++) { g.strokeStyle = dark ? `rgba(230,226,220,${0.12 + rnd(`cv${i}${j}${v}`) * 0.3})` : `rgba(120,116,110,${0.12 + rnd(`cw${i}${j}${v}`) * 0.25})`; g.lineWidth = 0.6 + rnd(`cl${i}${j}${v}`) * 1.6; g.beginPath(); const x0 = i * s + rnd(`cx${i}${j}${v}`) * s; g.moveTo(x0, j * s); g.bezierCurveTo(x0 + 60, j * s + s * 0.3, x0 - 60, j * s + s * 0.7, x0 + 30, j * s + s); g.stroke() }
    g.restore()
    g.strokeStyle = 'rgba(80,76,70,0.5)'; g.lineWidth = 1.5; g.strokeRect(i * s, j * s, s, s)
  }
  const t = tex(c, rep); t.rotation = Math.PI / 4; t.center.set(0.5, 0.5); return t
}
function leafTex(color: string, kind: 'broad' | 'small' | 'paddle' | 'spear' | 'lance') {
  const [c, g] = canvas(128, 256)
  const col = new THREE.Color(color), dark = col.clone().multiplyScalar(0.55).getStyle(), light = col.clone().lerp(new THREE.Color('#ffffff'), 0.25).getStyle()
  const w = kind === 'broad' ? 58 : kind === 'small' ? 30 : kind === 'paddle' ? 40 : kind === 'lance' ? 16 : 22
  const gr = g.createLinearGradient(0, 0, 128, 0); gr.addColorStop(0, dark); gr.addColorStop(0.5, light); gr.addColorStop(1, dark)
  g.fillStyle = gr; g.beginPath(); g.moveTo(64, 250); g.bezierCurveTo(64 - w * 1.2, 200, 64 - w, 40, 64, 6); g.bezierCurveTo(64 + w, 40, 64 + w * 1.2, 200, 64, 250); g.fill()
  g.strokeStyle = 'rgba(230,240,210,0.45)'; g.lineWidth = 2; g.beginPath(); g.moveTo(64, 248); g.lineTo(64, 12); g.stroke()
  if (kind !== 'spear' && kind !== 'lance') { g.lineWidth = 1; for (let i = 0; i < 9; i++) { const y = 40 + i * 22; g.beginPath(); g.moveTo(64, y + 14); g.lineTo(64 - w * 0.8, y); g.moveTo(64, y + 14); g.lineTo(64 + w * 0.8, y); g.stroke() } }
  if (kind === 'spear') { g.strokeStyle = 'rgba(220,230,160,0.6)'; g.lineWidth = 3; g.beginPath(); g.moveTo(64 - w + 3, 250); g.bezierCurveTo(64 - w, 120, 64 - 6, 30, 64, 6); g.moveTo(64 + w - 3, 250); g.bezierCurveTo(64 + w, 120, 64 + 6, 30, 64, 6); g.stroke() }
  return tex(c)
}
// snake plant leaf: deep green with pale wavy cross bands and a golden edge (Laurentii)
function snakeTex() {
  const [c, g] = canvas(64, 256)
  const leaf = () => { g.beginPath(); g.moveTo(26, 256); g.bezierCurveTo(8, 190, 6, 90, 32, 2); g.bezierCurveTo(58, 90, 56, 190, 38, 256); g.closePath() }
  g.fillStyle = '#c9b24a'; leaf(); g.fill()
  g.save(); g.translate(32, 128); g.scale(0.78, 1); g.translate(-32, -128); leaf(); g.clip()
  g.fillStyle = '#23432c'; g.fillRect(0, 0, 64, 256)
  for (let y = 4; y < 256; y += 9 + (y % 5)) { g.strokeStyle = `rgba(150,180,140,${0.25 + rnd('sb' + y) * 0.25})`; g.lineWidth = 2 + rnd('sw' + y) * 2; g.beginPath(); g.moveTo(0, y); for (let x = 0; x <= 64; x += 8) g.lineTo(x, y + Math.sin(x * 0.2 + y) * 1.6); g.stroke() }
  g.restore()
  return tex(c)
}
// bamboo cane: green gold with a node ring once per repeat
function caneTex() {
  const [c, g] = canvas(32, 128)
  const gr = g.createLinearGradient(0, 0, 32, 0); gr.addColorStop(0, '#6c7c34'); gr.addColorStop(0.5, '#a3ad5a'); gr.addColorStop(1, '#6c7c34')
  g.fillStyle = gr; g.fillRect(0, 0, 32, 128)
  g.fillStyle = 'rgba(40,46,20,0.8)'; g.fillRect(0, 120, 32, 3); g.fillStyle = 'rgba(225,220,160,0.55)'; g.fillRect(0, 116, 32, 4)
  return tex(c, [1, 9])
}
function waterTex() {
  const [c, g] = canvas(256, 512)
  g.clearRect(0, 0, 256, 512)
  for (let i = 0; i < 160; i++) {
    const x = rnd('wsx' + i) * 256, y = rnd('wsy' + i) * 512, h = 40 + rnd('wsh' + i) * 200
    const l = g.createLinearGradient(0, y, 0, y + h); l.addColorStop(0, 'rgba(220,240,255,0)'); l.addColorStop(0.5, `rgba(225,242,255,${0.25 + rnd('wsa' + i) * 0.5})`); l.addColorStop(1, 'rgba(220,240,255,0)')
    g.fillStyle = l; g.fillRect(x, y, 1 + rnd('wsw' + i) * 2.5, h)
  }
  const t = tex(c, [3, 1.5]); return t
}
function fireTex() {
  const [c, g] = canvas(512, 128)
  for (let i = 0; i < 26; i++) {
    const x = i * 20 + rnd('fx' + i) * 10, h = 60 + rnd('fh' + i) * 60, w = 16 + rnd('fw' + i) * 16
    const l = g.createLinearGradient(0, 128, 0, 128 - h); l.addColorStop(0, 'rgba(255,170,60,0.95)'); l.addColorStop(0.4, 'rgba(255,120,30,0.7)'); l.addColorStop(1, 'rgba(255,80,10,0)')
    g.fillStyle = l; g.beginPath(); g.moveTo(x - w, 128); g.bezierCurveTo(x - w, 128 - h * 0.5, x, 128 - h * 0.7, x + 2, 128 - h); g.bezierCurveTo(x + 4, 128 - h * 0.6, x + w, 128 - h * 0.4, x + w, 128); g.fill()
  }
  const t = tex(c, [1, 1]); t.wrapS = THREE.RepeatWrapping; return t
}
function needleTex() {
  const [c, g] = canvas(256, 256)
  g.fillStyle = '#0f2a1b'; g.fillRect(0, 0, 256, 256)
  for (let i = 0; i < 900; i++) { g.strokeStyle = rnd('nd' + i) > 0.5 ? '#1f4a30' : '#2d6343'; g.lineWidth = 1.2; const x = rnd('nx' + i) * 256, y = rnd('ny' + i) * 256, a = rnd('na' + i) * Math.PI; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * 9, y + Math.sin(a) * 9); g.stroke() }
  return tex(c, [3, 2])
}

// ---------- the engine ----------
type Fig = { skin: string; hair: string; hairStyle: string; outfit: string; inner: string; trouser: string; shoe: string; collar: string; glasses?: boolean; beard?: boolean; headset?: boolean; earrings?: boolean; toque?: boolean; apron?: boolean }
type Parts = { root: THREE.Group; inner: THREE.Group; legL: THREE.Group; legR: THREE.Group; kneeL: THREE.Group; kneeR: THREE.Group; armL: THREE.Group; armR: THREE.Group; elbowL: THREE.Group; elbowR: THREE.Group; head: THREE.Group }
type Body = Parts & {
  id: AgentKey; ring: THREE.Mesh
  spot: Spot; pos: Pt; path: Pt[] | null; seg: number; face: number; phase: number
}
type Tag = { obj: CSS2DObject; el: HTMLDivElement; key: string; lift?: number }

export class OfficeEngine {
  private host: HTMLElement
  private o: Opts
  private renderer: THREE.WebGLRenderer
  private css: CSS2DRenderer
  private scene = new THREE.Scene()
  private camera: THREE.PerspectiveCamera
  private controls: OrbitControls
  private composer: EffectComposer | null = null
  private bloom: UnrealBloomPass | null = null
  private raf = 0
  private last = 0
  private clock = 0
  private state: EngineState = { team: [], t: new Date(), speed: 1, live: null, status: '', talking: [], snowing: false, paused: false }
  private bodies = new Map<AgentKey, Body>()
  private plans = new Map<AgentKey, { act: Act; spot: Spot }>()
  private planKey = ''
  private skyKey = -1
  private tags = new Map<string, Tag>()
  private bubble: Tag | null = null
  private disposables: { dispose: () => void }[] = []
  private anim: { rings: THREE.Object3D[]; dots: THREE.Mesh[]; leds: THREE.MeshBasicMaterial[]; twinkle: THREE.MeshBasicMaterial[]; water?: THREE.Texture[]; fire?: { tex: THREE.Texture; mats: THREE.MeshBasicMaterial[]; light?: THREE.PointLight; pool: THREE.MeshBasicMaterial }; chef?: { root: THREE.Group; armL: THREE.Object3D; armR: THREE.Object3D }; lunch?: THREE.Group; ball?: THREE.Mesh; aurora?: THREE.Mesh; stars?: THREE.Points; snow?: THREE.Points; halo?: THREE.Sprite; coreLight?: THREE.PointLight; core?: THREE.Group }
  private mats: Record<string, THREE.Material> = {}
  private dyn: { sun: THREE.DirectionalLight; hemi: THREE.HemisphereLight; lamps: THREE.MeshBasicMaterial[]; pools: { mat: THREE.MeshBasicMaterial; id?: AgentKey; k?: number }[]; glow: THREE.MeshBasicMaterial[]; sky?: THREE.MeshBasicMaterial; fill?: THREE.PointLight; screen?: THREE.MeshBasicMaterial }
  private hits: THREE.Object3D[] = []
  private doors: { pivot: THREE.Group; x: number; open: number }[] = []
  private frameTimes: number[] = []
  private quality = 0
  private interacting = 0
  private down: { x: number; y: number } | null = null

  constructor(host: HTMLElement, o: Opts) {
    this.host = host; this.o = o
    const touch = o.touch
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', alpha: false })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, touch ? 1.25 : 1.75))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.NeutralToneMapping
    this.renderer.toneMappingExposure = 0.95
    this.renderer.shadowMap.enabled = !touch
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    host.appendChild(this.renderer.domElement)
    this.renderer.domElement.className = 'o3-canvas'
    this.css = new CSS2DRenderer(); this.css.domElement.className = 'o3-labels'; host.appendChild(this.css.domElement)

    this.camera = new THREE.PerspectiveCamera(30, 1, 1.5, 260) // a near plane this far out keeps thin floor inlays from fighting for depth
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.06; this.controls.enablePan = false
    this.controls.rotateSpeed = 0.5; this.controls.zoomSpeed = 0.6
    this.controls.target.set(0, 1.0, 0.9)
    this.controls.addEventListener('start', () => { this.interacting = performance.now() })

    const pmrem = new THREE.PMREMGenerator(this.renderer)
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    this.scene.environment = env; this.disposables.push(env, pmrem)

    this.dyn = { sun: new THREE.DirectionalLight(), hemi: new THREE.HemisphereLight(), lamps: [], pools: [], glow: [] }
    this.anim = { rings: [], dots: [], leds: [], twinkle: [] }
    if ((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV) (window as unknown as { __office: unknown }).__office = this
    this.build()
    if (!touch) {
      // multisampled, or thin bright lines sparkle through the bloom every time the camera moves
      this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }))
      this.composer.addPass(new RenderPass(this.scene, this.camera))
      this.bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.22, 0.4, 1.7)
      this.composer.addPass(this.bloom)
      this.composer.addPass(new OutputPass())
    }
    this.calm()
    this.resize()
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(host)
    this.renderer.domElement.addEventListener('pointerdown', this.onDown)
    this.renderer.domElement.addEventListener('pointerup', this.onUp)
    this.renderer.domElement.addEventListener('dblclick', () => this.resetView())
    document.addEventListener('visibilitychange', this.onVis)
    this.raf = requestAnimationFrame(this.loop)
  }
  private ro: ResizeObserver

  // ---------- public ----------
  set(s: Partial<EngineState>) {
    const teamChanged = s.team && s.team.map(m => m.id).join() !== this.state.team.map(m => m.id).join()
    this.state = { ...this.state, ...s }
    const key = `${this.state.t.getHours()}:${this.state.t.getMinutes()}|${this.state.team.map(m => m.id + (m.job?.state || '')).join()}`
    if (key !== this.planKey || teamChanged) { this.planKey = key; this.replan() }
    const hour = this.state.t.getHours() + this.state.t.getMinutes() / 60
    if (Math.abs(hour - this.skyKey) > 0.08) { this.skyKey = hour; this.lighting(hour) }
    this.updateTags()
    this.drawScreen()
    if (this.anim.snow) this.anim.snow.visible = this.state.snowing
  }
  dispose() {
    cancelAnimationFrame(this.raf)
    this.ro.disconnect()
    document.removeEventListener('visibilitychange', this.onVis)
    this.renderer.domElement.removeEventListener('pointerdown', this.onDown)
    this.renderer.domElement.removeEventListener('pointerup', this.onUp)
    this.controls.dispose()
    this.scene.traverse(o => { const m = o as THREE.Mesh; if (m.geometry) m.geometry.dispose(); const mat = (m as any).material; if (mat) (Array.isArray(mat) ? mat : [mat]).forEach((x: THREE.Material) => { Object.values(x).forEach(v => { if (v instanceof THREE.Texture) v.dispose() }); x.dispose() }) })
    this.disposables.forEach(d => d.dispose())
    this.composer?.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove(); this.css.domElement.remove()
  }

  // ---------- sizing and input ----------
  private size = ''
  private resize = () => {
    const w = Math.max(1, this.host.clientWidth), h = Math.max(1, this.host.clientHeight), size = `${w}x${h}@${this.renderer.getPixelRatio()}`
    if (size === this.size) return // resizing wipes the canvas, so never do it for nothing
    const first = !this.size; this.size = size
    this.renderer.setSize(w, h); this.css.setSize(w, h); this.composer?.setSize(w, h); this.bloom?.setSize(w / 2, h / 2)
    this.camera.aspect = w / h
    // frame the room so it fills the stage: straight on from the open side on wide screens,
    // from the far end on tall phone screens (the long row of offices runs up the screen)
    const tall = this.camera.aspect < 1
    const { dist, pos, target } = this.fit(tall)
    const t = this.controls.target; t.copy(target)
    this.camera.position.copy(pos)
    this.camDist = dist; if (this.scene.fog instanceof THREE.Fog) { this.scene.fog.near = dist + 12; this.scene.fog.far = dist + 120 }
    this.controls.minDistance = dist * 0.45; this.controls.maxDistance = dist * 1.25
    this.controls.minPolarAngle = THREE.MathUtils.degToRad(30); this.controls.maxPolarAngle = THREE.MathUtils.degToRad(66)
    const az = Math.atan2(this.camera.position.x - t.x, this.camera.position.z - t.z)
    this.controls.minAzimuthAngle = az - 0.6; this.controls.maxAzimuthAngle = az + 0.6
    this.camera.updateProjectionMatrix(); this.controls.update()
    if (!first) this.draw() // repaint in the same frame: a resized canvas is blank until it's drawn again
  }
  private draw() { if (this.composer) this.composer.render(); else this.renderer.render(this.scene, this.camera) }
  // the room fills the stage: for each camera height try the tightest framing that still shows every
  // corner of the floor and walls, and keep the angle that fills the most of the screen
  private fit(tall: boolean) {
    const tf = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)), ta = tf * this.camera.aspect
    const pts: THREE.Vector3[] = []; for (const x of [0, W]) for (const y of [0, D]) for (const z of [0, WALL]) pts.push(V(x, y, z))
    const centre = V(W / 2, D / 2, WALL * 0.3), theta = THREE.MathUtils.degToRad(tall ? 22 : 90)
    let best = { score: -1, dist: 30, pos: new THREE.Vector3(), target: centre.clone() }
    const [p0, p1] = tall ? [32, 46] : [30, 42] // high enough to see into the office pods
    for (let deg = p0; deg <= p1; deg += 1) {
      const phi = THREE.MathUtils.degToRad(deg)
      const back = new THREE.Vector3(Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta)), fwd = back.clone().negate()
      const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize(), up = new THREE.Vector3().crossVectors(right, fwd)
      let cam = centre.clone()
      const box = (c: THREE.Vector3) => { let x0 = 9, x1 = -9, y0 = 9, y1 = -9, behind = false; for (const p of pts) { const d = p.clone().sub(c), z = d.dot(fwd); if (z < 0.5) behind = true; const sx = d.dot(right) / (z * ta), sy = d.dot(up) / (z * tf); x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy) } return { x0, x1, y0, y1, behind } }
      let side = new THREE.Vector3()
      for (let it = 0; it < 4; it++) {
        // pull in or out until the widest side just touches the frame, then centre the room
        let lo = 4, hi = 90
        for (let k = 0; k < 28; k++) { const m = (lo + hi) / 2, b = box(centre.clone().addScaledVector(back, m).add(side)); if (b.behind || Math.max((b.x1 - b.x0) / 2, (b.y1 - b.y0) / 2) > 0.985) lo = m; else hi = m }
        cam = centre.clone().addScaledVector(back, hi).add(side)
        const b = box(cam), z = centre.clone().sub(cam).dot(fwd)
        side.addScaledVector(right, ((b.x0 + b.x1) / 2) * z * ta).addScaledVector(up, ((b.y0 + b.y1) / 2) * z * tf)
      }
      cam = centre.clone().addScaledVector(back, centre.clone().sub(cam).dot(fwd)).add(side)
      const b = box(cam), score = ((b.x1 - b.x0) / 2) * ((b.y1 - b.y0) / 2) - Math.abs(deg - (tall ? 40 : 37)) * 0.004
      if (score > best.score) { const z = centre.clone().sub(cam).dot(fwd); best = { score, dist: z, pos: cam.clone(), target: cam.clone().addScaledVector(fwd, z) } }
    }
    return best
  }
  private home: { pos: THREE.Vector3; target: THREE.Vector3; fromPos: THREE.Vector3; fromTarget: THREE.Vector3 } | null = null
  private homeT = 1
  /** Glide back to the front view that shows the whole office. */
  resetView() {
    const f = this.fit(this.camera.aspect < 1)
    this.home = { pos: f.pos, target: f.target, fromPos: this.camera.position.clone(), fromTarget: this.controls.target.clone() }; this.homeT = 0
  }
  // calm every surface: no mirror finishes, soft reflections only
  private calm() {
    const seen = new Set<THREE.Material>()
    this.scene.traverse(o => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined; if (!m) return
      for (const x of Array.isArray(m) ? m : [m]) {
        if (seen.has(x)) continue; seen.add(x)
        if (x instanceof THREE.MeshPhysicalMaterial && x.transparent) { x.envMapIntensity = 0.28; x.roughness = Math.max(x.roughness, 0.12); continue }
        if (x instanceof THREE.MeshStandardMaterial) { x.roughness = Math.max(x.roughness, x.metalness > 0.5 ? 0.38 : 0.34); x.envMapIntensity = Math.min(x.envMapIntensity ?? 1, 0.55) }
      }
    })
  }
  private onVis = () => { this.last = performance.now() }
  private onDown = (e: PointerEvent) => { this.down = { x: e.clientX, y: e.clientY } }
  private onUp = (e: PointerEvent) => {
    if (!this.down || Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 6) { this.down = null; return }
    this.down = null
    const r = this.renderer.domElement.getBoundingClientRect()
    const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera)
    const hit = ray.intersectObjects(this.hits, true)[0]
    let o: THREE.Object3D | null = hit?.object || null
    while (o && !o.userData.hit) o = o.parent
    if (!o) return
    if (o.userData.hit === 'core') this.o.onCore(); else this.o.onOpen(o.userData.hit as AgentKey)
  }

  // ---------- building ----------
  private mat(key: string, make: () => THREE.Material) { return this.mats[key] || (this.mats[key] = make()) }
  private std(color: string, rough = 0.6, metal = 0, extra: THREE.MeshStandardMaterialParameters = {}) { return this.mat(`s${color}${rough}${metal}${JSON.stringify(Object.keys(extra))}`, () => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra })) as THREE.MeshStandardMaterial }
  private glow(color: string, k = 2, opacity = 1) {
    return this.mat(`g${color}${k}${opacity}`, () => { const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), toneMapped: false, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 }); this.dyn.glow.push(m); return m }) as THREE.MeshBasicMaterial
  }
  private box(g: THREE.Object3D, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, m: THREE.Material, r = 0) {
    const geo = r > 0 ? new RoundedBoxGeometry(x1 - x0, z1 - z0, y1 - y0, 2, Math.min(r, (z1 - z0) / 2, (x1 - x0) / 2, (y1 - y0) / 2)) : new THREE.BoxGeometry(x1 - x0, z1 - z0, y1 - y0)
    const mesh = new THREE.Mesh(geo, m); mesh.position.copy(V((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)); g.add(mesh); return mesh
  }
  private cyl(g: THREE.Object3D, x: number, y: number, z0: number, z1: number, r: number, m: THREE.Material, rTop = r, seg = 28) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop, r, z1 - z0, seg), m); mesh.position.copy(V(x, y, (z0 + z1) / 2)); g.add(mesh); return mesh
  }
  private plane(g: THREE.Object3D, x0: number, y0: number, x1: number, y1: number, z: number, m: THREE.Material) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), m); mesh.rotation.x = -Math.PI / 2; mesh.position.copy(V((x0 + x1) / 2, (y0 + y1) / 2, z)); g.add(mesh); return mesh
  }
  private leafMats: Record<string, THREE.MeshStandardMaterial> = {}
  private leafMat(color: string, kind: 'broad' | 'small' | 'paddle' | 'spear' | 'lance') {
    const k = color + kind
    return this.leafMats[k] || (this.leafMats[k] = new THREE.MeshStandardMaterial({ map: leafTex(color, kind), alphaTest: 0.45, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.5, metalness: 0 }))
  }
  // Omar's plants: tall Laurentii snake plants and clumps of real bamboo, in matte pots with a bronze rim
  private snakeMat?: THREE.MeshStandardMaterial
  private caneMat?: THREE.MeshStandardMaterial
  private plant(g: THREE.Object3D, x: number, y: number, big = false, kind?: 'snake' | 'bamboo') {
    const k = big ? 1.25 : 1, pick = kind || (big ? 'bamboo' : 'snake')
    const white = rnd(`pp${x}${y}`) > 0.5, potMat = white ? this.std('#ece7df', 0.55) : this.std('#111113', 0.4, 0.1)
    const potR = pick === 'bamboo' ? 0.3 * k : 0.2 * k, potH = pick === 'bamboo' ? 0.5 * k : 0.46 * k
    this.cyl(g, x, y, 0, potH, potR * 0.8, potMat, potR, 40)
    const rim = new THREE.Mesh(new THREE.TorusGeometry(potR, 0.012, 8, 48), this.std('#caa56a', 0.3, 1)); rim.rotation.x = Math.PI / 2; rim.position.copy(V(x, y, potH)); g.add(rim)
    const soil = new THREE.Mesh(new THREE.CircleGeometry(potR - 0.01, 28), this.std('#2a2420', 1)); soil.rotation.x = -Math.PI / 2; soil.position.copy(V(x, y, potH - 0.02)); g.add(soil)
    this.contact(g, x, y, potR * 3, potR * 3, 0.4)
    const base = V(x, y, potH - 0.02), q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ'), sc = new THREE.Vector3(), m = new THREE.Matrix4(), p = new THREE.Vector3()
    const shadow = !this.o.touch
    if (pick === 'snake') {
      // each leaf is a bent, twisted strap so it reads as a real leaf from any angle
      const geo = new THREE.PlaneGeometry(1, 1, 2, 8); geo.translate(0, 0.5, 0)
      const pos = geo.attributes.position as THREE.BufferAttribute
      for (let i = 0; i < pos.count; i++) { const vx = pos.getX(i), vy = pos.getY(i), tw = vy * 0.55; const z = -Math.abs(vx) * 0.25 + vy * vy * 0.06; pos.setXYZ(i, vx * Math.cos(tw) - z * Math.sin(tw), vy, vx * Math.sin(tw) + z * Math.cos(tw)) }
      geo.computeVertexNormals()
      this.snakeMat ||= new THREE.MeshStandardMaterial({ map: snakeTex(), alphaTest: 0.5, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.55, metalness: 0 })
      const n = big ? 18 : 15, inst = new THREE.InstancedMesh(geo, this.snakeMat, n)
      for (let i = 0; i < n; i++) {
        const a = i * 2.399 + rnd(`sa${x}${y}`) * 6, ring = i < 5 ? 0 : i < 11 ? 1 : 2, r = (0.02 + ring * 0.05) * k
        const h = (1.05 - ring * 0.2 + rnd(`sh${i}${x}`) * 0.2) * k, w = (0.1 + rnd(`sw${i}${y}`) * 0.03) * k
        p.set(Math.sin(a) * r, 0, Math.cos(a) * r).add(base); e.set(0.04 + ring * 0.11 + rnd(`st${i}`) * 0.06, a, 0); q.setFromEuler(e); sc.set(w, h, w)
        inst.setMatrixAt(i, m.compose(p, q, sc))
      }
      inst.castShadow = shadow; g.add(inst)
    } else {
      // a clump of canes with sprays of slim leaves on their upper half
      this.caneMat ||= new THREE.MeshStandardMaterial({ map: caneTex(), roughness: 0.45, metalness: 0 })
      const cg = new THREE.CylinderGeometry(1, 1.15, 1, 10); cg.translate(0, 0.5, 0)
      const nc = 9, canes = new THREE.InstancedMesh(cg, this.caneMat, nc)
      const lg = new THREE.PlaneGeometry(1, 1, 1, 3); lg.translate(0, 0.5, 0)
      const lpos = lg.attributes.position as THREE.BufferAttribute; for (let i = 0; i < lpos.count; i++) lpos.setZ(i, lpos.getY(i) * lpos.getY(i) * 0.25)
      lg.computeVertexNormals()
      const leafM = this.leafMat('#2f5f26', 'lance'), spots: THREE.Matrix4[] = []
      const ceil = WALL - 0.35
      for (let c = 0; c < nc; c++) {
        const a = c * 2.399 + rnd(`ca${x}`) * 6, r = (0.03 + (c % 3) * 0.06) * k, h = Math.min(ceil - potH, (2.0 + rnd(`ch${c}${x}${y}`) * 0.7) * (big ? 1 : 0.8)), rad = 0.016 + rnd(`cr${c}`) * 0.008, lean = 0.02 + r * 0.25
        const b0 = new THREE.Vector3(Math.sin(a) * r, 0, Math.cos(a) * r).add(base)
        e.set(lean, a, 0); q.setFromEuler(e); sc.set(rad, h, rad); canes.setMatrixAt(c, m.compose(b0, q, sc))
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q)
        for (let s0 = 0.38; s0 < 1.0; s0 += 0.075) {
          const node = b0.clone().addScaledVector(up, h * s0), br = rnd(`nb${c}${s0}`) * Math.PI * 2
          for (let l = 0; l < 5; l++) {
            const yaw = br + (l - 2) * 0.4, len = (0.24 + rnd(`ll${c}${s0}${l}`) * 0.09) * (s0 > 0.9 ? 0.8 : 1)
            const lp = node.clone().add(new THREE.Vector3(Math.sin(br) * 0.05, -0.01 * l, Math.cos(br) * 0.05))
            const le = new THREE.Euler(1.6 + rnd(`lt${c}${s0}${l}`) * 0.55, yaw, (l - 2) * 0.2, 'YXZ'), lq = new THREE.Quaternion().setFromEuler(le)
            spots.push(new THREE.Matrix4().compose(lp, lq, new THREE.Vector3(0.17, len, 0.17)))
          }
        }
        // a tuft at the very top
        const top = b0.clone().addScaledVector(up, h)
        for (let l = 0; l < 5; l++) { const le = new THREE.Euler(0.5 + l * 0.22, a + l * 1.3, 0, 'YXZ'); spots.push(new THREE.Matrix4().compose(top, new THREE.Quaternion().setFromEuler(le), new THREE.Vector3(0.15, 0.24, 0.15))) }
      }
      canes.castShadow = shadow; g.add(canes)
      const leaves = new THREE.InstancedMesh(lg, leafM, spots.length); spots.forEach((mm, i) => leaves.setMatrixAt(i, mm)); leaves.castShadow = shadow; g.add(leaves)
    }
  }
  // warm LED underglow: a soft halo on the floor around the footprint of a piece, like a cove light under it
  private haloTex?: THREE.Texture
  private underglow(g: THREE.Object3D, x0: number, y0: number, x1: number, y1: number, k = 0.55, color = '#ffc98a') {
    if (!this.haloTex) {
      const [c, cx] = canvas(256, 256); cx.clearRect(0, 0, 256, 256)
      cx.shadowColor = 'rgba(255,255,255,1)'; cx.shadowBlur = 38; cx.strokeStyle = 'rgba(255,255,255,0.9)'; cx.lineWidth = 10
      cx.beginPath(); cx.roundRect(52, 52, 152, 152, 18); cx.stroke(); cx.shadowBlur = 0; cx.globalCompositeOperation = 'destination-out'; cx.fillStyle = 'rgba(0,0,0,0.85)'; cx.beginPath(); cx.roundRect(60, 60, 136, 136, 14); cx.fill()
      this.haloTex = tex(c)
    }
    const pad = 0.42, m = new THREE.MeshBasicMaterial({ map: this.haloTex, color: new THREE.Color(color).multiplyScalar(1.4), transparent: true, opacity: k, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })
    const w = x1 - x0, d = y1 - y0
    const geo = new THREE.PlaneGeometry(w + pad * 2, d + pad * 2)
    const p = new THREE.Mesh(geo, m); p.rotation.x = -Math.PI / 2; p.position.copy(V((x0 + x1) / 2, (y0 + y1) / 2, 0.018)); p.renderOrder = 3; g.add(p)
    // squash the texture's frame to the real footprint so the glow hugs the edge
    const sx = (w + pad * 2) / w, sy = (d + pad * 2) / d; m.map = this.haloTex.clone(); m.map.repeat.set(sx * 152 / 256, sy * 152 / 256); m.map.offset.set(0.5 - sx * 152 / 512, 0.5 - sy * 152 / 512); m.map.needsUpdate = true
    return p
  }
  // a soft contact shadow on the floor, so furniture and people sit on it instead of floating
  private shadeTex?: THREE.Texture
  private contact(g: THREE.Object3D, x: number, y: number, w: number, d: number, k = 0.55, rot = 0) {
    if (!this.shadeTex) { const [c, cx] = canvas(128, 128); const gr = cx.createRadialGradient(64, 64, 6, 64, 64, 64); gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(0.55, 'rgba(0,0,0,0.55)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); cx.fillStyle = gr; cx.fillRect(0, 0, 128, 128); this.shadeTex = tex(c) }
    const m = new THREE.MeshBasicMaterial({ map: this.shadeTex, transparent: true, opacity: k, depthWrite: false, toneMapped: false, color: '#000000' })
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, d), m); p.rotation.x = -Math.PI / 2; p.rotation.z = rot; p.position.copy(V(x, y, 0.016)); p.renderOrder = 1; g.add(p); return p
  }
  // dining chair: an upholstered tub seat with a curved back on tapered walnut legs
  private chair(g: THREE.Object3D, x: number, y: number, rot: number, m: THREE.Material) {
    const c = new THREE.Group(), wood = this.mat('chairWood', () => new THREE.MeshStandardMaterial({ map: chevronless(), color: '#6b4630', roughness: 0.5 }))
    const seat = new THREE.Mesh(new RoundedBoxGeometry(0.48, 0.09, 0.46, 3, 0.04), m); seat.position.set(0, 0.46, 0.02); c.add(seat)
    const back = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.23, 0.34, 28, 1, true, Math.PI * 0.62, Math.PI * 0.76), m)
    back.material = m; (back.geometry as THREE.CylinderGeometry).computeVertexNormals(); back.position.set(0, 0.66, 0.04); back.rotation.y = Math.PI; c.add(back)
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.025, 8, 28, Math.PI * 0.76), m); rim.rotation.x = Math.PI / 2; rim.rotation.z = Math.PI * 1.12; rim.position.set(0, 0.83, 0.04); c.add(rim)
    ;[[-0.19, 0.18], [0.19, 0.18], [-0.19, -0.16], [0.19, -0.16]].forEach(([lx, lz]) => { const l = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.013, 0.42, 10), wood); l.position.set(lx, 0.21, lz); l.rotation.z = -lx * 0.25; l.rotation.x = lz * 0.25; c.add(l) })
    c.position.copy(V(x, y, 0)); c.rotation.y = rot; g.add(c)
    this.contact(g, x, y, 0.62, 0.62, 0.32)
  }
  // executive chair: tall channel-stitched leather back, padded arms, polished five-star base on casters
  private execChair(g: THREE.Object3D, x: number, y: number, rot: number, tone: 'black' | 'cognac' = 'black') {
    const c = new THREE.Group(), leather = this.std(tone === 'cognac' ? '#7a4426' : '#141416', 0.5), seam = this.std(tone === 'cognac' ? '#5a301a' : '#08080a', 0.6), alu = this.std('#c3c7ce', 0.32, 1), black = this.std('#0b0b0c', 0.5)
    const add = (geo: THREE.BufferGeometry, m: THREE.Material, px: number, py: number, pz: number) => { const mesh = new THREE.Mesh(geo, m); mesh.position.set(px, py, pz); c.add(mesh); return mesh }
    add(new RoundedBoxGeometry(0.54, 0.11, 0.52, 3, 0.05), leather, 0, 0.48, 0.01)
    add(new RoundedBoxGeometry(0.46, 0.05, 0.42, 2, 0.02), black, 0, 0.41, 0)
    const back = new THREE.Group(); back.position.set(0, 0.55, -0.24); back.rotation.x = -0.12; c.add(back)
    const bk = new THREE.Mesh(new RoundedBoxGeometry(0.52, 0.86, 0.11, 3, 0.05), leather); bk.position.set(0, 0.43, 0); back.add(bk)
    for (let k = 1; k < 6; k++) { const ln = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.008, 0.004), seam); ln.position.set(0, 0.06 + k * 0.14, 0.057); back.add(ln) }
    const shell = new THREE.Mesh(new RoundedBoxGeometry(0.5, 0.84, 0.03, 2, 0.012), alu); shell.position.set(0, 0.43, -0.065); back.add(shell)
    ;[-0.29, 0.29].forEach(dx => { add(new RoundedBoxGeometry(0.06, 0.05, 0.34, 2, 0.02), leather, dx, 0.7, 0.02); add(new THREE.BoxGeometry(0.025, 0.2, 0.025), alu, dx, 0.58, -0.08) })
    add(new THREE.CylinderGeometry(0.028, 0.034, 0.3, 14), alu, 0, 0.24, 0)
    for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2, leg = add(new THREE.BoxGeometry(0.035, 0.028, 0.32), alu, Math.sin(a) * 0.15, 0.07, Math.cos(a) * 0.15); leg.rotation.y = a; add(new THREE.SphereGeometry(0.028, 10, 8), black, Math.sin(a) * 0.3, 0.03, Math.cos(a) * 0.3) }
    c.position.copy(V(x, y, 0)); c.rotation.y = rot; g.add(c)
    this.contact(g, x, y, 0.8, 0.8, 0.42)
  }
  private label(text: string, sub: string, w = 512, h = 128) {
    const t = textTex([{ t: text, font: '700 54px Inter, system-ui, sans-serif', color: '#f4efe6', y: 64, spacing: 1 }, { t: sub.toUpperCase(), font: '600 28px Inter, system-ui, sans-serif', color: '#c9a66b', y: 108, spacing: 5 }], w, h)
    return new THREE.MeshBasicMaterial({ map: t, transparent: true, toneMapped: false, depthWrite: false })
  }

  private logo?: THREE.Texture
  private logoTex() {
    if (!this.logo) { this.logo = new THREE.TextureLoader().load('/icons/gth-white-512.png', t => { t.colorSpace = THREE.SRGBColorSpace }); this.disposables.push(this.logo) }
    return this.logo
  }
  // a brass GTH inlay lying on a surface at height z, facing up
  private inlay(g: THREE.Object3D, x: number, y: number, z: number, size: number, rotate = 0, color = '#e2bf7f') {
    const white = color !== '#e2bf7f'
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), this.mat('inlay' + color, () => new THREE.MeshStandardMaterial({ map: this.logoTex(), color, metalness: white ? 0 : 1, roughness: white ? 0.4 : 0.25, transparent: true, alphaTest: 0.35, depthWrite: false })))
    m.rotation.x = -Math.PI / 2; m.rotation.z = rotate; m.position.copy(V(x, y, z + 0.002)); g.add(m); return m
  }
  // fluted walnut: vertical slats on a dark backing, along a wall plane
  private slats(g: THREE.Object3D, axis: 'x' | 'y', at: number, from: number, to: number, z0: number, z1: number, side: 1 | -1) {
    const walnut = this.std('#5b3a24', 0.5), back = this.std('#111113', 0.9)
    const len = to - from, n = Math.floor(len / 0.075), h = z1 - z0
    const panel = axis === 'x' ? this.box(g, at - 0.03, from, z0, at + 0.03, to, z1, back) : this.box(g, from, at - 0.03, z0, to, at + 0.03, z1, back); void panel
    const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(axis === 'x' ? 0.03 : 0.045, h, axis === 'x' ? 0.045 : 0.03), walnut, n)
    for (let i = 0; i < n; i++) { const u = from + 0.04 + i * 0.075; inst.setMatrixAt(i, new THREE.Matrix4().setPosition(axis === 'x' ? V(at + side * 0.045, u, z0 + h / 2) : V(u, at + side * 0.045, z0 + h / 2))) }
    inst.castShadow = !this.o.touch; inst.receiveShadow = !this.o.touch; g.add(inst)
  }
  // a framed painting on a wall that faces +x (side 1) or -x (side -1)
  private art(g: THREE.Object3D, x: number, y: number, z: number, side: 1 | -1, accent: string, seed: string) {
    const fr = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.9, 1.14), this.std('#121214', 0.4, 0.4)); fr.position.copy(V(x + side * 0.02, y, z)); g.add(fr)
    const cv = new THREE.Mesh(new THREE.PlaneGeometry(1.04, 0.8), new THREE.MeshStandardMaterial({ map: artTex(accent, seed), roughness: 0.85 })); cv.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2; cv.position.copy(V(x + side * 0.045, y, z)); g.add(cv)
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.03, 0.5), this.std('#caa56a', 0.25, 1)); lamp.position.copy(V(x + side * 0.12, y, z + 0.5)); g.add(lamp)
  }
  // a low, deep sofa: recessed plinth, split seat and back cushions, rounded arms, two throw pillows
  private sofa(g: THREE.Object3D, cx: number, cy: number, len: number, rot: number, fabric: THREE.Material, pillows: string[] = []) {
    const c = new THREE.Group(), n = Math.max(2, Math.round(len / 0.85)), arm = 0.17, inner = len - arm * 2, w = inner / n
    const plinth = new THREE.Mesh(new RoundedBoxGeometry(len - 0.1, 0.09, 0.8, 2, 0.02), this.std('#0d0d0f', 0.5)); plinth.position.set(0, 0.06, -0.02); c.add(plinth)
    const frame = new THREE.Mesh(new RoundedBoxGeometry(len, 0.2, 0.92, 3, 0.06), fabric); frame.position.set(0, 0.2, 0); c.add(frame)
    for (let k = 0; k < n; k++) {
      const x = -inner / 2 + w * (k + 0.5)
      const seat = new THREE.Mesh(new RoundedBoxGeometry(w - 0.02, 0.15, 0.68, 3, 0.06), fabric); seat.position.set(x, 0.37, 0.08); c.add(seat)
      const back = new THREE.Mesh(new RoundedBoxGeometry(w - 0.03, 0.46, 0.2, 3, 0.08), fabric); back.position.set(x, 0.6, -0.33); back.rotation.x = -0.14; c.add(back)
    }
    ;[-1, 1].forEach(sd => { const a = new THREE.Mesh(new RoundedBoxGeometry(arm, 0.5, 0.92, 3, 0.08), fabric); a.position.set(sd * (len / 2 - arm / 2), 0.4, 0); c.add(a) })
    pillows.forEach((col, k) => { const pw = new THREE.Mesh(new RoundedBoxGeometry(0.36, 0.34, 0.12, 3, 0.06), this.std(col, 0.9)); pw.position.set((k ? 1 : -1) * (inner / 2 - 0.3), 0.6, -0.18); pw.rotation.x = -0.2; pw.rotation.z = (k ? -1 : 1) * 0.1; c.add(pw) })
    c.position.copy(V(cx, cy, 0)); c.rotation.y = rot; g.add(c)
    if (!this.o.touch) c.traverse(o => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true } })
    const flat = Math.abs(Math.sin(rot)) < 0.5, hx = flat ? len / 2 - 0.08 : 0.4, hy = flat ? 0.4 : len / 2 - 0.08
    this.contact(g, cx, cy, hx * 2 + 0.5, hy * 2 + 0.5, 0.5); this.underglow(g, cx - hx, cy - hy, cx + hx, cy + hy, 0.35)
  }
  // a focus pod: a soft upholstered shell open to the front, lined in fluted oak, glowing at the rim
  private pod(g: THREE.Object3D, x: number, y: number, rot: number) {
    const c = new THREE.Group(), shell = this.std('#6b5646', 0.9), oak = new THREE.MeshStandardMaterial({ map: chevronless(), color: '#c79a6a', roughness: 0.6, side: THREE.BackSide })
    const R = 0.74, H = 1.3, open = Math.PI * 0.7, start = open / 2
    const outer = new THREE.Mesh(new THREE.CylinderGeometry(R, R, H, 48, 1, true, start, Math.PI * 2 - open), shell); outer.position.y = H / 2; outer.material.side = THREE.DoubleSide; c.add(outer)
    const lining = new THREE.Mesh(new THREE.CylinderGeometry(R - 0.05, R - 0.05, H - 0.05, 48, 1, true, start, Math.PI * 2 - open), oak); lining.position.y = H / 2; c.add(lining)
    const lip = new THREE.Mesh(new THREE.TorusGeometry(R - 0.025, 0.035, 10, 64, Math.PI * 2 - open), shell); lip.rotation.x = Math.PI / 2; lip.rotation.z = Math.PI / 2 - start - (Math.PI * 2 - open); lip.position.y = H; c.add(lip)
    const topGlow = new THREE.Mesh(new THREE.TorusGeometry(R - 0.06, 0.008, 6, 64, Math.PI * 2 - open), this.glow('#ffd29a', 1.5)); topGlow.rotation.copy(lip.rotation); topGlow.position.y = H - 0.01; c.add(topGlow)
    const base = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.03, R + 0.05, 0.12, 48), shell); base.position.y = 0.06; c.add(base)
    const rimGlow = this.glow('#ffd29a', 1.6)
    ;[start, start + Math.PI * 2 - open].forEach(a => { const e = new THREE.Mesh(new THREE.BoxGeometry(0.02, H - 0.1, 0.02), rimGlow); e.position.set(Math.sin(a) * (R - 0.01), H / 2, Math.cos(a) * (R - 0.01)); c.add(e) })
    const ring = new THREE.Mesh(new THREE.TorusGeometry(R + 0.04, 0.01, 6, 64), rimGlow); ring.rotation.x = Math.PI / 2; ring.position.y = 0.012; c.add(ring)
    const desk = new THREE.Mesh(new THREE.CylinderGeometry(R - 0.08, R - 0.08, 0.04, 40, 1, false, Math.PI * 0.75, Math.PI * 0.5), oak.clone()); (desk.material as THREE.MeshStandardMaterial).side = THREE.FrontSide; desk.position.y = 0.74; desk.position.z = -0.05; c.add(desk)
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.32), this.glow('#9fc6ff', 0.9)); scr.position.set(0, 1.05, -R + 0.22); c.add(scr)
    const seat = new THREE.Mesh(new RoundedBoxGeometry(0.5, 0.12, 0.42, 3, 0.05), this.std('#e9e2d5', 0.95)); seat.position.set(0, 0.46, 0.12); c.add(seat)
    c.position.copy(V(x, y, 0)); c.rotation.y = rot; g.add(c)
    if (!this.o.touch) c.traverse(o => { if ((o as THREE.Mesh).isMesh && !((o as THREE.Mesh).material instanceof THREE.MeshBasicMaterial)) { o.castShadow = true; o.receiveShadow = true } })
    this.contact(g, x, y, 2.0, 2.0, 0.5)
  }
  // an office pod like the reference: a soft felt shell that wraps the seat, an arch sweeping over the back,
  // fluted oak inside, a wide curved screen, and a ring of warm light under it
  private workPod(g: THREE.Object3D, cx: number, cy: number, accent: string) {
    const c = new THREE.Group(), felt = this.std('#5e4a3b', 0.95), oak = new THREE.MeshStandardMaterial({ map: flutedOak(), color: '#b98d62', roughness: 0.65, side: THREE.DoubleSide })
    const R = 0.86, open = Math.PI * 0.78, a0 = open / 2, arc = Math.PI * 2 - open
    // the tub: outer felt wall, oak lining, a rolled lip on top, a plinth with light underneath
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(R, R * 0.96, 0.9, 64, 1, true, a0, arc), felt); (wall.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide; wall.position.y = 0.5; c.add(wall)
    const lining = new THREE.Mesh(new THREE.CylinderGeometry(R - 0.07, R * 0.96 - 0.07, 0.86, 64, 1, true, a0, arc), oak); lining.position.y = 0.5; c.add(lining)
    const lip = new THREE.Mesh(new THREE.TorusGeometry(R - 0.035, 0.05, 12, 80, arc), felt); lip.rotation.x = Math.PI / 2; lip.rotation.z = Math.PI / 2 - a0 - arc; lip.position.y = 0.95; c.add(lip)
    const base = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.97, R * 0.9, 0.08, 64), felt); base.position.y = 0.06; c.add(base)
    const floor = new THREE.Mesh(new THREE.CircleGeometry(R - 0.07, 48), oak); floor.rotation.x = -Math.PI / 2; floor.position.y = 0.105; c.add(floor)
    const under = new THREE.Mesh(new THREE.TorusGeometry(R * 0.93, 0.012, 6, 96), this.glow('#ffc98a', 1.7)); under.rotation.x = Math.PI / 2; under.position.y = 0.02; c.add(under)
    // the arch over the back half, felt outside and oak inside, with a light line along its inner edge
    const arch = new THREE.Group(); arch.position.set(0, 0.95, -0.28); c.add(arch)
    const band = new THREE.Mesh(new THREE.TorusGeometry(R - 0.06, 0.07, 14, 80, Math.PI), felt); band.scale.set(1, 0.95, 3.2); arch.add(band)
    const inner = new THREE.Mesh(new THREE.TorusGeometry(R - 0.13, 0.01, 6, 80, Math.PI), this.glow('#ffd29a', 1.5)); inner.position.z = 0.2; arch.add(inner)
    // inside: a curved oak desk, a wide curved screen in their colour, a laptop, a coffee
    const desk = new THREE.Mesh(new THREE.CylinderGeometry(R - 0.1, R - 0.1, 0.035, 48, 1, false, Math.PI * 0.68, Math.PI * 0.64), new THREE.MeshStandardMaterial({ map: flutedOak(), color: '#e2b37c', roughness: 0.55 })); desk.position.y = 0.74; c.add(desk)
    const front = new THREE.Mesh(new THREE.CylinderGeometry(R - 0.34, R - 0.34, 0.035, 48, 1, false, Math.PI * 0.68, Math.PI * 0.64), new THREE.MeshBasicMaterial({ visible: false })); void front
    const scr = new THREE.Mesh(new THREE.CylinderGeometry(R - 0.16, R - 0.16, 0.36, 48, 1, true, Math.PI * 0.78, Math.PI * 0.44), new THREE.MeshBasicMaterial({ map: screenTex(accent), side: THREE.BackSide, toneMapped: false, color: new THREE.Color('#ffffff').multiplyScalar(0.95) })); scr.position.y = 1.0; c.add(scr)
    const bezel = new THREE.Mesh(new THREE.CylinderGeometry(R - 0.145, R - 0.145, 0.38, 48, 1, true, Math.PI * 0.78, Math.PI * 0.44), this.std('#0c0c0e', 0.5)); bezel.position.y = 1.0; c.add(bezel)
    const lap = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.012, 0.2), this.std('#b9bcc2', 0.35, 0.8)); lap.position.set(-0.12, 0.765, -0.5); c.add(lap)
    const lapS = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.17), this.glow('#cfe3ff', 0.8)); lapS.position.set(-0.12, 0.86, -0.6); lapS.rotation.x = -0.25; c.add(lapS)
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.025, 0.08, 14), this.std('#f2eee8', 0.5)); cup.position.set(0.3, 0.8, -0.46); c.add(cup)
    // the seat is part of the shell: a deep cushion facing the screen
    const seat = new THREE.Mesh(new RoundedBoxGeometry(0.56, 0.13, 0.5, 3, 0.06), felt); seat.position.set(0, 0.45, 0.3); c.add(seat)
    const seatBase = new THREE.Mesh(new RoundedBoxGeometry(0.5, 0.34, 0.44, 3, 0.08), this.std('#4c3c30', 0.95)); seatBase.position.set(0, 0.22, 0.3); c.add(seatBase)
    c.position.copy(V(cx, cy, 0)); g.add(c)
    if (!this.o.touch) c.traverse(o => { if ((o as THREE.Mesh).isMesh && !((o as THREE.Mesh).material instanceof THREE.MeshBasicMaterial)) { o.castShadow = true; o.receiveShadow = true } })
    this.contact(g, cx, cy, 2.3, 2.3, 0.55)
    const glowPool = new THREE.MeshBasicMaterial({ map: radial('rgba(255,195,120,0.9)'), transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }); this.plane(g, cx - 1.25, cy - 1.25, cx + 1.25, cy + 1.25, 0.017, glowPool).renderOrder = 3
  }
  // armchair like the references: a shell that wraps the back and arms, a deep cushion, slim black legs
  private armChair(g: THREE.Object3D, x: number, y: number, rot: number, cover: THREE.Material) {
    const c = new THREE.Group(), legM = this.std('#0d0d0f', 0.45, 0.4)
    const seat = new THREE.Mesh(new RoundedBoxGeometry(0.52, 0.11, 0.5, 3, 0.05), cover); seat.position.set(0, 0.46, 0.02); c.add(seat)
    const arcL = Math.PI * 1.3, st = Math.PI - arcL / 2
    const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.27, 0.3, 40, 1, true, st, arcL), cover); (shell.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide; shell.position.set(0, 0.64, 0); c.add(shell)
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.035, 10, 48, arcL), cover); rim.rotation.x = Math.PI / 2; rim.rotation.z = Math.PI / 2 - st - arcL; rim.position.set(0, 0.79, 0); c.add(rim)
    const pan = new THREE.Mesh(new RoundedBoxGeometry(0.5, 0.05, 0.46, 2, 0.02), legM); pan.position.set(0, 0.39, 0.02); c.add(pan)
    ;[[-0.2, 0.18], [0.2, 0.18], [-0.2, -0.16], [0.2, -0.16]].forEach(([lx, lz]) => { const l = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.009, 0.42, 8), legM); l.position.set(lx * 1.08, 0.19, lz * 1.08); l.rotation.z = -lx * 0.3; l.rotation.x = lz * 0.3; c.add(l) })
    c.position.copy(V(x, y, 0)); c.rotation.y = rot; g.add(c)
    if (!this.o.touch) c.traverse(o => { if ((o as THREE.Mesh).isMesh) o.castShadow = true })
    this.contact(g, x, y, 0.75, 0.75, 0.38)
  }
  private loungeChair(g: THREE.Object3D, x: number, y: number, rot: number, fabric: THREE.Material) {
    const c = new THREE.Group()
    const seat = new THREE.Mesh(new RoundedBoxGeometry(0.72, 0.34, 0.7, 3, 0.12), fabric); seat.position.set(0, 0.26, 0); c.add(seat)
    const back = new THREE.Mesh(new RoundedBoxGeometry(0.72, 0.5, 0.18, 3, 0.08), fabric); back.position.set(0, 0.58, -0.28); back.rotation.x = -0.15; c.add(back)
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.32, 0.06, 24), this.std('#caa56a', 0.25, 1)); base.position.y = 0.03; c.add(base)
    c.position.copy(V(x, y, 0)); c.rotation.y = rot; g.add(c)
  }
  private downlight(g: THREE.Object3D, x: number, y: number, r = 1.1, warm = true) {
    const m = new THREE.MeshBasicMaterial({ map: radial(warm ? 'rgba(255,214,160,0.85)' : 'rgba(170,210,255,0.8)'), transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false })
    const p = this.plane(g, x - r, y - r, x + r, y + r, 0.014, m); p.renderOrder = 2; this.dyn.pools.push({ mat: m }); return p
  }

  private build() {
    const s = this.scene, g = new THREE.Group(); s.add(g)
    const walnut = this.std('#0f0f11', 0.26, 0.15), brass = this.std('#caa56a', 0.22, 1), darkMetal = this.std('#16171b', 0.4, 0.8)
    const matte = this.std('#0d0d0f', 0.78, 0.25), wood = new THREE.MeshStandardMaterial({ map: chevronless(), color: '#7a5034', roughness: 0.42 })
    const boucle = this.std('#e9e2d5', 0.95), leather = this.std('#17171a', 0.38), travertine = this.std('#d9cbb2', 0.55)
    const marble = new THREE.MeshStandardMaterial({ map: calacatta([1, 1]), roughness: 0.18, envMapIntensity: 0.7 })
    const glass = this.mat('glass', () => new THREE.MeshPhysicalMaterial({ color: '#cde7f3', transparent: true, opacity: 0.12, roughness: 0.03, metalness: 0.1, envMapIntensity: 1.6, side: THREE.DoubleSide, depthWrite: false }))
    const curtain = this.mat('curtain', () => new THREE.MeshPhysicalMaterial({ color: '#a9d0e6', transparent: true, opacity: 0.18, roughness: 0.02, metalness: 0.3, envMapIntensity: 2.2, side: THREE.DoubleSide, depthWrite: false }))

    // lights
    const hemi = this.dyn.hemi; hemi.color.set('#fff3e2'); hemi.groundColor.set('#2a1f16'); s.add(hemi)
    const sun = this.dyn.sun; sun.position.copy(V(-18, -24, 26)); sun.target.position.copy(V(W / 2, D / 2, 0)); s.add(sun, sun.target)
    if (!this.o.touch) { sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); const c = sun.shadow.camera as THREE.OrthographicCamera; c.left = -24; c.right = 24; c.top = 19; c.bottom = -19; c.near = 1; c.far = 90; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02 }
    const fill = new THREE.PointLight('#ffd9a8', 0, 30, 1.2); fill.position.copy(V(W / 2, D * 0.55, 3.2)); s.add(fill); this.dyn.fill = fill

    // outside: a soft sky beyond the glass (no city), and dark ground under the cutaway so nothing floats
    const skyMat = new THREE.MeshBasicMaterial({ color: '#ffffff', fog: false, toneMapped: false }); this.dyn.sky = skyMat
    const back = new THREE.Mesh(new THREE.PlaneGeometry(260, 140), skyMat); back.position.copy(V(W / 2, -40, 0)); s.add(back)
    const side = new THREE.Mesh(new THREE.PlaneGeometry(260, 140), skyMat); side.rotation.y = Math.PI / 2; side.position.copy(V(-40, D / 2, 0)); s.add(side)
    // dark ground only in front of the cutaway, never behind the glass
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), this.std('#0a0908', 0.9)); ground.rotation.x = -Math.PI / 2; ground.position.copy(V(100, 100, -0.02)); s.add(ground)
    const flakes = this.o.touch ? 220 : 600, fg = new THREE.BufferGeometry(), fp = new Float32Array(flakes * 3)
    for (let i = 0; i < flakes; i++) { const onBack = i % 3 !== 0; fp[i * 3] = onBack ? -W / 2 - 8 + rnd('fx' + i) * (W + 16) : -W / 2 - 1.2 - rnd('fx' + i) * 10; fp[i * 3 + 1] = rnd('fy' + i) * 9 - 1; fp[i * 3 + 2] = onBack ? -D / 2 - 1.2 - rnd('fz' + i) * 10 : -D / 2 + rnd('fz' + i) * D }
    fg.setAttribute('position', new THREE.BufferAttribute(fp, 3))
    const snow = new THREE.Points(fg, new THREE.PointsMaterial({ color: '#ffffff', size: 0.06, transparent: true, opacity: 0.85, depthWrite: false })); snow.visible = false; s.add(snow); this.anim.snow = snow

    // floor: polished Nero Marquina in 3 m slabs, white marble and brass inlay bands, a brass reveal at the cut edges
    const floor = this.plane(g, 0, 0, W, D, 0, new THREE.MeshStandardMaterial({ map: nero([W / 3, D / 3]), color: '#c9c9cc', roughness: 0.2, metalness: 0, envMapIntensity: 0.75 })); floor.receiveShadow = true
    const ink = new THREE.MeshStandardMaterial({ map: whiteMarble([8, 1]), roughness: 0.14 })
    ;[4.12, 6.08].forEach(y => { this.box(g, 0, y - 0.07, -0.01, W, y + 0.07, 0.009, ink); this.box(g, 0, y + 0.1, -0.01, W, y + 0.12, 0.009, brass) })
    this.box(g, 8.4, 6.2, -0.01, 8.52, D, 0.009, ink)
    this.box(g, 0, D, -0.4, W, D + 0.06, 0.01, this.std('#0d0d0f', 0.4)); this.box(g, W, 0, -0.4, W + 0.06, D + 0.06, 0.01, this.std('#0d0d0f', 0.4))
    void chevron
    this.box(g, 0, D + 0.04, 0, W + 0.04, D + 0.07, 0.012, brass); this.box(g, W + 0.04, 0, 0, W + 0.07, D + 0.07, 0.012, brass)

    // the glass walls: slim bronze mullions, a sill and a ceiling beam with a warm cove light
    const wallRun = (len: number, along: 'x' | 'y') => {
      const P2 = (u: number, v: number): [number, number] => (along === 'x' ? [u, v] : [v, u])
      const [a0, b0] = P2(0, -0.24), [a1, b1] = P2(len, 0)
      this.box(g, Math.min(a0, a1), Math.min(b0, b1), 0, Math.max(a0, a1), Math.max(b0, b1), 0.18, darkMetal)
      this.box(g, Math.min(a0, a1), Math.min(b0, b1), WALL - 0.3, Math.max(a0, a1), Math.max(b0, b1), WALL + 0.1, this.std('#121216', 0.6))
      const n = Math.floor(len / 1.5) + 1, inst = new THREE.InstancedMesh(new THREE.BoxGeometry(along === 'x' ? 0.05 : 0.12, WALL - 0.48, along === 'x' ? 0.12 : 0.05), this.std('#141416', 0.3, 0.7), n)
      for (let i = 0; i < n; i++) { const [x, y] = P2(i * 1.5, -0.1); inst.setMatrixAt(i, new THREE.Matrix4().setPosition(V(x, y, WALL / 2 - 0.06))) }
      inst.castShadow = !this.o.touch; g.add(inst)
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(len, WALL - 0.48), curtain); const [cx, cy] = P2(len / 2, -0.1); pane.position.copy(V(cx, cy, WALL / 2 - 0.06)); if (along === 'y') pane.rotation.y = Math.PI / 2; g.add(pane)
      const [l0, m0] = P2(0, 0.0), [l1, m1] = P2(len, 0.05)
      this.box(g, Math.min(l0, l1), Math.min(m0, m1), WALL - 0.34, Math.max(l0, l1), Math.max(m0, m1), WALL - 0.3, this.glow('#ffd9a0', 1.8))
      this.box(g, Math.min(l0, l1), Math.min(m0, m1), 0.18, Math.max(l0, l1), Math.max(m0, m1), 0.2, this.glow('#ffd9a0', 0.85))
    }
    wallRun(W, 'x'); wallRun(D, 'y')
    // the far end: a full-height fluted walnut wall, with the GTH mark backlit at the end of the corridor
    this.slats(g, 'x', W, 0, D, 0, WALL, -1)
    this.box(g, W - 0.12, 0, WALL - 0.3, W, D, WALL + 0.1, this.std('#121216', 0.6))
    this.waterfall(g)

    // corridor downlights
    for (let x = 1.5; x < W; x += 3) this.downlight(g, x, CORR, 1.0)

    // ---------- offices ----------
    ORDER.forEach((id, i) => {
      const o = OFF[id], d = deskOf(id), L = LOOKS[id], room = new THREE.Group(); g.add(room)
      const acc = L.accent, xc = (o.x0 + o.x1) / 2
      // open plan: no walls, glass or doors, just each agent's pod on their rug along the windows
      void matte; void glass; void i
      // Nero marble floor and a rug in the agent's colour
      this.plane(room, xc - 1.15, 0.55, xc + 1.15, 3.45, 0.004, new THREE.MeshStandardMaterial({ map: rugTex(acc), roughness: 1 })).receiveShadow = true
      // the workstation: a sculpted pod, open to the corridor, lined in fluted oak, glowing underneath
      this.workPod(room, d.xc, 1.95, acc)
      // credenza under the window, with a vase and books
      const cx1 = o.x0 + (id === 'iris' ? 1.7 : 1.5)
      this.box(room, o.x0 + 0.2, 0.06, 0, cx1, 0.46, 0.6, wood, 0.02)
      this.box(room, o.x0 + 0.2, 0.06, 0.6, cx1, 0.46, 0.625, travertine)
      this.cyl(room, o.x0 + 0.45, 0.26, 0.625, 0.95, 0.07, this.std('#2d2a26', 0.35), 0.05)
      ;[0, 1, 2].forEach(k => this.box(room, o.x0 + 0.75, 0.12 + k * 0.08, 0.625, o.x0 + 1.15, 0.19 + k * 0.08, 0.66 + k * 0.02, this.std(['#d9cfbf', acc, '#24262b'][k], 0.7)))
      const pool = new THREE.MeshBasicMaterial({ map: radial('rgba(255,210,150,0.9)'), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })
      const pm = this.plane(room, xc - 1.4, 0.4, xc + 1.4, 3.4, 0.012, pool); pm.renderOrder = 2; this.dyn.pools.push({ mat: pool, id })
      // a painting on the wall the camera can see
      this.signature(room, id)
      this.plant(room, o.x1 - 0.4, 3.55, id === 'iris', 'snake')
      const hit = new THREE.Mesh(new THREE.BoxGeometry(o.x1 - o.x0, 2.6, DEPTH), new THREE.MeshBasicMaterial({ visible: false })); hit.position.copy(V(xc, DEPTH / 2, 1.3)); hit.userData.hit = id; room.add(hit); this.hits.push(hit)
    })

    // ---------- café and bar ----------
    const cafe = new THREE.Group(); g.add(cafe)
    // the dining room floor: smoked walnut chevron, framed in black marble with a brass reveal
    this.plane(cafe, 0, 6.2, 8.4, D, 0.002, new THREE.MeshStandardMaterial({ map: nero([3, 3]), roughness: 0.1, envMapIntensity: 0.85 })).receiveShadow = true
    void chevron // the dining room is on the same black marble as the rest of the floor, framed in brass
    ;[[0.9, 6.7, 7.9, 6.74], [0.9, D - 0.44, 7.9, D - 0.4], [0.9, 6.7, 0.94, D - 0.4], [7.86, 6.7, 7.9, D - 0.4]].forEach(([a, b, c2, d2]) => this.box(cafe, a, b, 0, c2, d2, 0.005, brass))
    void checker
    this.underglow(cafe, 0.02, 6.7, 0.8, 11.4, 0.35)
    const lacquer = this.std('#f1eee9', 0.45), blackTop = new THREE.MeshStandardMaterial({ map: whiteMarble([0.4, 2.2]), roughness: 0.3 })
    this.box(cafe, 0.02, 6.7, 0.06, 0.8, 11.4, 1.0, lacquer, 0.01); this.box(cafe, 0.05, 6.7, 0, 0.76, 11.4, 0.06, this.std('#0d0d0f', 0.5))
    for (let yy = 6.7; yy < 11.39; yy += 0.6) { this.box(cafe, 0.8, yy + 0.008, 0.1, 0.806, yy + 0.012, 0.96, this.std('#cfcac2', 0.5)); this.box(cafe, 0.801, yy + 0.25, 0.86, 0.812, yy + 0.35, 0.875, this.std('#1a1a1c', 0.4, 0.6)) }
    void onyxTex
    this.box(cafe, 0.0, 6.65, 1.0, 0.9, 11.45, 1.06, blackTop, 0.01)
    this.box(cafe, 0.12, 8.1, 1.06, 0.62, 8.95, 1.5, this.std('#c9c6c0', 0.16, 1), 0.04)
    this.box(cafe, 0.62, 8.2, 1.22, 0.66, 8.85, 1.26, brass)
    ;[7.3, 9.9, 10.3, 10.8].forEach(y => this.cyl(cafe, 0.45, y, 1.06, 1.17, 0.05, this.std('#f3eee5', 0.3)))
    ;[7.4, 8.8, 10.2].forEach(y => { this.cyl(cafe, 1.1, y, 2.5, WALL, 0.006, brass); this.cyl(cafe, 1.1, y, 2.34, 2.52, 0.17, brass, 0.05); const b = new THREE.Mesh(new THREE.SphereGeometry(0.07, 14, 10), this.glow('#ffd59a', 1.2)); b.position.copy(V(1.1, y, 2.34)); cafe.add(b) })
    // the dining table, walnut with the GTH mark inlaid in brass
    this.box(cafe, 3.15, 8.0, 0.7, 4.65, 13.15, 0.78, walnut, 0.03)
    this.box(cafe, 3.15, 8.0, 0.775, 4.65, 13.15, 0.786, new THREE.MeshStandardMaterial({ map: whiteMarble([0.6, 2]), roughness: 0.3 }))
    this.inlay(cafe, 3.9, 10.58, 0.786, 1.15, 0, '#141416'); this.contact(cafe, 3.9, 10.58, 2.1, 5.9, 0.45)
    ;[[3.45, 8.5], [4.35, 8.5], [3.45, 12.65], [4.35, 12.65]].forEach(([x, y]) => this.box(cafe, x - 0.05, y - 0.05, 0, x + 0.05, y + 0.05, 0.7, brass))
    ;[[2.72, -Math.PI / 2], [5.08, Math.PI / 2]].forEach(([x, r]) => [8.6, 9.85, 11.1, 12.35].forEach(y => this.armChair(cafe, x, y, r + Math.PI, this.std('#ece6dc', 0.9))))
    this.box(cafe, 3.6, 8.6, 2.28, 4.2, 12.6, 2.33, brass); this.box(cafe, 3.86, 8.6, 2.26, 3.94, 12.6, 2.28, this.glow('#ffe2b0', 1.1))
    ;[8.8, 12.4].forEach(y => this.cyl(cafe, 3.9, y, 2.33, WALL, 0.005, brass))
    const cafePool = new THREE.MeshBasicMaterial({ map: radial('rgba(255,210,150,0.9)'), transparent: true, opacity: 0.05, blending: THREE.AdditiveBlending, depthWrite: false }); this.plane(cafe, 2.0, 7.4, 5.8, 13.8, 0.79, cafePool).renderOrder = 2; this.dyn.pools.push({ mat: cafePool, k: 0.3 })
    this.plant(cafe, 7.8, 6.7, true, 'bamboo')

    // ---------- atrium lounge and Jarvis ----------
    const atr = new THREE.Group(); g.add(atr)
    const rug = new THREE.Mesh(new THREE.CircleGeometry(2.8, 72), new THREE.MeshStandardMaterial({ map: rugTex('#c9a66b', true), roughness: 1 })); rug.rotation.x = -Math.PI / 2; rug.position.copy(V(HOLO[0], HOLO[1], 0.006)); rug.receiveShadow = true; atr.add(rug)
    this.contact(atr, 12.2, 10.55, 1.4, 3.5, 0.45); this.contact(atr, 14.65, 8.15, 3.5, 1.4, 0.45)
    this.sofa(atr, 12.14, 10.55, 2.9, Math.PI / 2, boucle, ['#c9a66b', '#141416'])
    this.sofa(atr, 14.65, 8.13, 2.9, 0, boucle, ['#141416', '#c9a66b'])

    // a quiet place for guests to wait, facing into the office
    const guest = this.std('#7a4426', 0.55)
    this.armChair(atr, 13.85, 13.75, Math.PI * 0.92, guest); this.armChair(atr, 14.85, 13.75, Math.PI * 1.08, guest)
    this.cyl(atr, 14.35, 13.95, 0, 0.5, 0.2, this.std('#d9cbb2', 0.5), 0.2, 32); this.contact(atr, 14.35, 13.95, 0.5, 0.5, 0.4)
    const vase = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.18, 16), this.std('#141416', 0.4)); vase.position.copy(V(14.35, 13.95, 0.59)); atr.add(vase)
    ;[[-0.05, 0.1], [0.04, 0.14], [0, 0.2]].forEach(([dx, h]) => { const st = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, h + 0.12, 4), this.std('#5c7a4e', 0.8)); st.position.copy(V(14.35 + dx, 13.95, 0.68 + h / 2)); atr.add(st); const bl = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), this.std('#f2ece2', 0.7)); bl.position.copy(V(14.35 + dx, 13.95, 0.74 + h)); atr.add(bl) })
    void travertine
    this.plant(atr, 12.75, 6.95, true, 'bamboo')
    this.box(atr, 16.55, 6.55, 0, 16.95, 6.95, 0.95, new THREE.MeshStandardMaterial({ map: whiteMarble([0.4, 1]), roughness: 0.34 }), 0.01)
    const art3 = new THREE.Mesh(new THREE.TorusKnotGeometry(0.15, 0.04, 160, 14, 3, 5), this.std('#caa56a', 0.36, 1)); art3.position.copy(V(16.75, 6.75, 1.22)); atr.add(art3)
    this.contact(atr, 16.75, 6.75, 0.8, 0.8, 0.45)
    ;[4.32, 5.86].forEach(y => this.box(atr, 0.2, y - 0.008, 0.002, W - 0.7, y + 0.008, 0.006, this.glow('#ffe2b8', 0.9, 0.7)))
    const core = new THREE.Group(); core.position.copy(V(HOLO[0], HOLO[1], 0)); atr.add(core); this.anim.core = core
    const at = (z: number) => new THREE.Vector3(0, z, 0)
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.88, 0.12, 48), marble); base.position.copy(at(0.06)); core.add(base)
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.64, 0.38, 48), this.std('#15181e', 0.22, 0.9)); ped.position.copy(at(0.31)); core.add(ped)
    const brassRing = new THREE.Mesh(new THREE.TorusGeometry(0.61, 0.02, 10, 64), brass); brassRing.rotation.x = Math.PI / 2; brassRing.position.copy(at(0.5)); core.add(brassRing)
    const topDisc = new THREE.Mesh(new THREE.CircleGeometry(0.44, 48), this.glow('#7cc0ff', 0.7)); topDisc.rotation.x = -Math.PI / 2; topDisc.position.copy(at(0.505)); core.add(topDisc)
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.42, WALL - 0.7, 48, 1, true), new THREE.MeshBasicMaterial({ map: vertical([[0, 'rgba(124,192,255,0)'], [0.75, 'rgba(124,192,255,0.04)'], [1, 'rgba(124,192,255,0.1)']]), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }))
    column.position.copy(at(0.5 + (WALL - 0.7) / 2)); core.add(column)
    ;[[0.95, 1.35, 0.01, 0.18], [0.7, 1.9, 0.008, -0.25], [0.45, 2.4, 0.009, 0.1], [0.55, 0.95, 0.007, 0]].forEach(([r, z, tube, tilt], i) => {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 8, 96, i === 0 ? Math.PI * 1.6 : Math.PI * 2), this.glow(i === 1 ? '#d6ecff' : '#6fb6ff', 1.05)); ring.rotation.x = Math.PI / 2 + tilt; ring.position.copy(at(z)); core.add(ring); this.anim.rings.push(ring)
    })
    for (let i = 0; i < 4; i++) { const dot = new THREE.Mesh(new THREE.SphereGeometry(i % 2 ? 0.028 : 0.04, 10, 8), this.glow(i % 2 ? '#ffffff' : '#9fd0ff', 1.3)); core.add(dot); this.anim.dots.push(dot) }
    const logo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.logoTex(), color: new THREE.Color('#d9ecff').multiplyScalar(0.85), transparent: true, toneMapped: false, depthWrite: false }))
    logo.scale.set(0.6, 0.6, 1); logo.position.copy(at(1.65)); core.add(logo)
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: radial('rgba(110,180,255,0.8)'), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, opacity: 0.09 })); halo.scale.set(1.6, 1.6, 1); halo.position.copy(at(1.65)); core.add(halo); this.anim.halo = halo
    const light = new THREE.PointLight('#6fb6ff', 1.2, 5, 1.8); light.position.copy(at(1.6)); core.add(light); this.anim.coreLight = light
    const corePool = new THREE.MeshBasicMaterial({ map: radial('rgba(90,170,255,0.9)'), transparent: true, opacity: 0.05, blending: THREE.AdditiveBlending, depthWrite: false })
    const cp = new THREE.Mesh(new THREE.PlaneGeometry(5, 5), corePool); cp.rotation.x = -Math.PI / 2; cp.position.copy(at(0.015)); cp.renderOrder = 2; core.add(cp)
    const coreHit = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 3, 12), new THREE.MeshBasicMaterial({ visible: false })); coreHit.position.copy(at(1.5)); coreHit.userData.hit = 'core'; core.add(coreHit); this.hits.push(coreHit)

    // ---------- boardroom: warm and quiet like Omar's reference ----------
    // black-framed glass, a warm microcement floor, oak walls, two backlit rough stone panels,
    // a dark oak table on a slab base, beige armchairs on black legs, a ring of linear light and three dome pendants
    const br = new THREE.Group(); g.add(br)
    const frame = this.std('#0b0b0c', 0.6, 0.3)
    const gw = (a: number, b: number, alongX: boolean, at2: number) => { const p = new THREE.Mesh(new THREE.PlaneGeometry(b - a, 3.0), glass); if (alongX) p.position.copy(V((a + b) / 2, at2, 1.5)); else { p.rotation.y = Math.PI / 2; p.position.copy(V(at2, (a + b) / 2, 1.5)) } br.add(p) }
    gw(8, D, false, 19); gw(19, 19.55, true, 8); gw(20.7, 21.3, true, 8)
    // the frame: thin black mullions every metre or so, a head and a sill
    this.box(br, 18.98, 8, 2.96, 19.02, D, 3.02, frame); this.box(br, 18.98, 8, 0, 19.02, D, 0.05, frame)
    for (let yy = 8; yy <= D + 0.01; yy += 1.4) this.box(br, 18.985, yy - 0.018, 0, 19.015, yy + 0.018, 3.0, frame)
    this.box(br, 19, 7.98, 2.96, 21.3, 8.02, 3.02, frame); ;[19.0, 19.55, 20.7, 21.3].forEach(x => this.box(br, x - 0.018, 7.98, 0, x + 0.018, 8.02, 3.0, frame))
    // tall black pull on the door gap
    this.box(br, 20.62, 7.96, 0.8, 20.64, 7.99, 1.9, frame)
    // warm microcement floor
    this.plane(br, 19.02, 8.02, W, D, 0.004, new THREE.MeshStandardMaterial({ map: microcement(), roughness: 0.85 })).receiveShadow = true
    // oak wall behind the screen
    const oakWall = new THREE.MeshStandardMaterial({ map: oakBoards(), roughness: 0.75 })
    this.box(br, 21.3, 7.95, 0, W, 8.1, 3.0, oakWall)
    const screenMat = new THREE.MeshBasicMaterial({ toneMapped: false }); this.dyn.screen = screenMat
    const tvX = 23.65, tvZ = 1.62, tvW = 3.3, tvH = tvW * 9 / 16
    this.box(br, tvX - tvW / 2 - 0.025, 8.1, tvZ - tvH / 2 - 0.025, tvX + tvW / 2 + 0.025, 8.15, tvZ + tvH / 2 + 0.025, this.std('#060607', 0.3, 0.5), 0.008)
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(tvW, tvH), screenMat); scr.position.copy(V(tvX, 8.152, tvZ)); br.add(scr)
    // end wall: oak boards with two rough stone panels, each lit from behind along both edges
    this.box(br, W - 0.14, 8.1, 0, W - 0.04, D, 3.0, oakWall)
    const rough = new THREE.MeshStandardMaterial({ map: roughStone(), color: '#f6efe4', roughness: 0.95 })
    ;[[9.0, 10.15], [12.45, 13.6]].forEach(([y0, y1]) => {
      this.box(br, W - 0.24, y0, 0, W - 0.13, y1, 3.0, rough)
      ;[y0 - 0.02, y1 + 0.02].forEach(yy => this.box(br, W - 0.2, yy - 0.01, 0.02, W - 0.15, yy + 0.01, 2.98, this.glow('#ffc98a', 1.4)))
      const wash = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 3.0), new THREE.MeshBasicMaterial({ map: radial('rgba(255,200,140,0.55)'), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, opacity: 0.35 }))
      wash.rotation.y = -Math.PI / 2; wash.position.copy(V(W - 0.25, (y0 + y1) / 2, 1.5)); br.add(wash)
    })
    // a cove of warm light where the walls meet the floor
    this.box(br, 21.3, 8.11, 0.004, W - 0.14, 8.14, 0.012, this.glow('#ffc98a', 1.2)); this.box(br, W - 0.27, 8.1, 0.004, W - 0.24, D, 0.012, this.glow('#ffc98a', 1.2))
    // the table: dark oak with rounded ends on a single slab base
    const tL = 4.2, tW = 1.3, tx = 22.9, ty = 11.3, rr = tW / 2
    const sh = new THREE.Shape(); sh.moveTo(-tL / 2 + rr, -rr); sh.lineTo(tL / 2 - rr, -rr); sh.absarc(tL / 2 - rr, 0, rr, -Math.PI / 2, Math.PI / 2, false); sh.lineTo(-tL / 2 + rr, rr); sh.absarc(-tL / 2 + rr, 0, rr, Math.PI / 2, Math.PI * 1.5, false)
    const darkOak = new THREE.MeshStandardMaterial({ map: chevronless(), color: '#4a3324', roughness: 0.55 })
    const top = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 3, curveSegments: 40 }), darkOak); top.rotation.x = -Math.PI / 2; top.position.copy(V(tx, ty, 0.72)); br.add(top)
    this.box(br, tx - 1.3, ty - 0.3, 0, tx + 1.3, ty + 0.3, 0.72, darkOak, 0.02)
    this.inlay(br, tx, ty, 0.781, 0.7, 0, '#f4f1ec')
    this.contact(br, tx, ty, tL + 0.9, tW + 1.0, 0.5)
    // on the table: a laptop, papers, glass water bottles and tumblers
    const paper = this.std('#f4f1ea', 0.8), clear = new THREE.MeshPhysicalMaterial({ color: '#e8f2f4', transparent: true, opacity: 0.45, roughness: 0.08 })
    ;[[21.6, 10.85], [22.85, 10.85], [24.1, 10.85], [21.6, 11.75], [22.85, 11.75], [24.1, 11.75]].forEach(([px, py]) => { this.box(br, px - 0.11, py - 0.15, 0.781, px + 0.11, py + 0.15, 0.784, paper) })
    this.box(br, 21.45, 10.95, 0.781, 21.75, 11.15, 0.792, this.std('#2a2b2f', 0.4, 0.6)); const lsc = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.19), this.glow('#e8eef8', 0.9)); lsc.position.copy(V(21.6, 10.95, 0.9)); lsc.rotation.x = -0.2; br.add(lsc)
    ;[[22.3, 11.3], [23.5, 11.3]].forEach(([px, py]) => { this.cyl(br, px, py, 0.78, 1.02, 0.04, clear); this.cyl(br, px, py, 1.02, 1.06, 0.018, this.std('#d8d8d8', 0.3, 0.8)) })
    ;[[22.0, 10.95], [23.1, 11.65], [24.3, 11.0]].forEach(([px, py]) => this.cyl(br, px, py, 0.78, 0.86, 0.03, clear))
    // beige armchairs on slim black legs
    const beige = this.std('#cbbba3', 0.9)
    ;[21.6, 22.85, 24.1].forEach(x => { this.armChair(br, x, 10.15, 0, beige); this.armChair(br, x, 12.45, Math.PI, beige) })
    this.armChair(br, 20.3, ty, Math.PI / 2, beige); this.armChair(br, 25.45, ty, -Math.PI / 2, beige)
    // a rounded-rectangle loop of linear light hung over the table, and three terracotta dome pendants
    {
      const lp = new THREE.Shape(), x0 = tx - 2.3, x1 = tx + 2.3, y0 = ty - 1.0, y1 = ty + 1.0, r = 0.6
      lp.moveTo(x0 + r, y0); lp.lineTo(x1 - r, y0); lp.quadraticCurveTo(x1, y0, x1, y0 + r); lp.lineTo(x1, y1 - r); lp.quadraticCurveTo(x1, y1, x1 - r, y1); lp.lineTo(x0 + r, y1); lp.quadraticCurveTo(x0, y1, x0, y1 - r); lp.lineTo(x0, y0 + r); lp.quadraticCurveTo(x0, y0, x0 + r, y0)
      const curve = new THREE.CatmullRomCurve3(lp.getSpacedPoints(120).map(q => V(q.x, q.y, 2.62)), true)
      br.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 240, 0.018, 8, true), frame))
      const ln = new THREE.Mesh(new THREE.TubeGeometry(curve, 240, 0.009, 6, true), this.glow('#fff1dc', 1.6)); ln.position.y = -0.018; br.add(ln)
      ;[[x0 + 0.4, ty - 0.4], [x1 - 0.4, ty + 0.4]].forEach(([hx, hy]) => this.cyl(br, hx, hy, 2.62, WALL, 0.004, frame))
      const terracotta = this.std('#8a3a26', 0.6)
      ;[[tx - 1.0, ty - 0.15, 1.75], [tx + 0.1, ty + 0.2, 1.55], [tx + 1.1, ty - 0.1, 1.85]].forEach(([px, py, pz]) => {
        this.cyl(br, px, py, pz + 0.12, WALL, 0.012, terracotta)
        const shade = new THREE.Mesh(new THREE.SphereGeometry(0.13, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), terracotta); shade.position.copy(V(px, py, pz)); br.add(shade)
        const bulb = new THREE.Mesh(new THREE.CircleGeometry(0.11, 24), this.glow('#fff0d8', 2.0)); bulb.rotation.x = Math.PI / 2; bulb.position.copy(V(px, py, pz - 0.005)); br.add(bulb)
      })
      const chPool = new THREE.MeshBasicMaterial({ map: radial('rgba(255,215,160,0.9)'), transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false })
      this.plane(br, tx - 2.4, ty - 1.2, tx + 2.4, ty + 1.2, 0.79, chPool).renderOrder = 2
    }
    this.plant(br, 25.35, 14.45, true, 'snake')
    void boardRug
    // ---------- reception and the way in ----------
    const rc = new THREE.Group(); g.add(rc)
    this.contact(rc, 16.95, 14.07, 3.4, 1.3, 0.5); this.underglow(rc, 15.6, 13.7, 18.3, 14.45, 0.5)
    this.box(rc, 15.6, 13.7, 0, 18.3, 14.45, 1.0, marble, 0.04)
    {
      const r = this.figure({ skin: '#e0b096', hair: '#3b2416', hairStyle: 'bob', outfit: '#141416', inner: '#f2efe9', trouser: '#141416', shoe: '#0f0f12', collar: 'blazer', earrings: true })
      r.root.position.copy(V(16.95, 13.2, 0)); r.root.rotation.y = 0; rc.add(r.root); this.contact(rc, 16.95, 13.2, 0.7, 0.7, 0.45)
      this.receptionist = r
      const mon = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.26), this.glow('#cfe3ff', 0.7)); mon.position.copy(V(16.4, 13.82, 1.24)); mon.rotation.y = Math.PI; rc.add(mon)
      this.box(rc, 16.18, 13.8, 1.06, 16.62, 13.84, 1.38, this.std('#0c0c0e', 0.4))
      this.tag('reception', V(16.95, 13.2, 2.25), 'o3-tag is-place').el.innerHTML = '<i></i><b>Reception</b><span>Welcome to GTH</span>'
    }
    this.box(rc, 15.55, 13.65, 1.0, 18.35, 14.5, 1.06, marble, 0.02)
    this.box(rc, 15.6, 14.452, 0.08, 18.3, 14.47, 0.1, this.glow('#ffd9a0', 1.6))
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 0.36), new THREE.MeshStandardMaterial({ map: textTex([{ t: 'GROW THE HYPE', font: '800 64px Inter, system-ui, sans-serif', color: '#ffffff', x: 512, y: 92, align: 'center', spacing: 16 }], 1024, 128), color: '#d7b273', metalness: 1, roughness: 0.25, transparent: true, alphaTest: 0.3 }))
    sign.position.copy(V(16.95, 14.475, 0.6)); rc.add(sign)
    this.plane(rc, 10.7, 14.1, 12.3, 15, 0.006, this.std('#121214', 0.9))
    this.box(rc, 10.62, 14.9, 0, 10.72, 15.0, 2.9, brass); this.box(rc, 12.28, 14.9, 0, 12.38, 15.0, 2.9, brass); this.box(rc, 10.62, 14.9, 2.82, 12.38, 15.0, 2.9, brass)
    this.box(rc, 10.75, 14.93, 2.76, 12.25, 14.97, 2.8, this.glow('#fff2d6', 2.4))

    this.kitchen(g); this.fireLounge(g); this.pingPong(g); this.snax()
    if (isHolidays(new Date())) this.holidays(g)

    if (!this.o.touch) g.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && !(m.material as THREE.Material).transparent && !(m.material instanceof THREE.MeshBasicMaterial)) { m.castShadow = true; m.receiveShadow = true } })
  }

  // ---------- Snax, VP of Barketing: half corgi, wanders the office all day ----------
  private dogs: { name: string; root: THREE.Group; body: THREE.Group; legs: THREE.Object3D[]; tail: THREE.Object3D; head: THREE.Object3D; ears: THREE.Object3D[]; pos: Pt; path: Pt[] | null; seg: number; face: number; wait: number; spot: number; lying: boolean; phase: number; tag: CSS2DObject; long: boolean }[] = []
  // each dog has its own bed by the fire: Snax on the left in charcoal, Opie on the right in ivory
  private static BEDS = { snax: [8.95, 12.5] as Pt, opie: [10.8, 12.5] as Pt }
  private dogSpots(long = false): { cx: number; via: Pt[]; lie?: boolean }[] {
    const bed = long ? OfficeEngine.BEDS.opie : OfficeEngine.BEDS.snax
    const C = 5.0, list: { cx: number; via: Pt[]; lie?: boolean }[] = [
      { cx: 3, via: [[3, C]] }, { cx: 9, via: [[9, C]] }, { cx: 15.5, via: [[15.5, C]] }, { cx: 21, via: [[21, C]] },
      { cx: 24.4, via: [[24.4, 5.5]] },                                   // watching the waterfall
      { cx: 6.5, via: [[6.5, 8.0]] },                                     // the café
      { cx: 6.5, via: [[6.5, 13.55], [2.15, 13.55]] },                    // begging the chef
      { cx: 11.25, via: [[11.25, 8.9]] },                                 // watching ping pong
      { cx: 11.3, via: [[11.3, 12.12], [bed[0], 12.12], [bed[0], bed[1]]], lie: true }, // asleep in their own bed by the fire
      { cx: 11.3, via: [[11.3, 14.45], [13.0, 14.45]] },                  // by the guest chairs
      { cx: 17, via: [[17, 7.9]] },                                       // under the tree
    ]
    for (const id of ORDER) { const o = OFF[id]; list.push({ cx: o.x0 + 0.85, via: [[o.x0 + 0.85, 3.25]] }) } // visiting someone at their desk
    return list
  }
  // Omar's dogs: Snax, a blue merle corgi (VP of Barketing), and Opie, a silver dapple dachshund
  private snax() {
    // their beds: round bolster beds with a soft cushion
    ;([['snax', '#3a3a3f', '#caa56a'], ['opie', '#e8e1d5', '#b9bcc2']] as const).forEach(([who, fabric, trim]) => {
      const [bx, by] = OfficeEngine.BEDS[who], bed = new THREE.Group(), f = this.std(fabric, 0.95)
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.42, 0.06, 40), f); base.position.y = 0.03; bed.add(base)
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.09, 14, 48), f); rim.rotation.x = Math.PI / 2; rim.position.y = 0.1; rim.scale.z = 1.1; bed.add(rim)
      const cush = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.07, 36), this.std(new THREE.Color(fabric).multiplyScalar(0.92).getStyle(), 0.95)); cush.position.y = 0.08; bed.add(cush)
      const piping = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.008, 6, 64), this.std(trim, 0.4, trim === '#caa56a' ? 1 : 0.3)); piping.rotation.x = Math.PI / 2; piping.position.y = 0.06; bed.add(piping)
      bed.position.copy(V(bx, by, 0)); this.scene.add(bed); this.contact(this.scene, bx, by, 1.0, 1.0, 0.45)
    })
    this.makeDog('Snax', 'VP of Barketing · merle corgi', false, 8, [...OfficeEngine.BEDS.snax])
    this.makeDog('Opie', 'Silver dapple dachshund', true, 8, [...OfficeEngine.BEDS.opie])
  }
  private makeDog(name: string, sub: string, long: boolean, spot: number, pos: Pt) {
    const root = new THREE.Group(), body = new THREE.Group(); root.add(body)
    const coat = new THREE.MeshStandardMaterial({ map: long ? dappleTex() : merleTex(), roughness: 0.85 })
    const copper = this.std(long ? '#a8693a' : '#b8733a', 0.8), white = this.std('#f3ede4', 0.85), dark = this.std('#1a1410', 0.4), pink = this.std('#d98a8a', 0.6)
    const bodyLen = long ? 0.56 : 0.38, legH = long ? 0.1 : 0.13, legY = long ? 0.13 : 0.17, bodyY = long ? 0.2 : 0.25, r = long ? 0.1 : 0.112
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(r, bodyLen, 6, 16), coat); torso.rotation.x = Math.PI / 2; torso.position.set(0, bodyY, 0); body.add(torso)
    const belly = new THREE.Mesh(new THREE.CapsuleGeometry(r * 0.82, bodyLen * 0.8, 6, 12), long ? copper : white); belly.rotation.x = Math.PI / 2; belly.position.set(0, bodyY - r * 0.4, 0.02); body.add(belly)
    if (!long) { const chest = new THREE.Mesh(new THREE.SphereGeometry(0.105, 16, 12), white); chest.position.set(0, 0.27, 0.22); body.add(chest) }
    const front = bodyLen / 2 + r * 0.6
    const head = new THREE.Group(); head.position.set(0, bodyY + (long ? 0.13 : 0.17), front + (long ? 0.06 : 0.04)); body.add(head)
    const neck = new THREE.Mesh(new THREE.CapsuleGeometry(long ? 0.06 : 0.08, 0.1, 4, 10), coat); neck.position.set(0, bodyY + 0.07, front - 0.02); neck.rotation.x = 0.6; body.add(neck)
    const skull = new THREE.Mesh(new THREE.SphereGeometry(long ? 0.085 : 0.11, 18, 14), coat); skull.scale.set(1, 0.95, long ? 1.1 : 1); head.add(skull)
    if (!long) { const blaze = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 10), white); blaze.position.set(0, 0.03, 0.07); blaze.scale.set(0.7, 1.4, 0.6); head.add(blaze) }
    const snout = new THREE.Mesh(new THREE.CapsuleGeometry(long ? 0.04 : 0.055, long ? 0.12 : 0.05, 4, 10), long ? coat : white); snout.rotation.x = Math.PI / 2; snout.position.set(0, -0.03, long ? 0.12 : 0.1); head.add(snout)
    if (long) { const muz = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), copper); muz.position.set(0, -0.05, 0.13); muz.scale.set(1, 0.6, 1.4); head.add(muz) }
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 8), dark); nose.position.set(0, -0.02, long ? 0.21 : 0.17); head.add(nose)
    ;[-1, 1].forEach(sd => { const e = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 6), dark); e.position.set(sd * (long ? 0.038 : 0.045), 0.025, long ? 0.07 : 0.095); head.add(e); const br = new THREE.Mesh(new THREE.SphereGeometry(0.013, 8, 6), copper); br.position.set(sd * 0.04, 0.055, long ? 0.065 : 0.09); head.add(br); if (!long) { const ch = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), copper); ch.position.set(sd * 0.07, -0.02, 0.07); ch.scale.set(1, 0.8, 0.8); head.add(ch) } })
    const ears: THREE.Object3D[] = []
    ;[-1, 1].forEach(sd => {
      if (long) { const ep = new THREE.Group(); ep.position.set(sd * 0.075, 0.03, -0.01); head.add(ep); const ear = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 0.08, 4, 8), coat); ear.scale.set(0.45, 1, 1); ear.position.set(sd * 0.01, -0.07, 0); ep.add(ear); ears.push(ep) }
      else { const ear = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.13, 4), coat); ear.position.set(sd * 0.065, 0.12, -0.01); ear.rotation.z = -sd * 0.143; ear.rotation.y = Math.PI / 4; head.add(ear); const inner = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.08, 4), pink); inner.position.set(sd * 0.066, 0.115, 0.012); inner.rotation.copy(ear.rotation); head.add(inner); ears.push(ear) }
    })
    const tongue = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.006, 0.04), pink); tongue.position.set(0, -0.07, long ? 0.17 : 0.15); head.add(tongue)
    const legs: THREE.Object3D[] = [], lz = bodyLen / 2 - 0.02
    ;[[-0.065, lz], [0.065, lz], [-0.065, -lz], [0.065, -lz]].forEach(([x, z]) => { const p = new THREE.Group(); p.position.set(x, legY, z); const l = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, legH - 0.02, 4, 8), long ? coat : z > 0 ? white : copper); l.position.y = -legH / 2 - 0.01; p.add(l); const paw = new THREE.Mesh(new THREE.SphereGeometry(0.038, 8, 6), long ? copper : white); paw.position.set(0, -legH - 0.03, 0.012); paw.scale.set(1, 0.6, 1.25); p.add(paw); body.add(p); legs.push(p) })
    const tail = new THREE.Group(); tail.position.set(0, bodyY + 0.04, -bodyLen / 2 - r * 0.7); body.add(tail)
    const tm = new THREE.Mesh(new THREE.CapsuleGeometry(long ? 0.025 : 0.04, long ? 0.24 : 0.12, 4, 8), coat); tm.position.set(0, long ? 0.04 : 0.06, long ? -0.11 : -0.03); tm.rotation.x = long ? -1.1 : -0.7; tail.add(tm)
    const collar = new THREE.Mesh(new THREE.TorusGeometry(long ? 0.065 : 0.085, 0.013, 6, 20), this.std(long ? '#e8e2d8' : '#111113', 0.4)); collar.position.set(0, bodyY + 0.1, front - 0.02); collar.rotation.x = Math.PI / 2.6; body.add(collar)
    if (!this.o.touch) root.traverse(o => { if ((o as THREE.Mesh).isMesh) o.castShadow = true })
    root.scale.setScalar(1.15); this.contact(root, 0, 0, 0.5, long ? 0.9 : 0.75, 0.4).position.set(0, 0.012, 0)
    this.scene.add(root)
    const el = document.createElement('div'); el.className = 'o3-anchor'
    const t = document.createElement('div'); t.className = `o3-tag is-pet${long ? ' is-opie' : ''}`; t.innerHTML = `<i></i><b>${name}</b><span>${sub}</span>`; el.appendChild(t)
    const tag = new CSS2DObject(el); this.scene.add(tag)
    this.dogs.push({ name, root, body, legs, tail, head, ears, pos, path: null, seg: 0, face: Math.PI, wait: 5 + this.dogs.length * 7, spot, lying: spot === 8, phase: 0, tag, long })
  }
  private stepDog(dt: number, t: number) {
    for (const d of this.dogs) this.stepOneDog(d, dt, t)
  }
  private stepOneDog(d: OfficeEngine['dogs'][number], dt: number, t: number) {
    const spots = this.dogSpots(d.long), sp = this.state.speed
    if (!d.path) {
      d.wait -= dt * Math.max(1, sp)
      if (d.wait <= 0) {
        // somewhere new: out to the corridor, along it, and in
        let next = Math.floor(Math.random() * spots.length); if (next === d.spot) next = (next + 3) % spots.length
        const pal = this.dogs.find(o => o !== d); if (pal && !pal.path && Math.random() < 0.35 && pal.spot !== d.spot) next = pal.spot // go find the other one
        const a = spots[d.spot], b = spots[next]
        const out = [...a.via].reverse().slice(1)
        d.path = [[d.pos[0], d.pos[1]], ...out, [a.cx, 5.0], [b.cx, 5.0], ...b.via]
        if (pal && pal.spot === next && !spots[next].lie) { const l = d.path[d.path.length - 1]; d.path[d.path.length - 1] = [l[0] + 0.55, l[1] + 0.1] }
        d.seg = 0; d.spot = next; d.lying = false
      }
    } else {
      let left = dt * 1.15 * Math.min(4, Math.max(1, sp))
      while (left > 0 && d.path) {
        const n = d.path[d.seg + 1]
        if (!n) { d.path = null; const s = spots[d.spot]; d.lying = !!s.lie; d.wait = (s.lie ? 40 : 8) + Math.random() * 14; if (d.spot >= 11 || s.lie) d.face = Math.PI; else if (d.spot === 6) d.face = -Math.PI / 2; break }
        const dx = n[0] - d.pos[0], dy = n[1] - d.pos[1], dist = Math.hypot(dx, dy)
        if (dist > 0.001) d.face = Math.atan2(dx, dy)
        if (dist <= left) { d.pos = [n[0], n[1]]; d.seg++; left -= dist } else { d.pos = [d.pos[0] + (dx / dist) * left, d.pos[1] + (dy / dist) * left]; left = 0 }
      }
    }
    const walking = !!d.path
    d.root.position.copy(V(d.pos[0], d.pos[1], 0))
    let diff = d.face - d.root.rotation.y; diff = Math.atan2(Math.sin(diff), Math.cos(diff)); d.root.rotation.y += diff * Math.min(1, dt * 7)
    d.phase += dt * (walking ? 14 : 2)
    d.legs.forEach((l, i) => { l.rotation.x = walking ? Math.sin(d.phase + (i === 0 || i === 3 ? 0 : Math.PI)) * 0.7 : d.lying ? (i < 2 ? -1.35 : 1.35) : 0 })
    d.body.position.y = d.lying ? -0.04 : walking ? Math.abs(Math.sin(d.phase)) * 0.02 : 0
    d.tail.rotation.y = Math.sin(t * (walking ? 10 : d.lying ? 1.5 : 7)) * (d.lying ? 0.15 : 0.6)
    d.head.rotation.x = d.lying ? 0.35 : walking ? 0 : Math.sin(t * 0.8) * 0.12
    d.head.rotation.y = walking || d.lying ? 0 : Math.sin(t * 0.5) * 0.4
    if (d.long) d.ears.forEach((e, i) => { e.rotation.x = walking ? Math.sin(d.phase + i) * 0.25 : 0; e.rotation.z = (i ? -1 : 1) * 0.15 })
    d.tag.position.copy(V(d.pos[0], d.pos[1], d.lying ? 0.7 : (d.long ? 0.78 : 0.95)))
  }

  // ---------- the waterfall wall: black stone, a sheet of water, a lit trough, the GTH mark above ----------
  private waterfall(g: THREE.Object3D) {
    const y0 = 4.25, y1 = 7.75, ym = (y0 + y1) / 2, stone = new THREE.MeshStandardMaterial({ map: nero([1, 1.2]), roughness: 0.2, envMapIntensity: 0.7 })
    this.box(g, W - 0.16, y0 - 0.2, 0, W - 0.02, y1 + 0.2, WALL, stone)
    const brass = this.std('#caa56a', 0.22, 1)
    this.box(g, W - 0.19, y0 - 0.22, 0, W - 0.15, y0 - 0.18, WALL, brass); this.box(g, W - 0.19, y1 + 0.18, 0, W - 0.15, y1 + 0.22, WALL, brass)
    const sheet = (rep: [number, number], op: number, off: number) => {
      const t = waterTex(); t.repeat.set(rep[0], rep[1]); this.anim.water = [...(this.anim.water || []), t]
      const m = new THREE.MeshBasicMaterial({ map: t, color: new THREE.Color('#dff1ff').multiplyScalar(1.3), transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })
      const p = new THREE.Mesh(new THREE.PlaneGeometry(y1 - y0, 2.55), m); p.rotation.y = -Math.PI / 2; p.position.copy(V(W - 0.17 - off, ym, 0.42 + 2.55 / 2)); g.add(p)
    }
    sheet([3, 1.4], 0.75, 0); sheet([5, 2.1], 0.45, 0.01)
    const back = new THREE.Mesh(new THREE.PlaneGeometry(y1 - y0, 2.55), new THREE.MeshBasicMaterial({ map: vertical([[0, 'rgba(120,180,220,0.05)'], [1, 'rgba(160,210,240,0.32)']]), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }))
    back.rotation.y = -Math.PI / 2; back.position.copy(V(W - 0.165, ym, 0.42 + 2.55 / 2)); g.add(back)
    // the trough: black marble, brass lip, the water lit from below
    this.box(g, W - 0.62, y0 - 0.1, 0, W - 0.16, y1 + 0.1, 0.4, stone, 0.02)
    this.box(g, W - 0.64, y0 - 0.12, 0.4, W - 0.16, y1 + 0.12, 0.43, brass)
    this.box(g, W - 0.58, y0 - 0.04, 0.36, W - 0.18, y1 + 0.04, 0.38, this.glow('#bfe4ff', 1.6, 0.85))
    const mist = new THREE.Mesh(new THREE.PlaneGeometry(y1 - y0 + 1.6, 1.6), new THREE.MeshBasicMaterial({ map: radial('rgba(170,220,255,0.5)'), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }))
    mist.rotation.x = -Math.PI / 2; mist.position.copy(V(W - 0.9, ym, 0.02)); mist.renderOrder = 2; g.add(mist)
    const mark = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.62), new THREE.MeshStandardMaterial({ map: this.logoTex(), color: '#d7b273', metalness: 1, roughness: 0.25, transparent: true, alphaTest: 0.3 }))
    mark.rotation.y = -Math.PI / 2; mark.position.copy(V(W - 0.155, ym, 3.06)); g.add(mark)
    this.plant(g, W - 0.55, y0 + 0.05, true, 'bamboo'); this.plant(g, W - 0.55, y1 - 0.05, true, 'bamboo')
    if (!this.o.touch) { const l = new THREE.PointLight('#bfe4ff', 1.5, 5, 1.6); l.position.copy(V(W - 0.8, ym, 0.6)); g.add(l) }
  }

  // ---------- the private chef's kitchen ----------
  private kitchen(g: THREE.Object3D) {
    const k = new THREE.Group(); g.add(k)
    const black = this.std('#111113', 0.3, 0.2), brass = this.std('#caa56a', 0.22, 1), marble = new THREE.MeshStandardMaterial({ map: whiteMarble([1, 2]), roughness: 0.14 })
    this.underglow(k, 0.02, 11.6, 0.8, 13.7, 0.35)
    const whiteCab = this.std('#f1eee9', 0.45), blackTop = new THREE.MeshStandardMaterial({ map: whiteMarble([0.4, 1.2]), roughness: 0.3 }); void black
    this.box(k, 0.02, 11.6, 0.06, 0.8, 13.7, 0.94, whiteCab, 0.01); this.box(k, 0.05, 11.6, 0, 0.76, 13.7, 0.06, this.std('#0d0d0f', 0.5)); this.box(k, 0.0, 11.55, 0.94, 0.9, 13.75, 1.0, blackTop, 0.01)
    for (let yy = 11.6; yy < 13.69; yy += 0.7) { this.box(k, 0.8, yy + 0.008, 0.1, 0.806, yy + 0.012, 0.9, this.std('#cfcac2', 0.5)); this.box(k, 0.801, yy + 0.3, 0.8, 0.812, yy + 0.4, 0.815, this.std('#1a1a1c', 0.4, 0.6)) }
    // the range: black glass with glowing rings, a brass hood above
    this.box(k, 0.12, 12.1, 1.0, 0.78, 13.1, 1.015, this.std('#070708', 0.08, 0.3))
    ;[[0.3, 12.35], [0.3, 12.85], [0.62, 12.35], [0.62, 12.85]].forEach(([x, y], i) => { const r = new THREE.Mesh(new THREE.RingGeometry(0.07, 0.1, 28), this.glow(i === 1 ? '#ff6a2a' : '#5a2a1a', i === 1 ? 2.2 : 1)); r.rotation.x = -Math.PI / 2; r.position.copy(V(x, y, 1.018)); k.add(r) })
    this.box(k, 0.0, 12.0, 2.15, 0.85, 13.2, 2.25, brass, 0.02); this.box(k, 0.0, 12.15, 2.25, 0.55, 13.05, WALL, this.std('#111113', 0.4, 0.4))
    this.box(k, 0.05, 12.05, 2.13, 0.8, 13.15, 2.15, this.glow('#ffe7c2', 0.8))
    // a copper pan and a cutting board with the day's mise en place
    this.cyl(k, 0.62, 12.35, 1.02, 1.1, 0.12, this.std('#b87346', 0.3, 1)); this.box(k, 0.66, 12.33, 1.06, 0.98, 12.37, 1.08, this.std('#111', 0.5))
    this.box(k, 0.2, 11.75, 1.0, 0.62, 12.0, 1.03, this.std('#8a6446', 0.6))
    ;['#d94a3a', '#e9c46a', '#5c9a4a'].forEach((c, i) => { const v = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), this.std(c, 0.5)); v.position.copy(V(0.3 + i * 0.1, 11.87, 1.06)); k.add(v) })
    // the pass: plates waiting under a heat lamp
    this.box(k, 0.05, 13.25, 1.0, 0.85, 13.65, 1.02, this.std('#e9e5de', 0.3))
    ;[13.35, 13.55].forEach(y => { this.cyl(k, 0.5, y, 1.02, 1.035, 0.1, this.std('#ffffff', 0.25)); const f = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), this.std('#a65a32', 0.6)); f.position.copy(V(0.5, y, 1.06)); f.scale.set(1, 0.5, 1); k.add(f) })
    this.box(k, 0.1, 13.3, 1.55, 0.8, 13.6, 1.6, brass); this.box(k, 0.15, 13.35, 1.54, 0.75, 13.55, 1.55, this.glow('#ffb46a', 1))
    // the private chef, in whites and a toque, plating at the counter (the kitchen never closes)
    const chef = this.figure({ skin: '#c98e6a', hair: '#2a1d14', hairStyle: 'undercut', outfit: '#f4f2ee', inner: '#f4f2ee', trouser: '#1c1f27', shoe: '#0f0f12', collar: 'shirt', beard: true, toque: true, apron: true })
    const root = chef.root; root.position.copy(V(1.3, 12.55, 0)); root.rotation.y = -Math.PI / 2
    chef.elbowL.rotation.x = -1.2; chef.elbowR.rotation.x = -1.3; chef.armL.rotation.x = -0.35
    k.add(root); this.chefShadow = this.contact(k, 1.3, 12.55, 0.7, 0.7, 0.45); this.anim.chef = { root, armL: chef.armL, armR: chef.armR }; this.chefParts = chef
    // service: the chef sets a place at every seat for breakfast, lunch and dinner
    const lunch = new THREE.Group(); lunch.visible = true; k.add(lunch); this.anim.lunch = lunch
    const plateM = this.std('#ffffff', 0.25), glassM = this.mat('wineglass', () => new THREE.MeshPhysicalMaterial({ color: '#ffffff', transparent: true, opacity: 0.3, roughness: 0.05 }))
    const menu: Record<'breakfast' | 'lunch' | 'dinner', { food: string[]; drink: string; sides?: string }> = {
      breakfast: { food: ['#f2c84b', '#c98a4b', '#e9603f', '#7fb069'], drink: '#f29a2e', sides: '#d8b36a' },
      lunch: { food: ['#a65a32', '#6e9a4e', '#d9a441', '#b8442f'], drink: '#e8f2f4' },
      dinner: { food: ['#6b2f1e', '#8a3a26', '#5a2b1a', '#7a3a24'], drink: '#6b1424', sides: '#5c8f3e' },
    }
    ;(['breakfast', 'lunch', 'dinner'] as const).forEach(meal => {
      const set = new THREE.Group(); set.visible = false; lunch.add(set); this.mealSets[meal] = []
      const mm = menu[meal]
      ;[3.42, 4.38].forEach(x => [8.6, 9.85, 11.1, 12.35].forEach((y, i) => {
        const place = new THREE.Group(); set.add(place); this.mealSets[meal].push(place)
        this.cyl(place, x, y, 0.786, 0.8, 0.14, plateM)
        const f = new THREE.Mesh(new THREE.SphereGeometry(0.065, 12, 8), this.std(mm.food[(i + (x > 4 ? 2 : 0)) % 4], 0.6)); f.scale.set(1.1, 0.42, 0.9); f.position.copy(V(x, y, 0.83)); place.add(f)
        if (mm.sides) { const sd = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), this.std(mm.sides, 0.7)); sd.scale.set(1, 0.6, 1); sd.position.copy(V(x + (x < 4 ? 0.05 : -0.05), y + 0.06, 0.83)); place.add(sd) }
        this.cyl(place, x + (x < 4 ? 0.22 : -0.22), y + 0.15, 0.786, 0.92, 0.03, glassM, 0.035)
        if (mm.drink !== '#e8f2f4') this.cyl(place, x + (x < 4 ? 0.22 : -0.22), y + 0.15, 0.79, 0.86, 0.027, this.std(mm.drink, 0.3), 0.032)
      }))
      // something to share in the middle
      const share = new THREE.Group(); set.add(share)
      ;[9.4, 11.8].forEach(y => { this.cyl(share, 3.9, y, 0.786, 0.81, 0.2, this.std('#f4f1ec', 0.3)); const p = new THREE.Mesh(new THREE.SphereGeometry(0.12, 14, 10), this.std(meal === 'breakfast' ? '#e0b25c' : meal === 'lunch' ? '#7ea85a' : '#a6532e', 0.6)); p.scale.set(1, 0.4, 1); p.position.copy(V(3.9, y, 0.83)); share.add(p) })
      if (meal === 'dinner') [10.0, 11.2].forEach(y => { this.cyl(share, 3.9, y, 0.786, 0.95, 0.025, this.std('#f4efe4', 0.6)); const fl = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), this.glow('#ffb15a', 2.2)); fl.position.copy(V(3.9, y, 0.97)); share.add(fl) })
      this.mealGroups[meal] = set
    })
  }

  private receptionist?: Parts
  private mealSets: Record<string, THREE.Group[]> = {}
  private mealGroups: Record<string, THREE.Group> = {}
  private chefParts?: Parts
  private chefShadow?: THREE.Mesh
  private servePhase = 0
  // the chef plates up at the counter, carries each meal out to the table before it starts, and clears it after
  private stepService(m: number, dt: number, t: number) {
    const c = this.chefParts!, home: Pt = [1.3, 12.55]
    let serving: string | null = null, frac = 1, showing: string | null = null
    for (const meal of ['breakfast', 'lunch', 'dinner'] as const) {
      const [a, b] = MEALS[meal], lead = 14
      if (m >= a - lead && m < a) { serving = meal; frac = (m - (a - lead)) / lead; showing = meal }
      else if (m >= a && m < b) showing = meal
    }
    for (const meal of ['breakfast', 'lunch', 'dinner']) {
      const grp = this.mealGroups[meal]; if (!grp) continue
      grp.visible = showing === meal
      this.mealSets[meal].forEach((p, i, all) => { p.visible = showing !== meal ? false : serving === meal ? i < Math.floor(frac * (all.length + 1)) : true })
    }
    // walking the plates out: counter, round the end of the table, back again
    let pos: Pt = home, face = -Math.PI / 2, walking = false
    if (serving) {
      this.servePhase += dt
      const loop: Pt[] = [[1.3, 12.55], [1.6, 13.55], [3.9, 13.55], [3.9, 13.4]], cyc = 14, ph = this.servePhase % cyc
      const along = (u: number): [Pt, number] => { const seg = loop.length - 1, x = Math.min(seg - 1e-6, u * seg), i = Math.floor(x), f = x - i, p0 = loop[i], p1 = loop[i + 1]; return [[p0[0] + (p1[0] - p0[0]) * f, p0[1] + (p1[1] - p0[1]) * f], Math.atan2(p1[0] - p0[0], p1[1] - p0[1])] }
      if (ph < 5) { const [p, a] = along(ph / 5); pos = p; face = a; walking = true }
      else if (ph < 7.5) { pos = loop[loop.length - 1]; face = Math.PI }
      else if (ph < 12.5) { const [p, a] = along(1 - (ph - 7.5) / 5); pos = p; face = a + Math.PI; walking = true }
      else { pos = home; face = -Math.PI / 2 }
    } else this.servePhase = 0
    c.root.position.copy(V(pos[0], pos[1], 0)); c.root.rotation.y = face
    if (this.chefShadow) this.chefShadow.position.copy(V(pos[0], pos[1], 0.016))
    const sw = walking ? Math.sin(t * 9) * 0.5 : 0
    c.legL.rotation.x = sw; c.legR.rotation.x = -sw; c.kneeL.rotation.x = walking ? Math.max(0, sw) * 1.1 : 0; c.kneeR.rotation.x = walking ? Math.max(0, -sw) * 1.1 : 0
    // carrying a plate in each hand when walking out, plating at the counter otherwise
    if (walking) { c.armL.rotation.x = -0.55; c.armR.rotation.x = -0.55; c.elbowL.rotation.x = -1.0; c.elbowR.rotation.x = -1.0 }
    else { c.armR.rotation.x = -0.45 + Math.sin(t * 2.4) * 0.22; c.armL.rotation.x = -0.35 + Math.sin(t * 1.7 + 1) * 0.1; c.elbowL.rotation.x = -1.2; c.elbowR.rotation.x = -1.3 }
  }

  // ---------- fireplace lounge ----------
  private fireLounge(g: THREE.Object3D) {
    const f = new THREE.Group(); g.add(f)
    const stone = new THREE.MeshStandardMaterial({ map: nero([1.5, 0.5]), roughness: 0.18, envMapIntensity: 0.7 }), brass = this.std('#caa56a', 0.22, 1)
    const rug = this.plane(f, 8.75, 11.45, 11.05, 14.55, 0.005, new THREE.MeshStandardMaterial({ map: rugTex('#e9e2d5'), roughness: 1 })); rug.receiveShadow = true
    // a long, low black marble hearth with a linear fire facing the sofa
    this.box(f, 8.85, 11.55, 0, 10.95, 11.95, 0.78, stone, 0.02); this.box(f, 8.83, 11.53, 0.78, 10.97, 11.97, 0.8, brass)
    this.box(f, 9.05, 11.96, 0.22, 10.75, 11.97, 0.56, this.std('#050505', 0.9))
    const tex = fireTex(), mats: THREE.MeshBasicMaterial[] = []
    ;[0, 0.012].forEach((d, i) => { const m = new THREE.MeshBasicMaterial({ map: i ? tex.clone() : tex, color: new THREE.Color('#ffffff').multiplyScalar(1.6), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }); if (i) { m.map!.repeat.set(1.4, 1); m.map!.needsUpdate = true } mats.push(m); const p = new THREE.Mesh(new THREE.PlaneGeometry(1.66, 0.32), m); p.position.copy(V(9.9, 11.975 + d, 0.39)); f.add(p) })
    this.box(f, 9.08, 11.9, 0.22, 10.72, 11.97, 0.26, this.glow('#ff8a3a', 1.8))
    const pool = new THREE.MeshBasicMaterial({ map: radial('rgba(255,150,70,0.9)'), transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })
    const pp = this.plane(f, 8.6, 11.8, 11.2, 13.8, 0.012, pool); pp.renderOrder = 2
    let light: THREE.PointLight | undefined
    if (!this.o.touch) { light = new THREE.PointLight('#ff9a4a', 2, 4, 2); light.position.copy(V(9.9, 12.4, 0.5)); f.add(light) }
    this.anim.fire = { tex, mats, light, pool }
    // a deep sofa in white boucle with black cushions, and a travertine table
    const boucle = this.std('#ece6dc', 0.95)
    this.contact(f, 9.9, 13.6, 2.3, 1.1, 0.45)
    this.sofa(f, 9.9, 13.63, 1.9, Math.PI, boucle, ['#141416', '#141416'])

    this.cyl(f, 9.9, 12.6, 0, 0.38, 0.34, this.std('#d9cbb2', 0.5), 0.34, 36)
    const book = this.box(f, 9.75, 12.5, 0.38, 10.05, 12.7, 0.42, this.std('#111113', 0.6)); void book
    this.cyl(f, 10.0, 12.68, 0.38, 0.5, 0.05, this.std('#f2efe9', 0.3))
    this.plant(f, 8.7, 14.4, false, 'snake')
  }

  // ---------- the games room: ping pong ----------
  private pingPong(g: THREE.Object3D) {
    const p = new THREE.Group(); g.add(p)
    const x0 = 9.15, x1 = 10.67, y0 = 7.5, y1 = 10.24, top = 0.76, white = this.glow('#f4f2ee', 1)
    this.box(p, x0, y0, top - 0.04, x1, y1, top, this.std('#0d0d0f', 0.35, 0.1), 0.01)
    this.box(p, x0 + 0.01, y0 + 0.01, top, x1 - 0.01, y0 + 0.03, top + 0.002, white); this.box(p, x0 + 0.01, y1 - 0.03, top, x1 - 0.01, y1 - 0.01, top + 0.002, white)
    this.box(p, x0 + 0.01, y0, top, x0 + 0.03, y1, top + 0.002, white); this.box(p, x1 - 0.03, y0, top, x1 - 0.01, y1, top + 0.002, white)
    this.box(p, (x0 + x1) / 2 - 0.005, y0, top, (x0 + x1) / 2 + 0.005, y1, top + 0.002, white)
    const ym = (y0 + y1) / 2
    this.contact(p, (x0 + x1) / 2, ym, 2.0, 3.3, 0.4)
    const net = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0 + 0.3, 0.152), new THREE.MeshStandardMaterial({ color: '#f2f2f2', transparent: true, opacity: 0.55, side: THREE.DoubleSide })); net.position.copy(V((x0 + x1) / 2, ym, top + 0.076)); p.add(net)
    this.box(p, x0 - 0.15, ym - 0.008, top + 0.148, x1 + 0.15, ym + 0.008, top + 0.156, white)
    ;[x0 - 0.15, x1 + 0.15].forEach(x => this.box(p, x - 0.015, ym - 0.015, top - 0.04, x + 0.015, ym + 0.015, top + 0.16, this.std('#caa56a', 0.22, 1)))
    ;[[x0 + 0.2, y0 + 0.3], [x1 - 0.2, y0 + 0.3], [x0 + 0.2, y1 - 0.3], [x1 - 0.2, y1 - 0.3]].forEach(([x, y]) => this.box(p, x - 0.03, y - 0.03, 0, x + 0.03, y + 0.03, top - 0.04, this.std('#caa56a', 0.22, 1)))
    // two paddles resting on the table when nobody's playing, and the ball
    ;[[x0 + 0.35, y0 + 0.4], [x1 - 0.35, y1 - 0.4]].forEach(([x, y], i) => { this.cyl(p, x, y, top, top + 0.012, 0.075, this.std(i ? '#111' : '#c43c2c', 0.5)) })
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.022, 12, 8), this.glow('#ffffff', 1.4)); ball.position.copy(V(x0 + 0.5, ym, top + 0.02)); p.add(ball); this.anim.ball = ball
    this.plane(p, 8.62, y0 - 0.9, x1 + 0.9, y1 + 0.9, 0.004, new THREE.MeshStandardMaterial({ map: whiteMarble([1, 2]), color: '#b4b0aa', roughness: 0.22, envMapIntensity: 0.4 })).receiveShadow = true
    this.box(p, 8.6, y0 - 0.92, 0, x1 + 0.92, y0 - 0.9, 0.006, this.std('#caa56a', 0.22, 1)); this.box(p, 8.6, y1 + 0.9, 0, x1 + 0.92, y1 + 0.92, 0.006, this.std('#caa56a', 0.22, 1))
  }

  // ---------- the holidays: a tree, garland, wreaths, gifts (Dec 1 to Jan 6) ----------
  private holidays(g: THREE.Object3D) {
    const h = new THREE.Group(); g.add(h)
    const brass = this.std('#caa56a', 0.22, 1), needles = new THREE.MeshStandardMaterial({ map: needleTex(), roughness: 0.85 })
    // the tree, at the back of the atrium against the boardroom glass
    const tx = 18.2, ty = 7.05
    this.cyl(h, tx, ty, 0, 0.4, 0.34, this.std('#ece7df', 0.4), 0.3, 32)
    this.cyl(h, tx, ty, 0.36, 0.6, 0.05, this.std('#4a3424', 0.8))
    const tiers = [[0.55, 1.15, 0.78], [1.0, 1.0, 0.64], [1.4, 0.85, 0.5], [1.78, 0.7, 0.36], [2.1, 0.55, 0.22]]
    tiers.forEach(([z, hgt, r]) => { const c = new THREE.Mesh(new THREE.ConeGeometry(r, hgt, 28, 1, true), needles); c.position.copy(V(tx, ty, z + hgt / 2)); h.add(c) })
    const lightsA = this.glow('#ffd59a', 3), lightsB = this.glow('#fff2d6', 3); this.anim.twinkle.push(lightsA, lightsB)
    const bulbGeo = new THREE.SphereGeometry(0.02, 8, 6), nB = 90
    const ia = new THREE.InstancedMesh(bulbGeo, lightsA, nB), ib = new THREE.InstancedMesh(bulbGeo, lightsB, nB)
    for (let i = 0; i < nB * 2; i++) { const f = i / (nB * 2), z = 0.62 + f * 2.0, r = 0.78 * (1 - f) + 0.04 + 0.02, a = f * Math.PI * 2 * 7; const m = new THREE.Matrix4().setPosition(V(tx + Math.cos(a) * r, ty + Math.sin(a) * r, z)); (i % 2 ? ib : ia).setMatrixAt(i >> 1, m) }
    h.add(ia, ib)
    const orn = [this.std('#f4f2ee', 0.2, 0.1), this.std('#caa56a', 0.2, 1), this.std('#111113', 0.15, 0.4)]
    for (let i = 0; i < 34; i++) { const f = rnd('or' + i) * 0.92, z = 0.62 + f * 1.95, r = 0.72 * (1 - f) + 0.06, a = rnd('oa' + i) * Math.PI * 2; const b = new THREE.Mesh(new THREE.SphereGeometry(0.045 + rnd('os' + i) * 0.02, 14, 10), orn[i % 3]); b.position.copy(V(tx + Math.cos(a) * r, ty + Math.sin(a) * r, z)); h.add(b) }
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), this.glow('#ffd27a', 3)); star.position.copy(V(tx, ty, 2.72)); star.scale.set(1, 1.3, 0.4); h.add(star)
    const starHalo = new THREE.Sprite(new THREE.SpriteMaterial({ map: radial('rgba(255,210,130,0.8)'), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, opacity: 0.6 })); starHalo.scale.set(0.8, 0.8, 1); starHalo.position.copy(V(tx, ty, 2.72)); h.add(starHalo)
    const treeGlow = new THREE.MeshBasicMaterial({ map: radial('rgba(255,200,120,0.8)'), transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false }); this.plane(h, tx - 1.6, ty - 1.6, tx + 1.6, ty + 1.6, 0.013, treeGlow).renderOrder = 2
    // gifts wrapped in black, white and gold
    const wraps: [string, string][] = [['#111113', '#caa56a'], ['#f4f2ee', '#111113'], ['#caa56a', '#f4f2ee'], ['#111113', '#f4f2ee'], ['#f4f2ee', '#caa56a']]
    ;[[-0.7, 0.35, 0.3], [-0.35, 0.72, 0.22], [0.45, 0.6, 0.26], [0.72, 0.1, 0.2], [-0.62, -0.25, 0.18]].forEach(([dx, dy, sz], i) => {
      const [paper, ribbon] = wraps[i], x = tx + dx, y = ty + dy, hz = sz * 0.9
      this.box(h, x - sz / 2, y - sz / 2, 0, x + sz / 2, y + sz / 2, hz, this.std(paper, 0.45, paper === '#caa56a' ? 0.8 : 0))
      const rb = this.std(ribbon, 0.3, ribbon === '#caa56a' ? 1 : 0)
      this.box(h, x - 0.015, y - sz / 2 - 0.002, 0, x + 0.015, y + sz / 2 + 0.002, hz + 0.003, rb); this.box(h, x - sz / 2 - 0.002, y - 0.015, 0, x + sz / 2 + 0.002, y + 0.015, hz + 0.003, rb)
      const bow = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.012, 6, 14), rb); bow.position.copy(V(x, y, hz + 0.02)); h.add(bow)
    })
    const pine = this.std('#24492f', 0.85), garlandA = this.glow('#ffd59a', 2.6); this.anim.twinkle.push(garlandA)
    // two small trees on the reception desk, and a wreath over the way in
    ;[15.85, 18.05].forEach(x => { const c = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.42, 18), needles); c.position.copy(V(x, 14.05, 1.06 + 0.21)); h.add(c); const st = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), garlandA); st.position.copy(V(x, 14.05, 1.5)); h.add(st) })
    const big = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.08, 8, 32), pine); big.position.copy(V(11.5, 14.95, 3.25)); h.add(big)
    for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2, b = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 6), i % 2 ? garlandA : brass); b.position.copy(V(11.5 + Math.cos(a) * 0.34, 14.9, 3.25 + Math.sin(a) * 0.34)); h.add(b) }
    // a garland and stockings along the fire
    const fpts: THREE.Vector3[] = []; for (let i = 0; i <= 12; i++) fpts.push(V(8.9 + i / 12 * 2.0, 11.98, 0.74 - Math.sin(i / 12 * Math.PI * 3) * 0.04))
    h.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(fpts), 30, 0.04, 6), pine))
    ;[9.3, 9.9, 10.5].forEach((x, i) => { const sk = this.std(['#f4f2ee', '#111113', '#caa56a'][i], 0.7, i === 2 ? 0.8 : 0); this.box(h, x - 0.06, 11.97, 0.52, x + 0.06, 12.0, 0.72, sk); this.box(h, x - 0.06, 11.97, 0.47, x + 0.12, 12.0, 0.54, sk) })
  }

  // the live boardroom screen: the team's real numbers
  private screenKey = ''
  private drawScreen() {
    const team = this.state.team, acts = [...this.plans.values()].map(p => p.act)
    const inOffice = acts.filter(a => a !== 'away').length, done = team.reduce((n, m) => n + (m.count || 0), 0)
    const top = [...team].sort((a, b) => (b.count || 0) - (a.count || 0))[0]
    const on = team.filter(m => m.job?.state === 'working'), working = on.length ? on.map(m => NICK[m.id]).join(', ') : 'Between jobs', client = [...new Set(on.map(m => m.job!.client))].join(', ')
    const key = `${inOffice}|${done}|${top?.id}|${top?.count}|${working}|${client}`
    if (key === this.screenKey || !this.dyn.screen) return
    this.screenKey = key
    // laid out like a real dashboard: every line measured and fitted to its column
    const [cv, g] = canvas(1280, 720)
    const bg = g.createLinearGradient(0, 0, 0, 720); bg.addColorStop(0, '#0b0e15'); bg.addColorStop(1, '#06080c'); g.fillStyle = bg; g.fillRect(0, 0, 1280, 720)
    const fit = (text: string, weight: number, size: number, maxW: number, min = 18) => { let sz = size; g.font = `${weight} ${sz}px Inter, system-ui, sans-serif`; while (g.measureText(text).width > maxW && sz > min) { sz -= 2; g.font = `${weight} ${sz}px Inter, system-ui, sans-serif` } return sz }
    const put = (text: string, x: number, y: number, weight: number, size: number, color: string, maxW: number, spacing = 0) => { fit(text, weight, size, maxW); g.fillStyle = color; (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${spacing}px`; g.fillText(text, x, y); (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '0px' }
    const L = 80, mid = 700, R = 1200
    put('GTH TEAM  ·  THIS WEEK', L, 110, 700, 30, '#c9a66b', mid - L - 40, 6)
    put(String(done), L - 6, 380, 800, 230, '#f4efe6', mid - L - 40)
    put('actions done by the team', L, 450, 500, 34, '#9aa3ad', mid - L - 40)
    g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(mid - 10, 90, 2, 470)
    const rows: [string, string][] = [on.length ? [`Working now${client ? ` for ${client}` : ''}`, working] : ['In the office now', `${inOffice} of ${team.length || 8}`], ['Most active', top ? `${NICK[top.id as AgentKey] || top.name}  ·  ${top.count || 0}` : 'No one yet'], ['Stand-up', '9:15 at Jarvis']]
    rows.forEach(([k, v], r) => { const y = 150 + r * 150; put(k.toUpperCase(), mid + 40, y, 600, 22, '#7d8590', R - mid - 40, 3); put(v, mid + 40, y + 58, 700, 46, r === 0 ? '#7cc0ff' : '#f4efe6', R - mid - 40) })
    g.fillStyle = 'rgba(201,166,107,0.6)'; g.fillRect(L, 600, R - L, 1)
    put('GROW THE HYPE', L, 652, 800, 24, '#5d636c', 500, 10)
    put('Live from the Command Center', R - 380, 652, 500, 22, '#5d636c', 380)
    const t = tex(cv)
    const old = this.dyn.screen.map; this.dyn.screen.map = t; this.dyn.screen.needsUpdate = true; old?.dispose()
  }

  private signature(room: THREE.Group, id: AgentKey) {
    const o = OFF[id], acc = LOOKS[id].accent, x = o.x1 - 0.62, y = 0.9
    const walnut = this.std('#0f0f11', 0.26, 0.15), brass = this.std('#caa56a', 0.22, 1)
    if (id === 'fatima') { this.box(room, x - 0.2, y - 0.15, 0, x + 0.2, y + 0.15, 2.0, walnut, 0.03); const f = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.03, 32), this.std('#f1eadb', 0.4)); f.rotation.x = Math.PI / 2; f.position.copy(V(x, y + 0.16, 1.6)); room.add(f); const r = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.012, 8, 40), brass); r.position.copy(V(x, y + 0.17, 1.6)); room.add(r) }
    if (id === 'amara') { this.box(room, x - 0.32, y - 0.26, 0, x + 0.32, y + 0.26, 0.86, this.std('#7a6036', 0.3, 0.9), 0.03); const k = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.03, 24), brass); k.rotation.x = Math.PI / 2; k.position.copy(V(x, y + 0.28, 0.5)); room.add(k) }
    if (id === 'carlos') { ;[-0.22, 0.22].forEach(dx => { const l = this.cyl(room, x + dx, y, 0, 1.75, 0.015, this.std('#9c7750', 0.5)); l.rotation.z = dx > 0 ? -0.08 : 0.08 }); const cv = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.6), new THREE.MeshStandardMaterial({ map: artTex(acc, 'easel'), roughness: 0.9 })); cv.position.copy(V(x, y + 0.06, 1.35)); cv.rotation.x = -0.12; room.add(cv) }
    if (id === 'leo') { this.cyl(room, x, y, 0, 0.9, 0.02, brass); this.cyl(room, x, y, 0, 0.03, 0.2, brass); const gl = new THREE.Mesh(new THREE.SphereGeometry(0.24, 32, 20), this.std('#2f6aa6', 0.35, 0.1)); gl.position.copy(V(x, y, 1.15)); room.add(gl); const m = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.01, 8, 48), brass); m.position.copy(V(x, y, 1.15)); m.rotation.y = 0.6; room.add(m) }
    if (id === 'nia') { this.cyl(room, x, y, 0, 0.9, 0.02, this.std('#2a2a2e', 0.5)); this.box(room, x - 0.22, y - 0.03, 0.9, x + 0.22, y + 0.03, 1.9, this.std('#ece5d8', 0.8)); ;[0, 1, 2, 3].forEach(i => this.box(room, x - 0.16 + (i % 2) * 0.17, y + 0.03, 1.2 + Math.floor(i / 2) * 0.3, x - 0.03 + (i % 2) * 0.17, y + 0.04, 1.4 + Math.floor(i / 2) * 0.3, this.glow(i === 1 ? acc : '#e7dcff', i === 1 ? 1.2 : 0.9))) }
    if (id === 'kenji') { this.box(room, x - 0.32, y - 0.3, 0, x + 0.32, y + 0.3, 2.0, this.std('#121419', 0.35, 0.7), 0.02); for (let i = 0; i < 6; i++) { const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(i % 2 ? acc : '#5ee0a0').multiplyScalar(1.6), toneMapped: false, transparent: true }); this.anim.leds.push(m); const l = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.02, 0.01), m); l.position.copy(V(x - 0.2, y + 0.305, 1.75 - i * 0.27)); room.add(l); this.box(room, x - 0.12, y + 0.3, 1.74 - i * 0.27, x + 0.26, y + 0.305, 1.76 - i * 0.27, this.std('#2a2e36', 0.5)) } }
    if (id === 'zara') { this.box(room, x - 0.4, y - 0.18, 0, x + 0.4, y + 0.18, 1.75, walnut, 0.02); const cols = [acc, '#e9e2d4', '#7c9cff', '#f5c451', '#ff7a59']; for (let r = 0; r < 3; r++) for (let b = 0; b < 5; b++) this.box(room, x - 0.34 + b * 0.135, y - 0.1, 0.2 + r * 0.53, x - 0.24 + b * 0.135, y + 0.17, 0.58 + r * 0.53, this.std(cols[(b + r) % 5], 0.7)) }
    if (id === 'iris') {
      const bc = this.std('#e9e2d5', 0.95); this.loungeChair(room, 21.55, 3.2, Math.PI * 0.85, bc)
      this.cyl(room, 25.4, 0.7, 0, 1.75, 0.015, brass); this.cyl(room, 25.4, 0.7, 1.6, 1.88, 0.2, this.std('#efe5cf', 0.8), 0.14)
      const m = new THREE.MeshBasicMaterial({ color: '#ffd59a', toneMapped: false }); this.dyn.lamps.push(m); const b = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), m); b.position.copy(V(25.4, 0.7, 1.62)); room.add(b)
      this.art(room, W - 0.07, 2.3, 1.7, -1, LOOKS.iris.accent, 'iris')
    }
  }

  // ---------- people ----------
  // a properly built person: tapered tailoring, knees and elbows, a face, real shoes
  private figure(f: Fig): Parts {
    const root = new THREE.Group(), inner = new THREE.Group(); root.add(inner)
    const skin = this.std(f.skin, 0.62), hair = this.std(f.hair, 0.7), outfit = this.std(f.outfit, 0.72)
    const sleeve = this.std(new THREE.Color(f.outfit).multiplyScalar(0.9).getStyle(), 0.72), lapel = this.std(new THREE.Color(f.outfit).multiplyScalar(0.78).getStyle(), 0.6)
    const trouser = this.std(f.trouser, 0.78), shoe = this.std(f.shoe, 0.45), shirt = this.std(f.inner, 0.7)
    const add = (par: THREE.Object3D, geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); par.add(o); return o }
    // legs: hip, thigh, knee, shin, shoe
    const leg = (x: number) => {
      const hip = new THREE.Group(); hip.position.set(x, 0.93, 0); inner.add(hip)
      add(hip, new THREE.CapsuleGeometry(0.07, 0.34, 6, 14), trouser, 0, -0.21, 0)
      const knee = new THREE.Group(); knee.position.set(0, -0.44, 0); hip.add(knee)
      add(knee, new THREE.CapsuleGeometry(0.058, 0.34, 6, 12), trouser, 0, -0.2, 0)
      const sh = add(knee, new RoundedBoxGeometry(0.11, 0.075, 0.26, 2, 0.03), shoe, 0, -0.43, 0.045); void sh
      return { hip, knee }
    }
    const L = leg(-0.095), R = leg(0.095)
    add(inner, new THREE.CylinderGeometry(0.155, 0.15, 0.16, 20), trouser, 0, 0.93, 0).scale.z = 0.72
    add(inner, new THREE.CylinderGeometry(0.152, 0.152, 0.03, 20), this.std('#141414', 0.4, 0.2), 0, 1.0, 0).scale.z = 0.74
    // torso: tailored, wider at the shoulders, a shirt showing at the neck
    const torso = add(inner, new THREE.CylinderGeometry(0.205, 0.158, 0.5, 24), outfit, 0, 1.24, 0); torso.scale.z = 0.66
    ;[-1, 1].forEach(sd => add(inner, new THREE.SphereGeometry(0.088, 16, 12), outfit, sd * 0.19, 1.45, 0).scale.set(1, 0.8, 0.85))
    if (f.collar === 'blazer' || f.collar === 'jacket' || f.apron) {
      const v = new THREE.Shape(); v.moveTo(-0.07, 0); v.lineTo(0.07, 0); v.lineTo(0, -0.2); v.closePath()
      const vm = new THREE.Mesh(new THREE.ShapeGeometry(v), shirt); vm.position.set(0, 1.47, 0.125); inner.add(vm)
      ;[-1, 1].forEach(sd => { const lp = add(inner, new THREE.BoxGeometry(0.025, 0.24, 0.012), lapel, sd * 0.045, 1.37, 0.128); lp.rotation.z = sd * 0.32 })
      ;[1.3, 1.2].forEach(y => add(inner, new THREE.SphereGeometry(0.011, 8, 6), this.std('#1a1a1a', 0.4), 0, y, 0.13))
    } else if (f.collar === 'turtleneck') add(inner, new THREE.CylinderGeometry(0.068, 0.075, 0.08, 16), outfit, 0, 1.52, 0)
    else if (f.collar === 'hoodie') { const hd = add(inner, new THREE.TorusGeometry(0.11, 0.035, 8, 20), outfit, 0, 1.47, -0.03); hd.rotation.x = Math.PI / 2.3 }
    else add(inner, new THREE.CylinderGeometry(0.07, 0.08, 0.05, 16), shirt, 0, 1.5, 0)
    if (f.apron) { const ap = add(inner, new RoundedBoxGeometry(0.34, 0.68, 0.02, 1, 0.008), this.std('#141416', 0.8), 0, 0.98, 0.135); void ap }
    // arms: shoulder, upper arm, elbow, forearm, hand
    const arm = (x: number) => {
      const sh = new THREE.Group(); sh.position.set(x, 1.43, 0); inner.add(sh)
      add(sh, new THREE.CapsuleGeometry(0.055, 0.22, 6, 12), sleeve, 0, -0.14, 0)
      const el = new THREE.Group(); el.position.set(0, -0.29, 0); sh.add(el)
      add(el, new THREE.CapsuleGeometry(0.047, 0.2, 6, 12), sleeve, 0, -0.12, 0)
      add(el, new THREE.CylinderGeometry(0.048, 0.05, 0.03, 12), shirt, 0, -0.235, 0)
      add(el, new THREE.SphereGeometry(0.046, 12, 10), skin, 0, -0.29, 0.005).scale.set(0.85, 1.15, 0.7)
      return { sh, el }
    }
    const AL = arm(-0.245), AR = arm(0.245)
    // head
    add(inner, new THREE.CylinderGeometry(0.048, 0.055, 0.1, 12), skin, 0, 1.55, 0)
    const head = new THREE.Group(); head.position.set(0, 1.72, 0); inner.add(head)
    add(head, new THREE.SphereGeometry(0.128, 28, 22), skin, 0, 0, 0).scale.set(0.93, 1.07, 0.98)
    add(head, new THREE.SphereGeometry(0.085, 18, 12), skin, 0, -0.07, 0.035).scale.set(1, 0.8, 0.9)
    ;[-1, 1].forEach(sd => add(head, new THREE.SphereGeometry(0.026, 10, 8), skin, sd * 0.122, -0.005, -0.005).scale.set(0.5, 1, 0.8))
    add(head, new THREE.SphereGeometry(0.019, 10, 8), this.std(new THREE.Color(f.skin).multiplyScalar(0.92).getStyle(), 0.6), 0, -0.025, 0.128).scale.set(0.9, 1.1, 1.2)
    const eyeW = this.std('#f4f1ec', 0.4), eyeD = this.std('#1d140e', 0.3)
    ;[-1, 1].forEach(sd => {
      add(head, new THREE.SphereGeometry(0.019, 10, 8), eyeW, sd * 0.043, 0.012, 0.108).scale.set(1, 0.7, 0.5)
      add(head, new THREE.SphereGeometry(0.011, 8, 6), eyeD, sd * 0.043, 0.012, 0.117)
      const br = add(head, new THREE.BoxGeometry(0.04, 0.008, 0.01), hair, sd * 0.044, 0.045, 0.117); br.rotation.z = sd * -0.12
    })
    add(head, new THREE.BoxGeometry(0.045, 0.007, 0.008), this.std(new THREE.Color(f.skin).multiplyScalar(0.72).getStyle(), 0.6), 0, -0.07, 0.112)
    const hy = 0, hd = (m: THREE.Mesh) => { head.add(m); return m }
    switch (f.hairStyle) {
      case 'hijab': { const c = hd(new THREE.Mesh(new THREE.SphereGeometry(0.155, 24, 18), hair)); c.position.set(0, hy + 0.012, -0.018); c.scale.set(1, 1.1, 1); const dr = hd(new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.23, 0.3, 24), hair)); dr.position.set(0, hy - 0.2, -0.015); const face = hd(new THREE.Mesh(new THREE.SphereGeometry(0.112, 22, 16), skin)); face.position.set(0, hy - 0.01, 0.045); face.scale.set(0.88, 1.05, 1); break }
      case 'puff': { const p = hd(new THREE.Mesh(new THREE.SphereGeometry(0.135, 22, 16), hair)); p.position.set(0, hy + 0.16, -0.035); const c = hd(new THREE.Mesh(new THREE.SphereGeometry(0.135, 22, 16, 0, Math.PI * 2, 0, Math.PI / 2.1), hair)); c.position.set(0, hy + 0.012, -0.012); break }
      case 'quiff': { const c = hd(new THREE.Mesh(new THREE.SphereGeometry(0.135, 22, 16, 0, Math.PI * 2, 0, Math.PI / 2.4), hair)); c.position.set(0, hy + 0.022, -0.012); const q = hd(new THREE.Mesh(new THREE.SphereGeometry(0.066, 14, 10), hair)); q.position.set(0.02, hy + 0.12, 0.06); q.scale.set(1.6, 0.75, 1); break }
      case 'messy': { const c = hd(new THREE.Mesh(new THREE.SphereGeometry(0.138, 22, 16, 0, Math.PI * 2, 0, Math.PI / 2.3), hair)); c.position.set(0, hy + 0.02, -0.012); for (let i = 0; i < 6; i++) { const t = hd(new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.08, 6), hair)); t.position.set(-0.09 + i * 0.036, hy + 0.13, -0.02 + (i % 2) * 0.04); t.rotation.z = (i - 2.5) * 0.28 } break }
      case 'bob': { const c = hd(new THREE.Mesh(new THREE.SphereGeometry(0.145, 22, 16, 0, Math.PI * 2, 0, Math.PI / 1.62), hair)); c.position.set(0, hy + 0.02, -0.016); const fr = hd(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.04, 0.05), hair)); fr.position.set(0, hy + 0.085, 0.1); break }
      case 'undercut': { const c = hd(new THREE.Mesh(new THREE.SphereGeometry(0.134, 22, 16, 0, Math.PI * 2, 0, Math.PI / 2.8), hair)); c.position.set(0, hy + 0.04, -0.006); c.scale.set(1, 0.85, 1); break }
      case 'waves': { const c = hd(new THREE.Mesh(new THREE.SphereGeometry(0.142, 22, 16, 0, Math.PI * 2, 0, Math.PI / 2.1), hair)); c.position.set(0, hy + 0.016, -0.012); const b = hd(new THREE.Mesh(new THREE.CapsuleGeometry(0.115, 0.24, 6, 14), hair)); b.position.set(0, hy - 0.17, -0.065); b.scale.set(1.12, 1, 0.58); break }
    }
    if (f.glasses) { const gm = this.std('#0d0d0f', 0.3, 0.4); [-0.044, 0.044].forEach(x => { const r = hd(new THREE.Mesh(new THREE.TorusGeometry(0.027, 0.005, 6, 18), gm)); r.position.set(x, hy + 0.012, 0.125) }); const b = hd(new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.005, 0.005), gm)); b.position.set(0, hy + 0.015, 0.128) }
    if (f.beard) { const b = hd(new THREE.Mesh(new THREE.SphereGeometry(0.112, 18, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2.4), hair)); b.position.set(0, hy - 0.02, 0.022) }
    if (f.headset) { const h = hd(new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.01, 6, 24, Math.PI), this.std('#26262b', 0.4))); h.position.set(0, hy + 0.02, 0); [-1, 1].forEach(sd => { const c = hd(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.02, 14), this.std('#26262b', 0.4))); c.rotation.z = Math.PI / 2; c.position.set(sd * 0.135, hy, 0) }) }
    if (f.earrings) [-1, 1].forEach(sd => { const e = hd(new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), this.std('#caa56a', 0.3, 1))); e.position.set(sd * 0.12, hy - 0.05, 0) })
    if (f.toque) { const w = this.std('#f6f4f0', 0.8); const band = hd(new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.08, 22), w)); band.position.set(0, hy + 0.1, 0); const puff = hd(new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.125, 0.2, 22), w)); puff.position.set(0, hy + 0.24, 0); const top = hd(new THREE.Mesh(new THREE.SphereGeometry(0.17, 22, 12, 0, Math.PI * 2, 0, Math.PI / 2), w)); top.position.set(0, hy + 0.34, 0); top.scale.y = 0.55 }
    if (!this.o.touch) root.traverse(o => { if ((o as THREE.Mesh).isMesh) o.castShadow = true })
    return { root, inner, legL: L.hip, legR: R.hip, kneeL: L.knee, kneeR: R.knee, armL: AL.sh, armR: AR.sh, elbowL: AL.el, elbowR: AR.el, head }
  }
  private person(id: AgentKey): Body {
    const L = LOOKS[id]
    const parts = this.figure({ skin: L.skin, hair: L.hair, hairStyle: L.hairStyle, outfit: L.outfit, inner: L.inner, trouser: id === 'iris' ? '#2a2c33' : id === 'leo' ? '#2b3140' : '#16181d', shoe: id === 'leo' ? '#e9e6e0' : '#0f0f12', collar: L.collar, glasses: L.glasses, beard: L.beard, headset: L.headset, earrings: L.earrings })
    const { root } = parts
    // a soft ring in their colour so you can pick them out
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.33, 56), this.glow(L.accent, 1.3, 0.85)); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.012; root.add(ring)
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.3, 40), this.glow(L.accent, 0.8, 0.1)); disc.rotation.x = -Math.PI / 2; disc.position.y = 0.01; root.add(disc)
    this.contact(root, 0, 0, 0.7, 0.7, 0.45).position.set(0, 0.013, 0)
    root.userData.hit = id; this.hits.push(root)
    this.scene.add(root)
    return { ...parts, id, ring, spot: spotFor(id, 'away'), pos: [11.5, OUT_Y], path: null, seg: 0, face: 0, phase: rnd(id) * 6 }
  }

  private faceOf(sp: Spot) {
    if (sp.key.startsWith('desk')) return Math.PI
    if (sp.key.startsWith('cafe')) return sp.x < 4 ? Math.PI / 2 : -Math.PI / 2
    if (sp.key.startsWith('coffee')) return -Math.PI / 2
    if (sp.key.startsWith('standup')) return Math.atan2(HOLO[0] - sp.x, HOLO[1] - sp.y)
    if (sp.key.startsWith('review')) return Math.PI
    if (sp.key.startsWith('board')) return sp.y < 11 ? 0 : Math.PI
    if (sp.key.startsWith('games')) return sp.y < 9 ? 0 : Math.PI
    return 0
  }
  private atWork(id: AgentKey) { const a = this.plans.get(id)?.act; return a === 'desk' || a === 'work' || a === 'wrap' }
  private clampOut(p: Pt[]): Pt[] { return p.map(([x, y]) => [x, Math.min(y, OUT_Y)] as Pt) }

  private replan() {
    const t = this.state.t, ids = new Set(this.state.team.map(m => m.id))
    for (const [id, b] of this.bodies) if (!ids.has(id)) { this.scene.remove(b.root); this.bodies.delete(id) }
    for (const id of ORDER) {
      if (!ids.has(id)) { this.plans.delete(id); continue }
      const p = plan(id, t, this.state.team.find(m => m.id === id)?.job), spot = spotFor(id, p.act, p.target)
      this.plans.set(id, { act: p.act, spot })
      let b = this.bodies.get(id)
      if (!b) { b = this.person(id); this.bodies.set(id, b); b.spot = spot; b.pos = spot.zone === 'out' ? [11.5, OUT_Y] : [spot.x, spot.y]; b.face = this.faceOf(spot); continue }
      if (b.spot.key === spot.key) continue
      const from: Spot = b.path ? { ...b.spot, key: 'mid', x: b.pos[0], y: b.pos[1], zone: 'atrium' } : b.spot
      const path = this.clampOut(b.path ? [[b.pos[0], b.pos[1]], [11.6, CORR], ...exitPath(spot).reverse()] : route(from, spot))
      b.spot = spot; b.path = path; b.seg = 0; b.pos = [path[0][0], path[0][1]]
    }
  }

  // ---------- light through the day ----------
  private lighting(hour: number) {
    const sky = skyAt(hour), dark = sky.dark, day = 1 - Math.min(1, dark / 0.56)
    // the room is the subject: a warm dark surround, and the sky only through the glass
    this.scene.background = new THREE.Color('#0b0a09')
    this.scene.fog = null
    if (this.dyn.sky) { const old = this.dyn.sky.map; this.dyn.sky.map = vertical([[0, sky.top], [0.7, sky.low], [1, new THREE.Color(sky.low).lerp(new THREE.Color('#ffffff'), 0.15).getStyle()]], 4, 256); this.dyn.sky.color.setScalar(0.1 + day * 0.16); this.dyn.sky.needsUpdate = true; old?.dispose() }
    this.scene.environmentIntensity = 0.12 + day * 0.14
    const sun = this.dyn.sun, warm = hour < 9 || hour > 16.5
    sun.intensity = Math.max(0, day * 1.2 - 0.1); sun.color.set(warm ? '#ffcf9c' : '#fff1dc')
    const a = ((hour - 6) / 12) * Math.PI
    sun.position.copy(V(W / 2 - Math.cos(a) * 12, D + 16, 18 + Math.sin(Math.max(0, a)) * 18)) // from behind the viewer, so no glare bounces back off the marble
    this.dyn.hemi.intensity = 0.4 + day * 0.3
    if (this.dyn.fill) this.dyn.fill.intensity = 4 + (1 - day) * 7
    this.dyn.lamps.forEach(m => m.color.set(new THREE.Color('#ffd59a').multiplyScalar(0.6 + (1 - day) * 2.2)))
    this.renderer.toneMappingExposure = 1.0 + (1 - day) * 0.15
    if (this.bloom) this.bloom.strength = 0.14 + (1 - day) * 0.14
    this.dark = 1 - day
  }
  private dark = 0
  private camDist = 40
  private lastNudge = 0

  // ---------- labels ----------
  private tag(key: string, at: THREE.Vector3, cls: string, onClick?: () => void) {
    let t = this.tags.get(key)
    if (!t) {
      const outer = document.createElement('div'); outer.className = 'o3-anchor'
      const el = document.createElement('div'); el.className = cls; outer.appendChild(el)
      if (onClick) { el.addEventListener('click', onClick); el.style.pointerEvents = 'auto' }
      const obj = new CSS2DObject(outer); obj.position.copy(at); this.scene.add(obj)
      t = { obj, el, key: '' }; this.tags.set(key, t)
    }
    return t
  }
  private updateTags() {
    const byId = new Map(this.state.team.map(m => [m.id, m]))
    for (const [i, id] of ORDER.entries()) {
      const m = byId.get(id), o = OFF[id]
      if (!m) { const t = this.tags.get(id); if (t) { this.scene.remove(t.obj); this.tags.delete(id) } continue }
      const t = this.tag(id, V((o.x0 + o.x1) / 2, 2.0, 1.72), 'o3-tag', () => this.o.onOpen(id)); t.obj.center.set(0.5, 1) // taller labels grow up, not down over their desk
      const b = this.bodies.get(id), act = this.plans.get(id)?.act || 'away'
      const [lbl, dot] = b?.path ? ['On the move', '#ffffff'] : actLabel(act, this.state.t)
      const j = m.job, key = `${m.name}|${lbl}|${m.count}|${m.score}|${j ? `${j.client}|${j.text}|${j.mins}|${j.more}` : ''}`, esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;')
      if (t.key !== key) {
        t.key = key; t.el.style.setProperty('--ag', LOOKS[id].accent); t.el.classList.toggle('is-working', j?.state === 'working'); t.el.classList.toggle('is-done', j?.state === 'done')
        t.el.innerHTML = `<i style="background:${dot}"></i><b>${NICK[id]}</b><em>${m.count || ''}</em>${j?.state === 'working' ? `<span class="is-job"><strong>${esc(j.client)}</strong> ${esc(j.text)}</span><small>${j.mins < 1 ? 'Just started' : `Working · ${jobAge(j)}`}${j.more ? ` · +${j.more} more` : ''}</small>` : j ? '<small>Just finished</small>' : `<span>${SHORT[id]} · ${lbl}</span>`}${m.score != null && !j ? `<u><s style="width:${Math.max(4, Math.min(100, m.score))}%"></s></u>` : ''}`
      }
    }
    const cafe = this.tag('cafe', V(2.4, 7.4, WALL + 0.5), 'o3-tag is-place')
    const onBreak = [...this.plans.values()].filter(p => p.act === 'lunch' || p.act === 'coffee').length
    const ck = `c${onBreak}${this.anim.chef?.root.visible}`; if (cafe.key !== ck) { cafe.key = ck; cafe.el.innerHTML = `<i style="background:${onBreak ? '#f5c451' : '#5b6270'}"></i><b>Chef's kitchen</b><span>${onBreak ? `${onBreak} at the table` : 'Private chef in · open 24 hours'}</span>` }
    const core = this.tag('core', V(HOLO[0], HOLO[1], WALL + 0.55), 'o3-tag is-core', () => this.o.onCore())
    const st = this.state.status || 'Standing by'; if (core.key !== st) { core.key = st; core.el.innerHTML = `<i></i><b>Jarvis</b><span>${JARVIS_NICK} · ${st.replace(/</g, '&lt;')}</span>` }
    const board = this.tag('board', V(22.0, 8.3, 3.4), 'o3-tag is-place')
    const inMeet = [...this.plans.values()].filter(p => p.act === 'meet').length
    const bk = `b${inMeet}`; if (board.key !== bk) { board.key = bk; board.el.innerHTML = `<i style="background:${inMeet ? '#7cc0ff' : '#5b6270'}"></i><b>Boardroom</b><span>${inMeet ? `In session · ${inMeet}` : 'Client review 3:30'}</span>` }
    // the live line: their latest real work, over their head (or their office when they're out)
    const live = this.state.live && byId.get(this.state.live.id) ? this.state.live : null
    if (!live) { if (this.bubble) { this.scene.remove(this.bubble.obj); this.bubble = null } }
    else {
      if (!this.bubble) { const el = document.createElement('div'); el.className = 'o3-bubble'; el.style.pointerEvents = 'auto'; const obj = new CSS2DObject(el); this.scene.add(obj); this.bubble = { obj, el, key: '' } }
      const k = live.id + live.text
      if (this.bubble.key !== k) { this.bubble.key = k; this.bubble.el.style.setProperty('--ag', LOOKS[live.id].accent); this.bubble.el.innerHTML = `<b>${byId.get(live.id)!.name}</b><span>${live.text.replace(/</g, '&lt;')}</span>`; this.bubble.el.onclick = () => this.o.onOpen(live.id); this.bubble.el.classList.remove('is-in'); void this.bubble.el.offsetWidth; this.bubble.el.classList.add('is-in') }
      this.bubble.obj.userData.id = live.id
    }
  }

  // ---------- the loop ----------
  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop)
    if (document.hidden || this.state.paused) { this.last = now; return }
    const minGap = this.o.touch ? 32 : 0
    if (now - this.last < minGap) return
    const dt = Math.min(0.1, (now - (this.last || now)) / 1000); this.last = now; this.clock += dt
    this.step(dt)
    this.controls.update()
    this.draw()
    this.css.render(this.scene, this.camera)
    if (now - this.lastNudge > 400) { this.lastNudge = now; this.nudge() }
    this.watch(dt)
  }

  private step(dt: number) {
    const t = this.clock, speed = this.state.speed
    // people
    let arrived = false
    for (const b of this.bodies.values()) {
      if (b.path) {
        let left = speed * 1.35 * dt
        while (left > 0 && b.path) {
          const n = b.path[b.seg + 1]
          if (!n) { b.pos = b.spot.zone === 'out' ? [11.5, OUT_Y] : [b.spot.x, b.spot.y]; b.path = null; b.face = this.faceOf(b.spot); arrived = true; break }
          const dx = n[0] - b.pos[0], dy = n[1] - b.pos[1], dist = Math.hypot(dx, dy)
          if (dist > 0.001) b.face = Math.atan2(dx, dy)
          if (dist <= left) { b.pos = [n[0], n[1]]; b.seg++; left -= dist } else { b.pos = [b.pos[0] + (dx / dist) * left, b.pos[1] + (dy / dist) * left]; left = 0 }
        }
      }
      const walking = !!b.path, out = !walking && b.spot.zone === 'out'
      b.root.visible = !out
      if (out) continue
      const sitting = !walking && b.spot.pose === 'sit'
      b.root.position.copy(V(b.pos[0], b.pos[1], 0))
      // turn smoothly toward where they're facing
      let diff = b.face - b.root.rotation.y; diff = Math.atan2(Math.sin(diff), Math.cos(diff)); b.root.rotation.y += diff * Math.min(1, dt * 8)
      b.phase += dt * (walking ? 7.5 * Math.min(2.5, Math.sqrt(speed)) : 1)
      const sw = walking ? Math.sin(b.phase) * 0.55 : 0
      b.inner.position.y = sitting ? -0.43 : walking ? Math.abs(Math.cos(b.phase)) * 0.025 : Math.sin(t * 1.6 + b.phase) * 0.003
      b.legL.rotation.x = sitting ? -Math.PI / 2 : sw; b.legR.rotation.x = sitting ? -Math.PI / 2 : -sw
      b.kneeL.rotation.x = sitting ? Math.PI / 2 : walking ? Math.max(0, sw) * 1.1 : 0; b.kneeR.rotation.x = sitting ? Math.PI / 2 : walking ? Math.max(0, -sw) * 1.1 : 0
      const typing = sitting && b.spot.key.startsWith('desk') && this.atWork(b.id)
      const armBase = typing ? -0.45 : sitting ? -0.3 : 0.04
      b.armL.rotation.x = armBase + (walking ? -sw * 0.7 : 0); b.armR.rotation.x = armBase + (walking ? sw * 0.7 : 0)
      b.armL.rotation.z = -0.05; b.armR.rotation.z = 0.05
      b.elbowL.rotation.x = typing ? -1.05 + Math.sin(t * 9 + b.phase) * 0.05 : sitting ? -0.9 : walking ? -0.3 : -0.12
      b.elbowR.rotation.x = typing ? -1.05 + Math.sin(t * 9 + b.phase + 2) * 0.05 : sitting ? -0.9 : walking ? -0.3 : -0.12
      b.head.rotation.y = walking ? 0 : Math.sin(t * 0.3 + b.phase) * 0.15
      const talked = this.state.talking.includes(b.id)
      b.ring.scale.setScalar(talked ? 1.15 + Math.sin(t * 6) * 0.08 : this.plans.get(b.id)?.act === 'work' ? 1.12 + Math.sin(t * 2.2) * 0.1 : 1)
    }
    if (arrived) this.updateTags()
    // Jarvis
    const st = this.state.status.toLowerCase(), listening = /listening/.test(st), speaking = /speaking/.test(st), thinking = /checking|thinking/.test(st)
    const pace = speaking ? 2.2 : listening ? 1.7 : thinking ? 3 : 1
    this.anim.rings.forEach((r, i) => { r.rotation.z += dt * (i % 2 ? -0.5 : 0.35) * pace })
    this.anim.dots.forEach((d, i) => { const r = [1.0, 0.72, 1.0, 0.45][i], z = [1.35, 1.9, 1.35, 2.45][i], a = t * [0.9, -1.3, 0.6, 1.7][i] * pace + i * 1.7; d.position.set(Math.cos(a) * r, z + Math.sin(a * 2) * 0.03, Math.sin(a) * r) })
    if (this.anim.halo) { const k = speaking ? 1.9 + Math.sin(t * 9) * 0.25 : listening ? 2.0 : 1.6 + Math.sin(t * 1.4) * 0.08; this.anim.halo.scale.set(k, k, 1) }
    if (this.anim.coreLight) this.anim.coreLight.intensity = (speaking ? 3 : listening ? 2.6 : 1.2) + Math.sin(t * 2) * 0.2
    this.anim.leds.forEach((m, i) => { m.opacity = 0.75 + Math.sin(t * (0.6 + i * 0.13) + i) * 0.25 }) // the server lights breathe; they never blink
    // light pools follow whoever is at their desk
    for (const p of this.dyn.pools) {
      if (!p.id) { p.mat.opacity = (0.04 + this.dark * 0.6) * (p.k ?? 1); continue }
      const b = this.bodies.get(p.id), here = !!b && !b.path && b.spot.key === `desk:${p.id}`
      p.mat.opacity += ((here ? 0.25 + this.dark * 0.65 : 0) - p.mat.opacity) * Math.min(1, dt * 3)
    }
    // snow drifts down past the glass
    if (this.anim.snow?.visible) {
      const a = this.anim.snow.geometry.getAttribute('position') as THREE.BufferAttribute, arr = a.array as Float32Array
      for (let i = 0; i < arr.length; i += 3) { arr[i + 1] -= dt * (0.6 + (i % 7) * 0.06); arr[i] += Math.sin(t + i) * dt * 0.12; if (arr[i + 1] < -1) arr[i + 1] = 8 }
      a.needsUpdate = true
    }
    // office doors swing in as someone comes through
    for (const d of this.doors) {
      let near = false
      for (const b of this.bodies.values()) if (b.path && b.root.visible && Math.abs(b.pos[0] - d.x) < 0.9 && Math.abs(b.pos[1] - DEPTH) < 1.3) { near = true; break }
      d.open += ((near ? 1.35 : 0) - d.open) * Math.min(1, dt * 5); d.pivot.rotation.y = -d.open
    }
    this.stepDog(dt, t)
    // the waterfall, the fire, the twinkling lights
    this.anim.water?.forEach((w, i) => { w.offset.y += dt * (i ? 0.75 : 0.5) })
    if (this.anim.fire) { const fl = 0.88 + Math.sin(t * 1.3) * 0.03 + Math.sin(t * 2.1) * 0.02; /* a slow glow: a fast one made the whole lounge flicker */ this.anim.fire.tex.offset.x += dt * 0.05; this.anim.fire.mats.forEach((m, i) => { m.opacity = i ? 0.6 + Math.sin(t * 1.6 + 1) * 0.06 : fl }); if (this.anim.fire.light) this.anim.fire.light.intensity = 1.4 * fl + this.dark * 0.8; this.anim.fire.pool.opacity = (0.08 + this.dark * 0.12) * fl }
    this.anim.twinkle.forEach((m, i) => { const k = 2.3 + Math.sin(t * (0.5 + (i % 2) * 0.3) + i) * 0.25; m.color.set(i % 2 ? '#fff2d6' : '#ffd59a').multiplyScalar(k) })
    // the chef works service on weekdays
    if (this.anim.chef) {
      const d = this.state.t, m = d.getHours() * 60 + d.getMinutes(), wk = d.getDay() > 0 && d.getDay() < 6
      this.anim.chef.root.visible = true; void wk
      this.stepService(m, dt, t)
      if (this.receptionist) {
        const r = this.receptionist, cyc = t % 18, waving = cyc > 14
        r.head.rotation.y = Math.sin(t * 0.4) * 0.35
        r.armR.rotation.x = waving ? -2.6 : -0.35; r.armR.rotation.z = waving ? 0.25 + Math.sin(t * 9) * 0.25 : 0.05; r.elbowR.rotation.x = waving ? -0.3 : -1.1
        r.armL.rotation.x = -0.35; r.elbowL.rotation.x = -1.1
      }
    }
    // a rally when both players are at the table
    if (this.anim.ball) {
      const pl = [...this.bodies.values()].filter(b => !b.path && b.spot.zone === 'games')
      if (pl.length >= 2) {
        const ph = (t * 0.9) % 2, f = ph < 1 ? ph : 2 - ph, y = 7.62 + f * 2.5, bounce = Math.abs(Math.sin(f * Math.PI * 2)) * 0.32
        this.anim.ball.position.copy(V(9.91 + Math.sin(t * 1.3) * 0.25, y, 0.78 + bounce)); this.anim.ball.visible = true
        pl.forEach(b => { const near = b.pos[1] < 9 ? 1 - f : f; b.armR.rotation.x = -0.6 - near * 0.9 * Math.abs(Math.sin(t * 3)) })
      } else this.anim.ball.visible = false
    }
    // the bubble rides above its owner
    if (this.bubble) {
      const id = this.bubble.obj.userData.id as AgentKey, b = this.bodies.get(id)
      if (b && b.root.visible) this.bubble.obj.position.copy(V(b.pos[0], b.pos[1], b.spot.pose === 'sit' && !b.path ? 1.95 : 2.3))
      else { const o = OFF[id]; this.bubble.obj.position.copy(V((o.x0 + o.x1) / 2, 2, 2.4)) }
    }
    // a slow camera drift when nobody's touching it (desktop only)
    this.controls.autoRotate = false
    // easing back to the front view after a reset
    if (this.home && this.homeT < 1) { this.homeT = Math.min(1, this.homeT + dt * 1.8); const k = 1 - Math.pow(1 - this.homeT, 3); this.camera.position.lerpVectors(this.home.fromPos, this.home.pos, k); this.controls.target.lerpVectors(this.home.fromTarget, this.home.target, k) }
  }

  // keep the labels from sitting on top of each other: lift any that overlap one nearer the floor
  private nudge() {
    // the anchor is never lifted, so its box is where the label would sit: measure that and only touch
    // a label when its lift really changes (resetting them all each time restarted their transitions)
    const stage = this.host.getBoundingClientRect(), ceiling = stage.top + 6, mid = stage.left + stage.width / 2 // outer labels keep their spot; the middle ones lift
    const boxes = [...this.tags.values()].map(t => ({ t, r: t.obj.element.getBoundingClientRect() })).filter(b => b.r.width > 0).sort((a, b) => +b.t.el.classList.contains('is-working') - +a.t.el.classList.contains('is-working') || (Math.abs(b.r.bottom - a.r.bottom) > 4 ? b.r.bottom - a.r.bottom : Math.abs(b.r.left + b.r.width / 2 - mid) - Math.abs(a.r.left + a.r.width / 2 - mid)))
    const placed: DOMRect[] = []
    for (const b of boxes) {
      let top = b.r.top, lift = 0
      for (let pass = 0; pass < 6; pass++) {
        const hit = placed.find(p => b.r.left < p.right + 4 && b.r.right > p.left - 4 && top < p.bottom + 3 && top + b.r.height > p.top - 3)
        if (!hit) break
        const need = top + b.r.height - (hit.top - 4); lift += need; top -= need
      }
      lift = Math.max(0, Math.min(lift, b.r.top - ceiling)); top = b.r.top - lift // never off the top of the stage
      const was = b.t.lift ?? 0, next = Math.round(lift)
      if (Math.abs(next - was) > 2 || (!next && was)) { b.t.lift = next; b.t.el.style.setProperty('--lift', `${next}px`) }
      placed.push(new DOMRect(b.r.left, top, b.r.width, b.r.height))
    }
  }

  // if frames run slow, drop the resolution, then hand back to the 2D office
  private watch(dt: number) {
    if (this.quality >= 2) return
    this.frameTimes.push(dt)
    if (this.frameTimes.length < 90) return
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length; this.frameTimes = []
    const target = this.o.touch ? 1 / 22 : 1 / 30
    if (avg > target) {
      this.quality++
      if (this.quality === 1) { this.renderer.setPixelRatio(1); this.resize(); if (this.bloom) { this.composer = null; this.bloom = null } }
      else this.o.onSlow()
    } else if (this.frameTimes.length === 0 && this.clock > 20) this.quality = 2
  }
}
