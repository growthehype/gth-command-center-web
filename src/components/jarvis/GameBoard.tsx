// Game days on the Jarvis screen: every NFL game live with the red zone lit,
// Omar's Yahoo matchup, and the UFC card with his picks. Data comes from
// /api/voice (ESPN and Yahoo on the server); this file only draws it.
import { useEffect, useMemo, useRef, useState } from 'react'
import { X, Tv, Trophy, Swords, Radio } from 'lucide-react'

type Side = { abbr: string; name: string; logo: string; score: number | null; record: string; winner?: boolean }
type NflGame = { id: string; state: 'pre' | 'in' | 'post'; start: string; kickoff: string; day: string; status: string; away: Side; home: Side; possession: string | null; down: string | null; red_zone: boolean; last_play: string | null; tv: string; spread: string | null; total: number | null; home_win_pct: number | null; mine: boolean }
export type NflBoard = { week: number | null; live: number; today: number; red_zone: string[]; games: NflGame[]; byes: string[]; my_teams: string[]; redzone_url: string }
type Fighter = { name: string; record: string; country: string; winner: boolean }
type Fight = { id: string; weight: string; segment: 'main' | 'prelims' | 'early'; a: Fighter; b: Fighter; state: string; result: string | null; title: boolean; pick?: string | null; pick_right?: boolean | null }
export type UfcCard = { event: { name: string; date: string; state: string; main_card: string | null; prelims: string | null; venue: string } | null; fights: Fight[]; record: { wins: number; losses: number; pending: number; pct: number | null } | null }
type FSide = { name: string; manager: string; points: number; projected: number; win_pct: number | null }
type LP = { slot: string; name: string; team: string; points: number | null; status: string | null; state?: string; game?: string; proj?: number }
type Fantasy = { error?: string; source?: string; team?: string; league?: string; week?: number; me?: FSide; them?: FSide | null; playing_now?: string[]; still_to_play?: string[]; lineup?: LP[]; them_lineup?: LP[]; bench_notes?: string[] }

/** Shrink a screenshot to a sensible size before sending it. */
async function toJpeg(file: File): Promise<{ media_type: string; data: string }> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url })
    const scale = Math.min(1, 1800 / Math.max(img.width, img.height))
    const c = document.createElement('canvas'); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale)
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
    return { media_type: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.88).split(',')[1] }
  } finally { URL.revokeObjectURL(url) }
}

function Lineup({ rows, side }: { rows: LP[]; side: 'me' | 'them' }) {
  return (
    <ul className={`jv-gd-lineup is-${side}`}>{rows.map(p => (
      <li key={p.slot + p.name} className={`${['BN', 'IR', 'IR-R'].includes(p.slot) ? 'is-bench' : ''} is-${p.state || 'pre'}`}>
        <em>{p.slot}</em>
        <b>{p.name}{p.status ? <i className="jv-gd-inj">{p.status}</i> : null}</b>
        <span>{p.state === 'in' ? <><i className="jv-live-dot" />{p.game}</> : p.state === 'pre' ? (p.game || p.team) : p.state === 'bye' ? 'Bye' : p.team}</span>
        <strong>{p.points == null ? <small>{p.proj ?? ''}</small> : p.points.toFixed(2)}</strong>
      </li>
    ))}</ul>
  )
}

const todayKey = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Edmonton' })

function Plate({ src, abbr, size = 30 }: { src?: string; abbr: string; size?: number }) {
  const [bad, setBad] = useState(false)
  return (
    <span className="jv-tplate" style={{ width: size, height: size }} title={abbr}>
      {src && !bad ? <img src={src} alt={abbr} loading="lazy" decoding="async" onError={() => setBad(true)} /> : <b>{abbr}</b>}
    </span>
  )
}

