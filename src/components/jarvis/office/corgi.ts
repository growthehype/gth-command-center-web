import * as THREE from 'three'
import { rnd } from './sim'

/**
 * Snax: a slim blue merle corgi. Silvery white coat, soft grey marbling, plenty of black patches and spots,
 * white legs, chest and face. No brown (Omar, Dec 23, 2026).
 */
type Slice = { z: number; rx: number; ry: number; y: number }
const cr = (a: number, b: number, c: number, d: number, t: number) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
const slice = (S: Slice[], z: number) => {
  let i = 1; while (i < S.length - 1 && z > S[i].z) i++
  const p1 = S[i - 1], p2 = S[i], p0 = S[Math.max(0, i - 2)], p3 = S[Math.min(S.length - 1, i + 1)], t = Math.min(1, Math.max(0, (z - p1.z) / (p2.z - p1.z)))
  return { rx: Math.max(0.0004, cr(p0.rx, p1.rx, p2.rx, p3.rx, t)), ry: Math.max(0.0004, cr(p0.ry, p1.ry, p2.ry, p3.ry, t)), y: cr(p0.y, p1.y, p2.y, p3.y, t) }
}
// a smooth body along z. The texture seam runs underneath, where the coat is plain white
function along(S: Slice[], rows: number, cols: number) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [], z0 = S[0].z, z1 = S[S.length - 1].z
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) {
    const e = r / rows, z = z0 + (z1 - z0) * (0.5 - 0.5 * Math.cos(e * Math.PI)) , s = slice(S, z), a = Math.PI + (c / cols) * Math.PI * 2
    pos.push(Math.sin(a) * s.rx, s.y + Math.cos(a) * s.ry, z); uv.push(c / cols, (z - z0) / (z1 - z0))
  }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const a = r * (cols + 1) + c, b = a + 1, d = a + cols + 1; idx.push(a, d, b, b, d, d + 1) }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals()
  return g
}
function coat(kind: 'body' | 'head' | 'plain') {
  const c = document.createElement('canvas'); c.width = c.height = 1024; const g = c.getContext('2d')!, k = kind
  g.fillStyle = '#e3e5e8'; g.fillRect(0, 0, 1024, 1024)
  g.filter = 'blur(16px)'
  for (let i = 0; i < 46; i++) { const v = 150 + rnd(k + 'g' + i) * 40; g.fillStyle = `rgba(${v},${v + 7},${v + 17},0.34)`; g.beginPath(); const r = 40 + rnd(k + 'r' + i) * 90; g.ellipse(rnd(k + 'x' + i) * 1024, rnd(k + 'y' + i) * 1024, r, r * (0.4 + rnd(k + 'e' + i) * 0.5), rnd(k + 'a' + i) * 3, 0, 7); g.fill() }
  g.filter = 'none'
  for (let i = 0; i < 900; i++) { const v = 95 + rnd(k + 't' + i) * 60; g.fillStyle = `rgba(${v},${v + 6},${v + 14},0.34)`; g.beginPath(); g.ellipse(rnd(k + 'tx' + i) * 1024, rnd(k + 'ty' + i) * 1024, 2 + rnd(k + 'tr' + i) * 4, 1.5 + rnd(k + 'ts' + i) * 2.5, rnd(k + 'ta' + i) * 3, 0, 7); g.fill() }
  // ragged black patches, spread evenly so every side of him shows a few, then loose spots
  const patch = (cx: number, cy: number, size: number, id: string) => { g.fillStyle = '#17181a'; for (let j = 0; j < 14; j++) { g.beginPath(); g.ellipse(cx + (rnd(id + 'p' + j) - 0.5) * size * 1.9, cy + (rnd(id + 'q' + j) - 0.5) * size * 1.5, size * (0.22 + rnd(id + 's' + j) * 0.4), size * (0.18 + rnd(id + 'u' + j) * 0.3), rnd(id + 'v' + j) * 3, 0, 7); g.fill() } }
  if (k === 'body') {
    for (let i = 0; i < 15; i++) { const col = i % 5, row = Math.floor(i / 5); patch(190 + col * 160 + (rnd('sx' + i) - 0.5) * 110, 170 + row * 330 + (rnd('sy' + i) - 0.5) * 200, 40 + rnd('sz' + i) * 46, 'b' + i) }
    for (let i = 0; i < 70; i++) { const r = 6 + rnd('sr' + i) * 17; g.fillStyle = '#1a1b1d'; g.beginPath(); g.ellipse(130 + rnd('spx' + i) * 764, rnd('spy' + i) * 1024, r, r * (0.6 + rnd('spe' + i) * 0.5), rnd('spa' + i) * 3, 0, 7); g.fill() }
  } else if (k === 'head') {
    patch(262, 640, 104, 'h1'); patch(764, 660, 92, 'h2'); patch(330, 850, 60, 'h3'); patch(690, 880, 66, 'h4')
    for (let i = 0; i < 22; i++) { const r = 5 + rnd('hr' + i) * 11; g.fillStyle = '#1a1b1d'; g.beginPath(); g.ellipse(240 + rnd('hx' + i) * 540, 380 + rnd('hy' + i) * 600, r, r * 0.8, 0, 0, 7); g.fill() }
    // the white blaze up the middle of the face, opening into a white muzzle at the front
    g.fillStyle = '#f4f1ec'; g.fillRect(0, 0, 1024, 330); g.beginPath(); g.moveTo(400, 320); g.quadraticCurveTo(470, 480, 486, 760); g.quadraticCurveTo(512, 850, 538, 760); g.quadraticCurveTo(554, 480, 624, 320); g.fill()
  } else for (let i = 0; i < 40; i++) { const r = 22 + rnd('pr' + i) * 74; g.fillStyle = '#17181a'; g.beginPath(); g.ellipse(rnd('px' + i) * 1024, rnd('py' + i) * 1024, r, r * 0.7, rnd('pa' + i) * 3, 0, 7); g.fill() }
  // white underneath, with a soft ragged edge
  g.filter = 'blur(5px)'; g.fillStyle = '#f4f1ec'
  for (const x of [0, 1024]) { g.beginPath(); for (let i = 0; i <= 40; i++) { const w = (k === 'body' ? 150 : 200) + Math.sin(i * 1.7) * 14 + rnd(k + 'w' + i + x) * 30; g.lineTo(x ? 1024 - w : w, (i / 40) * 1024) } g.lineTo(x, 1024); g.lineTo(x, 0); g.closePath(); g.fill() }
  g.filter = 'none'
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t
}

