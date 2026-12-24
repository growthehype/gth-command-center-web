import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/**
 * The people in the office, modelled in code: smooth lofted tailoring, sculpted heads,
 * hair and beards that follow the skull with a clean edge. Creative agency, not boardroom (Omar, Dec 23, 2026):
 * chore jackets, denim, knits, good beards, sneakers. Professional, but cool.
 */
export type HairStyle = 'side' | 'fade' | 'swept' | 'bun' | 'long' | 'bob' | 'afro' | 'flattop' | 'mane' | 'waves' | 'hijab'
export type Fig = {
  skin: string; hair: string; hairStyle: HairStyle; woman?: boolean; glam?: boolean
  jacket: string; top: string; belt?: boolean; eyes?: string; neck: 'scoop' | 'shirt' | 'knit' | 'crew' | 'shell' | 'tie'; trouser: string; shoe: string
  beard?: 'full' | 'short' | 'stubble'; moustache?: boolean; glasses?: 'round' | 'square' | 'shades' | 'tinted'; earrings?: boolean; square?: string; tie?: string; vest?: string
  /** blazer (default), overshirt worn open, zip bomber, or a crewneck knit */
  wear?: 'blazer' | 'overshirt' | 'bomber' | 'biker' | 'knit'
  /** second colour for the sleeves (varsity), a shearling collar and cuffs, a hat, a neckerchief */
  sleeves?: string; fur?: string; hat?: { kind: 'fedora' | 'western'; color: string; band: string }; scarf?: string; pendant?: boolean
  shoes?: 'sneaker' | 'boot'; rolled?: boolean; beanie?: string; headphones?: boolean; chain?: boolean; hoops?: boolean
  chef?: boolean
}
export type Parts = { root: THREE.Group; inner: THREE.Group; legL: THREE.Group; legR: THREE.Group; kneeL: THREE.Group; kneeR: THREE.Group; armL: THREE.Group; armR: THREE.Group; elbowL: THREE.Group; elbowR: THREE.Group; head: THREE.Group; lids: THREE.Group[] }
type Std = (color: string, rough?: number, metal?: number) => THREE.MeshStandardMaterial
type P3 = [number, number, number]
type Ring = { y: number; rx: number; rz: number; x?: number; z?: number }

const cl = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const ss = (a: number, b: number, v: number) => { const t = cl((v - a) / (b - a)); return t * t * (3 - 2 * t) }
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const ga = (v: number, s: number) => Math.exp(-(v * v) / (2 * s * s))
const tone = (c: string, k: number) => { const x = new THREE.Color(c); if (k <= 1) x.multiplyScalar(k); else x.lerp(new THREE.Color('#ffffff'), k - 1); return '#' + x.getHexString() }
// a smooth line through points sorted by x
const curve = (pts: [number, number][]) => (v: number) => {
  if (v <= pts[0][0]) return pts[0][1]
  for (let i = 1; i < pts.length; i++) if (v <= pts[i][0]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], t = (v - x0) / (x1 - x0); return mix(y0, y1, t * t * (3 - 2 * t)) }
  return pts[pts.length - 1][1]
}

/** A surface from a grid of points. wrap joins the last column to the first, so the shading has no seam. */
function grid(rows: number, cols: number, f: (r: number, c: number) => P3, wrap = false, flip = false) {
  const pos: number[] = [], idx: number[] = []
  for (let r = 0; r <= rows; r++) for (let c = 0; c < (wrap ? cols : cols + 1); c++) pos.push(...f(r / rows, c / cols))
  const n = wrap ? cols : cols + 1
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const a = r * n + c, b = r * n + ((c + 1) % n), d = a + n, e = b + n
    if (flip) idx.push(a, b, d, b, e, d); else idx.push(a, d, b, b, d, e)
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals()
  return g
}
/** The size of a lofted shape at height y, eased between its rings. */
const at = (rings: Ring[], y: number) => {
  const R = rings; let i = 1; while (i < R.length - 1 && y > R[i].y) i++
  const p1 = R[i - 1], p2 = R[i], p0 = R[Math.max(0, i - 2)], p3 = R[Math.min(R.length - 1, i + 1)], t = cl((y - p1.y) / (p2.y - p1.y || 1))
  const h = (a: number, b: number, c: number, d: number) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
  return { rx: Math.max(0.0005, h(p0.rx, p1.rx, p2.rx, p3.rx)), rz: Math.max(0.0005, h(p0.rz, p1.rz, p2.rz, p3.rz)), x: h(p0.x || 0, p1.x || 0, p2.x || 0, p3.x || 0), z: h(p0.z || 0, p1.z || 0, p2.z || 0, p3.z || 0) }
}
// rings run from the bottom up; crease adds a pressed front edge to trousers
function loft(rings: Ring[], seg: number, rows: number, crease = 0, sq = 1) {
  const y0 = rings[0].y, y1 = rings[rings.length - 1].y
  return grid(rows, seg, (r, c) => {
    const y = mix(y0, y1, r), s = at(rings, y), a = c * Math.PI * 2, sx = Math.sin(a), cz = Math.cos(a)
    const k = 1 + crease * ga(Math.atan2(sx, cz), 0.16)
    return [s.x + Math.sign(sx) * Math.pow(Math.abs(sx), sq) * s.rx, y, s.z + Math.sign(cz) * Math.pow(Math.abs(cz), sq) * s.rz * k]
  }, true, true)
}

// ---------- the head ----------
const RX = 0.1, RY = 0.136, RZ = 0.115
/** A point on the head for a direction. Narrower at the jaw, a soft chin, brow, nose and eye sockets. */
function headAt(nx: number, ny: number, nz: number, w: number): P3 {
  let x = nx * RX, z = nz * RZ; const y = ny * RY * (w === 2 && ny < 0 ? 0.93 : 1), dn = ss(0.05, 1, -ny), fr = cl(nz * 1.6)
  x *= 1 - (w === 2 ? 0.36 : w ? 0.3 : 0.19) * Math.pow(dn, w === 2 ? 1.5 : 1.7); if (w === 2) x *= 1 + 0.03 * ga(ny + 0.2, 0.22); x *= 1 + 0.035 * ga(ny - 0.35, 0.35)
  if (nz < 0) z *= 1 + 0.1 * ga(ny - 0.25, 0.45) - 0.36 * dn
  z += fr * (0.013 * ga(y + 0.122, 0.022) * ga(x, 0.03) - 0.004 * ga(y + 0.094, 0.01) * ga(x, 0.03))
  z -= fr * 0.0075 * ga(y - 0.006, 0.016) * ga(Math.abs(x) - 0.037, 0.019)
  z += fr * 0.003 * ga(y - 0.032, 0.012) * ga(Math.abs(x) - 0.034, 0.024)
  z += fr * 0.0035 * ga(y + 0.03, 0.022) * ga(Math.abs(x) - 0.052, 0.018)
  // nose
  const np = ss(0.026, -0.024, y) * ss(-0.046, -0.031, y)
  z += w === 2 ? fr * (0.0135 * np * ga(x, mix(0.0052, 0.0072, ss(0.01, -0.03, y))) + 0.003 * ga(y + 0.026, 0.008) * ga(x, 0.0085) + 0.0028 * ga(y + 0.031, 0.007) * ga(Math.abs(x) - 0.0095, 0.0048)) : fr * ((w ? 0.02 : 0.024) * np * ga(x, mix(0.0066, 0.0098, ss(0.01, -0.03, y))) + 0.007 * ga(y + 0.03, 0.0085) * ga(Math.abs(x) - 0.0115, 0.0055))
  // lips sit on a slight rise
  z += fr * 0.004 * ga(y + 0.066, 0.014) * ga(x, 0.024)
  return [x, y, z]
}
/** Direction for grid spot (r, c). More columns at the front, where the face is. */
const dir = (r: number, c: number): P3 => { const th = Math.PI * (1 - r), s = c * 2 - 1, a = Math.PI * Math.sign(s) * Math.pow(Math.abs(s), 1.35); return [Math.sin(th) * Math.sin(a), Math.cos(th), Math.sin(th) * Math.cos(a)] }
/** A layer over the head: thick(x, y, z, angle) is its depth there; zero or less tucks it under the skin, which leaves a clean edge. */
function shell(R: number, C: number, w: number, thick: (x: number, y: number, z: number, a: number) => number) {
  return grid(R, C, (r, c) => {
    const [nx, ny, nz] = dir(r, c === 1 ? 0 : c), p = headAt(nx, ny, nz, w), l = Math.hypot(nx / RX, ny / RY, nz / RZ) || 1
    const t = Math.max(-0.006, thick(p[0], p[1], p[2], Math.atan2(p[0], p[2])))
    return [p[0] + (nx / RX / l) * t, p[1] + (ny / RY / l) * t, p[2] + (nz / RZ / l) * t]
  }, true, true)
}
/** The front of the face at (x, y). */
function faceZ(x: number, y: number, w: number) {
  let nx = x / RX, ny = y / RY, p: P3 = [0, 0, 0]
  for (let i = 0; i < 9; i++) { const nz = Math.sqrt(Math.max(0.01, 1 - nx * nx - ny * ny)); p = headAt(nx, ny, nz, w); nx += (x - p[0]) / RX; ny += (y - p[1]) / RY }
  return p[2]
}
/** A tapered stroke along the face: brows, lips, moustache. h = height, d = depth at the middle. */
function stroke(pts: [number, number][], w: number, h: number, d: number, out: number, taper = 0.8, seg = 18) {
  const c = new THREE.CatmullRomCurve3(pts.map(([x, y]) => new THREE.Vector3(x, y, 0)))
  return grid(seg, 10, (r, k) => {
    const p = c.getPoint(r), tan = c.getTangent(r), e = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(r * 2 - 1), 2.4)), taper), a = k * Math.PI * 2, u = Math.cos(a) * h * e
    const x = p.x - tan.y * u, y = p.y + tan.x * u
    return [x, y, faceZ(cl(x, -0.085, 0.085), y, w) + out + Math.sin(a) * d * e]
  }, true, true)
}

