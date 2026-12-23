import type { AgentKey } from '../AgentAvatar'

// The GTH office floor plan and the team's office hours, shared by the 2D and 3D offices.
// Units are metres: x runs along the window wall, y runs into the room, z is height.
export const W = 26, D = 15, WALL = 3.4
export type Pt = [number, number]
const hx = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
const toHex = (c: number[]) => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')
export const mix = (a: string, b: string, t: number) => { const A = hx(a), B = hx(b); return toHex(A.map((v, i) => v + (B[i] - v) * t)) }
// ---------- the floor plan ----------
export const ORDER: AgentKey[] = ['fatima', 'amara', 'carlos', 'leo', 'nia', 'kenji', 'zara', 'iris']
export const OFF: Record<AgentKey, { x0: number; x1: number }> = {
  fatima: { x0: 0, x1: 3 }, amara: { x0: 3, x1: 6 }, carlos: { x0: 6, x1: 9 }, leo: { x0: 9, x1: 12 },
  nia: { x0: 12, x1: 15 }, kenji: { x0: 15, x1: 18 }, zara: { x0: 18, x1: 21 }, iris: { x0: 21, x1: 26 },
}
export const DEPTH = 4, CORR = 5.3
export const HOLO: Pt = [14.5, 10.5]
export const deskOf = (id: AgentKey) => { const o = OFF[id]; const xc = (o.x0 + o.x1) / 2; return { xc, x0: xc - (id === 'iris' ? 1 : 0.78), x1: xc + (id === 'iris' ? 1 : 0.78) } }

export type Zone = 'office' | 'cafe' | 'atrium' | 'board' | 'games' | 'out'
export type Spot = { key: string; x: number; y: number; zone: Zone; office?: AgentKey; pose: 'sit' | 'stand'; facing: 'front' | 'back'; cover?: 'desk' | 'cafe' | 'board' }
export type Act = 'away' | 'work' | 'wrap' | 'desk' | 'standup' | 'coffee' | 'lunch' | 'review' | 'meet' | 'games'

/** A real job from the Command Center: a Claude chat's running work clock, a lead search, a review. */
export type Job = { state: 'working' | 'done'; client: string; text: string; mins: number; more: number }
export const jobAge = (j: Job) => (j.mins < 1 ? 'just now' : j.mins < 60 ? `${j.mins} min` : `${Math.floor(j.mins / 60)} h${j.mins % 60 ? ` ${j.mins % 60} min` : ''}`)
export const jobLine = (j: Job) => (j.client === 'GTH' ? j.text : `${j.client}: ${j.text}`)

export const CAFE_SEATS: Pt[] = [[2.72, 8.6], [2.72, 9.85], [2.72, 11.1], [2.72, 12.35], [5.08, 8.6], [5.08, 9.85], [5.08, 11.1], [5.08, 12.35]]
export const BOARD_SEATS: Pt[] = [[21.6, 10.15], [22.85, 10.15], [24.1, 10.15], [21.6, 12.45], [22.85, 12.45], [24.1, 12.45]]

export function spotFor(id: AgentKey, act: Act, target?: AgentKey): Spot {
  const k = ORDER.indexOf(id)
  if (act === 'desk' || act === 'work' || act === 'wrap') { const d = deskOf(id); return { key: `desk:${id}`, x: d.xc, y: 2.25, zone: 'office', office: id, pose: 'sit', facing: 'back', cover: 'desk' } }
  if (act === 'lunch') { const [x, y] = CAFE_SEATS[k]; const far = x < 4; return { key: `cafe:${k}`, x, y, zone: 'cafe', pose: 'sit', facing: far ? 'front' : 'back', cover: far ? 'cafe' : undefined } }
  if (act === 'coffee') return { key: `coffee:${k}`, x: 1.3 + (k % 2) * 0.55, y: 7.55 + k * 0.42, zone: 'cafe', pose: 'stand', facing: 'back' }
  if (act === 'standup') { const a = (k / 8) * Math.PI * 2 + 0.3, x = HOLO[0] + Math.cos(a) * 1.65, y = HOLO[1] + Math.sin(a) * 1.65; return { key: `standup:${k}`, x, y, zone: 'atrium', pose: 'stand', facing: x + y > HOLO[0] + HOLO[1] ? 'back' : 'front' } }
  if (act === 'review' && target) { const o = OFF[target]; return { key: `review:${target}`, x: (o.x0 + o.x1) / 2 + 0.55, y: 2.95, zone: 'office', office: target, pose: 'stand', facing: 'back' } }
  if (act === 'games') { const first = id === 'carlos' || id === 'leo'; return { key: `games:${id}`, x: 9.9, y: first ? 6.95 : 10.8, zone: 'games', pose: 'stand', facing: first ? 'front' : 'back' } }
  if (act === 'meet') { const i = ['amara', 'zara', 'nia'].indexOf(id); const [x, y] = BOARD_SEATS[Math.max(0, i)]; return { key: `board:${id}`, x, y, zone: 'board', pose: 'sit', facing: 'front', cover: 'board' } }
  return { key: 'out', x: 11.5, y: 16.8, zone: 'out', pose: 'stand', facing: 'front' }
}

