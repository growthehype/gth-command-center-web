import * as THREE from 'three'

/**
 * Snax, drawn from Omar's photo of him (Dec 23, 2026): a scruffy merle corgi cross. Grey grizzled mask with a white
 * blaze, white wiry muzzle, big dark rounded ears, white chest, legs and tail, and a warm fawn back with black
 * patches. No collar. His body is one smooth blended surface with thousands of real hairs on it, each coloured
 * by where it grows, so the coat map below is the only place his markings live.
 */
type V3 = [number, number, number]
type RGB = [number, number, number]
type Field = (x: number, y: number, z: number) => number
type Coat = (p: V3, n: V3) => { c: RGB; len: number; dir: V3; lift?: number }

const hex = (h: string): RGB => { const c = new THREE.Color(h); return [c.r, c.g, c.b] }
const mixC = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const cl = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const ss = (a: number, b: number, v: number) => { const t = cl((v - a) / (b - a)); return t * t * (3 - 2 * t) }
const hash = (x: number, y: number, z: number) => { let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2147483647 ^ 91138233); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967295 }
const noise = (x: number, y: number, z: number) => {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), f = (v: number) => v * v * (3 - 2 * v), u = f(x - xi), v = f(y - yi), w = f(z - zi); let s = 0
  for (let i = 0; i < 8; i++) { const a = i & 1, b = (i >> 1) & 1, c = i >> 2; s += hash(xi + a, yi + b, zi + c) * (a ? u : 1 - u) * (b ? v : 1 - v) * (c ? w : 1 - w) }
  return s
}
const n2 = (p: V3, k: number, o = 0) => noise(p[0] * k + o, p[1] * k + o * 1.7, p[2] * k + o * 0.6) * 0.65 + noise(p[0] * k * 2.3 + o, p[1] * k * 2.3, p[2] * k * 2.3) * 0.35
const seeded = (s: number) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }

// ---------- blended shapes ----------
const egg = (cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, tilt = 0): Field => {
  const c = Math.cos(tilt), s = Math.sin(tilt), m = Math.min(rx, ry, rz)
  return (x, y, z) => { const a = Math.abs(x) - cx, b0 = y - cy, d0 = z - cz, b = b0 * c - d0 * s, d = b0 * s + d0 * c, k0 = Math.hypot(a / rx, b / ry, d / rz), k1 = Math.hypot(a / rx / rx, b / ry / ry, d / rz / rz); return k1 < 1e-6 ? -m : k0 * (k0 - 1) / k1 }
}
const rod = (a: V3, b: V3, r0: number, r1: number): Field => {
  const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = d[0] ** 2 + d[1] ** 2 + d[2] ** 2
  return (x, y, z) => { const px = Math.abs(x) - a[0], py = y - a[1], pz = z - a[2], t = cl((px * d[0] + py * d[1] + pz * d[2]) / L); return Math.hypot(px - d[0] * t, py - d[1] * t, pz - d[2] * t) - (r0 + (r1 - r0) * t) }
}
const blend = (k: number, ...F: Field[]): Field => (x, y, z) => { let d = F[0](x, y, z); for (let i = 1; i < F.length; i++) { const e = F[i](x, y, z), h = Math.max(k - Math.abs(d - e), 0) / k; d = Math.min(d, e) - h * h * k * 0.25 } return d }

