import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { CSS2DRenderer, CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { LOOKS, type AgentKey } from '../AgentAvatar'
import { W, D, WALL, ORDER, OFF, DEPTH, CORR, HOLO, deskOf, spotFor, plan, route, exitPath, skyAt, rnd, SHORT, ACT_LABEL, type Pt, type Spot, type Act } from './sim'

/**
 * GTH Headquarters in real 3D. A penthouse floor floating over a city at the team's real
 * office hours: glass offices, a café, a boardroom and Jarvis as a light column in the atrium.
 * Everything is built from code (no models, no images but the GTH mark).
 *
 * Phones get a lighter build: no shadows, no bloom, a capped frame rate and a lower resolution,
 * and the renderer drops resolution again (then asks for the 2D office) if frames run slow.
 */

export type Mate3D = { id: AgentKey; name: string; role: string; count: number; score?: number | null }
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
function planks() {
  const [c, g] = canvas(1024, 1024)
  const rows = 8, h = 1024 / rows
  for (let r = 0; r < rows; r++) {
    let x = -rnd('o' + r) * 400
    for (let i = 0; x < 1024; i++) {
      const len = 300 + rnd(`l${r}:${i}`) * 420, k = rnd(`k${r}:${i}`)
      const base = [62 + k * 22, 44 + k * 14, 30 + k * 9]
      g.fillStyle = `rgb(${base.join(',')})`; g.fillRect(x, r * h, len, h)
      g.globalAlpha = 0.18
      for (let j = 0; j < 9; j++) { g.strokeStyle = j % 2 ? '#1c120b' : '#7a5638'; g.lineWidth = 1 + rnd(`w${r}${i}${j}`) * 1.5; g.beginPath(); const yy = r * h + 8 + j * (h - 16) / 8; g.moveTo(x, yy); g.bezierCurveTo(x + len * 0.3, yy + 4, x + len * 0.7, yy - 4, x + len, yy + 2); g.stroke() }
      g.globalAlpha = 1; g.fillStyle = '#140d08'; g.fillRect(x, r * h, 2, h); x += len
    }
    g.fillStyle = '#140d08'; g.fillRect(0, r * h, 1024, 2)
  }
  return tex(c, [W / 4, D / 4])
}
function marble() {
  const [c, g] = canvas(1024, 1024)
  g.fillStyle = '#bdb6aa'; g.fillRect(0, 0, 1024, 1024)
  for (let i = 0; i < 26; i++) {
    g.strokeStyle = `rgba(${120 + rnd('m' + i) * 40},${110 + rnd('n' + i) * 30},${100},${0.12 + rnd('a' + i) * 0.22})`; g.lineWidth = 0.6 + rnd('lw' + i) * 2.2
    g.beginPath(); let x = rnd('x' + i) * 1024, y = 0; g.moveTo(x, y)
    for (let k = 0; k < 8; k++) { const nx = x + (rnd(`dx${i}${k}`) - 0.5) * 260, ny = y + 140; g.quadraticCurveTo((x + nx) / 2 + (rnd(`q${i}${k}`) - 0.5) * 120, (y + ny) / 2, nx, ny); x = nx; y = ny }
    g.stroke()
  }
  g.strokeStyle = 'rgba(80,70,60,0.18)'; g.lineWidth = 2
  for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(i * 256, 0); g.lineTo(i * 256, 1024); g.stroke(); g.beginPath(); g.moveTo(0, i * 256); g.lineTo(1024, i * 256); g.stroke() }
  return tex(c, [2.2, 2.4])
}
function rugTex() {
  const [c, g] = canvas(512, 512)
  const r = g.createRadialGradient(256, 256, 20, 256, 256, 256); r.addColorStop(0, '#bfb7aa'); r.addColorStop(1, '#a79d8c')
  g.fillStyle = r; g.beginPath(); g.arc(256, 256, 254, 0, Math.PI * 2); g.fill()
  g.strokeStyle = '#b8955a'; g.lineWidth = 6; g.beginPath(); g.arc(256, 256, 232, 0, Math.PI * 2); g.stroke()
  g.lineWidth = 1.5; g.beginPath(); g.arc(256, 256, 218, 0, Math.PI * 2); g.stroke()
  return tex(c)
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
function windowsTex() {
  const [c, g] = canvas(128, 1024)
  g.fillStyle = '#000'; g.fillRect(0, 0, 128, 1024)
  for (let r = 0; r < 160; r++) for (let k = 0; k < 10; k++) if (rnd(`win${r}:${k}`) > 0.7) { g.fillStyle = rnd(`wc${r}${k}`) > 0.82 ? '#bfe3ff' : '#ffd9a0'; g.fillRect(4 + k * 12.4, 2 + r * 6.4, 7, 3) }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t
}
function auroraTex() {
  const [c, g] = canvas(1024, 256)
  for (let x = 0; x < 1024; x += 2) {
    const h = 120 + Math.sin(x / 90) * 40 + Math.sin(x / 33) * 18, hue = x < 600 ? '60,242,164' : x < 820 ? '88,214,255' : '155,123,255'
    const l = g.createLinearGradient(0, 256 - h, 0, 256); l.addColorStop(0, `rgba(${hue},0)`); l.addColorStop(0.55, `rgba(${hue},0.55)`); l.addColorStop(1, `rgba(${hue},0)`)
    g.fillStyle = l; g.globalAlpha = 0.5 + 0.5 * Math.abs(Math.sin(x / 57)); g.fillRect(x, 256 - h, 2, h)
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t
}

// ---------- the engine ----------
type Body = {
  id: AgentKey; root: THREE.Group; inner: THREE.Group; legL: THREE.Group; legR: THREE.Group; armL: THREE.Group; armR: THREE.Group; ring: THREE.Mesh
  spot: Spot; pos: Pt; path: Pt[] | null; seg: number; face: number; phase: number
}
type Tag = { obj: CSS2DObject; el: HTMLDivElement; key: string }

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
  private anim: { rings: THREE.Object3D[]; dots: THREE.Mesh[]; leds: THREE.MeshBasicMaterial[]; aurora?: THREE.Mesh; stars?: THREE.Points; snow?: THREE.Points; halo?: THREE.Sprite; coreLight?: THREE.PointLight; core?: THREE.Group }
  private mats: Record<string, THREE.Material> = {}
  private dyn: { sun: THREE.DirectionalLight; hemi: THREE.HemisphereLight; lamps: THREE.MeshBasicMaterial[]; pools: { mat: THREE.MeshBasicMaterial; id?: AgentKey }[]; towers: THREE.MeshStandardMaterial; glow: THREE.MeshBasicMaterial[] }
  private hits: THREE.Object3D[] = []
  private frameTimes: number[] = []
  private quality = 0
  private interacting = 0
  private down: { x: number; y: number } | null = null

  constructor(host: HTMLElement, o: Opts) {
    this.host = host; this.o = o
    const touch = o.touch
    this.renderer = new THREE.WebGLRenderer({ antialias: !touch, powerPreference: 'high-performance', alpha: false })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, touch ? 1.25 : 1.75))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.05
    this.renderer.shadowMap.enabled = !touch
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    host.appendChild(this.renderer.domElement)
    this.renderer.domElement.className = 'o3-canvas'
    this.css = new CSS2DRenderer(); this.css.domElement.className = 'o3-labels'; host.appendChild(this.css.domElement)

    this.camera = new THREE.PerspectiveCamera(30, 1, 0.5, 400)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.06; this.controls.enablePan = false
    this.controls.rotateSpeed = 0.5; this.controls.zoomSpeed = 0.6
    this.controls.target.set(0, 2.1, 0.6)
    this.controls.addEventListener('start', () => { this.interacting = performance.now() })

    const pmrem = new THREE.PMREMGenerator(this.renderer)
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    this.scene.environment = env; this.disposables.push(env, pmrem)

    this.dyn = { sun: new THREE.DirectionalLight(), hemi: new THREE.HemisphereLight(), lamps: [], pools: [], towers: new THREE.MeshStandardMaterial(), glow: [] }
    this.anim = { rings: [], dots: [], leds: [] }
    this.build()
    if (!touch) {
      this.composer = new EffectComposer(this.renderer)
      this.composer.addPass(new RenderPass(this.scene, this.camera))
      this.bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.5, 0.45, 1.0)
      this.composer.addPass(this.bloom)
      this.composer.addPass(new OutputPass())
    }
    this.resize()
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(host)
    this.renderer.domElement.addEventListener('pointerdown', this.onDown)
    this.renderer.domElement.addEventListener('pointerup', this.onUp)
    document.addEventListener('visibilitychange', this.onVis)
    this.raf = requestAnimationFrame(this.loop)
  }
  private ro: ResizeObserver

  // ---------- public ----------
  set(s: Partial<EngineState>) {
    const teamChanged = s.team && s.team.map(m => m.id).join() !== this.state.team.map(m => m.id).join()
    this.state = { ...this.state, ...s }
    const key = `${this.state.t.getHours()}:${this.state.t.getMinutes()}|${this.state.team.map(m => m.id).join()}`
    if (key !== this.planKey || teamChanged) { this.planKey = key; this.replan() }
    const hour = this.state.t.getHours() + this.state.t.getMinutes() / 60
    if (Math.abs(hour - this.skyKey) > 0.08) { this.skyKey = hour; this.lighting(hour) }
    this.updateTags()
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
  private resize = () => {
    const w = Math.max(1, this.host.clientWidth), h = Math.max(1, this.host.clientHeight)
    this.renderer.setSize(w, h); this.css.setSize(w, h); this.composer?.setSize(w, h); this.bloom?.setSize(w / 2, h / 2)
    this.camera.aspect = w / h
    // frame the whole floor: fit width and height of the building from a three-quarter view
    const vf = THREE.MathUtils.degToRad(this.camera.fov / 2), hf = Math.atan(Math.tan(vf) * this.camera.aspect)
    // portrait screens look further down onto the floor, so its depth fills the height
    const tall = this.camera.aspect < 1
    const dist = Math.max((tall ? 13.6 : 15.2) / Math.tan(hf), 10.2 / Math.tan(vf))
    const theta = THREE.MathUtils.degToRad(64), phi = THREE.MathUtils.degToRad(tall ? 36 : 53)
    const t = this.controls.target
    this.camera.position.set(t.x + dist * Math.sin(phi) * Math.cos(theta), t.y + dist * Math.cos(phi), t.z + dist * Math.sin(phi) * Math.sin(theta))
    this.camDist = dist; if (this.scene.fog instanceof THREE.Fog) { this.scene.fog.near = dist + 12; this.scene.fog.far = dist + 120 }
    this.controls.minDistance = dist * 0.45; this.controls.maxDistance = dist * 1.25
    this.controls.minPolarAngle = THREE.MathUtils.degToRad(28); this.controls.maxPolarAngle = THREE.MathUtils.degToRad(72)
    const az = Math.atan2(this.camera.position.x - t.x, this.camera.position.z - t.z)
    this.controls.minAzimuthAngle = az - 0.75; this.controls.maxAzimuthAngle = az + 0.75
    this.camera.updateProjectionMatrix(); this.controls.update()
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
  private plant(g: THREE.Object3D, x: number, y: number, big = false) {
    const k = big ? 1.35 : 1
    this.cyl(g, x, y, 0, 0.42 * k, 0.2 * k, this.std('#d8d1c4', 0.55), 0.24 * k)
    const leaf = this.std('#2f6b4a', 0.7), leaf2 = this.std('#46905f', 0.7)
    for (let i = 0; i < 7; i++) {
      const s = new THREE.Mesh(new THREE.IcosahedronGeometry((0.16 + rnd(`p${x}${y}${i}`) * 0.1) * k, 0), i % 2 ? leaf : leaf2)
      const a = i * 0.9, rr = i === 0 ? 0 : 0.13 * k
      s.position.copy(V(x + Math.cos(a) * rr, y + Math.sin(a) * rr, (0.55 + (i === 0 ? 0.45 : rnd(`h${i}`) * 0.35)) * k)); s.scale.set(1, 1.5, 1); s.rotation.set(rnd('r' + i), a, 0)
      g.add(s)
    }
  }
  private chair(g: THREE.Object3D, x: number, y: number, rot: number, m: THREE.Material) {
    const c = new THREE.Group()
    this.box(c, x - 0.24, y - 0.24, 0.4, x + 0.24, y + 0.24, 0.48, m, 0.04)
    this.box(c, x - 0.24, y - 0.3, 0.48, x + 0.24, y - 0.24, 1.0, m, 0.03)
    this.cyl(c, x, y, 0, 0.4, 0.03, this.std('#9a9ea6', 0.3, 0.9))
    c.children.forEach(ch => { ch.position.sub(V(x, y, 0)) }); c.position.copy(V(x, y, 0)); c.rotation.y = rot
    g.add(c)
  }
  private label(text: string, sub: string, w = 512, h = 128) {
    const t = textTex([{ t: text, font: '700 54px Inter, system-ui, sans-serif', color: '#f4efe6', y: 64, spacing: 1 }, { t: sub.toUpperCase(), font: '600 28px Inter, system-ui, sans-serif', color: '#c9a66b', y: 108, spacing: 5 }], w, h)
    return new THREE.MeshBasicMaterial({ map: t, transparent: true, toneMapped: false, depthWrite: false })
  }

  private build() {
    const s = this.scene, g = new THREE.Group(); s.add(g)
    const walnut = this.std('#5c3d27', 0.5), brass = this.std('#caa56a', 0.25, 1), darkMetal = this.std('#14161b', 0.45, 0.8), stone = this.std('#e4dfd6', 0.32)
    const leather = this.std('#1b1b1f', 0.45), boucle = this.std('#e6dfd2', 0.95), oak = this.std('#9c7750', 0.5)
    const glass = this.mat('glass', () => new THREE.MeshPhysicalMaterial({ color: '#c6e6f5', transparent: true, opacity: 0.14, roughness: 0.04, metalness: 0.1, envMapIntensity: 1.6, side: THREE.DoubleSide, depthWrite: false }))
    const curtain = this.mat('curtain', () => new THREE.MeshPhysicalMaterial({ color: '#9fcbe6', transparent: true, opacity: 0.26, roughness: 0.03, metalness: 0.3, envMapIntensity: 2.2, side: THREE.DoubleSide, depthWrite: false }))

    // lights
    const hemi = this.dyn.hemi; hemi.color.set('#dfe9ff'); hemi.groundColor.set('#2a1f16'); s.add(hemi)
    const sun = this.dyn.sun; sun.position.copy(V(-18, -24, 26)); sun.target.position.copy(V(W / 2, D / 2, 0)); s.add(sun, sun.target)
    if (!this.o.touch) { sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); const c = sun.shadow.camera as THREE.OrthographicCamera; c.left = -24; c.right = 24; c.top = 19; c.bottom = -19; c.near = 1; c.far = 90; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02 }

    // blueprint grid and the slab the floor stands on
    this.box(g, 0, 0, -0.45, W, D, -0.01, this.std('#0e0f12', 0.5, 0.3))
    const edge = this.glow('#5aaaff', 2.2)
    this.box(g, 0, D - 0.02, -0.47, W, D + 0.02, -0.43, edge); this.box(g, W - 0.02, 0, -0.47, W + 0.02, D, -0.43, edge)
    this.box(g, 0, D - 0.02, -0.02, W, D + 0.02, 0.0, brass); this.box(g, W - 0.02, 0, -0.02, W + 0.02, D, 0.0, brass)

    // floors
    const floor = this.plane(g, 0, 0, W, D, 0, new THREE.MeshStandardMaterial({ map: planks(), roughness: 0.52, metalness: 0, envMapIntensity: 0.45 }))
    floor.receiveShadow = true
    const carpet = this.std('#23242a', 0.95)
    ORDER.forEach(id => { const o = OFF[id]; this.plane(g, o.x0 + 0.04, 0.04, o.x1 - 0.04, DEPTH - 0.04, 0.003, carpet).receiveShadow = true })
    this.plane(g, 0, 6.2, 8.4, D, 0.003, new THREE.MeshStandardMaterial({ map: marble(), roughness: 0.26, metalness: 0, envMapIntensity: 0.5 })).receiveShadow = true
    this.plane(g, 19, 8, W, D, 0.003, carpet).receiveShadow = true
    this.plane(g, 20.2, 9.6, 25.6, 13.2, 0.005, this.std('#2c2722', 1)).receiveShadow = true
    const rug = new THREE.Mesh(new THREE.CircleGeometry(2.7, 64), new THREE.MeshStandardMaterial({ map: rugTex(), roughness: 1 })); rug.rotation.x = -Math.PI / 2; rug.position.copy(V(HOLO[0], HOLO[1], 0.006)); rug.receiveShadow = true; g.add(rug)

    // curtain walls: sill, top beam, mullions and glass, with an LED cove along the floor
    const wallRun = (len: number, along: 'x' | 'y') => {
      const P2 = (u: number, v: number): [number, number] => (along === 'x' ? [u, v] : [v, u])
      const [a0, b0] = P2(0, -0.22), [a1, b1] = P2(len, 0)
      this.box(g, Math.min(a0, a1), Math.min(b0, b1), 0, Math.max(a0, a1), Math.max(b0, b1), 0.28, darkMetal)
      this.box(g, Math.min(a0, a1), Math.min(b0, b1), WALL - 0.22, Math.max(a0, a1), Math.max(b0, b1), WALL + 0.05, darkMetal)
      const n = Math.floor(len / 1.3) + 1, inst = new THREE.InstancedMesh(new THREE.BoxGeometry(along === 'x' ? 0.06 : 0.14, WALL - 0.5, along === 'x' ? 0.14 : 0.06), darkMetal, n)
      for (let i = 0; i < n; i++) { const [x, y] = P2(i * 1.3, -0.1); inst.setMatrixAt(i, new THREE.Matrix4().setPosition(V(x, y, WALL / 2 + 0.03))) }
      inst.castShadow = true; g.add(inst)
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(len, WALL - 0.5), curtain); const [cx, cy] = P2(len / 2, -0.1); pane.position.copy(V(cx, cy, WALL / 2 + 0.03)); if (along === 'y') pane.rotation.y = Math.PI / 2; g.add(pane)
      const [l0, m0] = P2(0, 0.02), [l1, m1] = P2(len, 0.07)
      this.box(g, Math.min(l0, l1), Math.min(m0, m1), 0.28, Math.max(l0, l1), Math.max(m0, m1), 0.31, this.glow('#ffd9a0', 1.6))
    }
    wallRun(W, 'x'); wallRun(D, 'y')

    // the city below and around the penthouse, fading into the haze
    const towers = this.dyn.towers; towers.color.set('#8796a8'); towers.roughness = 0.35; towers.metalness = 0.65; towers.emissive.set('#ffffff'); towers.emissiveMap = windowsTex(); towers.emissiveIntensity = 0
    const N = this.o.touch ? 110 : 190, city = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), towers, N)
    for (let i = 0, k = 0; k < N && i < 2000; i++) {
      const a = rnd('ta' + i) * Math.PI * 2, r = 34 + rnd('tr' + i) * 80, x = Math.cos(a) * r, z = Math.sin(a) * r
      const wd = 3 + rnd('tw' + i) * 6, dp = 3 + rnd('td' + i) * 6, top = -44 + rnd('th' + i) * (r < 50 ? 28 : r < 75 ? 42 : 56)
      const m = new THREE.Matrix4().compose(new THREE.Vector3(x, (top - 120) / 2, z), new THREE.Quaternion(), new THREE.Vector3(wd, top + 120, dp))
      city.setMatrixAt(k++, m)
    }
    s.add(city)
    // night sky: aurora curtains and stars beyond the windows
    const aur = new THREE.Mesh(new THREE.PlaneGeometry(190, 46), new THREE.MeshBasicMaterial({ map: auroraTex(), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }))
    aur.position.set(-48, 26, -70); aur.lookAt(new THREE.Vector3(0, 10, 0)); s.add(aur); this.anim.aurora = aur
    const sg = new THREE.BufferGeometry(), sp: number[] = []
    for (let i = 0; i < 500; i++) { const a = rnd('sa' + i) * Math.PI * 2, e = 0.12 + rnd('se' + i) * 0.9, r = 160; sp.push(Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r) }
    sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3))
    const stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: '#dfe9ff', size: 0.6, transparent: true, opacity: 0, depthWrite: false, toneMapped: false })); s.add(stars); this.anim.stars = stars
    // Edmonton snow, when it's snowing
    const flakes = this.o.touch ? 260 : 700, fg = new THREE.BufferGeometry(), fp = new Float32Array(flakes * 3)
    for (let i = 0; i < flakes; i++) { fp[i * 3] = (rnd('fx' + i) - 0.5) * 70; fp[i * 3 + 1] = -12 + rnd('fy' + i) * 30; fp[i * 3 + 2] = (rnd('fz' + i) - 0.5) * 60 }
    fg.setAttribute('position', new THREE.BufferAttribute(fp, 3))
    const snow = new THREE.Points(fg, new THREE.PointsMaterial({ color: '#ffffff', size: 0.09, transparent: true, opacity: 0.8, depthWrite: false })); snow.visible = false; s.add(snow); this.anim.snow = snow

    // ---------- offices ----------
    ORDER.forEach((id, i) => {
      const o = OFF[id], d = deskOf(id), L = LOOKS[id], room = new THREE.Group(); g.add(room)
      const acc = L.accent
      // glass walls and brass rails
      if (i > 0) { const p = new THREE.Mesh(new THREE.PlaneGeometry(DEPTH, 3.0), glass); p.rotation.y = Math.PI / 2; p.position.copy(V(o.x0, DEPTH / 2, 1.5)); room.add(p); this.box(room, o.x0 - 0.02, 0, 2.97, o.x0 + 0.02, DEPTH, 3.03, brass) }
      const dx = o.x0 + 0.35
      ;[[o.x0, dx], [dx + 1.0, o.x1]].forEach(([a, b]) => { const p = new THREE.Mesh(new THREE.PlaneGeometry(b - a, 3.0), glass); p.position.copy(V((a + b) / 2, DEPTH, 1.5)); room.add(p) })
      this.box(room, o.x0, DEPTH - 0.02, 2.97, o.x1, DEPTH + 0.02, 3.03, brass)
      this.box(room, dx + 0.98, DEPTH - 0.02, 0, dx + 1.02, DEPTH + 0.02, 3.0, brass)
      // etched nameplate on the glass
      const np = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.23), this.label(id[0].toUpperCase() + id.slice(1), SHORT[id])); np.position.copy(V(dx + 1.55, DEPTH + 0.015, 2.45)); room.add(np)
      // desk, monitor, chair, credenza, lamp
      this.box(room, d.x0, 1.55, 0.7, d.x1, 2.2, 0.76, walnut, 0.02)
      this.box(room, d.x0 + 0.05, 1.6, 0, d.x0 + 0.1, 2.15, 0.7, walnut); this.box(room, d.x1 - 0.1, 1.6, 0, d.x1 - 0.05, 2.15, 0.7, walnut)
      this.box(room, d.x0 + 0.1, 2.12, 0.3, d.x1 - 0.1, 2.15, 0.7, walnut)
      this.box(room, d.x0, 2.19, 0.74, d.x1, 2.21, 0.76, brass)
      const mid = d.xc + (id === 'iris' ? 0.55 : 0.42)
      this.box(room, mid - 0.31, 1.62, 0.86, mid + 0.31, 1.66, 1.24, this.std('#101215', 0.3, 0.6), 0.01)
      this.box(room, mid - 0.29, 1.618, 0.88, mid + 0.29, 1.622, 1.22, this.glow(acc, 1.4))
      this.box(room, mid - 0.04, 1.64, 0.76, mid + 0.04, 1.7, 0.86, this.std('#9a9ea6', 0.3, 0.9))
      this.box(room, d.x0 + 0.14, 1.78, 0.76, d.x0 + 0.42, 2.0, 0.78, stone)
      this.chair(room, d.xc, 0.9, 0, leather)
      this.box(room, o.x0 + 0.25, 0.04, 0, o.x0 + (id === 'iris' ? 1.6 : 1.45), 0.42, 0.58, walnut, 0.02)
      this.box(room, o.x0 + 0.25, 0.04, 0.58, o.x0 + (id === 'iris' ? 1.6 : 1.45), 0.42, 0.61, stone)
      const lampX = d.x1 - 0.2
      this.cyl(room, lampX, 1.75, 0.76, 1.1, 0.012, brass)
      const shade = this.cyl(room, lampX, 1.75, 1.08, 1.2, 0.11, this.std('#efe5cf', 0.8), 0.07)
      const lampMat = new THREE.MeshBasicMaterial({ color: '#ffd59a', toneMapped: false }); this.dyn.lamps.push(lampMat)
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), lampMat); bulb.position.copy(V(lampX, 1.75, 1.07)); room.add(bulb); void shade
      // warm pool of light on the desk and floor
      const pool = new THREE.MeshBasicMaterial({ map: radial('rgba(255,210,150,0.9)'), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })
      const pm = this.plane(room, d.xc - 1.4, 0.6, d.xc + 1.4, 3.4, 0.012, pool); pm.renderOrder = 2; this.dyn.pools.push({ mat: pool, id })
      // an accent rug
      this.plane(room, d.x0 - 0.25, 0.75, d.x1 + 0.25, 3.15, 0.008, this.std(new THREE.Color(acc).multiplyScalar(0.22).getStyle(), 1))
      this.signature(room, id)
      if (id !== 'iris') this.plant(room, o.x1 - 0.42, 3.5)
      // click anywhere in the office to open the agent
      const hit = new THREE.Mesh(new THREE.BoxGeometry(o.x1 - o.x0, 2.6, DEPTH), new THREE.MeshBasicMaterial({ visible: false })); hit.position.copy(V((o.x0 + o.x1) / 2, DEPTH / 2, 1.3)); hit.userData.hit = id; room.add(hit); this.hits.push(hit)
    })

    // ---------- café ----------
    const cafe = new THREE.Group(); g.add(cafe)
    this.box(cafe, 0.02, 6.7, 0, 0.8, 11.4, 1.0, this.std('#2b2724', 0.5), 0.02)
    this.box(cafe, 0.0, 6.65, 1.0, 0.86, 11.45, 1.05, stone, 0.01)
    this.box(cafe, 0.12, 8.1, 1.05, 0.62, 8.95, 1.48, this.std('#c9c6c0', 0.18, 1), 0.04)
    this.box(cafe, 0.62, 8.2, 1.2, 0.66, 8.85, 1.24, brass)
    ;[7.3, 9.9, 10.3, 10.8].forEach(y => this.cyl(cafe, 0.45, y, 1.05, 1.16, 0.05, this.std('#f3eee5', 0.3)))
    ;[7.4, 8.8, 10.2].forEach(y => { this.cyl(cafe, 1.05, y, 2.55, WALL, 0.006, brass); this.cyl(cafe, 1.05, y, 2.38, 2.56, 0.16, brass, 0.05); const b = new THREE.Mesh(new THREE.SphereGeometry(0.07, 14, 10), this.glow('#ffd59a', 2.4)); b.position.copy(V(1.05, y, 2.38)); cafe.add(b) })
    this.box(cafe, 3.2, 8.05, 0.7, 4.6, 13.1, 0.77, oak, 0.03)
    ;[[3.35, 8.25], [4.45, 8.25], [3.35, 12.9], [4.45, 12.9]].forEach(([x, y]) => this.box(cafe, x - 0.04, y - 0.04, 0, x + 0.04, y + 0.04, 0.7, darkMetal))
    ;[[2.72, -Math.PI / 2], [5.08, Math.PI / 2]].forEach(([x, r]) => [8.6, 9.85, 11.1, 12.35].forEach(y => this.chair(cafe, x, y, r + Math.PI, this.std('#2f2a25', 0.55))))
    ;[8.9, 10.6, 12.3].forEach(y => { this.cyl(cafe, 3.9, y, 2.25, WALL, 0.006, brass); const b = new THREE.Mesh(new THREE.SphereGeometry(0.2, 24, 16, 0, Math.PI * 2, 0, Math.PI / 2), brass); b.position.copy(V(3.9, y, 2.2)); cafe.add(b); const bl = new THREE.Mesh(new THREE.CircleGeometry(0.17, 20), this.glow('#ffd59a', 2.6)); bl.rotation.x = Math.PI / 2; bl.position.copy(V(3.9, y, 2.19)); cafe.add(bl) })
    const cafePool = new THREE.MeshBasicMaterial({ map: radial('rgba(255,210,150,0.9)'), transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false }); this.plane(cafe, 2.0, 7.4, 5.8, 13.8, 0.79, cafePool).renderOrder = 2; this.dyn.pools.push({ mat: cafePool })
    this.plant(cafe, 0.7, 14.2, true); this.plant(cafe, 7.8, 6.7)

    // ---------- atrium and Jarvis ----------
    const atr = new THREE.Group(); g.add(atr)
    this.box(atr, 11.9, 9.1, 0, 12.6, 12.0, 0.42, boucle, 0.12); this.box(atr, 11.72, 9.1, 0, 11.95, 12.0, 0.85, boucle, 0.1)
    this.box(atr, 13.2, 7.85, 0, 16.1, 8.55, 0.42, boucle, 0.12); this.box(atr, 13.2, 7.68, 0, 16.1, 7.92, 0.85, boucle, 0.1)
    this.plant(atr, 9.3, 13.9, true); this.plant(atr, 17.4, 13.4)
    const core = new THREE.Group(); core.position.copy(V(HOLO[0], HOLO[1], 0)); atr.add(core); this.anim.core = core
    const at = (z: number) => new THREE.Vector3(0, z, 0)
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.88, 0.12, 48), this.std('#111317', 0.3, 0.8)); base.position.copy(at(0.06)); core.add(base)
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.64, 0.38, 48), this.std('#15181e', 0.25, 0.9)); ped.position.copy(at(0.31)); core.add(ped)
    const brassRing = new THREE.Mesh(new THREE.TorusGeometry(0.61, 0.02, 10, 64), brass); brassRing.rotation.x = Math.PI / 2; brassRing.position.copy(at(0.5)); core.add(brassRing)
    const topDisc = new THREE.Mesh(new THREE.CircleGeometry(0.44, 48), this.glow('#7cc0ff', 1.8)); topDisc.rotation.x = -Math.PI / 2; topDisc.position.copy(at(0.505)); core.add(topDisc)
    const baseRing = new THREE.Mesh(new THREE.TorusGeometry(0.86, 0.012, 8, 80), this.glow('#7cc0ff', 3)); baseRing.rotation.x = Math.PI / 2; baseRing.position.copy(at(0.12)); core.add(baseRing)
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.45, WALL - 0.5, 48, 1, true), new THREE.MeshBasicMaterial({ map: vertical([[0, 'rgba(124,192,255,0)'], [0.75, 'rgba(124,192,255,0.22)'], [1, 'rgba(124,192,255,0.55)']]), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }))
    column.position.copy(at(0.5 + (WALL - 0.5) / 2)); core.add(column)
    ;[[1.0, 1.35, 0.012, 0.18], [0.72, 1.9, 0.009, -0.25], [0.45, 2.45, 0.01, 0.1], [0.55, 0.95, 0.008, 0]].forEach(([r, z, tube, tilt], i) => {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 8, 96, i === 0 ? Math.PI * 1.6 : Math.PI * 2), this.glow(i === 1 ? '#d6ecff' : '#6fb6ff', 3.2)); ring.rotation.x = Math.PI / 2 + tilt; ring.position.copy(at(z)); core.add(ring); this.anim.rings.push(ring)
    })
    for (let i = 0; i < 4; i++) { const dot = new THREE.Mesh(new THREE.SphereGeometry(i % 2 ? 0.03 : 0.045, 10, 8), this.glow(i % 2 ? '#ffffff' : '#9fd0ff', 4)); core.add(dot); this.anim.dots.push(dot) }
    const logo = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.TextureLoader().load('/icons/gth-white-512.png', t => { t.colorSpace = THREE.SRGBColorSpace }), color: new THREE.Color('#d9ecff').multiplyScalar(1.6), transparent: true, toneMapped: false, depthWrite: false }))
    logo.scale.set(0.62, 0.62, 1); logo.position.copy(at(1.65)); core.add(logo)
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: radial('rgba(110,180,255,0.9)'), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, opacity: 0.55 })); halo.scale.set(2.4, 2.4, 1); halo.position.copy(at(1.65)); core.add(halo); this.anim.halo = halo
    const light = new THREE.PointLight('#6fb6ff', 6, 9, 1.6); light.position.copy(at(1.6)); core.add(light); this.anim.coreLight = light
    const corePool = new THREE.MeshBasicMaterial({ map: radial('rgba(90,170,255,0.9)'), transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false })
    const cp = new THREE.Mesh(new THREE.PlaneGeometry(6, 6), corePool); cp.rotation.x = -Math.PI / 2; cp.position.copy(at(0.015)); cp.renderOrder = 2; core.add(cp)
    const coreHit = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 3, 12), new THREE.MeshBasicMaterial({ visible: false })); coreHit.position.copy(at(1.5)); coreHit.userData.hit = 'core'; core.add(coreHit); this.hits.push(coreHit)
    // ceiling halo over the atrium and a line light down the corridor
    const ceil = new THREE.Mesh(new THREE.TorusGeometry(2.25, 0.025, 8, 128), this.glow('#f4faff', 2.6)); ceil.rotation.x = Math.PI / 2; ceil.position.copy(V(HOLO[0], HOLO[1], WALL)); g.add(ceil)
    ;[-2.25, 2.25].forEach(dx => this.cyl(g, HOLO[0] + dx, HOLO[1], WALL, WALL + 0.6, 0.004, darkMetal))

    // ---------- boardroom ----------
    const br = new THREE.Group(); g.add(br)
    const gw = (a: number, b: number, alongX: boolean, at2: number) => { const p = new THREE.Mesh(new THREE.PlaneGeometry(b - a, 3.0), glass); if (alongX) p.position.copy(V((a + b) / 2, at2, 1.5)); else { p.rotation.y = Math.PI / 2; p.position.copy(V(at2, (a + b) / 2, 1.5)) } br.add(p) }
    gw(8, D, false, 19); gw(19, 19.55, true, 8); gw(20.7, W, true, 8)
    this.box(br, 19, 7.98, 2.97, W, 8.02, 3.03, brass); this.box(br, 18.98, 8, 2.97, 19.02, D, 3.03, brass)
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.6), new THREE.MeshBasicMaterial({ map: textTex([{ t: 'GTH TEAM', font: '700 72px Inter, system-ui, sans-serif', color: '#f4efe6', x: 60, y: 150, spacing: 4 }, { t: 'STAND-UP 9:15 AT JARVIS', font: '600 34px Inter, system-ui, sans-serif', color: '#c9a66b', x: 62, y: 215, spacing: 6 }, { t: 'Client review 3:30', font: '500 34px Inter, system-ui, sans-serif', color: '#8fb8e8', x: 62, y: 290 }], 1024, 512, '#0b0e14'), toneMapped: false }))
    scr.position.copy(V(23.6, 8.04, 1.95)); br.add(scr)
    this.box(br, 20.9, 10.6, 0.7, 24.9, 12, 0.77, walnut, 0.05)
    ;[21.4, 24.4].forEach(x => this.box(br, x - 0.05, 11.2, 0, x + 0.05, 11.4, 0.7, darkMetal))
    ;[21.6, 22.85, 24.1].forEach(x => { this.chair(br, x, 10.15, 0, leather); this.chair(br, x, 12.45, Math.PI, leather) })
    this.box(br, 21.4, 11.27, 2.3, 24.4, 11.33, 2.36, this.glow('#fff0d6', 2.2)); ;[21.6, 24.2].forEach(x => this.cyl(br, x, 11.3, 2.36, WALL, 0.004, brass))
    this.plant(br, 25.5, 14.5, true)

    // ---------- reception and the way in ----------
    const rc = new THREE.Group(); g.add(rc)
    this.box(rc, 15.6, 13.7, 0, 18.3, 14.45, 1.0, this.std('#121317', 0.35, 0.5), 0.03)
    this.box(rc, 15.55, 13.65, 1.0, 18.35, 14.5, 1.05, stone, 0.02)
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 0.36), new THREE.MeshBasicMaterial({ map: textTex([{ t: 'GROW THE HYPE', font: '800 64px Inter, system-ui, sans-serif', color: '#e9cf9a', x: 512, y: 92, align: 'center', spacing: 16 }], 1024, 128), transparent: true, toneMapped: false }))
    sign.position.copy(V(16.95, 14.455, 0.62)); rc.add(sign)
    this.plane(rc, 10.7, 14.1, 12.3, 15, 0.006, this.std('#121214', 0.9))
    this.box(rc, 10.62, 14.9, 0, 10.72, 15.0, 2.9, brass); this.box(rc, 12.28, 14.9, 0, 12.38, 15.0, 2.9, brass); this.box(rc, 10.62, 14.9, 2.82, 12.38, 15.0, 2.9, brass)
    this.box(rc, 10.75, 14.93, 2.76, 12.25, 14.97, 2.8, this.glow('#fff2d6', 2.6))

    // shadows on everything solid
    if (!this.o.touch) g.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && !(m.material as THREE.Material).transparent && !(m.material instanceof THREE.MeshBasicMaterial)) { m.castShadow = true; m.receiveShadow = true } })
  }

  private signature(room: THREE.Group, id: AgentKey) {
    const o = OFF[id], acc = LOOKS[id].accent, x = o.x1 - 0.62, y = 0.9
    const walnut = this.std('#5c3d27', 0.5), brass = this.std('#caa56a', 0.25, 1)
    if (id === 'fatima') { this.box(room, x - 0.2, y - 0.15, 0, x + 0.2, y + 0.15, 2.0, walnut, 0.03); const f = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.03, 32), this.std('#f1eadb', 0.4)); f.rotation.x = Math.PI / 2; f.position.copy(V(x, y + 0.16, 1.6)); room.add(f); const r = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.012, 8, 40), brass); r.position.copy(V(x, y + 0.17, 1.6)); room.add(r) }
    if (id === 'amara') { this.box(room, x - 0.32, y - 0.26, 0, x + 0.32, y + 0.26, 0.86, this.std('#7a6036', 0.3, 0.9), 0.03); const k = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.03, 24), brass); k.rotation.x = Math.PI / 2; k.position.copy(V(x, y + 0.28, 0.5)); room.add(k) }
    if (id === 'carlos') { ;[-0.22, 0.22].forEach(dx => { const l = this.cyl(room, x + dx, y, 0, 1.75, 0.015, this.std('#9c7750', 0.5)); l.rotation.z = dx > 0 ? -0.08 : 0.08 }); const cv = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.6), new THREE.MeshStandardMaterial({ map: textTex([], 4, 4), color: '#ffffff' })); const tx = textTex([], 256, 220, '#f3ede2'); const cg = (tx.image as HTMLCanvasElement).getContext('2d')!; cg.fillStyle = acc; cg.fillRect(20, 20, 70, 180); cg.fillStyle = '#7c9cff'; cg.fillRect(100, 20, 50, 180); cg.fillStyle = '#f5c451'; cg.beginPath(); cg.arc(200, 60, 32, 0, 7); cg.fill(); tx.needsUpdate = true; (cv.material as THREE.MeshStandardMaterial).map = tx; cv.position.copy(V(x, y + 0.06, 1.35)); cv.rotation.x = -0.12; room.add(cv) }
    if (id === 'leo') { this.cyl(room, x, y, 0, 0.9, 0.02, brass); this.cyl(room, x, y, 0, 0.03, 0.2, brass); const gl = new THREE.Mesh(new THREE.SphereGeometry(0.24, 32, 20), this.std('#2f6aa6', 0.35, 0.1)); gl.position.copy(V(x, y, 1.15)); room.add(gl); const m = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.01, 8, 48), brass); m.position.copy(V(x, y, 1.15)); m.rotation.y = 0.6; room.add(m) }
    if (id === 'nia') { this.cyl(room, x, y, 0, 0.9, 0.02, this.std('#2a2a2e', 0.5)); this.box(room, x - 0.22, y - 0.03, 0.9, x + 0.22, y + 0.03, 1.9, this.std('#ece5d8', 0.8)); ;[0, 1, 2, 3].forEach(i => this.box(room, x - 0.16 + (i % 2) * 0.17, y + 0.03, 1.2 + Math.floor(i / 2) * 0.3, x - 0.03 + (i % 2) * 0.17, y + 0.04, 1.4 + Math.floor(i / 2) * 0.3, this.glow(i === 1 ? acc : '#e7dcff', i === 1 ? 1.2 : 0.9))) }
    if (id === 'kenji') { this.box(room, x - 0.32, y - 0.3, 0, x + 0.32, y + 0.3, 2.0, this.std('#121419', 0.35, 0.7), 0.02); for (let i = 0; i < 6; i++) { const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(i % 2 ? acc : '#5ee0a0').multiplyScalar(2.5), toneMapped: false }); this.anim.leds.push(m); const l = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.02, 0.01), m); l.position.copy(V(x - 0.2, y + 0.305, 1.75 - i * 0.27)); room.add(l); this.box(room, x - 0.12, y + 0.3, 1.74 - i * 0.27, x + 0.26, y + 0.305, 1.76 - i * 0.27, this.std('#2a2e36', 0.5)) } }
    if (id === 'zara') { this.box(room, x - 0.4, y - 0.18, 0, x + 0.4, y + 0.18, 1.75, walnut, 0.02); const cols = [acc, '#e9e2d4', '#7c9cff', '#f5c451', '#ff7a59']; for (let r = 0; r < 3; r++) for (let b = 0; b < 5; b++) this.box(room, x - 0.34 + b * 0.135, y - 0.1, 0.2 + r * 0.53, x - 0.24 + b * 0.135, y + 0.17, 0.58 + r * 0.53, this.std(cols[(b + r) % 5], 0.7)) }
    if (id === 'iris') {
      const bc = this.std('#e6dfd2', 0.95); this.box(room, 22.0, 0.5, 0, 22.8, 1.3, 0.45, bc, 0.12); this.box(room, 22.0, 0.45, 0.4, 22.8, 0.62, 1.1, bc, 0.08)
      this.cyl(room, 25.4, 0.7, 0, 1.75, 0.015, brass); const sh = this.cyl(room, 25.4, 0.7, 1.6, 1.88, 0.2, this.std('#efe5cf', 0.8), 0.14); void sh
      const m = new THREE.MeshBasicMaterial({ color: '#ffd59a', toneMapped: false }); this.dyn.lamps.push(m); const b = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), m); b.position.copy(V(25.4, 0.7, 1.62)); room.add(b)
      this.plant(room, 25.4, 3.3, true)
    }
  }

  // ---------- people ----------
  private person(id: AgentKey): Body {
    const L = LOOKS[id], root = new THREE.Group(), inner = new THREE.Group(); root.add(inner)
    const skin = this.std(L.skin, 0.55), hair = this.std(L.hair, 0.6), outfit = this.std(L.outfit, 0.65), sleeve = this.std(new THREE.Color(L.outfit).multiplyScalar(0.85).getStyle(), 0.65)
    const trouser = this.std(id === 'iris' ? '#2a2c33' : '#1c1f27', 0.7), shoe = this.std('#0f0f12', 0.4)
    const leg = (x: number) => { const p = new THREE.Group(); p.position.set(x, 0.86, 0); const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.6, 4, 10), trouser); m.position.y = -0.4; p.add(m); const sh = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.06, 0.2), shoe); sh.position.set(0, -0.82, 0.04); p.add(sh); inner.add(p); return p }
    const legL = leg(-0.095), legR = leg(0.095)
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 0.34, 6, 14), outfit); torso.position.y = 1.2; torso.scale.set(1, 1, 0.72); inner.add(torso)
    if (L.hairStyle !== 'hijab') { const v = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.14, 3), this.std(L.inner, 0.7)); v.rotation.x = Math.PI; v.position.set(0, 1.44, 0.12); inner.add(v) }
    const arm = (x: number) => { const p = new THREE.Group(); p.position.set(x, 1.43, 0); const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.42, 4, 10), sleeve); m.position.y = -0.26; p.add(m); const h = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), skin); h.position.y = -0.52; p.add(h); inner.add(p); return p }
    const armL = arm(-0.255), armR = arm(0.255)
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.1, 10), skin); neck.position.y = 1.55; inner.add(neck)
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.135, 24, 18), skin); head.position.y = 1.72; head.scale.set(0.95, 1.05, 1); inner.add(head)
    const hy = 1.72, add = (m: THREE.Mesh) => { inner.add(m); return m }
    switch (L.hairStyle) {
      case 'hijab': { const c = add(new THREE.Mesh(new THREE.SphereGeometry(0.16, 24, 18), hair)); c.position.set(0, hy + 0.01, -0.015); c.scale.set(1, 1.08, 1); const dr = add(new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.22, 0.26, 20), hair)); dr.position.set(0, hy - 0.2, -0.01); const face = add(new THREE.Mesh(new THREE.SphereGeometry(0.115, 20, 14), skin)); face.position.set(0, hy - 0.01, 0.045); face.scale.set(0.9, 1.05, 1); break }
      case 'puff': { const p = add(new THREE.Mesh(new THREE.SphereGeometry(0.14, 20, 14), hair)); p.position.set(0, hy + 0.17, -0.03); const c = add(new THREE.Mesh(new THREE.SphereGeometry(0.142, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2.1), hair)); c.position.set(0, hy + 0.01, -0.01); break }
      case 'quiff': { const c = add(new THREE.Mesh(new THREE.SphereGeometry(0.142, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2.4), hair)); c.position.set(0, hy + 0.02, -0.01); const q = add(new THREE.Mesh(new THREE.SphereGeometry(0.07, 14, 10), hair)); q.position.set(0.03, hy + 0.13, 0.07); q.scale.set(1.5, 0.8, 1); break }
      case 'messy': { const c = add(new THREE.Mesh(new THREE.SphereGeometry(0.145, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2.3), hair)); c.position.set(0, hy + 0.02, -0.01); for (let i = 0; i < 5; i++) { const t = add(new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.09, 6), hair)); t.position.set(-0.08 + i * 0.04, hy + 0.14, -0.02 + (i % 2) * 0.04); t.rotation.z = (i - 2) * 0.3 } break }
      case 'bob': { const c = add(new THREE.Mesh(new THREE.SphereGeometry(0.152, 20, 14, 0, Math.PI * 2, 0, Math.PI / 1.65), hair)); c.position.set(0, hy + 0.02, -0.015); break }
      case 'undercut': { const c = add(new THREE.Mesh(new THREE.SphereGeometry(0.14, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2.8), hair)); c.position.set(0, hy + 0.04, -0.005); c.scale.set(1, 0.8, 1); break }
      case 'waves': { const c = add(new THREE.Mesh(new THREE.SphereGeometry(0.15, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2.1), hair)); c.position.set(0, hy + 0.015, -0.01); const b = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.12, 0.22, 4, 12), hair)); b.position.set(0, hy - 0.17, -0.06); b.scale.set(1.15, 1, 0.6); break }
    }
    const eye = this.std('#1d130c', 0.3)
    ;[-0.045, 0.045].forEach(x => { const e = add(new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 6), eye)); e.position.set(x, hy + 0.01, 0.125) })
    if (L.glasses) { const gm = new THREE.MeshStandardMaterial({ color: '#111', roughness: 0.3 }); [-0.048, 0.048].forEach(x => { const r = add(new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.006, 6, 18), gm)); r.position.set(x, hy + 0.01, 0.13) }) }
    if (L.beard) { const b = add(new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2.5), hair)); b.position.set(0, hy - 0.02, 0.02) }
    if (L.headset) { const h = add(new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.012, 6, 24, Math.PI), this.std('#26262b', 0.4))); h.position.set(0, hy + 0.02, 0) }
    // a glowing ring in their colour
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.34, 48), this.glow(L.accent, 2.4)); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.012; root.add(ring)
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.3, 40), this.glow(L.accent, 1, 0.14)); disc.rotation.x = -Math.PI / 2; disc.position.y = 0.01; root.add(disc)
    if (!this.o.touch) root.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && !(m.material instanceof THREE.MeshBasicMaterial)) m.castShadow = true })
    root.userData.hit = id; this.hits.push(root)
    this.scene.add(root)
    return { id, root, inner, legL, legR, armL, armR, ring, spot: spotFor(id, 'away'), pos: [11.5, OUT_Y], path: null, seg: 0, face: 0, phase: rnd(id) * 6 }
  }

  private faceOf(sp: Spot) {
    if (sp.key.startsWith('desk')) return 0
    if (sp.key.startsWith('cafe')) return sp.x < 4 ? Math.PI / 2 : -Math.PI / 2
    if (sp.key.startsWith('coffee')) return -Math.PI / 2
    if (sp.key.startsWith('standup')) return Math.atan2(HOLO[0] - sp.x, HOLO[1] - sp.y)
    if (sp.key.startsWith('review')) return Math.PI
    if (sp.key.startsWith('board')) return sp.y < 11 ? 0 : Math.PI
    return 0
  }
  private clampOut(p: Pt[]): Pt[] { return p.map(([x, y]) => [x, Math.min(y, OUT_Y)] as Pt) }

  private replan() {
    const t = this.state.t, ids = new Set(this.state.team.map(m => m.id))
    for (const [id, b] of this.bodies) if (!ids.has(id)) { this.scene.remove(b.root); this.bodies.delete(id) }
    for (const id of ORDER) {
      if (!ids.has(id)) { this.plans.delete(id); continue }
      const p = plan(id, t), spot = spotFor(id, p.act, p.target)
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
    // background: sky gradient behind the haze
    const deep = (c: string, k: number) => '#' + new THREE.Color(c).lerp(new THREE.Color('#05070b'), k).getHexString()
    const bg = vertical([[0, deep(sky.top, 0.35)], [0.55, deep(sky.low, 0.45)], [1, '#05070b']], 4, 512)
    const old = this.scene.background as THREE.Texture | null; this.scene.background = bg; old?.dispose?.()
    this.scene.fog = new THREE.Fog(new THREE.Color(sky.low).lerp(new THREE.Color('#05070b'), 0.72), this.camDist + 12, this.camDist + 120)
    this.scene.environmentIntensity = 0.12 + day * 0.2
    const sun = this.dyn.sun, warm = hour < 9 || hour > 16.5
    sun.intensity = Math.max(0, day * 1.7 - 0.1); sun.color.set(warm ? '#ffcf9c' : '#fff3e0')
    const a = ((hour - 6) / 12) * Math.PI
    sun.position.copy(V(-12 - Math.cos(a) * 14, -22, 8 + Math.sin(Math.max(0, a)) * 26))
    this.dyn.hemi.intensity = 0.22 + day * 0.32
    this.dyn.towers.color.set(day > 0.5 ? '#3a4a5e' : '#131a26'); this.dyn.towers.emissiveIntensity = 0.08 + (1 - day) * 1.05
    this.dyn.lamps.forEach(m => m.color.set(new THREE.Color('#ffd59a').multiplyScalar(0.6 + (1 - day) * 2.2)))
    this.renderer.toneMappingExposure = 0.9 + (1 - day) * 0.2
    const night = Math.max(0, Math.min(1, (dark - 0.28) / 0.22))
    if (this.anim.aurora) (this.anim.aurora.material as THREE.MeshBasicMaterial).opacity = night * 0.75
    if (this.anim.stars) (this.anim.stars.material as THREE.PointsMaterial).opacity = night * 0.9
    if (this.bloom) this.bloom.strength = 0.35 + (1 - day) * 0.45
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
      const t = this.tag(id, V((o.x0 + o.x1) / 2, 0.05, WALL + 0.45), 'o3-tag', () => this.o.onOpen(id))
      const b = this.bodies.get(id), act = this.plans.get(id)?.act || 'away'
      const [lbl, dot] = b?.path ? ['On the move', '#ffffff'] : ACT_LABEL[act]
      const key = `${m.name}|${lbl}|${m.count}|${m.score}`
      if (t.key !== key) {
        t.key = key; t.el.style.setProperty('--ag', LOOKS[id].accent)
        t.el.innerHTML = `<i style="background:${dot}"></i><b>${m.name}</b><em>${m.count || ''}</em><span>${SHORT[id]} · ${lbl}</span>${m.score != null ? `<u><s style="width:${Math.max(4, Math.min(100, m.score))}%"></s></u>` : ''}`
      }
    }
    const cafe = this.tag('cafe', V(0.05, 10.6, WALL + 0.95), 'o3-tag is-place')
    const onBreak = [...this.plans.values()].filter(p => p.act === 'lunch' || p.act === 'coffee').length
    const ck = `c${onBreak}`; if (cafe.key !== ck) { cafe.key = ck; cafe.el.innerHTML = `<i style="background:${onBreak ? '#f5c451' : '#5b6270'}"></i><b>Café</b><span>${onBreak ? `${onBreak} on a break` : 'Espresso bar · open'}</span>` }
    const core = this.tag('core', V(HOLO[0], HOLO[1], WALL + 0.55), 'o3-tag is-core', () => this.o.onCore())
    const st = this.state.status || 'Standing by'; if (core.key !== st) { core.key = st; core.el.innerHTML = `<i></i><b>Jarvis</b><span>${st.replace(/</g, '&lt;')}</span>` }
    const board = this.tag('board', V(W - 0.2, 8.2, 3.3), 'o3-tag is-place')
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
    if (this.composer) this.composer.render(); else this.renderer.render(this.scene, this.camera)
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
      b.inner.position.y = sitting ? -0.39 : walking ? Math.abs(Math.cos(b.phase)) * 0.03 : Math.sin(t * 1.6 + b.phase) * 0.004
      b.legL.rotation.x = sitting ? -Math.PI / 2 : sw; b.legR.rotation.x = sitting ? -Math.PI / 2 : -sw
      const typing = sitting && b.spot.key.startsWith('desk') && this.plans.get(b.id)?.act === 'desk'
      const armBase = typing ? -0.95 : sitting ? -0.5 : 0
      b.armL.rotation.x = armBase + (walking ? -sw * 0.8 : typing ? Math.sin(t * 9 + b.phase) * 0.06 : 0)
      b.armR.rotation.x = armBase + (walking ? sw * 0.8 : typing ? Math.sin(t * 9 + b.phase + 2) * 0.06 : 0)
      const talked = this.state.talking.includes(b.id)
      b.ring.scale.setScalar(talked ? 1.15 + Math.sin(t * 6) * 0.08 : 1)
    }
    if (arrived) this.updateTags()
    // Jarvis
    const st = this.state.status.toLowerCase(), listening = /listening/.test(st), speaking = /speaking/.test(st), thinking = /checking|thinking/.test(st)
    const pace = speaking ? 2.2 : listening ? 1.7 : thinking ? 3 : 1
    this.anim.rings.forEach((r, i) => { r.rotation.z += dt * (i % 2 ? -0.5 : 0.35) * pace })
    this.anim.dots.forEach((d, i) => { const r = [1.0, 0.72, 1.0, 0.45][i], z = [1.35, 1.9, 1.35, 2.45][i], a = t * [0.9, -1.3, 0.6, 1.7][i] * pace + i * 1.7; d.position.set(Math.cos(a) * r, z + Math.sin(a * 2) * 0.03, Math.sin(a) * r) })
    if (this.anim.halo) { const k = speaking ? 2.5 + Math.sin(t * 9) * 0.35 : listening ? 2.7 : 2.3 + Math.sin(t * 1.4) * 0.12; this.anim.halo.scale.set(k, k, 1) }
    if (this.anim.coreLight) this.anim.coreLight.intensity = (speaking ? 9 : listening ? 8 : 5.5) + Math.sin(t * 2) * 0.6
    this.anim.leds.forEach((m, i) => { m.visible = Math.sin(t * (2 + i * 0.7) + i) > -0.3 })
    if (this.anim.aurora) (this.anim.aurora.material as THREE.MeshBasicMaterial).map!.offset.x = (t * 0.004) % 1
    // light pools follow whoever is at their desk
    for (const p of this.dyn.pools) {
      if (!p.id) { p.mat.opacity = 0.04 + this.dark * 0.6; continue }
      const b = this.bodies.get(p.id), here = !!b && !b.path && b.spot.key === `desk:${p.id}`
      p.mat.opacity += ((here ? 0.25 + this.dark * 0.65 : 0) - p.mat.opacity) * Math.min(1, dt * 3)
    }
    // snow drifts down past the glass
    if (this.anim.snow?.visible) {
      const a = this.anim.snow.geometry.getAttribute('position') as THREE.BufferAttribute, arr = a.array as Float32Array
      for (let i = 0; i < arr.length; i += 3) { arr[i + 1] -= dt * (0.8 + (i % 7) * 0.08); arr[i] += Math.sin(t + i) * dt * 0.15; if (arr[i + 1] < -12) arr[i + 1] = 18 }
      a.needsUpdate = true
    }
    // the bubble rides above its owner
    if (this.bubble) {
      const id = this.bubble.obj.userData.id as AgentKey, b = this.bodies.get(id)
      if (b && b.root.visible) this.bubble.obj.position.copy(V(b.pos[0], b.pos[1], b.spot.pose === 'sit' && !b.path ? 1.95 : 2.3))
      else { const o = OFF[id]; this.bubble.obj.position.copy(V((o.x0 + o.x1) / 2, 2, 2.4)) }
    }
    // a slow camera drift when nobody's touching it (desktop only)
    if (!this.o.touch && performance.now() - this.interacting > 8000) { this.controls.autoRotate = true; this.controls.autoRotateSpeed = Math.sin(t * 0.05) * 0.35 } else this.controls.autoRotate = false
  }

  // keep the labels from sitting on top of each other: lift any that overlap one nearer the floor
  private nudge() {
    const list = [...this.tags.values()].map(t => { t.el.style.setProperty('--lift', '0px'); return t })
    const boxes = list.map(t => ({ t, r: t.el.getBoundingClientRect() })).filter(b => b.r.width > 0).sort((a, b) => b.r.bottom - a.r.bottom)
    const placed: DOMRect[] = []
    for (const b of boxes) {
      let top = b.r.top, lift = 0
      for (let pass = 0; pass < 6; pass++) {
        const hit = placed.find(p => b.r.left < p.right + 4 && b.r.right > p.left - 4 && top < p.bottom + 3 && top + b.r.height > p.top - 3)
        if (!hit) break
        const need = top + b.r.height - (hit.top - 4); lift += need; top -= need
      }
      if (lift) b.t.el.style.setProperty('--lift', `${Math.round(lift)}px`)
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
