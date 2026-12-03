// Music for the Jarvis screen: "Jarvis, play some Drake" searches YouTube on the
// server and plays the songs in a small YouTube player on the dashboard. The
// music dips while Jarvis listens or talks, then comes back up.

export type Track = { id: string; title: string; channel: string; thumb: string }
export type MusicState = { tracks: Track[]; index: number; playing: boolean; query: string; volume: number }
export type MusicCommand =
  | { kind: 'play'; query: string }
  | { kind: 'pause' } | { kind: 'resume' } | { kind: 'next' } | { kind: 'prev' } | { kind: 'stop' }
  | { kind: 'louder' } | { kind: 'quieter' }
  | { kind: 'save'; playlist: string } | { kind: 'unsave'; playlist: string } | { kind: 'playlist'; playlist: string }

/** "gym", "my gym playlist", "saved songs" → "Gym", "Saved" */
export function playlistName(raw: string): string {
  const t = raw.toLowerCase().replace(/\b(my|the|our|a)\b/g, ' ').replace(/\b(playlist|play list|list|songs?|tracks?|music)\b/g, ' ').replace(/\s+/g, ' ').trim()
  if (!t || /^(saved|liked|favou?rites?|faves?|likes)$/.test(t)) return 'Saved'
  return t.replace(/\b\w/g, c => c.toUpperCase()).slice(0, 40)
}

const strip = (q: string) => q.toLowerCase().trim().replace(/^(hey |ok |okay |yo |yoo )?(jarvis|claudia)[,\s]*/, '').replace(/^(can you |could you |please |yo |go ahead and )+/, '').replace(/[.!?]+$/, '').trim()

/** Music requests are handled right here, without waiting on the server. */
export function musicCommand(raw: string, active: boolean): MusicCommand | null {
  const q = strip(raw)
  if (/^(pause|hold)( the)?( music| song| it| that)?( for a (sec|second|minute))?( please)?$/.test(q)) return active ? { kind: 'pause' } : null
  if (/^(stop|kill|turn off|shut off)( the)? (music|song|songs|track)( please)?$/.test(q)) return { kind: 'stop' }
  if (active && /^(stop|stop it|turn it off)$/.test(q)) return { kind: 'stop' }
  if (/^(resume|unpause|un-pause|keep playing|keep going|play it again|continue|start it( again)?|start the music|go|go ahead and play|carry on)( the)?( music| song| it| playing)?( again| please)?$/.test(q) || /^(play|press play|hit play)( the| that| this| my)?( music| it| song| again| back)?( again| please)?$/.test(q)) return active ? { kind: 'resume' } : { kind: 'play', query: 'feel good hits' }
  if (/^(next|skip)( (song|track|one|this|it|this one|this song))?( please)?$/.test(q) || /^play the next (song|one|track)$/.test(q)) return active ? { kind: 'next' } : null
  if (/^(previous|go back|last song|play the last (song|one)|back)( (song|track|one))?$/.test(q)) return active ? { kind: 'prev' } : null
  if (/^(turn (it|the music) up|louder|volume up|pump it up|crank it( up)?)( a bit| please)?$/.test(q)) return active ? { kind: 'louder' } : null
  if (/^(turn (it|the music) down|quieter|softer|volume down|lower( the)? (music|volume))( a bit| please)?$/.test(q)) return active ? { kind: 'quieter' } : null
  // Saving: "save this song", "like this", "add this to my gym playlist"
  const sv = q.match(/^(?:save|like|heart|keep|add)\s+(?:this|that|it|this song|that song|this track|the song)(?:\s+(?:to|in|into|on)\s+(.{2,50}))?$/)
  if (sv) return active ? { kind: 'save', playlist: playlistName(sv[1] || '') } : null
  const rm = q.match(/^(?:remove|take|delete|unsave|unlike)\s+(?:this|that|it|this song|that song)(?:\s+(?:off|out|from|out of)(?:\s+of)?\s+(.{2,50}))?$/)
  if (rm) return active ? { kind: 'unsave', playlist: playlistName(rm[1] || '') } : null
  // Playing a saved list: "play my saved songs", "play my gym playlist", "play playlist gym"
  const pl = q.match(/^(?:play|put on|throw on|shuffle)\s+(?:my\s+|the\s+)?(?:playlist\s+(.{2,40})|(.{1,40}?)\s+(?:playlist|play list)|(saved|liked|favou?rite)\s+(?:songs?|tracks?|music))$/)
  if (pl) return { kind: 'playlist', playlist: playlistName(pl[1] || pl[2] || pl[3] || '') }
  if (/^(?:play|put on|shuffle)\s+my\s+(?:saved|liked|favou?rites?|songs|music|faves)$/.test(q)) return { kind: 'playlist', playlist: 'Saved' }
  const m = q.match(/^(?:play|put on|throw on|bump|queue up|spin|run)\s+(?:me\s+)?(?:some\s+|a little\s+|a bit of\s+|something by\s+|songs by\s+|music by\s+|the song\s+)?(.{2,80}?)(?:\s+(?:on|from)\s+(?:youtube|yt)(?:\s+music)?)?(?:\s+(?:for me|please|real quick))?$/)
  if (m) {
    const what = m[1].trim()
    // "play my rundown" and similar belong to Jarvis, not the music player
    if (/^(the |my )?(rundown|recap|update|briefing|summary|invoices?|calendar|video)\b/.test(what)) return null
    if (/^(the )?(music|it|something)$/.test(what)) return active ? { kind: 'resume' } : { kind: 'play', query: 'feel good hits' }
    return { kind: 'play', query: what }
  }
  return null
}