/** The surface where the field is zero, as a smooth mesh (surface nets). */
function skin(f: Field, lo: V3, hi: V3, step: number) {
  const N = [0, 1, 2].map(i => Math.ceil((hi[i] - lo[i]) / step) + 1), at = (i: number, j: number, k: number) => i + N[0] * (j + N[1] * k)
  const g = new Float32Array(N[0] * N[1] * N[2]); for (let k = 0; k < N[2]; k++) for (let j = 0; j < N[1]; j++) for (let i = 0; i < N[0]; i++) g[at(i, j, k)] = f(lo[0] + i * step, lo[1] + j * step, lo[2] + k * step)
  const id = new Int32Array(g.length).fill(-1), pos: number[] = [], idx: number[] = []
  for (let k = 0; k < N[2] - 1; k++) for (let j = 0; j < N[1] - 1; j++) for (let i = 0; i < N[0] - 1; i++) {
    let n = 0, x = 0, y = 0, z = 0
    const e = (a: number, b: number, c: number, d: number, h: number, l: number) => { const u = g[at(i + a, j + b, k + c)], v = g[at(i + d, j + h, k + l)]; if (u < 0 === v < 0) return; const t = u / (u - v); x += a + (d - a) * t; y += b + (h - b) * t; z += c + (l - c) * t; n++ }
    for (const a of [0, 1]) for (const b of [0, 1]) { e(0, a, b, 1, a, b); e(a, 0, b, a, 1, b); e(a, b, 0, a, b, 1) }
    if (n) { id[at(i, j, k)] = pos.length / 3; pos.push(lo[0] + (i + x / n) * step, lo[1] + (j + y / n) * step, lo[2] + (k + z / n) * step) }
  }
  const quad = (a: number, b: number, c: number, d: number, fl: boolean) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (fl) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d) }
  for (let k = 1; k < N[2] - 1; k++) for (let j = 1; j < N[1] - 1; j++) for (let i = 1; i < N[0] - 1; i++) {
    const s = g[at(i, j, k)] < 0
    if (s !== g[at(i + 1, j, k)] < 0) quad(id[at(i, j - 1, k - 1)], id[at(i, j, k - 1)], id[at(i, j, k)], id[at(i, j - 1, k)], !s)
    if (s !== g[at(i, j + 1, k)] < 0) quad(id[at(i - 1, j, k - 1)], id[at(i - 1, j, k)], id[at(i, j, k)], id[at(i, j, k - 1)], !s)
    if (s !== g[at(i, j, k + 1)] < 0) quad(id[at(i - 1, j - 1, k)], id[at(i, j - 1, k)], id[at(i, j, k)], id[at(i - 1, j, k)], !s)
  }
  return { pos, idx }
}
const grad = (f: Field, p: V3): V3 => { const h = 0.0015, x = f(p[0] + h, p[1], p[2]) - f(p[0] - h, p[1], p[2]), y = f(p[0], p[1] + h, p[2]) - f(p[0], p[1] - h, p[2]), z = f(p[0], p[1], p[2] + h) - f(p[0], p[1], p[2] - h), l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l] }

/** A shape with its coat: skin and hair in one mesh. `hairs` is how many, `w` how wide each one is. */
function furry(f: Field, lo: V3, hi: V3, step: number, coat: Coat, hairs: number, w: number, seed: number) {
  const { pos, idx } = skin(f, lo, hi, step), nor: number[] = [], col: number[] = [], P: number[] = [...pos], I: number[] = [...idx], R = seeded(seed)
  for (let i = 0; i < pos.length; i += 3) { const p: V3 = [pos[i], pos[i + 1], pos[i + 2]], n = grad(f, p), c = coat(p, n).c; nor.push(...n); col.push(c[0] * 0.8, c[1] * 0.8, c[2] * 0.8) }
  // spread the hairs evenly over the surface by area
  const T = idx.length / 3, cum = new Float32Array(T); let A = 0
  const v = (i: number): V3 => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]
  for (let t = 0; t < T; t++) { const a = v(idx[t * 3]), b = v(idx[t * 3 + 1]), c = v(idx[t * 3 + 2]), u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], q = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; A += Math.hypot(u[1] * q[2] - u[2] * q[1], u[2] * q[0] - u[0] * q[2], u[0] * q[1] - u[1] * q[0]) / 2; cum[t] = A }
  let t = 0
  for (let h = 0; h < hairs; h++) {
    const goal = ((h + R()) / hairs) * A; while (t < T - 1 && cum[t] < goal) t++
    let a = R(), b = R(); if (a + b > 1) { a = 1 - a; b = 1 - b }
    const p0 = v(idx[t * 3]), p1 = v(idx[t * 3 + 1]), p2 = v(idx[t * 3 + 2]), p = [0, 1, 2].map(i => p0[i] + (p1[i] - p0[i]) * a + (p2[i] - p0[i]) * b) as V3
    const n = grad(f, p), k = coat(p, n); if (k.len < 0.001) continue
    let d = k.dir; const j = 0.38; d = [d[0] + (R() - 0.5) * j * 2, d[1] + (R() - 0.5) * j * 2, d[2] + (R() - 0.5) * j * 2]
    let dn = d[0] * n[0] + d[1] * n[1] + d[2] * n[2]; d = [d[0] - n[0] * dn, d[1] - n[1] * dn, d[2] - n[2] * dn]; let l = Math.hypot(...d) || 1
    const up = (k.lift ?? 0.34) * (0.6 + R() * 0.9); d = [d[0] / l + n[0] * up, d[1] / l + n[1] * up, d[2] / l + n[2] * up]; l = Math.hypot(...d); d = [d[0] / l, d[1] / l, d[2] / l]
    let s: V3 = [d[1] * n[2] - d[2] * n[1], d[2] * n[0] - d[0] * n[2], d[0] * n[1] - d[1] * n[0]]; l = Math.hypot(...s) || 1; const ww = w * (0.6 + R() * 0.7); s = [s[0] / l * ww, s[1] / l * ww, s[2] / l * ww]
    const stray = R(), kc = stray < 0.13 ? mixC(k.c, CREAM, 0.06 + 0.44 * ss(0.04, 0.3, k.c[1])) : stray > 0.88 ? mixC(k.c, BLACK, 0.42) : k.c
    const len = k.len * (0.55 + R() * 0.75), g = (R() - 0.5) * 0.36, tone = 1 + g, o = P.length / 3, bend = len * 0.16
    const put = (u: number, wd: number, sh: number) => { const y = -u * u * bend; P.push(p[0] + d[0] * len * u + s[0] * wd - n[0] * bend * u * u, p[1] + d[1] * len * u + s[1] * wd + y * 0.6, p[2] + d[2] * len * u + s[2] * wd - n[2] * bend * u * u); nor.push(...n); col.push(cl(kc[0] * tone * sh), cl(kc[1] * tone * sh), cl(kc[2] * tone * sh)) }
    put(0, -1, 0.74); put(0, 1, 0.74); put(0.55, -0.72, 0.98); put(0.55, 0.72, 0.98); put(1, 0, 1.14)
    I.push(o, o + 1, o + 2, o + 1, o + 3, o + 2, o + 2, o + 3, o + 4)
  }
  const G = new THREE.BufferGeometry(); G.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); G.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); G.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); G.setIndex(I)
  return G
}

