import { useId } from 'react'

/**
 * The GTH agent team, drawn as soft 3D-style character portraits in SVG.
 * One shared head and body rig; each agent has its own skin tone, hair,
 * outfit, accessories and accent colour, so the set reads as one family.
 */
export type AgentKey = 'fatima' | 'amara' | 'carlos' | 'leo' | 'nia' | 'kenji' | 'zara' | 'iris'
// Ocean's Nine: each agent's nickname, shown under their real name. Jarvis is The Hypefather.
export const NICK: Record<AgentKey, string> = { fatima: 'Booker T.', amara: 'Penny Lane', carlos: 'Brandsy', leo: 'Leads Zeppelin', nia: 'Reply Charles', kenji: 'Uptime Funk', zara: 'Client Eastwood', iris: 'Notorious Q.C.' }
export const JARVIS_NICK = 'The Hypefather'
export const CREW_NAME = "Ocean's Nine"

type Look = {
  skin: string; skinShade: string; iris: string; hair: string; hairHi: string
  outfit: string; outfitHi: string; inner: string; accent: string; bg: [string, string]
  hairStyle: 'hijab' | 'puff' | 'quiff' | 'messy' | 'bob' | 'undercut' | 'waves'
  beard?: boolean; glasses?: boolean; headset?: boolean; earrings?: boolean; lashes?: boolean; collar: 'blazer' | 'hoodie' | 'turtleneck' | 'jacket' | 'shirt'
}

export const LOOKS: Record<AgentKey, Look> = {
  fatima: { skin: '#e9b993', skinShade: '#c98f6a', iris: '#5b3a22', hair: '#6a2c50', hairHi: '#9a4b77', outfit: '#1e3a5c', outfitHi: '#2f5884', inner: '#e9eef3', accent: '#4fd1c5', bg: ['#2b8f93', '#0d2f3a'], hairStyle: 'hijab', lashes: true, collar: 'blazer' },
  amara: { skin: '#8e5a3a', skinShade: '#6b3f26', iris: '#3a2214', hair: '#1c1210', hairHi: '#3b2a24', outfit: '#d39b2c', outfitHi: '#f0c25a', inner: '#fff6e5', accent: '#f5c451', bg: ['#e0a63a', '#4a2a0c'], hairStyle: 'puff', earrings: true, lashes: true, collar: 'blazer' },
  carlos: { skin: '#cf9268', skinShade: '#a96c45', iris: '#3d2615', hair: '#2a1a12', hairHi: '#4d3324', outfit: '#b54a39', outfitHi: '#d9684f', inner: '#f4ede4', accent: '#ff7a59', bg: ['#e0664a', '#3d1209'], hairStyle: 'quiff', beard: true, collar: 'jacket' },
  leo: { skin: '#f1c9a6', skinShade: '#d39c78', iris: '#2f6a8a', hair: '#c4773a', hairHi: '#e59a58', outfit: '#3b4c93', outfitHi: '#5468b8', inner: '#dfe5ff', accent: '#7c9cff', bg: ['#6f86f0', '#151d4a'], hairStyle: 'messy', collar: 'hoodie' },
  nia: { skin: '#a8704b', skinShade: '#80502f', iris: '#3a2416', hair: '#151012', hairHi: '#37292d', outfit: '#6c4bb5', outfitHi: '#8f6ddb', inner: '#efe8ff', accent: '#b892ff', bg: ['#9a72ec', '#22123f'], hairStyle: 'bob', headset: true, lashes: true, collar: 'shirt' },
  kenji: { skin: '#ecc8a1', skinShade: '#cc9f76', iris: '#2b1d14', hair: '#141414', hairHi: '#34343a', outfit: '#26282d', outfitHi: '#3c4048', inner: '#26282d', accent: '#60d6ff', bg: ['#3fb7e0', '#06222f'], hairStyle: 'undercut', glasses: true, collar: 'turtleneck' },
  zara: { skin: '#d9a27b', skinShade: '#b47b55', iris: '#4a2d18', hair: '#4b2918', hairHi: '#7a4a2e', outfit: '#2f5f4f', outfitHi: '#44836d', inner: '#eef7f2', accent: '#5ee0a0', bg: ['#3fbf86', '#0b2e22'], hairStyle: 'waves', earrings: true, lashes: true, collar: 'blazer' },
  iris: { skin: '#e2b08c', skinShade: '#bf8a66', iris: '#2c4a6b', hair: '#c9ccd4', hairHi: '#eceef2', outfit: '#e8e2d6', outfitHi: '#f6f2ea', inner: '#1b1f27', accent: '#8fc4ff', bg: ['#7fa6d6', '#121a27'], hairStyle: 'bob', glasses: true, earrings: true, lashes: true, collar: 'turtleneck' },
}