/** The header chips: NFL on game days, UFC on fight weekends. */
export function GameDayChips({ nfl, ufc, onOpen }: { nfl: NflBoard | null; ufc: UfcCard | null; onOpen: (tab: 'nfl' | 'ufc') => void }) {
  const showNfl = !!nfl && (nfl.live > 0 || nfl.games.some(g => g.day === todayKey()))
  const ev = ufc?.event
  const ufcSoon = !!ev && (ev.state === 'in' || Math.abs(new Date(`${ev.date}T12:00:00`).getTime() - Date.now()) < 36 * 3600000)
  if (!showNfl && !ufcSoon) return null
  return (
    <>
      {showNfl && nfl && (
        <button className={`jv-game jv-gd-chip ${nfl.live ? 'is-live' : ''} ${nfl.red_zone.length ? 'is-red' : ''}`} onClick={() => onOpen('nfl')} title="NFL games">
          {nfl.live ? <i className={nfl.red_zone.length ? 'jv-rz-dot' : 'jv-live-dot'} /> : <Trophy size={13} />}
          <b>NFL</b>
          <span className="jv-game-meta">{nfl.red_zone.length ? `Red zone · ${nfl.red_zone.length}` : nfl.live ? `${nfl.live} live` : `${nfl.games.filter(g => g.day === todayKey()).length} today`}</span>
        </button>
      )}
      {ufcSoon && ev && (
        <button className={`jv-game jv-gd-chip ${ev.state === 'in' ? 'is-live' : ''}`} onClick={() => onOpen('ufc')} title={ev.name}>
          {ev.state === 'in' ? <i className="jv-live-dot" /> : <Swords size={13} />}
          <b>UFC</b>
          <span className="jv-game-meta">{ev.state === 'in' ? 'Live' : ev.main_card ? `Main card ${ev.main_card.split(' ').slice(1).join(' ')}` : ev.date}</span>
        </button>
      )}
    </>
  )
}

function Tile({ g, flash }: { g: NflGame; flash: boolean }) {
  const lead = (s: Side, o: Side) => g.state !== 'pre' && s.score != null && o.score != null && s.score > o.score
  const row = (s: Side, o: Side) => (
    <div className={`jv-gd-row ${g.state === 'post' && s.winner ? 'is-win' : ''} ${g.state === 'post' && !s.winner ? 'is-lose' : ''}`}>
      <Plate src={s.logo} abbr={s.abbr} size={28} />
      <span className="jv-gd-team"><b>{s.name}</b><em>{s.record}</em></span>
      {g.possession === s.abbr && <i className="jv-gd-ball" aria-label="Has the ball" />}
      <strong className={lead(s, o) ? 'is-lead' : ''}>{g.state === 'pre' ? '' : s.score ?? 0}</strong>
    </div>
  )
  return (
    <article className={`jv-gd-tile is-${g.state} ${g.red_zone ? 'is-red' : ''} ${g.mine ? 'is-mine' : ''} ${flash ? 'is-flash' : ''}`}>
      <header>
        <span className="jv-gd-status">{g.state === 'in' && <i className="jv-live-dot" />}{g.state === 'pre' ? (g.day === todayKey() ? g.kickoff : new Date(g.start).toLocaleDateString('en-CA', { weekday: 'short', timeZone: 'America/Edmonton' }) + ' ' + g.kickoff) : g.status}</span>
        {g.red_zone ? <span className="jv-gd-rz">Red zone</span> : g.mine ? <span className="jv-gd-mine">Your team</span> : g.tv ? <span className="jv-gd-tv">{g.tv.split(',')[0]}</span> : null}
      </header>
      {row(g.away, g.home)}
      {row(g.home, g.away)}
      <footer>
        {g.state === 'in' ? <span>{g.down || g.last_play || ''}</span>
          : g.state === 'pre' ? <span>{[g.spread, g.total ? `O/U ${g.total}` : ''].filter(Boolean).join(' · ') || g.tv}</span>
          : <span>Final</span>}
        {g.state === 'in' && g.home_win_pct != null && <span className="jv-gd-wp" title="Win probability"><i style={{ width: `${g.home_win_pct}%` }} /></span>}
      </footer>
      {g.state === 'in' && g.last_play && g.down && <p className="jv-gd-play">{g.last_play}</p>}
    </article>
  )
}