// ---------- office hours ----------
export const rnd = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) } return ((h >>> 0) % 10000) / 10000 }
// meal windows in minutes after midnight: [first seat, table cleared]
export const MEALS = { breakfast: [7 * 60 + 20, 8 * 60 + 20], lunch: [11 * 60 + 55, 13 * 60 + 20], dinner: [18 * 60 + 30, 19 * 60 + 15] } as const
export type Meal = keyof typeof MEALS
export function mealAt(t: Date): Meal { const m = t.getHours() * 60 + t.getMinutes(); return m < 10 * 60 ? 'breakfast' : m < 16 * 60 ? 'lunch' : 'dinner' }
/** Status label for an activity; a meal is named for the time of day. */
export function actLabel(act: Act, t: Date): [string, string] { if (act === 'lunch') { const n = mealAt(t); return [n[0].toUpperCase() + n.slice(1), '#f5c451'] } return ACT_LABEL[act] }
export function plan(id: AgentKey, t: Date, job?: Job | null): { act: Act; target?: AgentKey } {
  // real work comes first: anyone on a job is at their desk doing it, whatever the clock says
  if (job) return { act: job.state === 'working' ? 'work' : 'wrap' }
  const m = t.getHours() * 60 + t.getMinutes(), wd = t.getDay(), weekend = wd === 0 || wd === 6
  const day = `${t.getFullYear()}-${t.getMonth()}-${t.getDate()}:${id}:`, r = (k: string) => rnd(day + k)
  // The crew works around the clock: nobody goes home. Nights are desk work with a coffee run or two,
  // and Leo and Kenji get a late game of ping pong; Iris runs the nightly exam at her desk.
  if (id === 'iris' && m >= 3 * 60 + 30 && m < 4 * 60 + 30) return { act: 'desk' }
  // three meals a day from the chef: breakfast in two sittings, lunch in two, dinner all together
  const odd = ORDER.indexOf(id) % 2 === 1
  const bf = (odd ? 7 * 60 + 50 : 7 * 60 + 20) + Math.round(r('bf') * 5)
  if (m >= bf && m < bf + 25) return { act: 'lunch' }
  if (m >= MEALS.dinner[0] && m < MEALS.dinner[1]) return { act: 'lunch' }
  if (m < 7 * 60 || m >= 19 * 60) {
    const n1 = 21 * 60 + Math.round(r('n1') * 100), n2 = 60 + Math.round(r('n2') * 200)
    if ((m >= n1 && m < n1 + 9) || (m >= n2 && m < n2 + 9)) return { act: 'coffee' }
    if (['leo', 'kenji'].includes(id) && m >= 23 * 60 && m < 23 * 60 + 18) return { act: 'games' }
    return { act: 'desk' }
  }
  if (!weekend && m >= 9 * 60 + 15 && m < 9 * 60 + 30) return { act: 'standup' }
  const lunch = (ORDER.indexOf(id) % 2 ? 12 * 60 + 35 : 11 * 60 + 55) + Math.round(r('lunch') * 8)
  if (m >= lunch && m < lunch + 40) return { act: 'lunch' }
  const c1 = 10 * 60 + Math.round(r('c1') * 70), c2 = 14 * 60 + 15 + Math.round(r('c2') * 95)
  if ((m >= c1 && m < c1 + 9) || (m >= c2 && m < c2 + 9)) return { act: 'coffee' }
  // ping pong: Carlos and Nia after the first lunch sitting, Leo and Kenji late in the afternoon
  if ((['carlos', 'nia'].includes(id) && m >= 12 * 60 + 37 && m < 12 * 60 + 57) || (['leo', 'kenji'].includes(id) && m >= 16 * 60 + 10 && m < 16 * 60 + 28)) return { act: 'games' }
  if (['amara', 'zara', 'nia'].includes(id) && m >= 15 * 60 + 30 && m < 15 * 60 + 55 && wd >= 1 && wd <= 5) return { act: 'meet' }
  if (id === 'iris' && t.getHours() >= 10 && t.getHours() <= 16 && m % 60 >= 20 && m % 60 < 32) {
    const mates = ORDER.filter(x => x !== 'iris')
    return { act: 'review', target: mates[(t.getHours() + t.getDate()) % mates.length] }
  }
  return { act: 'desk' }
}