export default function AgentAvatar({ agent, size = 64, ring = false, speaking = false }: { agent: AgentKey; size?: number; ring?: boolean; speaking?: boolean }) {
  const L = LOOKS[agent]
  const uid = useId().replace(/:/g, '')
  const g = (n: string) => `${n}-${uid}`
  const back = hairBack(L)
  const front = hairFront(L)
  return (
    <svg viewBox="0 0 200 200" width={size} height={size} className={`ag-av ${speaking ? 'is-speaking' : ''}`} role="img" aria-label={agent}>
      <defs>
        <radialGradient id={g('bg')} cx="35%" cy="28%" r="85%"><stop offset="0" stopColor={L.bg[0]} /><stop offset="1" stopColor={L.bg[1]} /></radialGradient>
        <radialGradient id={g('skin')} cx="38%" cy="32%" r="75%"><stop offset="0" stopColor={lighten(L.skin, 0.16)} /><stop offset="0.55" stopColor={L.skin} /><stop offset="1" stopColor={L.skinShade} /></radialGradient>
        <linearGradient id={g('neck')} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={L.skinShade} /><stop offset="1" stopColor={L.skin} /></linearGradient>
        <linearGradient id={g('outfit')} x1="0.2" y1="0" x2="0.8" y2="1"><stop offset="0" stopColor={L.outfitHi} /><stop offset="1" stopColor={L.outfit} /></linearGradient>
        <linearGradient id={g('hair')} x1="0.3" y1="0" x2="0.7" y2="1"><stop offset="0" stopColor={L.hairHi} /><stop offset="0.6" stopColor={L.hair} /><stop offset="1" stopColor={darken(L.hair, 0.25)} /></linearGradient>
        <radialGradient id={g('cheek')} cx="50%" cy="50%" r="50%"><stop offset="0" stopColor="#ff6b7a" stopOpacity="0.38" /><stop offset="1" stopColor="#ff6b7a" stopOpacity="0" /></radialGradient>
        <radialGradient id={g('eye')} cx="50%" cy="35%" r="70%"><stop offset="0" stopColor={lighten(L.iris, 0.35)} /><stop offset="1" stopColor={L.iris} /></radialGradient>
        <clipPath id={g('clip')}><circle cx="100" cy="100" r="100" /></clipPath>
      </defs>
      <g clipPath={`url(#${g('clip')})`}>
        <rect width="200" height="200" fill={`url(#${g('bg')})`} />
        <circle cx="62" cy="48" r="70" fill="#fff" opacity="0.08" />
        <g transform="translate(-13 4) scale(1.13)">
        {back}
        {/* body */}
        <path d="M100 150 C66 150 38 160 26 182 L20 210 L180 210 L174 182 C162 160 134 150 100 150 Z" fill={`url(#${g('outfit')})`} />
        {collar(L)}
        {/* neck */}
        <path d="M86 128 L86 154 Q100 164 114 154 L114 128 Z" fill={`url(#${g('neck')})`} />
        <ellipse cx="100" cy="131" rx="15" ry="6" fill={L.skinShade} opacity="0.9" />
        {/* ears */}
        {L.hairStyle !== 'hijab' && <>
          <ellipse cx="62" cy="96" rx="8" ry="11" fill={L.skinShade} /><ellipse cx="138" cy="96" rx="8" ry="11" fill={L.skinShade} />
          <ellipse cx="63" cy="96" rx="4.5" ry="7" fill={L.skin} opacity="0.7" /><ellipse cx="137" cy="96" rx="4.5" ry="7" fill={L.skin} opacity="0.7" />
        </>}
        {L.earrings && <><circle cx="62" cy="111" r="3.4" fill="#f3c24f" /><circle cx="138" cy="111" r="3.4" fill="#f3c24f" /><circle cx="61" cy="110" r="1.2" fill="#fff6c9" /><circle cx="137" cy="110" r="1.2" fill="#fff6c9" /></>}
        {/* head */}
        <path d="M100 46 C124 46 140 62 140 90 C140 116 124 136 100 136 C76 136 60 116 60 90 C60 62 76 46 100 46 Z" fill={`url(#${g('skin')})`} />
        <path d="M68 116 C76 132 88 137 100 137 C112 137 124 132 132 116 C124 128 112 132 100 132 C88 132 76 128 68 116 Z" fill={L.skinShade} opacity="0.35" />
        {/* cheeks */}
        <ellipse cx="78" cy="108" rx="11" ry="7" fill={`url(#${g('cheek')})`} />
        <ellipse cx="122" cy="108" rx="11" ry="7" fill={`url(#${g('cheek')})`} />
        {L.beard && <path d="M66 100 C66 122 80 138 100 138 C120 138 134 122 134 100 C130 112 124 118 118 120 C112 114 88 114 82 120 C76 118 70 112 66 100 Z" fill={`url(#${g('hair')})`} opacity="0.95" />}
        {/* eyes */}
        {[83, 117].map((x, i) => (
          <g key={i} className="ag-eye">
            <ellipse cx={x} cy="93" rx="11" ry="12.5" fill="#fff" />
            <ellipse cx={x} cy="99" rx="10" ry="5" fill={L.skinShade} opacity="0.12" />
            <circle cx={x + (i ? -1.2 : 1.2)} cy="94" r="7.8" fill={`url(#${g('eye')})`} />
            <circle cx={x + (i ? -1.2 : 1.2)} cy="94.6" r="4" fill="#120b08" />
            <circle cx={x + (i ? 1.6 : 4)} cy="90.6" r="2.6" fill="#fff" />
            <circle cx={x + (i ? -3.4 : -1.2)} cy="97.6" r="1.1" fill="#fff" opacity="0.8" />
            <path d={`M${x - 11.5} 90 Q${x} 78 ${x + 11.5} 90`} fill="none" stroke={darken(L.skinShade, 0.4)} strokeWidth={L.lashes ? 3 : 2} strokeLinecap="round" />
            {L.lashes && <path d={i ? `M${x + 10.5} 87.5 l4.5 -3.5` : `M${x - 10.5} 87.5 l-4.5 -3.5`} stroke={darken(L.skinShade, 0.5)} strokeWidth="2.2" strokeLinecap="round" />}
          </g>
        ))}
        {/* brows */}
        <path d="M71 74 Q82 67 93 72" fill="none" stroke={L.hairStyle === 'hijab' ? '#3b2618' : darken(L.hair, 0.1)} strokeWidth="3.6" strokeLinecap="round" />
        <path d="M107 72 Q118 67 129 74" fill="none" stroke={L.hairStyle === 'hijab' ? '#3b2618' : darken(L.hair, 0.1)} strokeWidth="3.6" strokeLinecap="round" />
        {/* nose */}
        <path d="M98 100 Q96 108 99 110 Q103 111 105 108" fill="none" stroke={L.skinShade} strokeWidth="2.2" strokeLinecap="round" />
        <ellipse cx="100" cy="104" rx="2.2" ry="5" fill="#fff" opacity="0.18" />
        {/* mouth */}
        <path d="M85 116 Q100 131 115 116 Q100 121 85 116 Z" fill="#7a2f2a" />
        <path d="M87.5 116.8 Q100 121.2 112.5 116.8 L111.4 119.2 Q100 122.6 88.6 119.2 Z" fill="#fff" />
        <path d="M85 116 Q100 131 115 116" fill="none" stroke={darken(L.skinShade, 0.25)} strokeWidth="1.6" strokeLinecap="round" />
        {front}
        {L.glasses && <g fill="none" stroke="#111" strokeWidth="3.2">
          <rect x="69" y="80" width="28" height="25" rx="9" /><rect x="103" y="80" width="28" height="25" rx="9" /><path d="M97 90 Q100 87 103 90" /><path d="M69 88 L61 86" /><path d="M131 88 L139 86" />
          <rect x="72" y="83" width="9" height="4" rx="2" fill="#fff" stroke="none" opacity="0.35" /><rect x="106" y="83" width="9" height="4" rx="2" fill="#fff" stroke="none" opacity="0.35" />
        </g>}
        {L.headset && <g>
          <path d="M60 92 C60 52 140 52 140 92" fill="none" stroke="#1e1e24" strokeWidth="5" strokeLinecap="round" />
          <rect x="53" y="86" width="12" height="20" rx="6" fill="#2a2a32" /><rect x="135" y="86" width="12" height="20" rx="6" fill="#2a2a32" />
          <path d="M60 104 Q64 124 84 126" fill="none" stroke="#2a2a32" strokeWidth="3" strokeLinecap="round" /><circle cx="86" cy="126" r="3.6" fill={L.accent} />
        </g>}
        {/* rim light */}
        </g>
      </g>
      {ring && <circle cx="100" cy="100" r="97" fill="none" stroke={L.accent} strokeWidth="5" className="ag-ring" />}
    </svg>
  )
}