/** The first few words of a heard command, if they are already a finished music control. */
export function quickMusic(text: string): string | null {
  const words = text.replace(/[.!?,]/g, ' ').trim().split(/\s+/).filter(Boolean)
  for (let n = 1; n <= Math.min(5, words.length); n++) {
    const pre = words.slice(0, n).join(' ')
    const c = musicCommand(pre, true)
    // "play" could still become "play some Drake", so it waits for the end of the sentence
    if (c && c.kind === 'resume' && /^(play|start|hit play|press play|go)\b/i.test(pre)) continue
    if (c && !['play', 'save', 'unsave', 'playlist'].includes(c.kind)) return pre
  }
  return null
}

/** "Drake - God's Plan (Official Video)" → "God's Plan by Drake" when it reads better. */
export function spokenTitle(t: Track): string {
  const clean = t.title.replace(/\s*[([][^)\]]*[)\]]\s*/g, ' ').replace(/\s*(ft\.?|feat\.?)\s.*$/i, '').replace(/\s+/g, ' ').trim()
  const parts = clean.split(/\s+[-–|]\s+/)
  if (parts.length >= 2) return `${parts.slice(1).join(' ')} by ${parts[0]}`
  return clean
}

let apiReady: Promise<void> | null = null
function loadApi(): Promise<void> {
  if ((window as any).YT?.Player) return Promise.resolve()
  if (apiReady) return apiReady
  apiReady = new Promise(resolve => {
    const prev = (window as any).onYouTubeIframeAPIReady
    ;(window as any).onYouTubeIframeAPIReady = () => { prev?.(); resolve() }
    const s = document.createElement('script')
    s.src = 'https://www.youtube.com/iframe_api'
    s.async = true
    document.head.appendChild(s)
  })
  return apiReady
}

const shuffle = <T,>(a: T[]) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]] } return b }

export class JarvisMusic {
  private player: any = null
  private host: HTMLElement | null = null
  private ducked = false
  state: MusicState = { tracks: [], index: 0, playing: false, query: '', volume: 45 }
  constructor(private onChange: (s: MusicState) => void) {}

  private emit() { this.onChange({ ...this.state }) }

  async mount(host: HTMLElement) {
    this.host = host
  }

