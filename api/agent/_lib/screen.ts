// Jarvis's hands on the screen: open apps and websites, pull up a client card,
// jump to a CRM section, or search. The server works out the destination;
// the Jarvis page does the opening.
import { callTool } from './crm-tools'

const APPS: [RegExp, string, string][] = [
  [/^(g ?mail|email|inbox|mail)$/, 'Gmail', 'https://mail.google.com/mail/u/0/#inbox'],
  [/^(google )?calendar$/, 'Google Calendar', 'https://calendar.google.com/calendar/u/0/r'],
  [/^(google )?drive$/, 'Google Drive', 'https://drive.google.com/drive/my-drive'],
  [/^(google )?docs?$/, 'Google Docs', 'https://docs.google.com/document/u/0/'],
  [/^(google )?sheets?$/, 'Google Sheets', 'https://docs.google.com/spreadsheets/u/0/'],
  [/^google ads?|adwords$/, 'Google Ads', 'https://ads.google.com/aw/overview'],
  [/^(google )?analytics|ga4?$/, 'Google Analytics', 'https://analytics.google.com/analytics/web/'],
  [/^(google )?search console$/, 'Search Console', 'https://search.google.com/search-console'],
  [/^(google )?business( profile)?|gmb$/, 'Google Business Profile', 'https://business.google.com/locations'],
  [/^(google )?maps?$/, 'Google Maps', 'https://www.google.com/maps'],
  [/^(meta|facebook) ads?( manager)?|ads manager$/, 'Meta Ads Manager', 'https://adsmanager.facebook.com/adsmanager/manage/campaigns'],
  [/^(meta|facebook) business( suite)?|business suite$/, 'Meta Business Suite', 'https://business.facebook.com/latest/home'],
  [/^facebook$/, 'Facebook', 'https://www.facebook.com/'],
  [/^instagram|insta|ig$/, 'Instagram', 'https://www.instagram.com/'],
  [/^tik ?tok$/, 'TikTok', 'https://www.tiktok.com/'],
  [/^youtube studio$/, 'YouTube Studio', 'https://studio.youtube.com/'],
  [/^youtube|yt$/, 'YouTube', 'https://www.youtube.com/'],
  [/^youtube music|yt music$/, 'YouTube Music', 'https://music.youtube.com/'],
  [/^linked ?in$/, 'LinkedIn', 'https://www.linkedin.com/feed/'],
  [/^x|twitter$/, 'X', 'https://x.com/home'],
  [/^netlify$/, 'Netlify', 'https://app.netlify.com/'],
  [/^supabase$/, 'Supabase', 'https://supabase.com/dashboard/projects'],
  [/^vercel$/, 'Vercel', 'https://vercel.com/dashboard'],
  [/^git ?hub$/, 'GitHub', 'https://github.com/'],
  [/^eleven ?labs$/, 'ElevenLabs', 'https://elevenlabs.io/app/home'],
  [/^claude$/, 'Claude', 'https://claude.ai/new'],
  [/^chat ?gpt|open ?ai$/, 'ChatGPT', 'https://chatgpt.com/'],
  [/^higgs ?field$/, 'Higgsfield', 'https://higgsfield.ai/'],
  [/^canva$/, 'Canva', 'https://www.canva.com/'],
  [/^figma$/, 'Figma', 'https://www.figma.com/files/recents-and-sharing'],
  [/^(our|my|gth|grow the hype)( website| site)?|growthehype( ?\.ca)?$/, 'growthehype.ca', 'https://growthehype.ca/'],
  [/^spotify$/, 'Spotify', 'https://open.spotify.com/'],
  [/^netflix$/, 'Netflix', 'https://www.netflix.com/browse'],
  [/^(the )?weather( network)?$/, 'The Weather Network', 'https://www.theweathernetwork.com/en/city/ca/alberta/sherwood-park/current'],
  [/^(nhl|oilers)( schedule| game| scores?)?$/, 'Oilers on NHL.com', 'https://www.nhl.com/oilers/schedule'],
]
const SECTIONS = ['home', 'clients', 'projects', 'tasks', 'calendar', 'gmail', 'outreach', 'agents', 'invoices', 'hosting', 'financials', 'profitability', 'drive', 'settings']

export type ScreenAction =
  | { kind: 'open'; url: string; label: string }
  | { kind: 'client'; data: any }
  | { kind: 'section'; page: string; client_id?: string }
  | { kind: 'close' }
  | { kind: 'board'; which: 'nfl' | 'ufc' | 'fantasy' }