export function buildFigure(f: Fig, std: Std, touch = false, detail = touch ? 0.45 : 0.8): Parts {
  const w = f.glam ? 2 : f.woman ? 1 : 0, q = detail, n = (v: number) => Math.max(6, Math.round(v * q))
  const root = new THREE.Group(), inner = new THREE.Group(); root.add(inner)
  // everything of one material in one joint becomes one mesh
  const bags = new Map<THREE.Object3D, Map<THREE.Material, THREE.BufferGeometry[]>>()
  const add = (par: THREE.Object3D, g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, rot?: P3, sc?: P3) => {
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && !(k === 'color' && m.vertexColors)) g.deleteAttribute(k)
    const o = new THREE.Object3D(); o.position.set(x, y, z); if (rot) o.rotation.set(...rot); if (sc) o.scale.set(...sc); o.updateMatrix(); g.applyMatrix4(o.matrix)
    const b = bags.get(par) || new Map(); bags.set(par, b); const l = b.get(m) || []; b.set(m, l); l.push(g)
  }
  const group = (par: THREE.Object3D, x: number, y: number, z: number) => { const g = new THREE.Group(); g.position.set(x, y, z); par.add(g); return g }
  const tintM = new THREE.MeshStandardMaterial({ color: '#c9762c', roughness: 0.15, transparent: true, opacity: 0.42, depthWrite: false })
  const skin = std(f.skin, 0.58), hair = std(f.hair, 0.62), cloth = std(f.jacket, f.wear === 'biker' ? 0.42 : 0.88), lap = std(tone(f.jacket, f.wear === 'biker' ? 1.05 : 0.9), f.wear === 'biker' ? 0.4 : 0.8), slv = f.sleeves ? std(f.sleeves, 0.6) : cloth, seam = std(tone(f.jacket, 0.55), 0.9)
  const top = std(f.top, 0.82), trouser = std(f.trouser, 0.9), shoe = std(f.shoe, 0.4), sole = std('#0b0b0c', 0.8), button = std(tone(f.jacket, 0.4), 0.45)

  // ---------- body ----------
  const S = w ? 0.91 : 1, wear = f.wear || 'blazer', short = !f.chef && (wear === 'bomber' || wear === 'biker' || wear === 'knit'), zipped = wear === 'bomber' || wear === 'biker', boxy = wear === 'blazer' || f.chef ? 0 : wear === 'knit' ? 0.006 : 0.008
  const rib = std(tone(f.jacket, 0.82), 0.92), hem = f.chef ? 0.8 : short ? 0.862 : wear === 'overshirt' ? 0.83 : 0.79
  const torso: Ring[] = [
    { y: hem, rx: short ? 0.162 : 0.17, rz: short ? 0.12 : 0.116 }, { y: short ? 0.915 : 0.9, rx: short ? 0.176 : 0.168, rz: short ? 0.13 : 0.118 }, { y: 1.06, rx: (w === 2 ? 0.115 : w ? 0.13 : 0.15) + boxy * (w ? 2.4 : 1.6), rz: (w ? 0.092 : 0.104) + boxy },
    { y: 1.2, rx: (w === 2 ? 0.137 : w ? 0.142 : 0.164) + boxy, rz: w === 2 ? 0.108 : w ? 0.105 : 0.114, z: 0.002 }, { y: 1.31, rx: 0.183 * S, rz: 0.12, z: 0.003 }, { y: 1.39, rx: 0.2 * S, rz: 0.11, z: -0.002 },
    { y: 1.437, rx: 0.194 * S, rz: 0.092, z: -0.007 }, { y: 1.476, rx: 0.13 * S, rz: 0.07, z: -0.012 }, { y: 1.506, rx: 0.068, rz: 0.056, z: -0.01 }, { y: 1.512, rx: 0.05, rz: 0.045, z: -0.008 },
  ]
  const SQ = 0.9, front = (x: number, y: number) => { const s = at(torso, y), k = cl(Math.pow(Math.min(0.999, Math.abs(x) / s.rx), 1 / SQ)); return s.z + s.rz * Math.pow(Math.sqrt(1 - k * k), SQ) }
  // cloth lying on the front of the jacket, between two edges, its rim tucked in
  const patch = (y0: number, y1: number, a: (y: number) => number, b: (y: number) => number, lift: number, sd = 1, rows = 20, cols = 8, rim = true) => grid(n(rows), n(cols), (r, c) => {
    const y = mix(y0, y1, r), x = mix(a(y), b(y), c), e = rim ? Math.min(1, Math.min(c, 1 - c) * cols, Math.min(r, 1 - r) * rows) : 1
    return [sd * x, y, front(x, y) + mix(0.0005, lift, e)]
  }, false, sd > 0)
  add(inner, loft(torso, n(48), n(46), 0, SQ), cloth)
  add(inner, loft([{ y: 0.78, rx: 0.04, rz: 0.016 }, { y: 0.82, rx: 0.1, rz: 0.044 }, { y: 0.87, rx: 0.135, rz: 0.076 }, { y: 0.91, rx: 0.147, rz: 0.098 }, { y: 0.95, rx: 0.15, rz: 0.104 }], n(28), n(14)), trouser)
  const yb = f.chef ? 1.12 : 1.17, vw = f.neck === 'knit' ? 0.052 : 0.056
  const V = (y: number) => y < 1.44 ? 0.001 + (vw - 0.001) * Math.pow(cl((y - yb) / (1.44 - yb)), 1.08) : mix(vw, 0.05, cl((y - 1.44) / 0.06))
  const zip = std('#8f9298', 0.35, 0.8)
  if (!f.chef && wear !== 'blazer') {
    if (short) add(inner, grid(n(6), n(96), (rr, c) => { const y = mix(hem - 0.004, 0.908, rr), t = at(torso, y), a = c * Math.PI * 2, k = 1.024 + 0.007 * Math.cos(a * 24), e = (v: number) => Math.sign(v) * Math.pow(Math.abs(v), SQ); return [e(Math.sin(a)) * t.rx * k, y, e(Math.cos(a)) * t.rz * k + t.z] }, true, true), rib)
    if (wear !== 'knit') {
      // worn open over a tee: the tee runs all the way down, the front edges stand proud of it
      const g = curve([[hem, 0.05], [1.05, 0.034], [1.3, 0.04], [1.44, 0.05], [1.5, 0.047]])
      add(inner, patch(short ? 0.906 : hem - 0.002, 1.506, y => -g(y) - 0.002, y => g(y) + 0.002, 0.0018, 1, 34, 12, false), top)
      ;[-1, 1].forEach(sd => {
        add(inner, patch(short ? 0.906 : hem, 1.478, y => g(y) - 0.001, y => g(y) + (zipped ? 0.007 : 0.021), zipped ? 0.006 : 0.0072, sd, 34, 6), zipped ? zip : lap)
        if (wear === 'overshirt') {
          // camp collar, chest pockets with flaps, buttons
          const tip = curve([[1.398, 0.006], [1.418, 0.05], [1.455, 0.045], [1.5, 0.026]])
          if (!f.fur) add(inner, patch(1.398, 1.484, y => g(y) - 0.002, y => g(y) + tip(y), 0.0115, sd, 18, 9), lap)
          add(inner, patch(1.225, 1.335, () => 0.079, () => 0.139 * S, 0.0042, sd, 10, 9), cloth)
          add(inner, patch(1.306, 1.34, () => 0.076, () => 0.142 * S, 0.0072, sd, 6, 9), lap)
          add(inner, patch(0.905, 1.02, () => 0.074, () => 0.142, 0.0042, sd, 10, 9), cloth)
          ;[1.36, 1.27, 1.18, 1.09, 1.0, 0.91].forEach(y => sd > 0 && add(inner, new THREE.CylinderGeometry(0.0055, 0.0055, 0.003, n(12)), button, g(y) + 0.0105, y, front(g(y) + 0.0105, y) + 0.0078, [Math.PI / 2, 0, 0]))
        } else if (wear === 'biker') {
          // wide pointed lapels, a slanted chest zip and a belt loop of a hem
          const lw = curve([[1.235, 0.002], [1.4, 0.075], [1.418, 0.082]]), cw = curve([[1.405, 0.03], [1.425, 0.068], [1.485, 0.04]])
          add(inner, patch(1.235, 1.418, y => g(y) - 0.002, y => g(y) + lw(y), 0.0105, sd, 22, 9), lap)
          add(inner, patch(1.405, 1.486, y => g(y) - 0.002, y => g(y) + cw(y), 0.0155, sd, 14, 9), lap)
          if (sd > 0) add(inner, patch(1.1, 1.215, y => 0.085 + (y - 1.1) * 0.32, y => 0.0895 + (y - 1.1) * 0.32, 0.0045, sd, 12, 3), zip)
          add(inner, patch(0.965, 1.055, y => 0.098 + (y - 0.965) * 0.16, y => 0.1025 + (y - 0.965) * 0.16, 0.0045, sd, 8, 3), zip)
        } else add(inner, patch(0.965, 1.055, y => 0.098 + (y - 0.965) * 0.16, y => 0.104 + (y - 0.965) * 0.16, 0.0036, sd, 8, 3), seam)
      })
    }
  } else if (!f.chef) {
    // what's under the blazer
    if (f.neck === 'scoop') add(inner, patch(1.352, 1.505, y => -V(y) - 0.0012, y => V(y) + 0.0012, 0.0014, 1, 14, 10, false), skin)
    add(inner, patch(yb, f.neck === 'scoop' ? 1.362 : 1.505, y => -V(y) - 0.0012, y => V(y) + 0.0012, 0.0022, 1, 26, 10, false), f.neck === 'tie' || f.neck === 'shirt' ? std(tone(f.top, 0.93), 0.82) : top)
    const L = curve([[yb - 0.005, 0.004], [yb + 0.06, 0.02], [1.375, w ? 0.036 : 0.043], [1.392, w ? 0.04 : 0.047]]), K = curve([[1.386, 0.012], [1.402, 0.03], [1.45, 0.03], [1.5, 0.024]])
    ;[-1, 1].forEach(sd => {
      add(inner, patch(yb - 0.004, 1.39, y => Math.max(0, V(y) - 0.002), y => V(y) + L(y), 0.0085, sd, 26, 9), lap)
      add(inner, patch(1.39, 1.497, y => V(y) - 0.002, y => V(y) + K(y), 0.008, sd, 14, 7), lap)
      add(inner, patch(0.94, 0.957, () => 0.066, () => 0.128, 0.004, sd, 4, 8), lap) // pocket flap
    })
    const fr = curve([[0.79, 0.009], [0.9, 0.0035], [yb, 0.0015]])
    add(inner, patch(0.795, yb, y => -fr(y) * 0.2 - 0.001, y => fr(y) - 0.0002 + 0.001, 0.0016, 1, 18, 2, false), seam)
    ;(f.belt ? [yb - 0.012] : [yb - 0.012, yb - 0.1]).forEach(y => add(inner, new THREE.CylinderGeometry(0.0085, 0.0085, 0.004, n(16)), button, -0.006, y, front(0.006, y) + 0.003, [Math.PI / 2, 0, 0]))
    add(inner, patch(1.322, 1.334, () => 0.082, () => 0.128, 0.0045, 1, 4, 8), lap)
    if (f.square) add(inner, patch(1.332, 1.35, () => 0.085, () => 0.125, 0.0038, 1, 6, 8), std(f.square, 0.8))
    if (f.vest) {
      // a waistcoat: closed below, a short V that shows the shirt and tie
      const vc = std(f.vest, 0.86), vb = std(tone(f.vest, 0.45), 0.45), open = (y: number) => Math.max(0.0004, (y - 1.245) * 0.3)
      ;[-1, 1].forEach(sd => add(inner, patch(yb + 0.004, 1.43, y => Math.min(open(y), V(y)), y => V(y) + 0.0012, 0.0074, sd, 26, 8), vc))
      ;[1.2, 1.236].forEach(y => add(inner, new THREE.SphereGeometry(0.0052, n(12), n(8)), vb, 0, y, front(0, y) + 0.0082, undefined, [1, 1, 0.5]))
    }
    if (f.belt) {
      const bt = [1.034, 1.066].map(y => { const t = at(torso, y); return { y, rx: t.rx + 0.0045, rz: t.rz + 0.0045, z: t.z } }), gold = std('#caa56a', 0.3, 1)
      add(inner, loft([{ ...bt[0], rx: bt[0].rx - 0.006, rz: bt[0].rz - 0.006 }, ...bt, { ...bt[1], rx: bt[1].rx - 0.006, rz: bt[1].rz - 0.006 }], n(48), n(8), 0, SQ), std('#121113', 0.45))
      add(inner, new THREE.TorusGeometry(0.0165, 0.003, 8, n(30)), gold, 0, 1.05, front(0, 1.05) + 0.0075)
    }
  } else {
    // chef's whites: a crossed front and two rows of buttons
    add(inner, patch(0.86, 1.47, y => -0.055 + (y - 0.86) * 0.03, y => -0.052 + (y - 0.86) * 0.03, 0.0035, 1, 30, 2, false), seam)
    for (const x of [-0.04, 0.045]) for (const y of [1.16, 1.24, 1.32, 1.4]) add(inner, new THREE.SphereGeometry(0.0085, n(12), n(8)), std('#1b1c1f', 0.4), x, y, front(x, y) + 0.003, undefined, [1, 1, 0.55])
    const ap: Ring[] = [{ y: 0.52, rx: 0.192, rz: 0.142 }, { y: 0.8, rx: 0.186, rz: 0.136 }, { y: 1.05, rx: 0.156, rz: 0.112 }]
    add(inner, grid(n(20), n(28), (r, c) => { const y = mix(0.52, 1.05, r), s = at(ap, y), a = mix(-1.75, 1.75, c); return [Math.sin(a) * s.rx, y, Math.cos(a) * s.rz] }, false, true), std('#141416', 0.9))
    add(inner, loft([{ y: 1.035, rx: 0.157, rz: 0.113 }, { y: 1.062, rx: 0.156, rz: 0.112 }], n(32), 3), std('#141416', 0.9))
  }
  // neck, and what sits around it
  add(inner, loft([{ y: 1.47, rx: 0.052, rz: 0.05, z: -0.01 }, { y: 1.53, rx: w ? 0.039 : 0.047, rz: w ? 0.042 : 0.05, z: -0.008 }, { y: 1.64, rx: w ? 0.04 : 0.049, rz: 0.05, z: -0.004 }], n(24), n(8)), skin)
  const band = (h: number, m: THREE.Material, r = 0.053) => add(inner, loft([{ y: 1.485, rx: r + 0.012, rz: r + 0.006, z: -0.01 }, { y: 1.505, rx: r + 0.001, rz: r + 0.002, z: -0.009 }, { y: 1.505 + h, rx: r - (w ? 0.006 : 0.001), rz: r, z: -0.007 }, { y: 1.508 + h, rx: r - 0.008, rz: r - 0.006, z: -0.007 }], n(28), n(10)), m)
  if (f.fur) {
    // shearling: a thick, slightly uneven roll round the collar, down the front edges and at the cuffs
    const fm = std(f.fur, 0.98), path = new THREE.CatmullRomCurve3([[-0.06, 1.33, front(0.06, 1.33) + 0.012], [-0.074, 1.41, front(0.074, 1.41) + 0.012], [-0.087, 1.478, 0.034], [-0.07, 1.52, -0.05], [0, 1.532, -0.085], [0.07, 1.52, -0.05], [0.087, 1.478, 0.034], [0.074, 1.41, front(0.074, 1.41) + 0.012], [0.06, 1.33, front(0.06, 1.33) + 0.012]].map(v => new THREE.Vector3(...(v as P3))))
    const up3 = new THREE.Vector3(0, 0, 1)
    add(inner, grid(n(110), n(20), (rr, c) => { const p3 = path.getPoint(rr), t3 = path.getTangent(rr), s3 = new THREE.Vector3().crossVectors(t3, up3).normalize(), u3 = new THREE.Vector3().crossVectors(s3, t3).normalize(), a = c * Math.PI * 2, e = Math.pow(Math.sin(Math.PI * cl(rr, 0.004, 0.996)), 0.3), k = (0.03 + 0.0022 * Math.sin(rr * 150 + a * 5) + 0.0018 * Math.sin(rr * 95 - a * 7)) * e; return [p3.x + (s3.x * Math.cos(a) + u3.x * Math.sin(a) * 0.72) * k, p3.y + (s3.y * Math.cos(a) + u3.y * Math.sin(a) * 0.72) * k, p3.z + (s3.z * Math.cos(a) + u3.z * Math.sin(a) * 0.72) * k] }, true, false), fm)
  }
  if (f.scarf) {
    // a neckerchief, knotted at the back
    const sc = std(f.scarf, 0.9)
    add(inner, grid(n(12), n(56), (rr, c) => { const a = c * Math.PI * 2, b = rr * Math.PI * 2, fold = 1 + 0.03 * Math.sin(a * 5 + b); return [Math.sin(a) * (0.0615 + Math.cos(b) * 0.0105) * fold, 1.514 - Math.cos(a) * 0.012 + Math.sin(b) * 0.016, Math.cos(a) * (0.0595 + Math.cos(b) * 0.0115) * fold - 0.008] }, true, true), sc)
    add(inner, grid(n(16), n(16), (rr, c) => { const y = mix(1.405, 1.502, rr), x = (c * 2 - 1) * 0.056 * Math.pow(rr, 0.8); return [x, y, front(x, Math.min(y, 1.5)) + 0.009 + 0.004 * Math.sin(c * Math.PI * 3) * rr] }, false, true), sc)
  }
  // the thin ribbed neck of a tee
  const tee = () => add(inner, grid(n(10), n(48), (rr, c) => { const a = c * Math.PI * 2, b = rr * Math.PI * 2; return [Math.sin(a) * (0.0585 + Math.cos(b) * 0.0065), 1.5045 - Math.cos(a) * 0.009 + Math.sin(b) * 0.0085, Math.cos(a) * (0.0565 + Math.cos(b) * 0.0085) - 0.0075] }, true, true), std(tone(f.top, 0.92), 0.88))
  if (f.chef) band(0.035, cloth, 0.056)
  else if (wear === 'knit') {
    if (f.neck === 'shirt') band(0.02, top, 0.052)
    add(inner, grid(n(12), n(72), (rr, c) => { const a = c * Math.PI * 2, b = rr * Math.PI * 2, k = 1 + 0.007 * Math.cos(a * 24); return [Math.sin(a) * (0.066 + Math.cos(b) * 0.0125) * k, 1.502 - Math.cos(a) * 0.008 + Math.sin(b) * 0.013, Math.cos(a) * (0.0585 + Math.cos(b) * 0.013) * k - 0.008] }, true, true), rib)
  }
  else if (wear !== 'blazer') {
    if (f.neck === 'knit') band(0.03, top); else tee()
    if (wear === 'bomber' && !f.fur) add(inner, grid(n(8), n(56), (rr, c) => { const a = mix(0.78, Math.PI * 2 - 0.78, c), y = mix(1.474, 1.524 - 0.012 * ss(1.5, 0.78, Math.min(a, Math.PI * 2 - a)), rr), k = 1 + 0.012 * Math.cos(a * 30); return [Math.sin(a) * mix(0.083, 0.0665, rr) * k, y, Math.cos(a) * mix(0.066, 0.062, rr) * k - 0.012] }, false, true), rib)
    else if (!f.fur) add(inner, grid(n(10), n(44), (rr, c) => { const a = mix(0.7, Math.PI * 2 - 0.7, c), b = Math.sin(rr * Math.PI), y = mix(1.526, 1.462, rr) + b * 0.004 - 0.012 * ss(1.5, 0.82, Math.min(a, Math.PI * 2 - a)); return [Math.sin(a) * mix(0.063, 0.098, rr), y, Math.cos(a) * mix(0.06, 0.077, rr) - 0.012] }, false, false), lap)
  }
  else if (f.neck === 'knit') band(0.032, top)
  else if (f.neck === 'crew') tee()
  else if (f.neck === 'scoop') { /* bare neckline, just jewellery */ }
  else if (f.neck === 'shell') add(inner, grid(n(12), n(12), (r, c) => { const u = c * 2 - 1, y = mix(1.422 + 0.03 * u * u, 1.519, r), x = u * mix(0.052, 0.03, ss(0.55, 1, r)); return [x, y, front(x, Math.min(y, 1.503)) + 0.0034] }, false, true), skin)
  else {
    band(f.neck === 'tie' ? 0.018 : 0.012, top, 0.056)
    if (f.neck === 'shirt') add(inner, grid(n(12), n(8), (r, c) => { const y = mix(1.405, 1.522, r), x = (c * 2 - 1) * 0.036 * r; return [x, y, Math.max(front(x, Math.min(y, 1.503)) + 0.0036, y > 1.48 ? -0.008 + 0.0605 * Math.cos(x / 0.0605) : -1)] }, false, true), skin)
    // shirt collar points
    ;[-1, 1].forEach(sd => add(inner, grid(n(12), n(8), (r, c) => {
      // from the neck opening down to a point, folded over the band
      const op = f.neck === 'tie' ? 0.004 : 0.034, x0 = mix(op, op * 0.35 + 0.018, r), x1 = mix(0.058, op * 0.35 + 0.05 - 0.018 * r, r), x = mix(x0, x1, c), y = mix(1.527, 1.452 + c * 0.012, r) - c * (1 - r) * 0.006
      const nz = x < 0.0655 ? -0.009 + Math.sqrt(0.0655 * 0.0655 - x * x) : -0.009, z = mix(nz, Math.max(nz, front(x, Math.min(y, 1.5)) + 0.0105), ss(0, 0.55, r))
      return [sd * x, y, z]
    }, false, sd < 0), top))
    if (f.neck === 'tie') {
      const t = std(f.tie || '#141518', 0.5)
      add(inner, patch(f.vest ? 1.25 : yb, 1.478, y => -Math.min(V(y) + 0.003, mix(0.026, 0.0135, ss(yb + 0.05, 1.47, y))), y => Math.min(V(y) + 0.003, mix(0.026, 0.0135, ss(yb + 0.05, 1.47, y))), 0.0062, 1, 20, 6), t)
      add(inner, patch(1.462, 1.496, y => -mix(0.0115, 0.0195, (y - 1.462) / 0.034), y => mix(0.0115, 0.0195, (y - 1.462) / 0.034), 0.0135, 1, 8, 8), t)
    } else [1.42, 1.33, 1.25].forEach(y => add(inner, new THREE.SphereGeometry(0.0036, 8, 6), std(tone(f.top, 0.8), 0.5), 0, y, front(0, y) + 0.004, undefined, [1, 1, 0.5]))
  }

  // ---------- legs ----------
  const leg = (x: number) => {
    const hip = group(inner, x, 0.93, 0)
    add(hip, loft([{ y: -0.49, rx: 0.012, rz: 0.014 }, { y: -0.478, rx: 0.036, rz: 0.04 }, { y: -0.44, rx: 0.054, rz: 0.059 }, { y: -0.24, rx: w ? 0.065 : 0.069, rz: 0.074 }, { y: -0.12, rx: 0.069, rz: 0.07 }, { y: -0.03, rx: 0.07, rz: 0.074 }, { y: 0.02, rx: 0.06, rz: 0.064 }], n(24), n(22), 0.045), trouser)
    const knee = group(hip, 0, -0.44, 0)
    add(knee, loft([...(w === 2 ? [{ y: -0.45, rx: 0.062, rz: 0.076, z: 0.006 }, { y: -0.435, rx: 0.065, rz: 0.079, z: 0.005 }, { y: -0.2, rx: 0.056, rz: 0.067, z: -0.002 }] : [{ y: -0.425, rx: 0.046, rz: 0.056, z: 0.004 }, { y: -0.41, rx: 0.049, rz: 0.058, z: 0.003 }, { y: -0.2, rx: w ? 0.045 : 0.05, rz: 0.057, z: -0.004 }]), { y: 0, rx: 0.053, rz: 0.058 }, { y: 0.035, rx: 0.036, rz: 0.04 }, { y: 0.048, rx: 0.01, rz: 0.012 }], n(24), n(20), 0.045), trouser)
    const sneaker = f.shoes === 'sneaker'
    if (f.rolled) add(knee, loft([{ y: -0.412, rx: 0.0535, rz: 0.0625, z: 0.003 }, { y: -0.408, rx: 0.0555, rz: 0.0645, z: 0.003 }, { y: -0.372, rx: 0.0545, rz: 0.0635, z: 0.002 }, { y: -0.369, rx: 0.049, rz: 0.058, z: 0.002 }], n(24), n(8)), std(tone(f.trouser, 1.1), 0.9))
    if (f.shoes === 'boot') add(knee, loft([{ y: -0.47, rx: 0.036, rz: 0.05, z: 0.004 }, { y: -0.4, rx: 0.037, rz: 0.046, z: -0.002 }], n(20), 5), shoe)
    const W = curve([[0, 0.001], [0.03, 0.018], [0.12, 0.031], [0.45, 0.031], [0.75, w ? 0.035 : 0.04], [0.93, 0.026], [0.98, 0.016], [1, 0.001]]), H = curve([[0, 0.02], [0.03, 0.05], [0.15, 0.072], [0.4, 0.07], [0.7, 0.043], [0.92, 0.03], [0.98, 0.02], [1, 0.002]])
    const sh = (k: number, y0: number, h: (t: number) => number) => grid(n(22), n(16), (r, c) => { const a = c * Math.PI * 2, s = Math.sin(a); return [Math.cos(a) * W(r) * k, y0 + (s > 0 ? Math.pow(s, 0.75) * h(r) : 0), mix(-0.062, 0.182, r)] }, true, true)
    add(knee, sh(sneaker ? 1.06 : 1, sneaker ? -0.468 : -0.482, H), shoe); add(knee, sh(sneaker ? 1.2 : 1.07, -0.49, () => sneaker ? 0.026 : f.shoes === 'boot' ? 0.018 : 0.013), sneaker ? std('#e9e6df', 0.7) : sole)
    return { hip, knee }
  }
  const LL = leg(-0.081), LR = leg(0.081)

  // ---------- arms ----------
  const arm = (sd: number) => {
    const sh = group(inner, sd * (w ? 0.172 : 0.19), 1.41, -0.004), r = w ? 0.9 : 1
    add(sh, loft([{ y: -0.332, rx: 0.004, rz: 0.004 }, { y: -0.329, rx: 0.016 * r, rz: 0.018 * r }, { y: -0.322, rx: 0.027 * r, rz: 0.029 * r }, { y: -0.309, rx: 0.0378 * r, rz: 0.041 * r }, { y: -0.285, rx: 0.0428 * r, rz: 0.0462 * r }, { y: -0.14, rx: 0.048 * r, rz: 0.054 * r }, { y: -0.04, rx: 0.054 * r, rz: 0.064 * r, x: sd * 0.001 }, { y: 0.004, rx: 0.049 * r, rz: 0.06 * r, x: -sd * 0.004 }, { y: 0.031, rx: 0.036 * r, rz: 0.043 * r, x: -sd * 0.014 }, { y: 0.045, rx: 0.014, rz: 0.018, x: -sd * 0.024 }, { y: 0.047, rx: 0.002, rz: 0.003, x: -sd * 0.026 }], n(24), n(26)), slv)
    const el = group(sh, 0, -0.29, 0)
    add(el, loft([{ y: -0.232, rx: 0.031 * r, rz: 0.034 * r }, { y: -0.226, rx: 0.035 * r, rz: 0.038 * r }, { y: -0.1, rx: 0.039 * r, rz: 0.043 * r }, { y: -0.005, rx: 0.0428 * r, rz: 0.0462 * r }, { y: 0.019, rx: 0.038 * r, rz: 0.041 * r }, { y: 0.032, rx: 0.0275 * r, rz: 0.03 * r }, { y: 0.039, rx: 0.016 * r, rz: 0.018 * r }, { y: 0.042, rx: 0.004, rz: 0.004 }], n(22), n(18)), slv)
    add(el, loft([{ y: -0.243, rx: 0.026 * r, rz: 0.03 * r }, { y: -0.24, rx: 0.0295 * r, rz: 0.0325 * r }, { y: -0.2, rx: 0.03 * r, rz: 0.033 * r }], n(20), 4), f.chef ? cloth : short ? rib : wear === 'overshirt' ? lap : f.neck === 'shell' || f.neck === 'scoop' || f.neck === 'crew' || f.neck === 'knit' ? cloth : top)
    if (f.fur) add(el, grid(n(12), n(40), (rr, c) => { const u = c * Math.PI * 2, b = rr * Math.PI * 2, k = 1 + 0.05 * Math.sin(u * 9 + b * 2); return [Math.sin(u) * (0.031 + Math.cos(b) * 0.013) * k, -0.214 + Math.sin(b) * 0.021, Math.cos(u) * (0.034 + Math.cos(b) * 0.013) * k] }, true, true), std(f.fur, 0.98))
    // hand: a palm, four fingers and a thumb, relaxed
    add(el, loft([{ y: -0.318, rx: 0.0095, rz: 0.027 }, { y: -0.3, rx: 0.0125 * r, rz: 0.033 * r }, { y: -0.272, rx: 0.0145 * r, rz: 0.031 * r }, { y: -0.245, rx: 0.0165 * r, rz: 0.021 * r }, { y: -0.22, rx: 0.018 * r, rz: 0.021 * r }], n(18), n(12)), skin)
    const finger = (pts: P3[], rad: number) => { const c = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p))); const e = pts[pts.length - 1]; add(el, new THREE.TubeGeometry(c, n(9), rad, n(9)), skin); add(el, new THREE.SphereGeometry(rad, n(9), n(7)), skin, ...e) }
    ;[-0.0235, -0.008, 0.008, 0.0235].forEach((z, i) => { const l = [0.05, 0.061, 0.064, 0.056][i], zz = z * r; finger([[0, -0.3, zz * 0.92], [-sd * 0.002, -0.3 - l * 0.45, zz], [-sd * 0.011, -0.3 - l * 0.8, zz * 0.98], [-sd * 0.0235, -0.3 - l, zz * 0.92]], 0.0083 * r) })
    finger([[-sd * 0.002, -0.262, 0.024 * r], [-sd * 0.007, -0.283, 0.039 * r], [-sd * 0.014, -0.306, 0.043 * r]], 0.0094 * r)
    return { sh, el }
  }
  const AL = arm(-1), AR = arm(1)

  // ---------- head ----------
  const head = group(inner, 0, 1.68, 0.004), R = n(64), C = n(84)
  if (w === 2) head.scale.set(1.045, 0.945, 1.03)
  const face = grid(R, C, (r, c) => headAt(...dir(r, c), w), true, true)
  if (w === 2) { // soft light under the chin, so the jaw never reads as stubble
    const N = face.getAttribute('normal') as THREE.BufferAttribute, P0 = face.getAttribute('position') as THREE.BufferAttribute, v = new THREE.Vector3()
    for (let i = 0; i < N.count; i++) { v.fromBufferAttribute(N, i); const k = 1 - 0.8 * ga(P0.getX(i), 0.014) * ga(P0.getY(i) + 0.018, 0.028); if (v.y < 0) v.y *= 1 - 0.78 * k; if (v.z > 0) v.z += 0.35 * k; v.y += 0.12 * k; v.normalize(); N.setXYZ(i, v.x, v.y, v.z) }
  }
  add(head, face, skin)
  const hooded = f.hairStyle === 'hijab', inkSkin = std(tone(f.skin, 0.8), 0.6)
  if (!hooded) [-1, 1].forEach(sd => {
    add(head, new THREE.SphereGeometry(1, n(16), n(14)), skin, sd * 0.1, -0.006, -0.006, [0, sd * 0.35, sd * -0.1], [0.0095, 0.027, 0.0165])
    add(head, new THREE.SphereGeometry(1, n(12), n(10)), inkSkin, sd * 0.1065, -0.004, -0.002, [0, sd * 0.35, sd * -0.1], [0.005, 0.017, 0.009])
  })
  // eyes, with lids that rest slightly lowered, so nobody stares
  const white = std('#efeae3', 0.35), iris = std(f.eyes || '#2b1a10', 0.25), pupil = std('#0c0908', 0.2), glint = std('#ffffff', 0.2), liner = std(f.glam ? '#1a100c' : tone(f.skin, 0.28), 0.6), lids: THREE.Group[] = []
  ;[-1, 1].forEach(sd => {
    const x = sd * (w === 2 ? 0.0385 : 0.037), y = w === 2 ? 0.0 : 0.006, e = group(head, x, y, faceZ(x, y, w) - (w === 2 ? 0.0118 : 0.0092)); e.scale.setScalar(w === 2 ? 1.36 : w ? 1.22 : 1.14); e.rotation.y = sd * 0.12
    add(e, new THREE.SphereGeometry(0.0148, n(20), n(16)), white, 0, 0, 0, undefined, [1.12, 0.92, 1])
    add(e, new THREE.SphereGeometry(0.0078, n(16), n(12)), iris, -sd * 0.0008, 0, w === 2 ? 0.0094 : 0.0094, undefined, w === 2 ? [1.16, 1.16, 0.86] : [1, 1, 0.82])
    if (w === 2) add(e, new THREE.SphereGeometry(0.0045, n(14), n(10)), pupil, -sd * 0.0008, 0, 0.0129, undefined, [1, 1, 0.75])
    add(e, new THREE.SphereGeometry(0.0016, 6, 5), glint, 0.0028, 0.0034, w === 2 ? 0.0168 : 0.0152, undefined, w === 2 ? [1.35, 1.35, 1] : undefined)
    const lid = group(e, 0, 0, 0); lid.rotation.x = f.glam ? -0.5 : w ? -0.46 : -0.38; lids.push(lid)
    add(lid, new THREE.SphereGeometry(0.016, n(20), n(10), 0, Math.PI * 2, 0, Math.PI / 2), skin, 0, 0, 0, undefined, [1.13, 0.96, 1.02])
    add(lid, new THREE.TorusGeometry(0.0163, f.glam ? 0.0017 : w ? 0.0014 : 0.0008, 5, n(20), Math.PI), liner, 0, 0, 0, [Math.PI / 2, 0, 0], [1.13, 1.03, 1])
    const low = new THREE.SphereGeometry(0.0157, n(18), n(8), 0, Math.PI * 2, Math.PI / 2, Math.PI / 2); add(e, low, skin, 0, -0.0004, -0.0003, [0.46, 0, 0], [1.12, 0.94, 0.985])
    const b = f.glam ? 0.0027 : w ? 0.0026 : 0.0042
if (f.glam) add(head, stroke([[sd * 0.0555, 0.0065], [sd * 0.0605, 0.0095], [sd * 0.0645, 0.0145]], w, 0.0015, 0.001, 0.0012, 0.3), liner)
    add(head, stroke(w === 2 ? [[sd * 0.0175, 0.0295], [sd * 0.041, 0.0375], [sd * 0.0625, 0.0285]] : w ? [[sd * 0.017, 0.0325], [sd * 0.035, 0.0395], [sd * 0.058, 0.0325]] : [[sd * 0.016, 0.031], [sd * 0.036, 0.0365], [sd * 0.059, 0.0295]], w, b, 0.0016, 0.0008, 0.6), std(tone(f.hair, f.hairStyle === 'hijab' ? 0.35 : f.glam ? 0.62 : 0.95), 0.75))
  })
  // a small, easy smile
  const lip = std('#' + new THREE.Color(f.skin).lerp(new THREE.Color(f.glam ? '#d43a5e' : w ? '#a8433f' : '#9a5a4c'), f.glam ? 0.7 : w ? 0.55 : 0.4).getHexString(), 0.5), line = std(tone(f.skin, 0.42), 0.7)
  if (w === 2) {
    // fuller lips, softly closed
    add(head, stroke([[-0.0255, -0.0562], [-0.0095, -0.0562], [0, -0.0574], [0.0095, -0.0562], [0.0255, -0.0562]], w, 0.0031, 0.0026, 0.0004, 0.8), lip)
    add(head, stroke([[-0.0225, -0.0592], [0, -0.0654], [0.0225, -0.0592]], w, 0.0046, 0.0036, 0.0002, 0.8), lip)
    add(head, stroke([[-0.031, -0.0535], [-0.024, -0.0572], [-0.0105, -0.0598], [0, -0.0606], [0.0105, -0.0598], [0.024, -0.0572], [0.031, -0.0535]], w, 0.0009, 0.0012, 0.0026, 0.35), line)
  } else {
  add(head, stroke([[-0.024, -0.0625], [-0.01, -0.0652], [0, -0.066], [0.01, -0.0652], [0.024, -0.0625]], w, 0.0034, 0.0026, 0.0002), lip)
  add(head, stroke([[-0.022, -0.069], [0, -0.0742], [0.022, -0.069]], w, 0.0046, 0.0036, 0), lip)
  add(head, stroke([[-0.031, -0.0605], [-0.022, -0.0655], [0, -0.0695], [0.022, -0.0655], [0.031, -0.0605]], w, 0.0013, 0.0014, 0.0022, 0.4), line)
  }

  // ---------- hair ----------
  const M = curve([[0, 0.09], [0.55, 0.088], [0.85, 0.074], [1.02, 0.045], [1.2, 0.005], [1.42, -0.004], [1.62, 0.004], [1.85, -0.045], [2.3, -0.078], [3.15, -0.09]])
  const Fm = curve([[0, 0.092], [0.6, 0.078], [0.95, 0.05], [1.2, 0.012], [1.45, 0.004], [1.7, -0.03], [2.2, -0.08], [3.15, -0.095]])
  const strands = (v: number, k: number) => Math.sin(v * k * 0.55) * 0.0007
  const cap = (line2: (a: number) => number, t: (x: number, y: number, z: number, a: number) => number) => add(head, shell(R, C, w, (x, y, z, a) => { const d = y - line2(Math.abs(a)); return d <= 0 ? d * 0.6 : Math.min(d * 0.85, t(x, y, z, Math.abs(a)), f.beanie || f.hat ? mix(0.007, 0.001, ss(0.0, 0.04, y)) : 1) }), hair)
  const up = (y: number) => ss(0.03, 0.11, y)
  if (f.hairStyle === 'fade') cap(M, (x, y, _z, a) => mix(0.0035, 0.0135, up(y)) + (a < 1 ? 0.002 : 0) + strands(x + y, 900) * 0.25)
  if (f.hairStyle === 'side') cap(w ? Fm : M, (x, y, z) => { const vol = up(y) * (0.018 + 0.012 * ss(-0.07, 0.05, -x) * ss(-0.05, 0.09, z)); return 0.0055 + vol - 0.012 * ga(x - 0.046, 0.0032) * up(y) * ss(-0.05, 0.02, z) + strands(z * 0.35 + x * 0.6, 620) })
  if (f.hairStyle === 'swept') cap(M, (x, y, z) => 0.005 + up(y) * (0.021 + 0.011 * ss(0.03, 0.095, z)) + strands(x, 560) * up(y))
  if (f.hairStyle === 'flattop') {
    cap(M, (_x, y) => 0.0034 + 0.009 * up(y))
    const H2: Ring[] = [{ y: 0.078, rx: 0.08, rz: 0.09, z: -0.01 }, { y: 0.096, rx: 0.088, rz: 0.0985, z: -0.007 }, { y: 0.126, rx: 0.0915, rz: 0.1025, z: -0.005 }, { y: 0.15, rx: 0.0925, rz: 0.103, z: -0.004 }, { y: 0.16, rx: 0.087, rz: 0.097, z: -0.004 }, { y: 0.1645, rx: 0.06, rz: 0.07, z: -0.004 }, { y: 0.165, rx: 0.002, rz: 0.002, z: -0.004 }]
    add(head, grid(n(46), n(72), (rr, c) => { const y = mix(0.078, 0.165, 1 - Math.pow(1 - rr, 1.7)), t = at(H2, y), a = c * Math.PI * 2, e = (v: number) => Math.sign(v) * Math.pow(Math.abs(v), 0.88), k = 1 + 0.011 * Math.sin(a * 19) * Math.sin(y * 420 + a * 3) + 0.006 * Math.sin(a * 31 + y * 500); return [e(Math.sin(a)) * t.rx * k, y, e(Math.cos(a)) * t.rz * k + t.z] }, true, true), std(f.hair, 0.95))
  }
  if (f.hairStyle === 'mane') {
    // shoulder length, parted in the middle, loose waves with uneven ends
    cap(M, (x, y, z) => 0.0125 + 0.012 * up(y) + strands(Math.abs(x) + y * 0.3, 420) * 2 - 0.012 * ga(x, 0.003) * ss(-0.02, 0.05, z) * up(y))
    const wave = (out: number) => (rr: number, c: number): P3 => {
      const a = mix(1.02, Math.PI * 2 - 1.02, c), y = mix(0.085, -0.232 + 0.014 * Math.sin(a * 11) + 0.02 * Math.cos(a), rr), k = Math.min(1, Math.min(c, 1 - c) * 12), sk = y > 0 ? Math.sqrt(1 - (y / RY) ** 2) : 1, low = ss(0.02, -0.12, y)
      const body = mix(0.006, 0.026, ss(0.08, -0.03, y)) * (1 - 0.5 * ss(0.85, 1, rr)) + low * 0.0075 * Math.sin(y * 62 + a * 2.5) + low * 0.0035 * Math.sin(a * 17 + y * 20), t = body * mix(0.1, 1, out * Math.sqrt(k)), bk = Math.max(0, -Math.cos(a))
      return [Math.sin(a) * (RX * sk * (1 + 0.1 * low) + t), y, Math.cos(a) * (RZ * sk * (1 - 0.2 * bk * low) + t) + 0.02 * low * (1 - bk)]
    }
    add(head, grid(n(48), n(84), wave(1)), hair); add(head, grid(n(48), n(84), wave(0.1), false, true), hair)
    add(head, grid(3, n(84), (rr, c) => { const a = wave(1)(1, c), b = wave(0.1)(1, c); return [mix(a[0], b[0], rr), mix(a[1], b[1], rr) - 0.004 * Math.sin(Math.PI * rr), mix(a[2], b[2], rr)] }), hair)
  }
  if (f.hairStyle === 'afro') {
    const line2 = (a: number) => Fm(a) + 0.004
    add(head, shell(R, C, w, (x, y, z, a) => { const d = y - line2(Math.abs(a)); return d <= 0 ? d * 0.6 : Math.min(d * 2.4, 0.047 * Math.sqrt(cl(d / 0.05)) * (0.82 + 0.3 * up(y)) + 0.0011 * (Math.sin(x * 210) * Math.sin(y * 230 + 1) + Math.sin(z * 220 + 2) * Math.sin(x * 190 + y * 120))) }), std(f.hair, 0.95))
  }
  if (f.hairStyle === 'bun' && !w) { cap(M, (x, y) => 0.0068 + 0.004 * up(y) + strands(x, 620) * 1.3); add(head, new THREE.SphereGeometry(0.036, n(24), n(18)), hair, 0, 0.142, -0.062, undefined, [1.0, 0.92, 1.0]); add(head, new THREE.TorusGeometry(0.02, 0.0055, n(8), n(22)), std('#17181b', 0.8), 0, 0.12, -0.05, [1.15, 0, 0]) }
  if (f.hairStyle === 'bun' && w) { cap(Fm, (x, y, z) => 0.0095 + strands(Math.abs(x) + y * 0.2, 520) - 0.006 * ga(x, 0.0022) * ss(-0.02, 0.05, z) * up(y)); add(head, new THREE.SphereGeometry(0.043, n(24), n(18)), hair, 0, 0.0, -0.142, undefined, [1.08, 0.95, 0.85]); add(head, new THREE.TorusGeometry(0.027, 0.006, n(8), n(24)), hair, 0, 0.002, -0.118) }
  if (f.hairStyle === 'bob' || f.hairStyle === 'long') {
    const Fh = w ? Fm : M
    const long = f.hairStyle === 'long', end = long ? (w ? -0.262 : -0.176) : -0.1, a0 = long ? (w ? 0.86 : 1.12) : 0.78
    cap(Fh, (x, y, z) => 0.0145 + (w ? 0.004 : 0.009) * up(y) + strands(Math.abs(x) + y * 0.15, 520) - 0.009 * ga(x - 0.03, 0.0026) * ss(-0.02, 0.06, z) * up(y))
    // the length falls from the crown over the ears, with real thickness, and never leaves a ledge
    const fall = (out: number) => (r: number, c: number): P3 => {
      const a = mix(a0, Math.PI * 2 - a0, c), y = mix(0.088, end, r), k = Math.min(1, Math.min(c, 1 - c) * 14), skull = y > 0 ? Math.sqrt(1 - (y / RY) ** 2) : 1
      const body = mix(0.004, 0.017, ss(0.085, 0.0, y)) - (long ? 0.004 : 0.007) * ss(end + 0.06, end, y), t = body * mix(0.1, 1, out * Math.sqrt(k))
      const back = Math.max(0, -Math.cos(a)), fx = long ? 1 + 0.05 * ss(-0.02, -0.12, y) - 0.1 * ss(-0.15, -0.26, y) : 1 + 0.03 * ss(0.0, -0.05, y)
      return [Math.sin(a) * (RX * skull * fx + t), y, Math.cos(a) * (RZ * skull * (1 + 0.06 * back - (long ? 0.26 * back * ss(-0.05, -0.18, y) : 0.05 * back * ss(-0.03, -0.1, y))) + t) + (long ? 0.018 * ss(-0.08, -0.24, y) * (1 - back) : 0)]
    }
    add(head, grid(n(24), n(52), fall(1), false, false), hair); add(head, grid(n(24), n(52), fall(0.1), false, true), hair)
    add(head, grid(3, n(52), (r, c) => { const a = fall(1)(1, c), b = fall(0.1)(1, c); return [mix(a[0], b[0], r), mix(a[1], b[1], r) - 0.003 * Math.sin(Math.PI * r), mix(a[2], b[2], r)] }), hair)
  }
  if (f.hairStyle === 'waves') {
    // long, full waves from a side part, opening around the face and resting on the shoulders. Dark roots, caramel ends
    cap(Fm, (x, y, z) => mix(0.002, 0.0105, ss(-0.01, 0.05, z)) + strands(Math.abs(x) + y * 0.2, 520) - 0.007 * ga(x - 0.02, 0.0026) * ss(-0.03, 0.06, z) * up(y))
    const RW = n(76), CW = n(150), T0 = 0.151, sway = (a: number, y: number) => 0.15 * ss(0.03, -0.1, y) * Math.sin(y * 40 + 1.3 * Math.sin(a * 2 + 0.6))
    const place = (rr: number, c: number): [number, number, number] => {
      const e = Math.pow(rr, 1.35), y0 = mix(T0, -0.3, e), a0 = mix(0.02, 0.84, Math.pow(ss(0.141, 0.062, y0), 0.75)) - 0.1 * ss(-0.02, -0.12, y0), a = mix(a0, Math.PI * 2 - a0, c)
      return [a, mix(T0, -0.305 + 0.085 * Math.pow(Math.abs(Math.sin(a)), 5) + 0.012 * Math.sin(a * 9), e), a0]
    }
    const wave = (out: number) => (rr: number, c: number): P3 => {
      const [a, y] = place(rr, c), front = Math.max(0, Math.cos(a)), bk = Math.max(0, -Math.cos(a)), low = ss(0.02, -0.12, y), k = Math.min(1, Math.min(c, 1 - c) * 16), sk = y > 0 ? Math.sqrt(Math.max(0, 1 - (y / (T0 + 0.0003)) ** 2.7)) : 1, s = a + sway(a, y)
      const vol = mix(0.012, 0.03, ss(0.12, -0.04, y)) * (1 - 0.45 * ss(-0.22, -0.3, y)), waves = low * 0.0085 * Math.sin(y * 40 + 1.3 * Math.sin(a * 2 + 0.6) + 1.2), fine = (0.35 + 0.65 * low) * (0.0036 * Math.sin(s * 15) + 0.0018 * Math.sin(s * 34 + 1))
      const t = mix(0.1, 1, out * Math.sqrt(k)) * (vol + waves + fine * ss(0.15, 0.115, y)), part = 0.006 * ga(Math.sin(a) * RX * sk - 0.02, 0.004) * ss(0.1, 0.14, y) * (Math.cos(a) > 0 ? 1 : 0)
      const x = Math.sin(a) * (RX * sk + t * Math.max(sk, 0.2)), z = Math.cos(a) * ((RZ - 0.002) * sk + t * Math.max(sk, 0.2))
      return [x * (1 - 0.1 * low * front) * (1 + 0.06 * bk * low), y - part, z * (1 - 0.1 * bk * ss(-0.04, -0.13, y) + 0.12 * bk * ss(-0.17, -0.24, y)) + 0.045 * ss(-0.07, -0.22, y) * front + 0.012 * ss(-0.07, -0.22, y) * (1 - bk)]
    }
    const hm = hair.clone(); hm.vertexColors = true; hm.color.set('#ffffff'); hm.roughness = 0.52
    const root2 = new THREE.Color(tone(f.hair, 0.68)), mid = new THREE.Color(f.hair), tip = new THREE.Color(f.hair).lerp(new THREE.Color('#f0e0c0'), 0.6)
    const tint = (g: THREE.BufferGeometry, rows: number, at2: (r: number, c: number) => [number, number]) => {
      const C2 = new Float32Array(g.getAttribute('position').count * 3), q2 = new THREE.Color(); let o = 0
      for (let r = 0; r <= rows; r++) for (let c = 0; c <= CW; c++) { const [rr, cc] = at2(r / rows, c / CW), [a, y] = place(rr, cc), s = a + sway(a, y); q2.copy(root2).lerp(mid, ss(0.13, 0.04, y)).lerp(tip, cl(ss(0.02, -0.24, y) * 0.75 + 0.34 * ss(0.35, 0.95, Math.sin(s * 15 + 0.4)) * ss(0.11, 0.0, y) + 0.3 * ss(0.12, 0.02, Math.min(cc, 1 - cc)) * ss(0.09, -0.03, y))); C2.set([q2.r, q2.g, q2.b], o); o += 3 }
      g.setAttribute('color', new THREE.BufferAttribute(C2, 3)); return g
    }
    add(head, tint(grid(RW, CW, wave(1)), RW, (r, c) => [r, c]), hm); add(head, tint(grid(RW, CW, wave(0.1), false, true), RW, (r, c) => [r, c]), hm)
    add(head, tint(grid(3, CW, (rr, c) => { const a = wave(1)(1, c), b = wave(0.1)(1, c); return [mix(a[0], b[0], rr), mix(a[1], b[1], rr) - 0.004 * Math.sin(Math.PI * rr), mix(a[2], b[2], rr)] }), 3, (_r, c) => [1, c]), hm)
    // curtain pieces sweep off the part, over the forehead, and flick out past the cheekbones
    ;[-1, 1].forEach(sd => {
      const x0 = 0.018, L = new THREE.CatmullRomCurve3(([[x0 - sd * 0.004, 0.139, 0.036], [x0 + sd * 0.012, 0.133, 0.068], [mix(x0, sd * 0.05, 0.8) + sd * 0.004, 0.094, 0.1], [sd * 0.083, 0.044, 0.096], [sd * 0.0985, -0.018, 0.077], [sd * 0.106, -0.07, 0.068], [sd * 0.124, -0.128, 0.07]] as P3[]).map(v => new THREE.Vector3(...v)), false, 'centripetal')
      const C0 = new THREE.Vector3(), T1 = new THREE.Vector3(), O1 = new THREE.Vector3(), S1 = new THREE.Vector3(), R1 = n(64), K1 = n(44)
      const g = grid(R1, K1, (rr, c) => {
        L.getPoint(rr, C0); L.getTangent(rr, T1); O1.set(C0.x * 1.1, Math.max(0, C0.y - 0.01) * 1.25, C0.z).normalize(); S1.crossVectors(T1, O1).normalize(); O1.crossVectors(S1, T1).normalize()
        const th = c * Math.PI * 2, k = Math.pow(Math.max(0, 1 - Math.pow(rr, 6)), 0.55) * mix(0.35, 1, ss(0, 0.35, rr)) * (1 - 0.25 * ss(0.6, 1, rr)), cu = Math.cos(th), sv = Math.sin(th)
        const wv = 0.007 * ss(0.45, 0.8, rr) * Math.sin(rr * 13), u = (cu * 0.027 + wv) * k, v = (Math.sign(sv) * Math.pow(Math.abs(sv), 0.8) * 0.0095 + (sv > 0 ? 0.0013 * Math.sin(cu * 9 + rr * 5) + 0.0006 * Math.sin(cu * 23) : 0)) * k - 0.0045 * cu * cu
        return [C0.x + S1.x * u + O1.x * v, C0.y + S1.y * u + O1.y * v, C0.z + S1.z * u + O1.z * v]
      }, true, true)
      const C3 = new Float32Array(g.getAttribute('position').count * 3), q3 = new THREE.Color(); for (let k = 0; k < C3.length / 3; k++) { const v = Math.floor(k / K1) / R1, cu = Math.cos((k % K1) / K1 * Math.PI * 2); q3.copy(root2).lerp(mid, ss(0, 0.25, v)).lerp(tip, ss(0.12, 0.75, v) * (0.8 + 0.2 * Math.sin(cu * 9 + v * 5))); C3.set([q3.r, q3.g, q3.b], k * 3) }
      g.setAttribute('color', new THREE.BufferAttribute(C3, 3)); add(head, g, hm)
    })
  }
  if (f.hat) {
    const west = f.hat.kind === 'western', hm = std(f.hat.color, 0.9), hb = std(f.hat.band, 0.6), y0 = 0.05, top2 = west ? 0.192 : 0.172, B = west ? 0.092 : 0.066, hx = 0.114, hz = 0.133
    const tilt = new THREE.Group(); tilt.rotation.set(-0.07, 0, west ? 0 : -0.05); head.add(tilt)
    const crown = (rr: number, c: number): P3 => {
      // sides, then over the top: a centre crease and a pinch either side at the front
      const a = c * Math.PI * 2, u = rr < 0.68 ? rr / 0.68 : 1, v = rr < 0.68 ? 0 : (rr - 0.68) / 0.32, taper = 1 - (west ? 0.1 : 0.14) * u * u, k = taper * (1 - v), ca = Math.cos(a), sa = Math.sin(a)
      const x = sa * hx * k, z = ca * hz * k - 0.006, pinch = ss(0.35, 1, u) * ga(a > Math.PI ? a - Math.PI * 2 + 0.62 : a - 0.62, 0.3) * (1 - v)
      const y = mix(y0, top2, Math.sin(u * Math.PI * 0.5) ** 0.9) + v * 0.006 - (0.03 * ga(x, 0.022) * ss(0, 0.35, v + 0.0) + 0.006 * ss(0.5, -1, ca)) * (v > 0 ? 1 : 0) - 0.008 * Math.max(0, -ca) * u
      return [x * (1 - pinch * 0.2), y, z - pinch * 0.012]
    }
    add(tilt, grid(n(34), n(72), crown, true, true), hm)
    add(tilt, grid(5, n(60), (rr, c) => { const a = c * Math.PI * 2, y = mix(y0 + 0.002, y0 + (west ? 0.017 : 0.026), rr), e = 1.022; return [Math.sin(a) * hx * e, y, Math.cos(a) * hz * e - 0.006] }, true, true), hb)
    const brim = (lift: number) => (rr: number, c: number): P3 => {
      const a = c * Math.PI * 2, sa = Math.sin(a), ca = Math.cos(a), t = rr, side = Math.pow(Math.abs(sa), 2.4)
      const y = y0 + (west ? side * 0.062 * t * t - (1 - side) * 0.02 * Math.pow(t, 1.6) : (ca < 0 ? 0.014 : -0.012) * Math.abs(ca) * t * t + side * 0.004 * t) + lift * (1 - Math.pow(t, 8))
      return [sa * (hx * 0.97 + B * t * (west ? 1 - 0.16 * side * t : 1)), y, ca * (hz * 0.97 + B * t * (west ? 1.06 : 1)) - 0.006]
    }
    add(tilt, grid(n(14), n(84), brim(0.0025), true, true), hm); add(tilt, grid(n(14), n(84), brim(-0.0025), true, false), hm)
  }
  if (f.beanie) {
    // a fisherman beanie with a deep ribbed cuff, sitting just above the brow
    const bc = std(f.beanie, 0.95), bl = (a: number) => mix(0.058, 0.03, ss(0.5, 1.7, a)) - 0.03 * ss(1.9, 3, a)
    add(head, shell(R, n(120), w, (_x, y, _z, a) => { const b = Math.abs(a), d = y - bl(b); return d <= 0 ? d * 0.8 : Math.min(d * 3, 0.0125 + 0.0065 * ss(0.043, 0.036, d) + 0.0011 * Math.cos(a * 34) * ss(0.12, 0.08, y) + 0.02 * ss(0.07, 0.13, y)) }), bc)
  }
  if (hooded) {
    const scarf = hair, face = (x: number, y: number, z: number) => z > 0 ? (Math.hypot(x / 0.0745, (y + 0.012) / (y > -0.012 ? 0.094 : 0.112)) - 1) * 0.07 : 0.03
    add(head, shell(R, C, w, (x, y, z, a) => { const d = face(x, y, z); return d <= 0 ? d * 0.6 : Math.min(d * 1.3, 0.0165 + 0.0014 * Math.sin(y * 150 + Math.abs(a) * 3) * ss(0.02, -0.08, y)) }), scarf)
    // the drape: wrapped at the throat, soft folds over the shoulders
    const D: Ring[] = [{ y: -0.262, rx: 0.138, rz: 0.098, z: 0.002 }, { y: -0.236, rx: 0.15, rz: 0.11, z: 0.004 }, { y: -0.2, rx: 0.098, rz: 0.088, z: -0.001 }, { y: -0.15, rx: 0.07, rz: 0.077, z: -0.002 }, { y: -0.1, rx: 0.075, rz: 0.088, z: -0.004 }, { y: -0.06, rx: 0.086, rz: 0.094, z: -0.012 }]
    add(inner, grid(n(34), n(64), (r, c) => { const y = mix(-0.262, -0.06, r), s = at(D, y), a = c * Math.PI * 2, fo = 1 + 0.028 * Math.sin(a * 7 + y * 46) * ss(-0.08, -0.17, y) + 0.018 * Math.sin(a * 3 - y * 60) * ss(-0.07, -0.13, y); return [Math.sin(a) * s.rx * fo, 1.68 + y + 0.007 * Math.sin(a * 2) * ss(-0.12, -0.25, y), Math.cos(a) * s.rz * fo + s.z + 0.004] }, true, true), scarf)
  }
  // ---------- beard ----------
  if (f.beard) {
    const T = f.beard === 'full' ? 0.0095 : f.beard === 'short' ? 0.0052 : 0.0019, bm = f.beard === 'stubble' ? std('#' + new THREE.Color(f.skin).lerp(new THREE.Color(f.hair), 0.55).getHexString(), 0.8) : hair
    const U = curve([[0, -0.0865], [0.16, -0.085], [0.27, -0.066], [0.4, -0.052], [0.62, -0.047], [0.9, -0.034], [1.12, -0.012], [1.3, 0.02], [1.6, 0.04]])
    add(head, shell(R, C, w, (_x, y, _z, a) => { const b = Math.abs(a), d = Math.min(U(b) - y, (1.46 - b) * 0.07); return d <= 0 ? d * 0.5 : Math.min(d * 0.75, T * (0.8 + 0.5 * ss(-0.08, -0.125, y))) }), bm)
  }
  if (f.moustache || f.beard) {
    const h = f.beard === 'stubble' ? 0.0045 : f.moustache ? 0.0062 : 0.0056, d = f.beard === 'stubble' ? 0.0012 : f.moustache ? 0.0052 : 0.0038, bm = f.beard === 'stubble' ? std('#' + new THREE.Color(f.skin).lerp(new THREE.Color(f.hair), 0.55).getHexString(), 0.8) : hair
    ;[-1, 1].forEach(sd => add(head, stroke([[sd * -0.002, -0.0515], [sd * 0.014, -0.0532], [sd * (f.beard ? 0.027 : 0.024), -0.0585], [sd * (f.beard ? 0.035 : 0.031), f.beard ? -0.074 : -0.0625]], w, h, d, 0, 0.55), bm))
  }
  // ---------- glasses, earrings, toque ----------
  if (f.glasses) {
    const shade = f.glasses === 'shades', tint = f.glasses === 'tinted', gm = std(tint ? '#b48a4a' : '#121214', 0.35, tint ? 0.9 : 0.3), rr = f.glasses === 'round' || tint, big = tint ? 1.2 : shade ? 1.12 : 1, gz = faceZ(0.036, 0.012, w) + 0.0105
    ;[-1, 1].forEach(sd => {
      const pts: THREE.Vector3[] = []; for (let i = 0; i < 28; i++) { const a = (i / 28) * Math.PI * 2, p = rr ? 1 : 0.62, x = Math.sign(Math.cos(a)) * Math.pow(Math.abs(Math.cos(a)), p) * (rr ? 0.0235 : 0.0265) * big, y = Math.sign(Math.sin(a)) * Math.pow(Math.abs(Math.sin(a)), p) * (rr ? 0.0225 : shade ? 0.0195 : 0.0175) * big + (shade ? 0.002 * Math.cos(a) * sd : 0); pts.push(new THREE.Vector3(sd * 0.037 + x, 0.005 + y, gz - Math.pow(Math.abs(sd * 0.037 + x) / 0.066, 2) * 0.011)) }
      add(head, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), n(48), rr ? 0.0017 : shade ? 0.0036 : 0.0022, 6, true), gm)
      if (shade || tint) { const mid = pts.reduce((v, p5) => v.add(p5), new THREE.Vector3()).multiplyScalar(1 / pts.length); add(head, grid(5, 28, (r5, c5) => { const p5 = pts[Math.round(c5 * 28) % 28]; return [mix(mid.x, p5.x, r5), mix(mid.y, p5.y, r5), mix(mid.z + 0.004, p5.z, r5 * r5)] }, true, false), shade ? std('#0a0a0c', 0.12) : tintM) }
      add(head, new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[0.0625, 0.012, gz - 0.0115], [0.088, 0.012, 0.055], [0.1045, 0.011, 0.002], [0.103, 0.0, -0.016]].map(([x, y, z]) => new THREE.Vector3(sd * x, y, z))), n(20), 0.0017, 5), gm)
    })
    add(head, new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[-0.014, 0.01, gz], [0, 0.0135, gz + 0.0015], [0.014, 0.01, gz]].map(([x, y, z]) => new THREE.Vector3(x, y, z))), 10, 0.0017, 5), gm)
  }
  if (f.hoops) [-1, 1].forEach(sd => add(head, new THREE.TorusGeometry(0.0125, 0.0014, 6, n(26)), std('#caa56a', 0.3, 1), sd * 0.107, -0.043, 0.0, [0, Math.PI / 2.4, 0]))
  if (f.chain) add(inner, new THREE.TubeGeometry(new THREE.CatmullRomCurve3([...Array(25)].map((_, i) => { const u = (i / 24) * 2 - 1, x = u * 0.05, y = 1.4 + 0.085 * Math.pow(Math.abs(u), 1.7); return new THREE.Vector3(x, y, front(x, Math.min(y, 1.5)) + 0.0052) })), n(60), 0.0016, 5), std('#c9a45c', 0.3, 1))
  if (f.pendant) {
    const cord = std('#15120f', 0.8), yy = (u: number) => 1.325 + 0.165 * Math.pow(Math.abs(u), 1.35)
    add(inner, new THREE.TubeGeometry(new THREE.CatmullRomCurve3([...Array(25)].map((_, i) => { const u = (i / 24) * 2 - 1, x = u * 0.044; return new THREE.Vector3(x, yy(u), front(x, Math.min(yy(u), 1.5)) + 0.005) })), n(60), 0.0014, 5), cord)
    add(inner, new THREE.CylinderGeometry(0.0115, 0.0115, 0.003, n(24)), std('#b9b4a8', 0.35, 0.9), 0, 1.314, front(0, 1.314) + 0.006, [Math.PI / 2, 0, 0])
  }
  if (f.headphones) {
    // resting round the neck
    const hp = std('#1a1b1e', 0.5), pad = std('#2b2c30', 0.85)
    add(inner, new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[-0.079, 1.49, 0.052], [-0.093, 1.507, 0.0], [-0.066, 1.523, -0.062], [0, 1.53, -0.08], [0.066, 1.523, -0.062], [0.093, 1.507, 0.0], [0.079, 1.49, 0.052]].map(q2 => new THREE.Vector3(...(q2 as P3)))), n(48), 0.0075, 8), hp)
    ;[-1, 1].forEach(sd => { add(inner, new THREE.CylinderGeometry(0.029, 0.031, 0.021, n(24)), hp, sd * 0.066, 1.474, 0.083, [Math.PI / 2 - 0.35, 0, sd * -0.45]); add(inner, new THREE.TorusGeometry(0.021, 0.008, 8, n(24)), pad, sd * 0.0625, 1.4775, 0.0735, [-0.35, sd * 0.45, 0]) })
  }
  if (f.earrings) [-1, 1].forEach(sd => add(head, new THREE.SphereGeometry(0.0052, 12, 10), std('#caa56a', 0.3, 1), sd * 0.108, -0.034, 0.0))
  if (f.chef) {
    const wc = std('#f4f1ec', 0.9)
    add(head, loft([{ y: 0.058, rx: 0.113, rz: 0.128, z: -0.004 }, { y: 0.125, rx: 0.112, rz: 0.127, z: -0.004 }], n(36), 3), wc)
    add(head, grid(n(18), n(80), (r, c) => { const a = c * Math.PI * 2, pl = 1 + 0.022 * Math.sin(a * 22) * (1 - r * 0.6), s = at([{ y: 0.12, rx: 0.11, rz: 0.125 }, { y: 0.16, rx: 0.121, rz: 0.134 }, { y: 0.215, rx: 0.132, rz: 0.142 }, { y: 0.25, rx: 0.12, rz: 0.13 }, { y: 0.262, rx: 0.07, rz: 0.075 }, { y: 0.263, rx: 0.002, rz: 0.002 }], mix(0.12, 0.263, r)); return [Math.sin(a) * s.rx * pl, mix(0.12, 0.263, r), Math.cos(a) * s.rz * pl - 0.004] }, true, true), wc)
  }

  for (const [par, b] of bags) for (const [m, l] of b) { const g = l.length > 1 ? mergeGeometries(l) : l[0]; if (!g) continue; const o = new THREE.Mesh(g, m); if (!touch) { o.castShadow = true; o.receiveShadow = false } par.add(o) }
  return { root, inner, legL: LL.hip, legR: LR.hip, kneeL: LL.knee, kneeR: LR.knee, armL: AL.sh, armR: AR.sh, elbowL: AL.el, elbowR: AR.el, head, lids }
}