// ---------- walking ----------
export function exitPath(s: Spot): Pt[] {
  if (s.zone === 'office') { const ox = OFF[s.office!].x0, dx = ox + 0.85; return s.key.startsWith('desk') ? [[s.x, s.y], [s.x, 3.15], [dx, 3.4], [dx, 4.6], [dx, CORR]] : [[s.x, s.y], [dx, 3.3], [dx, 4.6], [dx, CORR]] }
  if (s.zone === 'cafe') return [[s.x, s.y], [s.x, 7.35], [6.3, 7.35], [6.3, 6.5], [6.3, CORR]]
  if (s.zone === 'atrium') { const lane = s.x > HOLO[0] - 0.4 ? 17 : 11.4; return [[s.x, s.y], [lane, s.y], [lane, 6.9], [lane, CORR]] }
  if (s.zone === 'games') return s.y > 9 ? [[s.x, s.y], [11.25, s.y], [11.25, 6.0], [11.25, CORR]] : [[s.x, s.y], [s.x, 6.0], [s.x, CORR]]
  if (s.zone === 'board') return s.y > 11 ? [[s.x, s.y], [20.35, s.y], [20.35, 8.8], [20.1, 7.3], [20.1, CORR]] : [[s.x, s.y], [s.x, 8.8], [20.1, 8.8], [20.1, 7.3], [20.1, CORR]]
  return [[11.5, 16.8], [11.5, 14.9], [11.5, 6.6], [11.5, CORR]]
}
export function route(a: Spot, b: Spot): Pt[] {
  if (a.zone === b.zone && a.office === b.office && a.zone !== 'out') return [[a.x, a.y], [b.x, b.y]]
  const p = [...exitPath(a), ...exitPath(b).reverse()]
  return p.filter((q, i) => i === 0 || Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) > 0.01)
}

// ---------- sky and light ----------
export const SKY: [number, string, string, number][] = [ // hour, top, horizon, darkness
  [0, '#04070e', '#0c1730', 0.56], [5.5, '#05080f', '#111b34', 0.55], [7, '#27325a', '#e39b74', 0.3], [9, '#5d97cc', '#d2e4ef', 0.04],
  [16.5, '#5d97cc', '#d7e6ee', 0.05], [18.6, '#2a2552', '#ee8d5c', 0.24], [20.5, '#070b16', '#16203a', 0.5], [24, '#04070e', '#0c1730', 0.56],
]
export function skyAt(h: number) {
  for (let i = 0; i < SKY.length - 1; i++) {
    const [h0, t0, b0, d0] = SKY[i], [h1, t1, b1, d1] = SKY[i + 1]
    if (h >= h0 && h <= h1) { const t = (h - h0) / (h1 - h0 || 1); return { top: mix(t0, t1, t), low: mix(b0, b1, t), dark: d0 + (d1 - d0) * t } }
  }
  return { top: SKY[0][1], low: SKY[0][2], dark: SKY[0][3] }
}

export const SHORT: Record<AgentKey, string> = { fatima: 'Assistant', amara: 'Finance', carlos: 'Creative', leo: 'Growth', nia: 'Comms', kenji: 'Tech', zara: 'Accounts', iris: 'Quality' }
export const ACT_LABEL: Record<Act, [string, string]> = {
  work: ['Working now', '#5ee0a0'], wrap: ['Just finished', '#9fd0ff'], desk: ['At desk', '#8b919b'], standup: ['Stand-up', '#7cc0ff'], coffee: ['Coffee', '#f5c451'], lunch: ['Lunch', '#f5c451'],
  review: ['Reviewing work', '#b892ff'], games: ['Ping pong', '#ff7a59'], meet: ['In a meeting', '#7cc0ff'], away: ['Out of office', '#5b6270'],
}