const web = (u: string) => { const s = String(u || '').trim(); if (!s) return ''; return /^https?:\/\//i.test(s) ? s.replace(/^http:/i, 'https:') : `https://${s.replace(/^\/+/, '')}` }

export async function screenAction(userId: string, input: any): Promise<{ action?: ScreenAction; result: any }> {
  const action = String(input?.action || '')
  const target = String(input?.target || '').trim()
  const key = target.toLowerCase().replace(/[.!?]+$/, '').replace(/^(the|my|our)\s+/, '').trim()
  if (action === 'show_board') {
    const which = /ufc|fight|mma/.test(key) ? 'ufc' : /fantasy|yahoo|my team/.test(key) ? 'fantasy' : 'nfl'
    return { action: { kind: 'board', which }, result: { shown: `${which} board` } }
  }
  if (action === 'open_app' && /^(nfl )?red ?zone$/.test(key)) {
    const { getSportsPrefs } = await import('./gameday')
    const url = (await getSportsPrefs(userId)).redzone_url
    return { action: { kind: 'open', url, label: 'RedZone' }, result: { opened: url } }
  }
  if (action === 'open_app') {
    const hit = APPS.find(([re]) => re.test(key))
    if (!hit) return { result: { error: `No shortcut for "${target}". Use search with the site name, or open_url if you have the address.` } }
    return { action: { kind: 'open', url: hit[2], label: hit[1] }, result: { opened: hit[1] } }
  }
  if (action === 'open_client_site' || action === 'show_client' || action === 'open_client_in_crm') {
    const info: any = await callTool(userId, 'find_client', { query: target })
    const c = info?.client
    if (!c) return { result: { error: `No client matching "${target}".` } }
    if (action === 'open_client_site') {
      const url = web(c.website)
      if (!url) return { result: { error: `${c.name} has no website saved in the CRM.` } }
      return { action: { kind: 'open', url, label: `${c.name} website` }, result: { opened: url } }
    }
    if (action === 'open_client_in_crm') return { action: { kind: 'section', page: 'clients', client_id: c.id }, result: { opened: `${c.name} in the CRM` } }
    return { action: { kind: 'client', data: info }, result: { shown: c.name, summary: { open_tasks: info.open_tasks?.length || 0, projects: info.projects?.map((p: any) => `${p.title} (${p.status})`), recent_invoices: info.recent_invoices?.slice(0, 3) } } }
  }
  if (action === 'open_crm_section') {
    const page = SECTIONS.find(p => p === key) || ({ overview: 'home', dashboard: 'home', inbox: 'gmail', email: 'gmail', leads: 'outreach', invoices: 'invoices', billing: 'invoices', money: 'financials', revenue: 'financials', time: 'profitability', files: 'drive' } as Record<string, string>)[key]
    if (!page) return { result: { error: `Sections are: ${SECTIONS.join(', ')}.` } }
    return { action: { kind: 'section', page }, result: { opened: page } }
  }
  if (action === 'search') {
    const where = String(input?.where || 'google').toLowerCase()
    const q = encodeURIComponent(target)
    const url = where === 'youtube' ? `https://www.youtube.com/results?search_query=${q}` : where === 'maps' ? `https://www.google.com/maps/search/${q}` : `https://www.google.com/search?q=${q}`
    return { action: { kind: 'open', url, label: `${where === 'youtube' ? 'YouTube' : where === 'maps' ? 'Maps' : 'Google'}: ${target}` }, result: { opened: url } }
  }
  if (action === 'open_url') {
    const url = web(target)
    if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(url)) return { result: { error: 'That is not a web address.' } }
    return { action: { kind: 'open', url, label: new URL(url).hostname.replace(/^www\./, '') }, result: { opened: url } }
  }
  if (action === 'close') return { action: { kind: 'close' }, result: { closed: true } }
  return { result: { error: 'Unknown action.' } }
}

export const SCREEN_TOOL = {
  name: 'screen_action',
  description: `Do something on Omar's screen. Use it whenever he says open, pull up, show me, bring up, go to, look up or search.
- open_app: a web app or site by name (Gmail, Google Calendar, Drive, Google Ads, Analytics, Search Console, Meta Ads Manager, Business Suite, Instagram, TikTok, YouTube, YouTube Studio, LinkedIn, Netlify, Supabase, Vercel, GitHub, ElevenLabs, Claude, ChatGPT, Higgsfield, Canva, Figma, our website, Spotify, Netflix, Oilers schedule).
- show_client: pull up a client's card on the Jarvis screen (contacts, tasks, projects, invoices, files). target = client name.
- open_client_site: open a client's live website. target = client name.
- open_client_in_crm: open the client's full page in the CRM.
- open_crm_section: a CRM section (clients, projects, tasks, calendar, gmail, outreach, agents, invoices, hosting, financials, profitability, drive, settings).
- search: search Google (default), YouTube or Maps (where) for target.
- open_url: open an exact https address you know or found with web_search.
- show_board: the live game board on the Jarvis screen. target = nfl (all NFL games, red zone, scores), fantasy (his Yahoo matchup) or ufc (the fight card and his picks).
- open_app with target "redzone" opens NFL RedZone where he watches it.
- close: close the card on screen.`,
  input_schema: { type: 'object', properties: {
    action: { type: 'string', enum: ['open_app', 'show_board', 'show_client', 'open_client_site', 'open_client_in_crm', 'open_crm_section', 'search', 'open_url', 'close'] },
    target: { type: 'string' },
    where: { type: 'string', enum: ['google', 'youtube', 'maps'] },
  }, required: ['action'] },
}
