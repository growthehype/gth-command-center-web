// Client watch: who needs Omar right now, with the numbers behind it.
// A compact list for the Jarvis dashboard and a full sheet per client.
import { X, RefreshCw, Mic, Globe, BarChart3, Search, Megaphone, Receipt, Mail, CalendarDays, ListChecks } from 'lucide-react'

export type WatchFlag = { level: 'red' | 'amber' | 'good' | 'info'; area: string; text: string }
export type WatchRow = { client_id: string; client: string; level: 'red' | 'amber' | 'ok'; score: number | null; flags: WatchFlag[]; data: any; updated_at: string }
export type WatchData = { clients: WatchRow[]; needs_you: number; sources: { ga4?: string; search_console?: string; at?: string } | null }

const money = (n: number) => '$' + Number(n || 0).toLocaleString('en-CA', { maximumFractionDigits: 0 })
const num = (n: number) => Number(n || 0).toLocaleString('en-CA')
const delta = (p: number | null | undefined) => p == null ? null : <em className={p >= 0 ? 'is-up' : 'is-down'}>{p >= 0 ? '+' : ''}{p}%</em>
const ago = (iso: string) => { const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000); return m < 60 ? `${Math.max(1, m)} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago` }

export function WatchList({ w, onOpen }: { w: WatchData | null | undefined; onOpen: (r: WatchRow) => void }) {
  if (!w) return <p className="jv-quiet">Not available right now.</p>
  if (!w.clients.length) return <p className="jv-quiet">The first check runs within two hours.</p>
  const need = w.clients.filter(c => c.level !== 'ok')
  const good = w.clients.filter(c => c.level === 'ok')
  const rows = (need.length ? need : w.clients).slice(0, 5)
  return <>
    <ul className="jv-watch">{rows.map(r => {
      const top = r.flags.find(f => f.level === 'red' || f.level === 'amber') || r.flags.find(f => f.level === 'good')
      return (
        <li key={r.client_id} className={`is-${r.level}`}>
          <button onClick={() => onOpen(r)}>
            <i className="jv-watch-dot" aria-label={r.level === 'red' ? 'Needs you today' : r.level === 'amber' ? 'Check soon' : 'All good'} />
            <span>{r.client}<em>{top ? top.text : 'All good'}</em></span>
            {r.flags.filter(f => f.level === 'red' || f.level === 'amber').length > 1 && <b>+{r.flags.filter(f => f.level === 'red' || f.level === 'amber').length - 1}</b>}
          </button>
        </li>
      )
    })}</ul>
    {need.length > 5 && <p className="jv-more">+{need.length - 5} more to check</p>}
    {need.length > 0 && good.length > 0 && <p className="jv-watch-ok">{good.length} other client{good.length === 1 ? '' : 's'} all good</p>}
    {(w.sources?.ga4 === 'needs_reconnect' || w.sources?.search_console === 'needs_reconnect') && <p className="jv-watch-src">Analytics and Search Console need one Google reconnect (Jarvis settings).</p>}
    {(w.sources?.ga4 === 'api_off' || w.sources?.search_console === 'api_off') && <p className="jv-watch-src">Turn on the Analytics and Search Console APIs in Google Cloud to add traffic numbers.</p>}
  </>
}

function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return <div className="jv-ws-stat"><b>{value}</b><span>{label}</span>{sub && <i>{sub}</i>}</div>
}