function collar(L: Look) {
  switch (L.collar) {
    case 'blazer': return <g>
      <path d="M86 152 L100 196 L114 152 Q100 160 86 152 Z" fill={L.inner} />
      <path d="M84 150 L72 168 L96 200 L100 196 Z" fill={darken(L.outfit, 0.12)} /><path d="M116 150 L128 168 L104 200 L100 196 Z" fill={darken(L.outfit, 0.12)} />
      <circle cx="100" cy="186" r="2.6" fill={darken(L.outfit, 0.35)} />
    </g>
    case 'hoodie': return <g>
      <path d="M70 156 Q100 176 130 156 Q128 170 100 178 Q72 170 70 156 Z" fill={darken(L.outfit, 0.18)} />
      <path d="M92 172 L90 198" stroke={L.inner} strokeWidth="2.6" strokeLinecap="round" /><path d="M108 172 L110 198" stroke={L.inner} strokeWidth="2.6" strokeLinecap="round" />
    </g>
    case 'turtleneck': return <path d="M82 146 Q100 156 118 146 L120 162 Q100 172 80 162 Z" fill={lighten(L.outfit, 0.08)} />
    case 'jacket': return <g>
      <path d="M88 152 Q100 164 112 152 L110 200 L90 200 Z" fill={L.inner} />
      <path d="M84 150 L76 176 L92 200 L96 160 Z" fill={darken(L.outfit, 0.14)} /><path d="M116 150 L124 176 L108 200 L104 160 Z" fill={darken(L.outfit, 0.14)} />
      <path d="M70 160 Q84 170 82 196" fill="none" stroke="#f3e4c8" strokeWidth="5" strokeLinecap="round" opacity="0.85" />
    </g>
    default: return <g>
      <path d="M86 151 L96 166 L100 156 L104 166 L114 151 Q100 158 86 151 Z" fill={L.inner} />
      <path d="M100 158 L100 200" stroke={darken(L.outfit, 0.2)} strokeWidth="1.6" />
    </g>
  }
}

