// The last gate before anything lands in Omar's Gmail. Every email path in the
// business (Jarvis drafts, follow-ups, lead outreach, invoices, hosting renewals)
// goes through gmail-server, and gmail-server runs this on the finished email
// exactly as the reader will see it. Iris reads for tone and facts; this catches
// the mechanical failures a reader would spot in one glance: raw code showing,
// a broken address, a placeholder left in, a weekday that doesn't match its date.
// Only certain failures block. Nothing here guesses.

export type GuardIssue = { level: 'block' | 'warn'; what: string }

const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[a-z]{2,}$/i

/** Split a To/Cc header into its pieces and say which pieces are not real addresses. */
export function badRecipients(header: string): string[] {
  const bad: string[] = []
  // Commas inside quoted display names are not separators
  const parts = String(header || '').match(/(?:"[^"]*"|[^,;])+/g) || []
  for (const raw of parts) {
    const p = raw.trim()
    if (!p) continue
    const inner = p.match(/<([^<>]+)>\s*$/)?.[1] ?? p.replace(/^"[^"]*"\s*/, '')
    if (!EMAIL_RE.test(inner.trim())) bad.push(p)
  }
  return bad
}

/** What a reader actually sees: the HTML with its tags removed and entities decoded. */
export function visibleText(html: string): string {
  return String(html || '')
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

function edmontonToday(now = new Date()): Date {
  const s = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton' }).format(now)
  return new Date(`${s}T12:00:00Z`)
}

/** "Thursday the 10th", "Friday, December 11", "Mon Jan 5": the weekday has to match the date. */
export function weekdayMismatches(text: string, now = new Date()): string[] {
  const out: string[] = []
  const today = edmontonToday(now)
  const day = '(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?'
  const month = `(?:${MONTHS.map(m => m.slice(0, 3) + '(?:' + m.slice(3) + ')?').join('|')})\\.?`
  // A bare "Friday 10" is usually a time, so a date needs "the", an ordinal or a month
  const re = new RegExp(`\\b${day}\\b[,.]?\\s+(?:the\\s+(?<a>\\d{1,2})(?:st|nd|rd|th)?|(?<b>\\d{1,2})(?:st|nd|rd|th))(?:\\s+of\\s+(?<m1>${month}))?\\b|\\b${day}\\b[,.]?\\s+(?<m2>${month})\\s+(?<c>\\d{1,2})(?:st|nd|rd|th)?\\b`, 'gi')
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const g = m.groups || {}
    const word = (m[0].match(/^[a-z]+/i)?.[0] || '').toLowerCase()
    const wd = DAYS.findIndex(d => d.startsWith(word.slice(0, 3)))
    const dom = Number(g.a || g.b || g.c)
    const monName = String(g.m1 || g.m2 || '').toLowerCase()
    if (wd < 0 || !dom || dom > 31) continue
    // The nearest such date from two weeks ago to four months ahead
    const candidates: Date[] = []
    for (let i = -14; i <= 125; i++) {
      const d = new Date(today.getTime() + i * 86400000)
      if (d.getUTCDate() !== dom) continue
      if (monName && MONTHS[d.getUTCMonth()].slice(0, 3) !== monName.slice(0, 3)) continue
      candidates.push(d)
    }
    // Fine if either the next such date or the most recent one falls on that weekday
    const next = candidates.find(d => d.getTime() >= today.getTime())
    const prev = [...candidates].reverse().find(d => d.getTime() < today.getTime())
    const d = next || prev
    if (!d) continue
    if (![next, prev].some(x => x && x.getUTCDay() === wd)) {
      const real = DAYS[d.getUTCDay()]
      out.push(`"${m[0].trim()}" but ${MONTHS[d.getUTCMonth()][0].toUpperCase() + MONTHS[d.getUTCMonth()].slice(1)} ${dom} is a ${real[0].toUpperCase() + real.slice(1)}`)
    }
  }
  return out
}

const PLACEHOLDER = /\{\{[^}]{0,40}\}\}|\[(?:first ?name|last ?name|name|client|company|business|date|time|day|amount|price|link|url|insert[^\]]{0,30}|your [^\]]{0,20}|x+)\]|\bTBD\b|\bXX+\b|lorem ipsum|<\s*(?:name|client|date)\s*>/i
const RAW_CODE = /<\/?(?:br|p|div|span|b|strong|em|i|a|ul|li|table|td|tr|h\d)\b[^>]*>|&(?:lt|gt|amp|nbsp|#39);/i

/** Check a finished email. html is the full rendered body (with signature) as it will be sent. */
export function guardEmail(p: { to: string; cc?: string; subject: string; body?: string; html: string; now?: Date }): GuardIssue[] {
  const issues: GuardIssue[] = []
  const to = String(p.to || '').trim()
  if (!to) issues.push({ level: 'block', what: 'There is nobody in To.' })
  for (const b of badRecipients(to)) issues.push({ level: 'block', what: `"${b}" in To is not a real email address.` })
  for (const b of badRecipients(p.cc || '')) issues.push({ level: 'block', what: `"${b}" in Cc is not a real email address.` })
  if (!String(p.subject || '').trim()) issues.push({ level: 'block', what: 'The subject is empty.' })

  // Only the message part: the signature is Omar's own HTML and stays out of these checks
  const messageHtml = String(p.html || '').split(/<div class="gmail_signature"|<table[^>]*>/i)[0]
  const seen = visibleText(messageHtml)
  if (!visibleText(p.html).replace(/\s+/g, '').length && !(p.body || '').trim()) issues.push({ level: 'block', what: 'The email has no message.' })
  const code = seen.match(RAW_CODE)
  if (code) issues.push({ level: 'block', what: `The reader would see raw code ("${code[0]}") in the email instead of formatting.` })
  const ph = (seen + '\n' + p.subject).match(PLACEHOLDER)
  if (ph) issues.push({ level: 'block', what: `A placeholder was left in: "${ph[0]}".` })
  for (const w of weekdayMismatches(`${p.subject}\n${seen}`, p.now)) issues.push({ level: 'block', what: `Wrong weekday: ${w}.` })
  if (/\s--\s|—/.test(seen)) issues.push({ level: 'warn', what: 'Uses a double dash or em dash as punctuation.' })
  return issues
}

export class GuardError extends Error {
  issues: GuardIssue[]
  constructor(issues: GuardIssue[]) {
    super(`Held before it reached Gmail: ${issues.filter(i => i.level === 'block').map(i => i.what).join(' ')}`)
    this.issues = issues
  }
}