export function WatchSheet({ r, onClose, onAsk, onRefresh, busy }: { r: WatchRow; onClose: () => void; onAsk: (q: string) => void; onRefresh: () => void; busy: boolean }) {
  const d = r.data || {}
  const ga = (d.analytics || []) as any[]
  const sc = (d.search || []) as any[]
  const sessions = ga.reduce((t, x) => t + x.sessions, 0), sessionsPrev = ga.reduce((t, x) => t + x.sessions_prev, 0)
  const keyEv = ga.reduce((t, x) => t + x.key_events, 0)
  const clicks = sc.reduce((t, x) => t + x.clicks, 0), clicksPrev = sc.reduce((t, x) => t + x.clicks_prev, 0)
  const pct = (a: number, b: number) => b > 0 ? Math.round(((a - b) / b) * 100) : null
  return (
    <div className="jv-card jv-ws" role="dialog" aria-label={`${r.client} watch`}>
      <div className="jv-card-head">
        <span className={`jv-ws-badge is-${r.level}`}>{r.level === 'red' ? 'Needs you' : r.level === 'amber' ? 'Check soon' : 'All good'}</span>
        <h3>{r.client}</h3>
        <button className="jv-icon" onClick={onClose} aria-label="Close"><X size={15} /></button>
      </div>

      {r.flags.length > 0 && <ul className="jv-ws-flags">{r.flags.map((f, i) => <li key={i} className={`is-${f.level}`}><b>{f.area}</b><span>{f.text}</span></li>)}</ul>}

      <div className="jv-ws-grid">
        <section>
          <h4><Globe size={12} /> Website</h4>
          {d.websites?.length || d.netlify?.length ? <ul className="jv-card-list">
            {(d.websites || []).map((s: any) => <li key={s.domain}><b>{s.domain}</b><em className={s.up ? 'is-up' : 'is-down'}>{s.up ? 'Up' : 'Down'}</em></li>)}
            {(d.netlify || []).filter((n: any) => n.last_deploy).slice(0, 2).map((n: any) => <li key={n.site}><b>Last deploy</b><em>{n.last_deploy}{n.deploy_state === 'error' ? ' · failed' : ''}</em></li>)}
          </ul> : <p className="jv-hint">No site on file.</p>}
        </section>
        <section>
          <h4><BarChart3 size={12} /> Analytics · 28 days</h4>
          {ga.length ? <div className="jv-ws-stats">
            <Stat label="Visits" value={num(sessions)} sub={delta(pct(sessions, sessionsPrev))} />
            <Stat label="Key events" value={num(keyEv)} />
          </div> : <p className="jv-hint">{(d.not_connected || []).find((x: string) => /Analytics/.test(x)) || 'Not connected.'}</p>}
          {ga[0]?.top_channels?.length > 0 && <p className="jv-ws-sub">{ga[0].top_channels.join(' · ')}</p>}
        </section>
        <section>
          <h4><Search size={12} /> Google search · 28 days</h4>
          {sc.length ? <div className="jv-ws-stats">
            <Stat label="Clicks" value={num(clicks)} sub={delta(pct(clicks, clicksPrev))} />
            <Stat label="Avg position" value={sc[0].position ?? '-'} />
          </div> : <p className="jv-hint">{(d.not_connected || []).find((x: string) => /Search Console/.test(x)) || 'Not connected.'}</p>}
          {sc[0]?.top_queries?.length > 0 && <p className="jv-ws-sub">{sc[0].top_queries.join(' · ')}</p>}
        </section>
        <section>
          <h4><Megaphone size={12} /> Ads · 7 days</h4>
          {d.google_ads || d.meta_ads ? <div className="jv-ws-stats">
            {d.google_ads && <Stat label="Google Ads" value={money(d.google_ads.last_7_days.spend)} sub={<>{d.google_ads.last_7_days.leads} leads{d.google_ads.last_7_days.cost_per_lead ? ` · ${money(d.google_ads.last_7_days.cost_per_lead)} each` : ''}</>} />}
            {d.meta_ads && <Stat label="Meta" value={money(d.meta_ads.last_7_days.spend)} sub={<>{d.meta_ads.last_7_days.results} results · {num(d.meta_ads.last_7_days.link_clicks)} clicks</>} />}
          </div> : <p className="jv-hint">No ads running with us.</p>}
          {d.form_leads && <p className="jv-ws-sub">Website form leads: {d.form_leads.last_30_days} in 30 days{d.form_leads.latest ? `, latest ${d.form_leads.latest}` : ''}</p>}
        </section>
        <section>
          <h4><Receipt size={12} /> Money</h4>
          <ul className="jv-card-list">
            {(d.money?.unpaid || []).map((x: string) => <li key={x}><b>Unpaid</b><em>{x}</em></li>)}
            {(d.money?.drafts || []).map((x: string) => <li key={x}><b>Draft</b><em>{x}</em></li>)}
            {d.money?.last_paid && <li><b>Last paid</b><em>{d.money.last_paid}</em></li>}
            {!d.money?.unpaid?.length && !d.money?.drafts?.length && !d.money?.last_paid && <li><b>Nothing owing</b></li>}
          </ul>
        </section>
        <section>
          <h4><Mail size={12} /> Email</h4>
          <ul className="jv-card-list">
            {d.email?.their_last ? <li><b>From them</b><em>{d.email.their_last.when} · {d.email.their_last.subject}</em></li> : <li><b>No recent email from them</b></li>}
            {d.email?.omar_last && <li><b>From you</b><em>{d.email.omar_last.when} · {d.email.omar_last.subject}</em></li>}
          </ul>
        </section>
        <section>
          <h4><ListChecks size={12} /> Work</h4>
          <ul className="jv-card-list">
            {(d.work?.ours_late || []).slice(0, 3).map((t: string) => <li key={t} className="is-late"><b>Late</b><em>{t}</em></li>)}
            {(d.work?.waiting_on_them || []).slice(0, 3).map((t: string) => <li key={t}><b>Waiting</b><em>{t.replace(/^Waiting on /i, '')}</em></li>)}
            {d.work?.next_due && <li><b>Next</b><em>{d.work.next_due}</em></li>}
            {!d.work?.ours_late?.length && !d.work?.waiting_on_them?.length && !d.work?.next_due && <li><b>Nothing open</b></li>}
          </ul>
        </section>
        <section>
          <h4><CalendarDays size={12} /> Next meeting</h4>
          <p className="jv-ws-sub is-strong">{d.next_meeting ? `${d.next_meeting.title} · ${d.next_meeting.when}` : 'Nothing booked in the next 45 days.'}</p>
        </section>
      </div>

      <div className="jv-card-acts">
        <button onClick={() => onAsk(`Give me a full update on ${r.client}. What should I do next?`)}><Mic size={13} /> Ask Jarvis</button>
        <button onClick={onRefresh} disabled={busy}><RefreshCw size={13} className={busy ? 'is-spin' : ''} /> {busy ? 'Checking' : 'Check now'}</button>
        <span className="jv-ws-time">Updated {ago(r.updated_at)}</span>
      </div>
    </div>
  )
}