export function GameBoard({ tab: tab0, nfl, ufc, api, onClose, onAsk }: { tab: 'nfl' | 'fantasy' | 'ufc'; nfl: NflBoard | null; ufc: UfcCard | null; api: (b: any) => Promise<any>; onClose: () => void; onAsk: (q: string) => void }) {
  const [tab, setTab] = useState(tab0)
  const [fan, setFan] = useState<Fantasy | null>(null)
  const [upl, setUpl] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const upload = async (files: FileList | null) => {
    if (!files?.length) return
    setUpl('Reading your matchup…')
    try {
      const images = await Promise.all([...files].slice(0, 3).map(toJpeg))
      const j = await api({ mode: 'fantasy_import', images })
      setUpl(`Saved week ${j.week}: ${j.me} vs ${j.them}.`)
      setFan(await api({ mode: 'fantasy' }))
    } catch (e: any) { setUpl(e.message) }
  }
  const [ticker, setTicker] = useState<{ id: string; text: string; at: number }[]>([])
  const [flash, setFlash] = useState<Record<string, number>>({})
  const prev = useRef<Record<string, string>>({})
  useEffect(() => setTab(tab0), [tab0])

  // Scoring plays: compare each game's score with the last refresh
  useEffect(() => {
    if (!nfl) return
    const add: { id: string; text: string; at: number }[] = []
    const fl: Record<string, number> = {}
    for (const g of nfl.games) {
      const now = `${g.away.score ?? 0}-${g.home.score ?? 0}`
      const was = prev.current[g.id]
      if (was && was !== now && g.state !== 'pre') {
        const [a0, h0] = was.split('-').map(Number), a1 = g.away.score ?? 0, h1 = g.home.score ?? 0
        const team = a1 > a0 ? g.away : g.home
        const pts = (a1 - a0) + (h1 - h0)
        const what = pts >= 6 ? 'Touchdown' : pts === 3 ? 'Field goal' : pts === 2 ? 'Safety or two-point' : pts === 1 ? 'Extra point' : 'Score'
        add.push({ id: `${g.id}-${now}`, text: `${what} ${team.name} · ${g.away.abbr} ${a1}, ${g.home.abbr} ${h1}`, at: Date.now() })
        fl[g.id] = Date.now()
      }
      prev.current[g.id] = now
    }
    if (add.length) { setTicker(t => [...add, ...t].slice(0, 8)); setFlash(f => ({ ...f, ...fl })) }
  }, [nfl])

  useEffect(() => {
    if (tab !== 'fantasy') return
    let alive = true
    const load = () => api({ mode: 'fantasy' }).then(j => { if (alive) setFan(j) }).catch(e => alive && setFan({ error: e.message }))
    load()
    const t = window.setInterval(load, 60000)
    return () => { alive = false; clearInterval(t) }
  }, [tab, api])

  const games = nfl?.games || []
  const live = games.filter(g => g.state === 'in')
  const later = games.filter(g => g.state === 'pre')
  const done = games.filter(g => g.state === 'post' && g.day === todayKey())
  const recentFlash = (id: string) => !!flash[id] && Date.now() - flash[id] < 9000

  const segments = useMemo(() => {
    const f = ufc?.fights || []
    return [['main', 'Main card'], ['prelims', 'Prelims'], ['early', 'Early prelims']].map(([k, label]) => ({ label, fights: f.filter(x => x.segment === k) })).filter(s => s.fights.length)
  }, [ufc])

  return (
    <div className="jv-gd" role="dialog" aria-label="Game day">
      <div className="jv-gd-head">
        <nav className="jv-gd-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'nfl'} className={tab === 'nfl' ? 'on' : ''} onClick={() => setTab('nfl')}><Trophy size={13} />NFL{nfl?.live ? <i className="jv-gd-count">{nfl.live}</i> : null}</button>
          <button role="tab" aria-selected={tab === 'fantasy'} className={tab === 'fantasy' ? 'on' : ''} onClick={() => setTab('fantasy')}><Radio size={13} />My fantasy</button>
          <button role="tab" aria-selected={tab === 'ufc'} className={tab === 'ufc' ? 'on' : ''} onClick={() => setTab('ufc')}><Swords size={13} />UFC</button>
        </nav>
        <div className="jv-gd-acts">
          {tab === 'nfl' && nfl?.redzone_url && <a className="jv-gd-btn" href={nfl.redzone_url} target="_blank" rel="noreferrer"><Tv size={13} />RedZone</a>}
          <button className="jv-icon jv-agent-x" onClick={onClose} aria-label="Close"><X size={15} /></button>
        </div>
      </div>

      {tab === 'nfl' && (
        <div className="jv-gd-body">
          <div className="jv-gd-title">
            <h3>Week {nfl?.week ?? ''}</h3>
            <span>{nfl ? `${nfl.live} live · ${later.length} to come${nfl.byes.length ? ` · Bye: ${nfl.byes.join(', ')}` : ''}` : 'Loading'}</span>
          </div>
          {ticker.length > 0 && <div className="jv-gd-ticker" aria-live="polite">{ticker.slice(0, 3).map(t => <span key={t.id}>{t.text}</span>)}</div>}
          {live.length > 0 && <section><h4>Live</h4><div className="jv-gd-grid">{live.map(g => <Tile key={g.id} g={g} flash={recentFlash(g.id)} />)}</div></section>}
          {later.length > 0 && <section><h4>Coming up</h4><div className="jv-gd-grid">{later.map(g => <Tile key={g.id} g={g} flash={false} />)}</div></section>}
          {done.length > 0 && <section><h4>Final</h4><div className="jv-gd-grid">{done.map(g => <Tile key={g.id} g={g} flash={false} />)}</div></section>}
          {nfl && !nfl.my_teams.length && <p className="jv-gd-hint">Say "Jarvis, my team is the …" to pin your team first.</p>}
        </div>
      )}

      {tab === 'fantasy' && (
        <div className="jv-gd-body">
          <div className="jv-gd-upl" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); upload(e.dataTransfer.files) }}>
            <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={e => upload(e.target.files)} />
            <button className="jv-gd-btn is-blue" onClick={() => fileRef.current?.click()}>Add this week's Yahoo screenshot</button>
            <span>{upl || 'Drop the matchup page (both lineups). Jarvis scores it live from the games.'}</span>
          </div>
          {!fan ? <p className="jv-gd-hint">Loading your matchup…</p> : fan.error ? (
            <div className="jv-gd-empty"><b>No matchup for this week yet</b><p>{fan.error}</p></div>
          ) : fan.me && (
            <>
              <div className="jv-gd-match">
                <div className="jv-gd-side is-me"><em>You</em><b>{fan.me.name}</b><strong>{fan.me.points.toFixed(2)}</strong><span>Projected {fan.me.projected.toFixed(1)}</span></div>
                <div className="jv-gd-vs"><span>Week {fan.week}</span>{fan.me.win_pct != null && <><i className="jv-gd-wp is-big"><i style={{ width: `${fan.me.win_pct}%` }} /></i><em>{fan.me.win_pct}% to win</em></>}</div>
                {fan.them && <div className="jv-gd-side"><em>{fan.them.manager || 'Opponent'}</em><b>{fan.them.name}</b><strong>{fan.them.points.toFixed(2)}</strong><span>Projected {fan.them.projected.toFixed(1)}</span></div>}
              </div>
              {!!fan.bench_notes?.length && <p className="jv-gd-hint">{fan.bench_notes.join(' · ')}</p>}
              <div className="jv-gd-lineups">
                <div><h4>Your lineup</h4><Lineup rows={fan.lineup || []} side="me" /></div>
                {!!fan.them_lineup?.length && <div><h4>{fan.them?.name}</h4><Lineup rows={fan.them_lineup} side="them" /></div>}
              </div>
              <div className="jv-card-acts">
                <button onClick={() => onAsk('Check my fantasy lineup for anyone out or on bye')}>Lineup check</button>
                <button onClick={() => onAsk("How's my fantasy team doing?")}>Ask Jarvis</button>
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'ufc' && (
        <div className="jv-gd-body">
          {!ufc?.event ? <p className="jv-gd-hint">No UFC card coming up yet.</p> : (
            <>
              <div className="jv-gd-title">
                <h3>{ufc.event.name}</h3>
                <span>{[ufc.event.main_card ? `Main card ${ufc.event.main_card}` : ufc.event.date, ufc.event.prelims ? `Prelims ${ufc.event.prelims}` : '', ufc.event.venue].filter(Boolean).join(' · ')}</span>
              </div>
              {ufc.record && (ufc.record.wins + ufc.record.losses + ufc.record.pending) > 0 && (
                <div className="jv-gd-record"><b>{ufc.record.wins}–{ufc.record.losses}</b><span>Your picks this year{ufc.record.pct != null ? ` · ${ufc.record.pct}%` : ''}{ufc.record.pending ? ` · ${ufc.record.pending} open` : ''}</span></div>
              )}
              {segments.map(s => (
                <section key={s.label}>
                  <h4>{s.label}</h4>
                  <ul className="jv-gd-fights">{s.fights.map(f => (
                    <li key={f.id} className={`is-${f.state} ${f.title ? 'is-title' : ''}`}>
                      <span className={`jv-gd-f ${f.a.winner ? 'is-win' : f.b.winner ? 'is-lose' : ''}`}><b>{f.a.name}</b><em>{f.a.record}</em></span>
                      <span className="jv-gd-wt">{f.state === 'in' ? <><i className="jv-live-dot" />Live</> : f.weight.replace('weight', '')}</span>
                      <span className={`jv-gd-f is-r ${f.b.winner ? 'is-win' : f.a.winner ? 'is-lose' : ''}`}><b>{f.b.name}</b><em>{f.b.record}</em></span>
                      {(f.result || f.pick) && <p>{f.result}{f.pick && <i className={`jv-gd-pick ${f.pick_right === true ? 'is-right' : f.pick_right === false ? 'is-wrong' : ''}`}>Your pick: {f.pick}</i>}</p>}
                    </li>
                  ))}</ul>
                </section>
              ))}
              <p className="jv-gd-hint">Call your picks out loud: "Jarvis, I've got {ufc.fights[0]?.a.name.split(' ').slice(-1)[0] || 'him'} by KO."</p>
              <div className="jv-card-acts"><button onClick={() => onAsk(`Give me the betting odds for ${ufc.event!.name}`)}>Odds</button><button onClick={() => onAsk(`Quick breakdown of the main event at ${ufc.event!.name}`)}>Main event breakdown</button></div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