// ---------- his markings ----------
const FAWN = hex('#a98f78'), SAND = hex('#c6b49f'), GREY = hex('#8c8c8c'), SMOKE = hex('#4f5053'), BLACK = hex('#17181b'), WHITE = hex('#f2efe9'), CREAM = hex('#e2dacd'), EAR = hex('#33353a'), INNER = hex('#3d4046')
// black patches: middle, then size. Placed from the photo, repeated loosely on his other side
const PATCHES: [V3, number][] = [
  [[0.05, 0.27, 0.13], 0.05], [[-0.045, 0.28, 0.12], 0.055], [[0.02, 0.29, 0.06], 0.036], [[0.07, 0.215, 0.09], 0.03], [[-0.07, 0.21, 0.11], 0.032],
  [[0.055, 0.262, -0.02], 0.02], [[-0.05, 0.265, -0.035], 0.023], [[0.066, 0.235, -0.075], 0.019], [[-0.068, 0.225, 0.02], 0.018], [[0.02, 0.283, -0.075], 0.024], [[0.07, 0.2, 0.0], 0.013], [[-0.07, 0.2, -0.07], 0.016], [[0.068, 0.19, -0.05], 0.011],
  [[0.045, 0.262, -0.19], 0.05], [[-0.04, 0.265, -0.2], 0.056], [[0, 0.272, -0.225], 0.045], [[0.078, 0.18, -0.2], 0.03], [[-0.078, 0.175, -0.185], 0.032],
]
const patchAt = (p: V3) => { let b = 0; const w = (n2(p, 38, 3) - 0.5) * 1.35; for (const [c, r] of PATCHES) { const d = Math.hypot(p[0] - c[0], p[1] - c[1], (p[2] - c[2]) * 0.8) / r + w; if (d < 1.12) b = Math.max(b, 1 - ss(0.62, 1.12, d)) } return b }
const bodyCoat: Coat = p => {
  const [x, y, z] = p, wob = n2(p, 26, 9) - 0.5
  let c = mixC(FAWN, SAND, ss(0.35, 0.75, n2(p, 20, 1)))
  c = mixC(c, GREY, 0.62 * ss(0.5, 0.78, n2(p, 15, 5)))
  c = mixC(c, SMOKE, 0.85 * ss(0.25, 0.285, y + wob * 0.05) * (1 - ss(0.17, 0.24, z)))
  c = mixC(c, SMOKE, 0.5 * ss(0.2, 0.26, z) * ss(0.5, 0.7, n2(p, 34, 14))) // the dark line down his spine
  c = mixC(c, BLACK, patchAt(p) * 0.96)
  const neck = ss(0.17, 0.25, z), under = 1 - ss(0.158, 0.186, y + wob * 0.045 - neck * 0.02)
  c = mixC(c, CREAM, under)
  // white chest and throat, running up between the shoulders to the chin
  const front = ss(0.235, 0.275, z - Math.abs(x) * 0.62 - (y - 0.26) * 0.42 + wob * 0.04)
  c = mixC(c, WHITE, Math.max(front, ss(0.1, 0.17, z) * under))
  const len = 0.017 + 0.013 * neck + 0.01 * front + 0.006 * under
  return { c, len, dir: front > 0.4 ? [x * 2, -1, 0.1] : [x * 1.5, -0.42 - under * 0.4, -1], lift: front > 0.4 ? 0.36 : 0.3 }
}
const headCoat: Coat = p => {
  const [x, y, z] = p, ax = Math.abs(x), wob = n2(p, 40, 4) - 0.5
  // grey grizzled mask, darker over the eyes and toward the ears, fawn at the back of the neck
  let c = mixC(hex('#77787a'), hex('#a9a8a6'), ss(0.42, 0.75, n2(p, 60, 2)))
  c = mixC(c, SMOKE, 0.85 * ss(0.012, 0.05, y + wob * 0.03) * ss(0.012, 0.045, ax))
  c = mixC(c, BLACK, 0.78 * (1 - ss(0.014, 0.036, Math.hypot(ax - 0.044, (y - 0.018) * 1.1, z - 0.06) + wob * 0.012)))
  c = mixC(c, FAWN, 0.4 * ss(0.035, 0.08, -z) * (1 - ss(-0.01, 0.04, y)))
  // the blaze: narrow between the eyes, opening into a white muzzle and cheeks
  const w = 0.0038 + 0.005 * wob + 0.02 * ss(0.066, 0.086, z) + 0.05 * ss(0.08, 0.1, z)
  c = mixC(c, WHITE, (1 - ss(w * 0.75, w * 1.25, ax)) * ss(-0.045, -0.01, z))
  c = mixC(c, WHITE, ss(0.014, 0.034, -y + wob * 0.022 + z * 0.1) * ss(-0.05, 0.0, z))
  const muzzle = ss(0.07, 0.1, z), cheek = ss(0.045, 0.075, ax) * ss(0.0, 0.03, -y + 0.01)
  const len = 0.0125 + 0.013 * cheek + 0.004 * muzzle + 0.006 * ss(0.03, 0.07, y) + 0.004 * ss(0.03, 0.04, y) * ss(0.02, 0.05, z) - (Math.hypot(ax - 0.044, y - 0.018, z - 0.062) < 0.0145 ? 0.0085 : 0)
  return { c, len: Math.hypot(x, y + 0.004, z - 0.128) < 0.017 ? 0 : len, dir: [x * 7, muzzle > 0.3 ? (y < 0 ? -0.9 : 0.12) : y * 5 - 0.12 - cheek, -0.75 + muzzle * 0.2], lift: 0.34 + 0.12 * cheek }
}
const legCoat = (hind: boolean): Coat => p => {
  const wob = n2(p, 36, hind ? 7 : 6) - 0.5, up = ss(-0.045, 0.0, p[1] + wob * 0.05)
  let c = mixC(WHITE, hind ? mixC(GREY, CREAM, 0.45) : FAWN, up * 0.9)
  if (hind) c = mixC(c, BLACK, 0.9 * (1 - ss(0.75, 1.1, Math.hypot(p[1] + 0.0, p[2] + 0.012) / 0.034 + wob * 1.1)))
  return { c, len: 0.01 + 0.011 * up + 0.006 * ss(0, 0.02, -p[2]) * ss(-0.115, -0.09, p[1]), dir: [p[0] * 6, -1, -0.5], lift: 0.22 }
}