  private async ensure(): Promise<any> {
    if (this.player) return this.player
    await loadApi()
    if (!this.host) throw new Error('No player')
    const el = document.createElement('div')
    this.host.appendChild(el)
    this.player = await new Promise(resolve => {
      const YT = (window as any).YT
      const p = new YT.Player(el, {
        width: '100%', height: '100%',
        playerVars: { autoplay: 1, controls: 0, disablekb: 1, modestbranding: 1, rel: 0, playsinline: 1, iv_load_policy: 3 },
        events: {
          onReady: () => resolve(p),
          onStateChange: (e: any) => {
            if (e.data === 0) this.next() // ended
            else if (e.data === 1) { this.state.playing = true; this.emit() }
            else if (e.data === 2) { this.state.playing = false; this.emit() }
          },
          // Some videos can't be played outside YouTube: skip them quietly
          onError: () => this.next(),
        },
      })
    })
    return this.player
  }

  /** Start a fresh set of songs. The first result plays first; the rest are mixed up. */
  async play(tracks: Track[], query: string, keepOrder = false) {
    if (!tracks.length) return
    if (keepOrder) tracks = shuffle(tracks)
    const p = await this.ensure()
    this.state = { ...this.state, tracks: keepOrder ? tracks : [tracks[0], ...shuffle(tracks.slice(1))], index: 0, query, playing: true }
    p.setVolume(this.ducked ? Math.round(this.state.volume * 0.12) : this.state.volume)
    p.loadVideoById(this.state.tracks[0].id)
    this.emit()
  }
  current(): Track | null { return this.state.tracks[this.state.index] || null }
  active() { return this.state.tracks.length > 0 }
  pause() { this.player?.pauseVideo(); this.state.playing = false; this.emit() }
  resume() { if (!this.player || !this.active()) return; this.player.playVideo(); this.state.playing = true; this.emit() }
  toggle() { this.state.playing ? this.pause() : this.resume() }
  next() {
    if (!this.player || !this.state.tracks.length) return
    if (this.state.index >= this.state.tracks.length - 1) { this.stop(); return }
    this.state.index++
    this.player.loadVideoById(this.state.tracks[this.state.index].id)
    this.state.playing = true; this.emit()
  }
  prev() {
    if (!this.player || !this.state.tracks.length) return
    if (this.player.getCurrentTime?.() > 5 || this.state.index === 0) this.player.seekTo(0, true)
    else { this.state.index--; this.player.loadVideoById(this.state.tracks[this.state.index].id) }
    this.state.playing = true; this.emit()
  }
  stop() { this.player?.stopVideo(); this.state = { ...this.state, tracks: [], index: 0, playing: false, query: '' }; this.emit() }
  setVolume(v: number) {
    this.state.volume = Math.max(5, Math.min(100, Math.round(v)))
    if (!this.ducked) this.player?.setVolume(this.state.volume)
    this.emit()
  }
  louder() { this.setVolume(this.state.volume + 15) }
  quieter() { this.setVolume(this.state.volume - 15) }
  private muted = false
  /** Silence the music completely while Jarvis is listening, so the mic only hears Omar. The song keeps its place. */
  hush(on: boolean) {
    if (on === this.muted || !this.player) { this.muted = on; return }
    this.muted = on
    try { on ? this.player.mute() : this.player.unMute() } catch { /* player not ready */ }
  }
  /** Dip the music while Jarvis listens or talks. */
  duck(on: boolean) {
    if (on === this.ducked) return
    this.ducked = on
    if (!this.player) return
    const from = on ? this.state.volume : Math.round(this.state.volume * 0.12)
    const to = on ? Math.round(this.state.volume * 0.12) : this.state.volume
    let step = 0
    const t = window.setInterval(() => {
      step++
      this.player?.setVolume(Math.round(from + ((to - from) * step) / 6))
      if (step >= 6) clearInterval(t)
    }, 50)
  }
  destroy() { try { this.player?.destroy() } catch { /* already gone */ } this.player = null }
}
