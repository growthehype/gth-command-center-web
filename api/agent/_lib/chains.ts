// Chains and franchises: head office runs their marketing and website, so Omar has no real
// chance with a single location. The lead finder skips them before they ever reach the CRM.
const CHAINS = [
  // Food and drink
  'boston pizza', 'pizza 73', 'panago', 'dominos', 'pizza hut', 'little caesars', 'papa johns', 'papa murphys', 'freshslice', 'blaze pizza',
  'red swan pizza', '241 pizza', 'pizza pizza', 'famoso', 'tim hortons', 'mcdonalds', 'starbucks', 'subway', 'a w', 'wendys', 'burger king',
  'kfc', 'popeyes', 'taco bell', 'dairy queen', 'harveys', 'five guys', 'fatburger', 'mary browns', 'chipotle', 'mucho burrito', 'quesada',
  'osmows', 'pita pit', 'opa of greece', 'edo japan', 'sushi shop', 'bento sushi', 'freshii', 'booster juice', 'jugo juice', 'second cup',
  'good earth coffeehouse', 'cobs bread', 'crumbl', 'krispy kreme', 'cinnabon', 'earls', 'moxies', 'cactus club', 'joey restaurants', 'the keg',
  'original joes', 'montanas', 'kelseys', 'chilis', 'applebees', 'dennys', 'smittys', 'cora breakfast', 'ihop', 'white spot', 'browns socialhouse',
  'mr mikes', 'sunset grill', 'milestones', 'state main', 'jack astors', 'the canadian brewhouse', 'east side marios', 'swiss chalet', 'st hubert',
  'nandos', 'dickeys barbecue pit', 'chatime', 'coco fresh tea', 'menchies', 'marble slab', 'cold stone', 'baskin robbins', 'wingstop', 'chuck e cheese',
  'pho hoa', 'mr sub', 'quiznos', 'jimmy the greek', 'teriyaki experience', 'thai express', 'manchu wok', 'new york fries', 'smoke s poutinerie',
  // Shops and services
  'sobeys', 'safeway', 'save on foods', 'walmart', 'costco', 'real canadian superstore', 'no frills', 'shoppers drug mart', 'rexall', 'london drugs',
  'canadian tire', 'home depot', 'rona', 'lowes', 'kal tire', 'fountain tire', 'ok tire', 'midas', 'mr lube', 'jiffy lube', 'great clips',
  'first choice haircutters', 'supercuts', 'pearle vision', 'lenscrafters', 'specsavers', 'hakim optical', 'costco optical', 'fyidoctors', 'iris the visual group',
  'lifemark', 'pt health', 'skin vitality', 'dermapure', 'service experts', 'reliance home comfort', 'enercare', 'mr rooter', 'roto rooter',
  'bath fitter', 'molly maid', 'two men and a truck', 'chem dry', 'college pro', 'the brick', 'leons furniture', 'ashley homestore', 'kitchen design at rona',
  'boyd autobody', 'craftsman collision', 'carstar', 'maaco', 'speedy glass', 'novus glass', 'apple auto glass',
  // Banks, insurance, tax and real estate
  'edward jones', 'ig wealth', 'investors group', 'raymond james', 'rbc', 'royal bank', 'td canada trust', 'td bank', 'bmo', 'scotiabank', 'cibc',
  'atb financial', 'servus credit union', 'national bank', 'sun life', 'manulife', 'h r block', 'hr block', 'liberty tax', 'taxassist',
  'royal lepage', 're max', 'remax', 'century 21', 'exp realty', 'sutton group', 'dominion lending', 'mortgage architects', 'western financial group',
  'co operators', 'desjardins insurance', 'allstate', 'wawanesa', 'intact insurance', 'primerica',
]
const norm = (s: string) => String(s || '').toLowerCase().replace(/&/g, ' ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
const STEMS = CHAINS.map(norm)
/** The brand part of a branch name: "Red Swan Pizza - Leduc" -> "red swan pizza" */
export const brandOf = (name?: string | null) => norm(String(name || '').replace(/\s*[-–(|@].*$/, ''))
/** A brand worth counting branches for: two words or more, not a generic word like "co" or "pro" */
export const countableBrand = (b: string) => b.length >= 8 && b.split(' ').length >= 2

// Brokerages whose agents and advisors run their own practice and often buy their own website:
// "Henry Gill - Dominion Lending Centres" is a lead, "Dominion Lending Centres" head office is not.
const BROKERAGES = ['dominion lending', 'mortgage architects', 'raymond james', 'sun life', 'manulife', 'royal lepage', 're max', 'remax',
  'century 21', 'exp realty', 'sutton group', 'primerica', 'western financial group', 'co operators', 'desjardins insurance', 'allstate', 'wawanesa'].map(norm)

const hits = (n: string, s: string) => (s.length < 6 ? n.startsWith(` ${s} `) : n.includes(` ${s} `))

/** True when the business is a known chain or franchise */
export function isChain(name?: string | null): boolean {
  const full = ` ${norm(name || '')} `
  if (full.trim().length < 2) return false
  const lead = ` ${brandOf(name)} `
  // The business itself is the chain (short names must lead: "Rona", not "Verona")
  if (STEMS.some(s => hits(lead, s))) return true
  // The chain is only named after the business ("Henry Gill - Dominion Lending Centres"): an agent with
  // their own practice is still a lead; a branch of anything else ("... (Now Pearle Vision)") is not
  const behind = STEMS.filter(s => hits(full, s))
  return behind.some(s => !BROKERAGES.includes(s))
}