export function buildCorgi(touch: boolean) {
  const q = touch ? 0.26 : 1, sz = touch ? 1.75 : 1, step = touch ? 0.0115 : 0.0068
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body)
  const m = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ roughness: 0.9, ...o })
  const fur = m({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide })
  // hairs are lit like the skin they grow from, whichever way they face
  fur.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0')) }
  const dark = m({ color: '#151415', roughness: 0.42 }), eye = m({ color: '#120b08', roughness: 0.1 })
  const add = (par: THREE.Object3D, g: THREE.BufferGeometry, mt: THREE.Material, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(g, mt); o.position.set(x, y, z); par.add(o); return o }
  const ball = () => new THREE.SphereGeometry(1, touch ? 14 : 26, touch ? 10 : 18)
  const H = (n: number) => Math.round(n * q), W = 0.00155 * sz

  const torso = blend(0.05, egg(0, 0.213, -0.18, 0.062, 0.068, 0.092), egg(0, 0.215, -0.05, 0.056, 0.063, 0.15), egg(0, 0.215, 0.12, 0.063, 0.078, 0.125), egg(0, 0.225, 0.212, 0.052, 0.07, 0.066), rod([0, 0.25, 0.2], [0, 0.335, 0.272], 0.057, 0.051), egg(0.044, 0.178, -0.185, 0.03, 0.058, 0.055), egg(0.045, 0.178, 0.16, 0.026, 0.055, 0.046))
  add(body, furry(torso, [-0.115, 0.09, -0.3], [0.115, 0.45, 0.36], step, bodyCoat, H(21000), W, 11), fur)

  const head = new THREE.Group(); head.position.set(0, 0.366, 0.302); body.add(head)
  const skull = blend(0.03, egg(0, 0.008, -0.012, 0.074, 0.062, 0.074), egg(0.03, -0.016, 0.016, 0.04, 0.036, 0.046), rod([0, -0.015, 0.05], [0, -0.024, 0.107], 0.037, 0.0265), egg(0, -0.04, 0.085, 0.02, 0.013, 0.03), egg(0.027, 0.034, 0.04, 0.024, 0.014, 0.02))
  add(head, furry(skull, [-0.1, -0.09, -0.11], [0.1, 0.095, 0.155], step * 0.8, headCoat, H(12500), W * 0.8, 23), fur)
  const nose = add(head, ball(), dark, 0, -0.0115, 0.1335); nose.scale.set(0.0182, 0.0138, 0.0125)
  ;[-1, 1].forEach(sd => { const h = add(head, ball(), m({ color: '#050505' }), sd * 0.0075, -0.0135, 0.1445); h.scale.set(0.0032, 0.0026, 0.0022) })
  const mouth = new THREE.CatmullRomCurve3(([[-0.0265, -0.0325, 0.1165], [-0.011, -0.0405, 0.1375], [0, -0.0345, 0.142], [0.011, -0.0405, 0.1375], [0.0265, -0.0325, 0.1165]] as V3[]).map(v => new THREE.Vector3(...v)))
  add(head, new THREE.TubeGeometry(mouth, 36, 0.0012, 6), dark)
  ;[-1, 1].forEach(sd => {
    const rim = add(head, ball(), dark, sd * 0.0385, 0.0145, 0.0565); rim.scale.set(0.0148, 0.0128, 0.0095); rim.rotation.set(0, sd * 0.5, -sd * 0.12)
    const e = add(head, ball(), eye, sd * 0.0392, 0.0145, 0.0588); e.scale.set(0.0122, 0.0112, 0.0095); e.rotation.y = sd * 0.5
    const gl = add(head, ball(), m({ color: '#ffffff', roughness: 0.2, emissive: '#ffffff', emissiveIntensity: 0.3 }), sd * 0.0405 + 0.003, 0.0192, 0.0668); gl.scale.setScalar(0.0019)
  })

  // big dark ears, wide open and rounded at the top, with wisps along the edges
  const ears: THREE.Object3D[] = [], EH = 0.136, EW = 0.05
  const wide = (v: number) => EW * (v < 0.58 ? 0.6 + 0.4 * ss(-0.15, 0.58, v) : Math.sqrt(Math.max(0, 1 - ((v - 0.58) / 0.42) ** 2.3)))
  const earF: Field = (x, y, z) => { const v = cl(y / EH), w = wide(v) + 0.001, u = x / w, cup = -0.016 * (1 - Math.min(1, u * u)) * (1 - v * 0.55) - 0.004, th = 0.0062 * (1 - 0.55 * Math.min(1, u * u)); const top = Math.hypot(x / w, 0) - 1, d = Math.max(Math.abs(z - cup) - th, top * w * 0.8, y - EH, -y); return d * 0.7 }
  const earCoat = (sd: number): Coat => (p, n) => {
    const v = p[1] / EH, u = p[0] / (wide(cl(v)) + 0.001), edge = Math.max(ss(0.72, 0.97, Math.abs(u)), ss(0.9, 0.99, v)), inside = n[2] > 0.25 && edge < 0.6
    let c = inside ? mixC(INNER, SMOKE, 0.5 * v + 0.25 * n2(p, 60, 2)) : mixC(EAR, BLACK, 0.55 * n2(p, 50, 8))
    if (inside) c = mixC(c, hex('#a39c95'), 0.7 * ss(0.5, 0.95, -u * sd) * (1 - v)) // pale tufts at the inner edge
    c = mixC(c, GREY, 0.55 * (1 - ss(0.0, 0.2, v)))
    return { c, len: inside ? 0.007 + 0.018 * ss(0.4, 0.95, -u * sd) * (1 - v * 0.8) : 0.008 + 0.006 * edge * (1 - v), dir: [u * (0.4 + edge), 1, 0], lift: inside ? 0.16 : 0.12 + 0.16 * edge }
  }
  ;[-1, 1].forEach(sd => {
    const g = new THREE.Group(); g.position.set(sd * 0.05, 0.036, -0.01); g.rotation.set(-0.05, sd * 0.22, -sd * 0.42); head.add(g); ears.push(g)
    add(g, furry(earF, [-0.066, -0.012, -0.036], [0.066, EH + 0.012, 0.022], touch ? 0.006 : 0.0036, earCoat(sd), H(3000), W * 0.72, 31 + sd), fur)
  })

  const legs: THREE.Object3D[] = []
  const paw = (z: number) => [egg(0, -0.1245, z + 0.012, 0.0265, 0.0165, 0.034), egg(0.0095, -0.1255, z + 0.034, 0.0095, 0.0125, 0.0135), egg(0.0225, -0.1265, z + 0.024, 0.0085, 0.011, 0.0125)]
  const fore = furry(blend(0.02, rod([0, 0.004, 0], [0, -0.07, -0.002], 0.0275, 0.0215), rod([0, -0.07, -0.002], [0, -0.115, 0], 0.0215, 0.0225), ...paw(0)), [-0.05, -0.15, -0.05], [0.05, 0.045, 0.07], step * 0.85, legCoat(false), H(2000), W * 0.85, 41)
  const hind = furry(blend(0.022, egg(0, -0.004, 0.004, 0.031, 0.042, 0.043), rod([0, -0.03, 0.004], [0, -0.075, -0.018], 0.026, 0.0195), rod([0, -0.075, -0.018], [0, -0.115, -0.004], 0.0195, 0.021), ...paw(-0.004)), [-0.05, -0.15, -0.065], [0.05, 0.06, 0.07], step * 0.85, legCoat(true), H(2200), W * 0.85, 43)
  ;[[-0.045, 0.165], [0.045, 0.165], [-0.047, -0.19], [0.047, -0.19]].forEach(([x, z], i) => { const p = new THREE.Group(); p.position.set(x, 0.142, z); body.add(p); legs.push(p); add(p, i < 2 ? fore : hind, fur) })

  // a white plume of a tail
  const tail = new THREE.Group(); tail.position.set(0, 0.247, -0.262); body.add(tail)
  const TP: V3[] = [[0, -0.01, 0.02], [0, 0.03, -0.034], [0, 0.082, -0.052], [0, 0.128, -0.036]]
  add(tail, furry(blend(0.02, rod(TP[0], TP[1], 0.019, 0.0165), rod(TP[1], TP[2], 0.0165, 0.017), rod(TP[2], TP[3], 0.017, 0.009)), [-0.04, -0.045, -0.085], [0.04, 0.15, 0.05], step * 0.9, p => { const v = cl((p[1] + 0.01) / 0.13), wob = n2(p, 40, 12) - 0.5; return { c: mixC(mixC(BLACK, GREY, 0.3), WHITE, ss(0.12, 0.34, v + wob * 0.3)), len: 0.016 + 0.03 * ss(0.05, 0.6, v), dir: [p[0] * 9, 0.75, -0.45 + v * 0.5], lift: 0.42 } }, H(3000), W, 47), fur)
  return { root, body, legs, tail, head, ears }
}
