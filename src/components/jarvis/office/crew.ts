import type { AgentKey } from '../AgentAvatar'
import type { Fig } from './people'

/** What everyone wears: a creative agency, not a law firm. Each agent's accent only shows in rings and labels. */
export const CREW: Record<AgentKey | 'reception' | 'chef', Fig> = {
  // Booker T. is always the best dressed: oxblood suit, black roll neck, gold chain, fedora
  fatima: { skin: '#5f3b29', hair: '#0f0c0b', hairStyle: 'fade', jacket: '#5a1c28', top: '#121215', neck: 'knit', trouser: '#5a1c28', shoe: '#141315', shoes: 'boot', beard: 'short', chain: true, square: '#e9dfcf', hat: { kind: 'fedora', color: '#1a191b', band: '#5a1c28' } },
  amara: { skin: '#87553a', hair: '#17110f', hairStyle: 'afro', woman: true, wear: 'overshirt', jacket: '#8a5a34', fur: '#e9dfcc', top: '#17181b', neck: 'knit', trouser: '#1a1b1f', shoe: '#15161a', shoes: 'boot', hoops: true, glasses: 'tinted' },
  carlos: { skin: '#c98f68', hair: '#21160f', hairStyle: 'side', wear: 'overshirt', jacket: '#50573d', top: '#efebe3', neck: 'crew', trouser: '#22262f', shoe: '#f1eee8', shoes: 'sneaker', rolled: true, beard: 'full', beanie: '#1d1e21' },
  leo: { skin: '#e0b28c', hair: '#5f3d24', hairStyle: 'mane', wear: 'biker', jacket: '#17171a', top: '#b5b0a6', neck: 'crew', trouser: '#1b1c21', shoe: '#2a1a12', shoes: 'boot', beard: 'short', pendant: true },
  nia: { skin: '#6b4430', hair: '#120d0b', hairStyle: 'flattop', wear: 'bomber', jacket: '#1f3a30', sleeves: '#e4dccb', top: '#17181b', neck: 'crew', trouser: '#24262b', shoe: '#f1eee8', shoes: 'sneaker', rolled: true, beard: 'full', glasses: 'shades', chain: true },
  kenji: { skin: '#e8c29b', hair: '#121214', hairStyle: 'swept', wear: 'overshirt', jacket: '#3c5573', top: '#141518', neck: 'crew', trouser: '#1d1f24', shoe: '#17181b', shoes: 'sneaker', rolled: true, moustache: true, glasses: 'square', headphones: true },
  zara: { skin: '#d3a07a', hair: '#5b4532', hairStyle: 'swept', wear: 'overshirt', jacket: '#3a4c63', fur: '#e4d8c2', top: '#efebe3', neck: 'crew', trouser: '#1c1e24', shoe: '#5a3822', shoes: 'boot', beard: 'stubble', moustache: true, scarf: '#8c3a24', hat: { kind: 'western', color: '#7d5c3e', band: '#2c1d13' } },
  iris: { skin: '#f2caac', hair: '#b99262', hairStyle: 'waves', woman: true, glam: true, eyes: '#4f7f94', jacket: '#ece5da', top: '#141416', neck: 'scoop', trouser: '#ece5da', shoe: '#141416', shoes: 'boot', belt: true, hoops: true, chain: true },
  reception: { skin: '#dcae93', hair: '#2f1d14', hairStyle: 'bun', woman: true, wear: 'knit', jacket: '#2a2c31', top: '#efebe3', neck: 'crew', trouser: '#1b1c20', shoe: '#f1eee8', shoes: 'sneaker', hoops: true },
  chef: { skin: '#c58b66', hair: '#21160f', hairStyle: 'fade', jacket: '#efece6', top: '#efece6', neck: 'shell', trouser: '#1c1e23', shoe: '#101114', moustache: true, chef: true },
}

/** A darker (under 1) or lighter (over 1) version of a colour. */
export const tone = (hex: string, k: number) => '#' + [1, 3, 5].map(i => { const v = parseInt(hex.slice(i, i + 2), 16); return Math.round(Math.min(255, Math.max(0, k <= 1 ? v * k : v + (255 - v) * (k - 1)))).toString(16).padStart(2, '0') }).join('')
