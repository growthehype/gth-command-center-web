// Is this a phone or tablet? The user agent alone isn't enough: a Galaxy Z Fold opened
// up (and other big Android screens) asks for desktop sites and reports itself as Linux,
// which made Jarvis treat it like a computer (always-on "Hey Jarvis" fighting the mic button).
const nav: any = typeof navigator !== 'undefined' ? navigator : null
const mm = (q: string) => { try { return typeof window !== 'undefined' && !!window.matchMedia?.(q).matches } catch { return false } }
const touch = !!nav && Number(nav.maxTouchPoints || 0) > 0

export const IS_ANDROID = !!nav && (
  /Android/i.test(nav.userAgent) ||
  nav.userAgentData?.platform === 'Android' ||
  // Android Chrome in desktop mode: "X11; Linux x86_64" plus a touch screen (not a Chromebook)
  (touch && /X11; Linux/i.test(nav.userAgent) && !/CrOS/i.test(nav.userAgent))
)

export const IS_TOUCH_DEVICE = !!nav && (
  /Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent) ||
  !!nav.userAgentData?.mobile ||
  IS_ANDROID ||
  (Number(nav.maxTouchPoints || 0) > 1 && /Macintosh/.test(nav.userAgent)) ||
  (touch && mm('(pointer: coarse)') && !mm('(hover: hover)'))
)