export function buildCorgi(touch: boolean) {
  const q = touch ? 0.5 : 1, n = (v: number) => Math.max(8, Math.round(v * q))
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body)
  const m = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ roughness: 0.9, ...o })
  const bodyM = m({ map: coat('body') }), headM = m({ map: coat('head') }), earM = m({ map: coat('plain') }), white = m({ color: '#f1eee8' }), dark = m({ color: '#121113', roughness: 0.3 }), pink = m({ color: '#cfa39d', roughness: 0.7 })
  const add = (par: THREE.Object3D, g: THREE.BufferGeometry, mt: THREE.Material, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(g, mt); o.position.set(x, y, z); par.add(o); return o }
  const ball = (r = 1) => new THREE.SphereGeometry(r, n(28), n(20))
  add(body, along([{ z: -0.285, rx: 0.002, ry: 0.002, y: 0.223 }, { z: -0.272, rx: 0.04, ry: 0.045, y: 0.219 }, { z: -0.22, rx: 0.069, ry: 0.079, y: 0.209 }, { z: -0.09, rx: 0.064, ry: 0.073, y: 0.207 }, { z: 0.05, rx: 0.07, ry: 0.084, y: 0.202 }, { z: 0.16, rx: 0.077, ry: 0.098, y: 0.207 }, { z: 0.235, rx: 0.069, ry: 0.094, y: 0.219 }, { z: 0.284, rx: 0.042, ry: 0.06, y: 0.235 }, { z: 0.298, rx: 0.002, ry: 0.002, y: 0.239 }], n(64), n(56)), bodyM)
  const chest = add(body, ball(), white, 0, 0.222, 0.232); chest.scale.set(0.056, 0.084, 0.068)
  ;[-1, 1].forEach(sd => { const h = add(body, ball(), white, sd * 0.041, 0.176, -0.186); h.scale.set(0.034, 0.07, 0.06); const sh = add(body, ball(), white, sd * 0.047, 0.17, 0.172); sh.scale.set(0.031, 0.062, 0.05) })
  // neck and head
  const neck = add(body, new THREE.CylinderGeometry(0.052, 0.074, 0.15, n(28), 1, true), bodyM, 0, 0.307, 0.252); neck.rotation.x = 0.42
  const ruff = add(body, ball(), white, 0, 0.25, 0.268); ruff.scale.set(0.054, 0.066, 0.052)
  const head = new THREE.Group(); head.position.set(0, 0.4, 0.29); body.add(head)
  add(head, along([{ z: -0.09, rx: 0.002, ry: 0.002, y: 0.004 }, { z: -0.078, rx: 0.046, ry: 0.044, y: 0.004 }, { z: -0.022, rx: 0.084, ry: 0.074, y: 0.006 }, { z: 0.03, rx: 0.079, ry: 0.066, y: 0.0 }, { z: 0.066, rx: 0.051, ry: 0.045, y: -0.013 }, { z: 0.096, rx: 0.0335, ry: 0.0325, y: -0.023 }, { z: 0.126, rx: 0.0255, ry: 0.0265, y: -0.026 }, { z: 0.141, rx: 0.015, ry: 0.016, y: -0.025 }, { z: 0.1455, rx: 0.001, ry: 0.001, y: -0.024 }], n(56), n(48)), headM)
  const nose = add(head, ball(), dark, 0, -0.0105, 0.139); nose.scale.set(0.0155, 0.0115, 0.012)
  // a soft open smile with a little tongue
  const mouth = new THREE.CatmullRomCurve3([[-0.04, -0.028, 0.07], [-0.0265, -0.043, 0.1], [-0.009, -0.0435, 0.13], [0, -0.0385, 0.1395], [0.009, -0.0435, 0.13], [0.0265, -0.043, 0.1], [0.04, -0.028, 0.07]].map(v => new THREE.Vector3(...(v as [number, number, number]))))
  add(head, new THREE.TubeGeometry(mouth, n(36), 0.0018, 6), dark)
  const tongue = add(head, ball(), pink, 0, -0.053, 0.117); tongue.scale.set(0.0125, 0.004, 0.022); tongue.rotation.x = 0.35
  ;[-1, 1].forEach(sd => {
    const e = add(head, ball(), dark, sd * 0.0425, 0.02, 0.0545); e.scale.set(0.0145, 0.0155, 0.0105); e.rotation.y = sd * 0.5
    const gl = add(head, ball(), m({ color: '#ffffff', roughness: 0.2 }), sd * 0.0425 + 0.0045, 0.0265, 0.0645); gl.scale.setScalar(0.0033)
  })
  // big upright ears, rounded at the tip, pink inside
  const ears: THREE.Object3D[] = []
  const ear = (w: number, h: number, d: number) => { const g = new THREE.SphereGeometry(1, n(24), n(24)); const p = g.getAttribute('position') as THREE.BufferAttribute; for (let i = 0; i < p.count; i++) { const y = (p.getY(i) + 1) / 2, k = Math.pow(1 - y, 0.55) * (0.72 + 0.6 * y) ; const s = Math.hypot(p.getX(i), p.getZ(i)) || 1; p.setXYZ(i, (p.getX(i) / s) * w * k * Math.min(1, s * 3), y * h, (p.getZ(i) / s) * d * k * Math.min(1, s * 3)) } g.computeVertexNormals(); return g }
  ;[-1, 1].forEach(sd => {
    const g = new THREE.Group(); g.position.set(sd * 0.05, 0.046, -0.01); g.rotation.set(-0.04, sd * 0.3, -sd * 0.26); head.add(g); ears.push(g)
    add(g, ear(0.047, 0.128, 0.0155), earM); add(g, ear(0.028, 0.094, 0.009), pink, 0, 0.008, 0.0098)
  })
  // slender white legs on neat paws
  const legs: THREE.Object3D[] = []
  ;[[-0.046, 0.168], [0.046, 0.168], [-0.046, -0.19], [0.046, -0.19]].forEach(([x, z]) => {
    const p = new THREE.Group(); p.position.set(x, 0.142, z); body.add(p); legs.push(p)
    const l = add(p, new THREE.CapsuleGeometry(0.0245, 0.082, 6, n(20)), white, 0, -0.056, 0); l.scale.set(1, 1, 1.08)
    const paw = add(p, ball(), white, 0, -0.1235, 0.012); paw.scale.set(0.029, 0.0195, 0.038)
    ;[-0.009, 0, 0.009].forEach(dx => add(p, new THREE.CapsuleGeometry(0.0014, 0.01, 3, 6), m({ color: '#b9b4ab' }), dx, -0.1195, 0.0482))
  })
  const tail = new THREE.Group(); tail.position.set(0, 0.25, -0.262); body.add(tail)
  const tp = new THREE.CatmullRomCurve3([[0, 0, 0], [0, 0.045, -0.045], [0, 0.105, -0.052], [0, 0.15, -0.028]].map(v => new THREE.Vector3(...(v as [number, number, number]))))
  const tg = new THREE.TubeGeometry(tp, n(28), 0.021, n(16)); { const p = tg.getAttribute('position') as THREE.BufferAttribute, R = n(16) + 1; for (let i = 0; i < p.count; i++) { const u = Math.floor(i / R) / n(28), c = tp.getPoint(Math.min(1, u)), k = 0.55 + 0.62 * Math.sin(Math.PI * Math.min(1, u * 0.82 + 0.12)); p.setXYZ(i, c.x + (p.getX(i) - c.x) * k, c.y + (p.getY(i) - c.y) * k, c.z + (p.getZ(i) - c.z) * k) } tg.computeVertexNormals() }
  add(tail, tg, earM); const tip = add(tail, ball(), white, 0, 0.15, -0.028); tip.scale.setScalar(0.0165)
  const collar = add(body, new THREE.TorusGeometry(0.0665, 0.0085, 12, n(48)), m({ color: '#101012', roughness: 0.5 }), 0, 0.316, 0.262); collar.rotation.x = Math.PI / 2 + 0.36
  const tagM = add(body, new THREE.CylinderGeometry(0.011, 0.011, 0.003, n(20)), m({ color: '#caa56a', roughness: 0.35, metalness: 1 }), 0, 0.277, 0.3335); tagM.rotation.x = Math.PI / 2
  return { root, body, legs, tail, head, ears }
}
