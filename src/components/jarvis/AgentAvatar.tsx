import { useId } from 'react'

/**
 * The GTH agent team as portraits. The pictures are rendered from the same 3D people
 * who work in the office (office/people.ts, dressed in office/crew.ts), so the two always match.
 * Change someone there, then render their portrait again (see CLAUDE.md).
 */
export type AgentKey = 'fatima' | 'amara' | 'carlos' | 'leo' | 'nia' | 'kenji' | 'zara' | 'iris'
// Ocean's Nine: the names Omar sees and hears. Jarvis is The Hypefather.
export const NICK: Record<AgentKey, string> = { fatima: 'Booker T.', amara: 'Penny Lane', carlos: 'Brandsy', leo: 'Leads Zeppelin', nia: 'Reply Charles', kenji: 'Uptime Funk', zara: 'Client Eastwood', iris: 'Notorious Q.C.' }
export const JARVIS_NICK = 'The Hypefather'
export const CREW_NAME = "Ocean's Nine"

// each agent's own colour, for rings, labels and the backdrop of their portrait
export const LOOKS: Record<AgentKey, { accent: string; bg: [string, string] }> = {
  fatima: { accent: '#4fd1c5', bg: ['#3d6f70', '#14252a'] },
  amara: { accent: '#f5c451', bg: ['#86703f', '#2a2113'] },
  carlos: { accent: '#ff7a59', bg: ['#8a5546', '#2a1712'] },
  leo: { accent: '#7c9cff', bg: ['#566394', '#181d30'] },
  nia: { accent: '#b892ff', bg: ['#6b5a90', '#1e182b'] },
  kenji: { accent: '#60d6ff', bg: ['#457284', '#12222a'] },
  zara: { accent: '#5ee0a0', bg: ['#45735c', '#13241c'] },
  iris: { accent: '#8fc4ff', bg: ['#5d7590', '#171f29'] },
}

export default function AgentAvatar({ agent, size = 64, ring = false, speaking = false }: { agent: AgentKey; size?: number; ring?: boolean; speaking?: boolean }) {
  const L = LOOKS[agent], uid = useId().replace(/:/g, '')
  return (
    <svg viewBox="0 0 200 200" width={size} height={size} className={`ag-av ${speaking ? 'is-speaking' : ''}`} role="img" aria-label={NICK[agent]}>
      <defs>
        <radialGradient id={`bg-${uid}`} cx="38%" cy="26%" r="88%"><stop offset="0" stopColor={L.bg[0]} /><stop offset="1" stopColor={L.bg[1]} /></radialGradient>
        <clipPath id={`cl-${uid}`}><circle cx="100" cy="100" r="100" /></clipPath>
      </defs>
      <g clipPath={`url(#cl-${uid})`}>
        <rect width="200" height="200" fill={`url(#bg-${uid})`} />
        <image href={`/agents/${agent}.webp`} x="-26" y="-12" width="252" height="252" />
      </g>
      {ring && <circle cx="100" cy="100" r="97" fill="none" stroke={L.accent} strokeWidth="5" className="ag-ring" />}
    </svg>
  )
}
