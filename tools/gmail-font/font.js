// Gmail can't use Calibri as its default, so each line it starts in its own default (Arial, small)
// is switched to the Grow The Hype standard as it's written. Same style as EMAIL_TEXT_STYLE in the CRM.
// Left alone: the signature, quoted emails, and any font or size picked by hand.
(() => {
  const FONT = 'Calibri, Carlito, Helvetica, sans-serif', SIZE = '11pt'
  const LINES = 'div[contenteditable="true"][g_editable="true"] .gmail_default'
  const fix = el => {
    if (!/^arial\b/i.test(el.style.fontFamily) || el.style.fontSize !== 'small') return
    if (el.closest('.gmail_quote, .gmail_signature')) return
    el.style.fontFamily = FONT
    el.style.fontSize = SIZE
  }
  const scan = () => document.querySelectorAll(LINES).forEach(fix)
  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'contenteditable'] })
  scan()
})()
