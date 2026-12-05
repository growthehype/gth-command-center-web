// Turns written text into something a voice reads cleanly: money, percentages,
// plain numbers and invoice-style codes become words, so "$2,598.75" is read
// "two thousand five hundred ninety-eight dollars and seventy-five cents" and never
// "dollar two comma". Amounts are never rounded into a number that isn't real.
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

function under1000(n: number): string {
  const h = Math.floor(n / 100), r = n % 100
  const parts: string[] = []
  if (h) parts.push(`${ONES[h]} hundred`)
  if (r) parts.push(r < 20 ? ONES[r] : TENS[Math.floor(r / 10)] + (r % 10 ? `-${ONES[r % 10]}` : ''))
  return parts.join(' ')
}

export function numberWords(n: number): string {
  n = Math.floor(Math.abs(n))
  if (n === 0) return 'zero'
  const scales: [number, string][] = [[1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']]
  const out: string[] = []
  for (const [v, w] of scales) if (n >= v) { out.push(`${under1000(Math.floor(n / v))} ${w}`); n %= v }
  if (n) out.push(under1000(n))
  return out.join(' ')
}

function moneyWords(raw: string, suffix?: string): string {
  const num = Number(raw.replace(/,/g, ''))
  if (!isFinite(num)) return raw
  const mult = suffix ? ({ k: 1e3, m: 1e6 } as Record<string, number>)[suffix.toLowerCase()] || 1 : 1
  let v = num * mult
  // Exact dollars and cents, so an invoice amount is heard as it is written. Only very
  // large amounts are rounded, and then they're said as "about".
  let dollars = Math.floor(v), cents = Math.round((v - dollars) * 100)
  if (cents === 100) { dollars += 1; cents = 0 }
  let about = ''
  if (v >= 10000 && cents) { dollars = Math.round(v); cents = 0; about = 'about ' }
  const d = `${about}${numberWords(dollars)} ${dollars === 1 ? 'dollar' : 'dollars'}`
  return cents ? `${d} and ${numberWords(cents)} ${cents === 1 ? 'cent' : 'cents'}` : d
}

const PER: Record<string, string> = { mo: 'a month', month: 'a month', yr: 'a year', year: 'a year', wk: 'a week', week: 'a week', hr: 'an hour', h: 'an hour' }

export function speakable(text: string): string {
  let t = String(text || '')
  // Temperatures and other negatives: "-2", "−6°C" → "minus two", "minus six degrees". Ranges like 5-10 stay as they are.
  t = t.replace(/(^|[\s(,:;])([-−–+])(\d+(?:\.\d+)?)(\s?(?:°\s?[CF]?|degrees))?/g, (_, pre, sign, n, deg) => `${pre}${sign === '+' ? 'plus' : 'minus'} ${n.includes('.') ? n : numberWords(Number(n))}${deg ? (Number(n) === 1 ? ' degree' : ' degrees') : ''}`)
  t = t.replace(/\b(\d+)\s?[-–]\s?(\d+)\s?(cm|mm|km|kilometres|minutes|min|hours|days|weeks|percent|%)\b/g, (_, a, b, u) => `${a} to ${b} ${({ cm: 'centimetres', mm: 'millimetres', km: 'kilometres', min: 'minutes', '%': 'percent' } as Record<string, string>)[u] || u}`)
  t = t.replace(/(\d+)\s?°\s?[CF]?/g, (_, n) => `${numberWords(Number(n))} ${Number(n) === 1 ? 'degree' : 'degrees'}`)
  // "$350/mo", "$1,200 per year"
  t = t.replace(/(?:CA)?\$\s?(\d[\d,]*(?:\.\d+)?)([kKmM])?\b\s*\/\s*(mo|month|yr|year|wk|week|hr|h)\b/g, (_, n, s, p) => `${moneyWords(n, s)} ${PER[p.toLowerCase()]}`)
  t = t.replace(/(?:CA)?\$\s?(\d[\d,]*(?:\.\d+)?)([kKmM])?\b/g, (_, n, s) => moneyWords(n, s))
  t = t.replace(/(\d[\d,]*(?:\.\d+)?)\s?(?:CAD|dollars)\b/g, (_, n) => moneyWords(n))
  t = t.replace(/(\d+(?:\.\d+)?)\s?%/g, (_, n) => `${n.includes('.') ? n : numberWords(Number(n))} percent`)
  // Invoice numbers like HB01 or PHC05: letters spelled, number read plainly
  t = t.replace(/\b([A-Z]{2,4})0*(\d{1,3})\b/g, (_, l, d) => `${l.split('').join(' ')} ${numberWords(Number(d))}`)
  // Plain numbers with thousands separators
  t = t.replace(/\b\d{1,3}(?:,\d{3})+\b/g, m => numberWords(Number(m.replace(/,/g, ''))))
  t = t.replace(/\b([A-Z])&([A-Z])\b/g, '$1 and $2').replace(/\s+&\s+/g, ' and ').replace(/\bGST\b/g, 'G S T').replace(/\bMRR\b/g, 'M R R')
  return t.replace(/\s+/g, ' ').trim()
}