function hairBack(L: Look) {
  switch (L.hairStyle) {
    case 'hijab': return <path d="M100 36 C138 36 152 66 150 98 C148 128 140 150 152 170 C130 180 70 180 48 170 C60 150 52 128 50 98 C48 66 62 36 100 36 Z" fill={L.hair} />
    case 'puff': return <g fill={L.hair}><circle cx="100" cy="40" r="28" /><circle cx="78" cy="48" r="20" /><circle cx="122" cy="48" r="20" /><circle cx="100" cy="30" r="20" fill={L.hairHi} opacity="0.35" /></g>
    case 'bob': return <path d="M56 92 C52 52 78 38 100 38 C122 38 148 52 144 92 C144 112 148 124 142 132 L128 128 L72 128 L58 132 C52 124 56 112 56 92 Z" fill={L.hair} />
    case 'waves': return <path d="M58 86 C56 50 80 38 100 38 C122 38 146 50 142 86 C146 112 156 140 148 168 C136 176 120 170 116 150 L84 150 C80 170 64 176 52 168 C44 140 54 112 58 86 Z" fill={L.hair} />
    default: return null
  }
}

function hairFront(L: Look) {
  switch (L.hairStyle) {
    case 'hijab': return <g>
      <path d="M100 40 C134 40 146 66 144 94 C142 82 136 62 100 58 C64 62 58 82 56 94 C54 66 66 40 100 40 Z" fill={L.hair} />
      <path d="M56 94 C56 120 64 142 84 150 L60 156 C52 140 50 118 56 94 Z" fill={L.hair} /><path d="M144 94 C144 120 136 142 116 150 L140 156 C148 140 150 118 144 94 Z" fill={L.hair} />
      <path d="M70 52 C82 44 108 42 124 50" fill="none" stroke={L.hairHi} strokeWidth="4" strokeLinecap="round" opacity="0.6" />
      <path d="M100 58 C72 60 62 76 60 90" fill="none" stroke={darken(L.hair, 0.25)} strokeWidth="2" opacity="0.5" />
    </g>
    case 'puff': return <path d="M62 84 C62 58 80 48 100 48 C120 48 138 58 138 84 C130 70 118 64 100 64 C82 64 70 70 62 84 Z" fill={L.hair} />
    case 'quiff': return <g>
      <path d="M60 88 C56 56 76 36 104 36 C128 36 146 50 140 86 C134 70 128 64 118 62 C110 70 90 70 78 64 C70 70 64 78 60 88 Z" fill={L.hair} />
      <path d="M78 46 C92 34 120 34 132 50" fill="none" stroke={L.hairHi} strokeWidth="4" strokeLinecap="round" opacity="0.7" />
    </g>
    case 'messy': return <g fill={L.hair}>
      <path d="M58 90 C54 58 74 40 100 40 C128 40 148 58 142 90 C138 76 132 68 124 66 L126 58 L114 64 L112 54 L102 64 L96 54 L90 66 L82 58 L80 68 C70 70 62 78 58 90 Z" />
      <path d="M86 46 C96 40 114 40 124 48" fill="none" stroke={L.hairHi} strokeWidth="4" strokeLinecap="round" opacity="0.7" />
    </g>
    case 'bob': return <g>
      <path d="M60 90 C58 58 78 44 100 44 C122 44 142 58 140 90 C136 78 130 72 122 70 C116 76 106 78 100 72 C94 78 82 78 76 70 C68 74 62 80 60 90 Z" fill={L.hair} />
      <path d="M72 54 C86 44 114 44 128 54" fill="none" stroke={L.hairHi} strokeWidth="4" strokeLinecap="round" opacity="0.6" />
    </g>
    case 'undercut': return <g>
      <path d="M62 82 C60 54 80 38 104 38 C128 38 142 54 138 80 L134 72 C126 66 116 60 96 62 C82 62 70 70 62 82 Z" fill={L.hair} />
      <path d="M62 84 L62 96 L66 96 L66 80 Z" fill={L.hair} opacity="0.55" /><path d="M138 82 L138 96 L134 96 L134 78 Z" fill={L.hair} opacity="0.55" />
      <path d="M80 46 C94 38 118 38 130 50" fill="none" stroke={L.hairHi} strokeWidth="4" strokeLinecap="round" opacity="0.8" />
    </g>
    case 'waves': return <g>
      <path d="M60 92 C58 60 78 44 100 44 C124 44 142 60 140 92 C134 76 122 64 104 62 C96 70 78 76 64 82 Z" fill={L.hair} />
      <path d="M74 52 C88 44 114 44 128 54" fill="none" stroke={L.hairHi} strokeWidth="4" strokeLinecap="round" opacity="0.6" />
    </g>
    default: return null
  }
}

function shade(hex: string, amt: number) {
  const n = parseInt(hex.slice(1), 16)
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(c => Math.round(amt > 0 ? c + (255 - c) * amt : c * (1 + amt)))
  return '#' + ch.map(c => Math.max(0, Math.min(255, c)).toString(16).padStart(2, '0')).join('')
}
const lighten = (h: string, a: number) => shade(h, a)
const darken = (h: string, a: number) => shade(h, -a)
