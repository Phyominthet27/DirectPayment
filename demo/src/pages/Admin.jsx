import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Eye, LogOut, Mail, RefreshCw, Send, ShieldCheck } from 'lucide-react'
import { Empty, Modal, Segmented, Spinner, useToast } from '../components/ui'
import { fmtDateTime } from '../data'

/* Admin page (31-Dec-26): e-mail notifications on / off, for whom, test address or real people, and the list of e-mails.
   Its own password (ADMIN_PASSWORD in .env): the demo has no real login yet. Server: server/admin.mjs */
const TOKEN = 'dp-admin-token'
const read = () => { try { return sessionStorage.getItem(TOKEN) || '' } catch { return '' } }
const keep = (t) => { try { if (t) sessionStorage.setItem(TOKEN, t); else sessionStorage.removeItem(TOKEN) } catch { /* ignore */ } }

async function api(path, token, body) {
  const res = await fetch(`/api/admin/${path}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Admin-Token': token || '' },
    ...(body && { body: JSON.stringify(body) }) })
  const out = await res.json().catch(() => ({ error: `HTTP ${res.status}` }))
  return res.ok || out.error ? out : { ...out, error: `HTTP ${res.status}` }
}

const STATUS = { SENT: ['Sent', 'good'], QUEUED: ['Waiting', 'info'], SENDING: ['Sending', 'info'], FAILED: ['Failed', 'bad'], SKIPPED: ['Not sent', 'neutral'] }
const EVENT = { SUBMITTED: 'New form', RESUBMITTED: 'Form changed', APPROVED: 'Approved', REJECTED: 'Rejected', PAID: 'Paid', TEST: 'Test' }
const FOR = { APPROVER: 'Approver', REQUESTER: 'Requester', TEST: 'Test' }

function Switch({ on, label, hint, disabled, onChange }) {
  return (
    <div className="adm-switch">
      <div className="grow"><b>{label}</b><small className="muted">{hint}</small></div>
      <button type="button" role="switch" aria-checked={on} aria-label={label} className={`switch ${on ? 'on' : ''}`} disabled={disabled} onClick={() => onChange(!on)}><span /></button>
    </div>
  )
}

export default function Admin() {
  const nav = useNavigate()
  const toast = useToast()
  const [token, setToken] = useState(read)
  const signOut = useCallback(() => { keep(''); setToken('') }, [])

  return (
    <div className="menu-page">
      <header className="menu-top">
        <div className="brand">
          <div className="brand-mark"><ShieldCheck size={20} /></div>
          <div><div className="brand-name ink">Direct Payment</div><div className="brand-sub muted">Admin</div></div>
        </div>
        <div className="menu-user">
          <button className="btn ghost sm" onClick={() => nav('/menu')}><ArrowLeft size={15} />Back to the website</button>
          {token && <button className="btn ghost sm" onClick={() => { api('logout', token, {}).catch(() => {}); signOut() }}><LogOut size={15} />Sign out</button>}
        </div>
      </header>
      <main className="menu-main adm">
        {token ? <EmailSettings token={token} signOut={signOut} toast={toast} /> : <AdminLogin onToken={(t) => { keep(t); setToken(t) }} />}
      </main>
    </div>
  )
}

function AdminLogin({ onToken }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const go = async (e) => {
    e.preventDefault()
    setBusy(true); setError(null)
    const out = await api('login', '', { password }).catch((x) => ({ error: x.message }))
    setBusy(false)
    if (out.token) onToken(out.token); else setError(out.error || 'Not signed in')
  }
  return (
    <form className="card section adm-login" onSubmit={go}>
      <h2>Admin sign-in</h2>
      <label className="field"><span className="field-label">Admin password</span>
        <input className="input" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      {error && <div className="alert bad">{error}</div>}
      <button className="btn primary" disabled={!password || busy}>{busy ? <Spinner /> : <ShieldCheck size={16} />}Sign in</button>
    </form>
  )
}

function EmailSettings({ token, signOut, toast }) {
  const [d, setD] = useState(null)            // { settings, server, emails }
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [testTo, setTestTo] = useState('')    // the box; saved with "Save address"
  const [sendTo, setSendTo] = useState('')
  const [goLive, setGoLive] = useState(false)
  const [view, setView] = useState(null)

  const take = useCallback((out) => {
    if (out.signIn) { signOut(); return false }
    if (out.db === false) { setError('This website has no database (DB_HOST in .env is empty). Email notifications need it.'); return false }
    if (out.error) return false
    setD(out); setError(null)
    return true
  }, [signOut])
  const load = useCallback(async (first) => {
    const out = await api('email', token).catch((e) => ({ error: e.message }))
    if (take(out) && first) setTestTo(out.settings.test_to || '')
    if (out.error && !out.signIn) setError(out.error)
  }, [token, take])
  useEffect(() => {
    load(true)
    const t = setInterval(() => { if (!document.hidden) load() }, 10_000)
    return () => clearInterval(t)
  }, [load])

  if (error && !d) return <div className="card section"><div className="alert bad">{error}</div><button className="btn soft adm-gap" onClick={() => load(true)}><RefreshCw size={15} />Try again</button></div>
  if (!d) return <div className="card section"><Spinner /> Loading…</div>

  const s = d.settings, srv = d.server
  const save = async (patch, done) => {
    setBusy(true)
    const out = await api('email', token, { is_on: s.is_on, to_approver: s.to_approver, to_requester: s.to_requester, test_only: s.test_only, test_to: s.test_to, ...patch }).catch((e) => ({ error: e.message }))
    setBusy(false)
    if (take(out)) { toast(done); return true }
    if (out.error) toast(out.error, 'bad')
    return false
  }
  const sent = (out, to) => {
    if (out.signIn) { signOut(); return }
    if (out.error) { toast(out.error, 'bad'); return }
    const e = out.email
    toast(e.status === 'SENT' ? `Sent to ${e.sent_to || to}` : `${(STATUS[e.status] || [e.status])[0]}: ${e.note || ''}`, e.status === 'SENT' ? 'good' : 'bad')
    load()
  }
  const act = async (path, body, to) => { setBusy(true); const out = await api(path, token, body).catch((e) => ({ error: e.message })); setBusy(false); sent(out, to) }
  const typed = testTo.trim()

  return (
    <>
      <section className="card section">
        <div className="section-head">
          <span className="section-n"><Mail size={16} /></span>
          <div className="grow"><h2>Email notifications</h2>
            <p className="muted small">{s.is_on ? (s.test_only ? `On, test mode: every email goes to ${s.test_to}` : 'On: emails go to the real approvers and requesters') : 'Off: nobody gets an email'}</p></div>
          <span className={`pill ${s.is_on ? (s.test_only ? 'warn' : 'good') : 'neutral'}`}><i className="dot" />{s.is_on ? (s.test_only ? 'Test mode' : 'On') : 'Off'}</span>
        </div>
        <Switch on={s.is_on} label="Send emails" hint="The main switch" disabled={busy}
          onChange={(v) => save({ is_on: v, ...(s.test_only && typed && { test_to: typed }) }, v ? 'Email notifications are on' : 'Email notifications are off')} />
        <Switch on={s.to_approver} label="Approvers" hint="When a form waits for them: the first approver at Submit, the next one after each approval" disabled={busy}
          onChange={(v) => save({ to_approver: v }, `Emails to approvers: ${v ? 'on' : 'off'}`)} />
        <Switch on={s.to_requester} label="Requesters" hint="When their form is approved, rejected or paid" disabled={busy}
          onChange={(v) => save({ to_requester: v }, `Emails to requesters: ${v ? 'on' : 'off'}`)} />
      </section>

      <section className="card section">
        <h3 className="h3">Who gets the emails</h3>
        <Segmented value={s.test_only ? 'TEST' : 'REAL'} onChange={(v) => { if (busy) return; if (v === 'REAL' && s.test_only) setGoLive(true); if (v === 'TEST' && !s.test_only) save({ test_only: true, ...(typed && { test_to: typed }) }, 'Test mode is on') }}
          options={[{ value: 'TEST', label: 'Only a test address' }, { value: 'REAL', label: 'The real people' }]} />
        {s.test_only && (
          <form className="adm-row" onSubmit={(e) => { e.preventDefault(); save({ test_to: typed }, 'Test address saved') }}>
            <label className="field grow"><span className="field-label">Test address</span>
              <input className="input" type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="your own email" /></label>
            <button className="btn soft" disabled={busy || typed === (s.test_to || '') || (!typed && s.is_on)}>Save address</button>
          </form>
        )}
      </section>

      <section className="card section">
        <h3 className="h3">Mail server</h3>
        {srv.ready
          ? <p>{srv.via}{srv.host ? ` · ${srv.host}` : ''} · from {srv.from}</p>
          : <div className="alert warn">Not set up yet: {srv.missing.join(', ')} missing in demo/.env. Emails are listed below but not sent.</div>}
        <p className="muted small">“Open form” opens {srv.appUrl}</p>
        {!srv.appUrlSet && <div className="alert warn">APP_URL is empty in demo/.env, so “Open form” works only on this computer.</div>}
        <form className="adm-row" onSubmit={(e) => { e.preventDefault(); act('email/test', { to: sendTo.trim() }, sendTo.trim()) }}>
          <label className="field grow"><span className="field-label">Send a test email to</span>
            <input className="input" type="email" value={sendTo} onChange={(e) => setSendTo(e.target.value)} placeholder="your own email" /></label>
          <button className="btn soft" disabled={busy || !sendTo.trim() || !srv.ready}>{busy ? <Spinner /> : <Send size={15} />}Send test</button>
        </form>
      </section>

      <section className="card section">
        <div className="section-head"><div className="grow"><h3 className="h3">Latest emails</h3></div>
          <button className="btn ghost sm" onClick={() => load()}><RefreshCw size={14} />Refresh</button></div>
        {error && <div className="alert bad">{error}</div>}
        {!d.emails.length ? <Empty icon={Mail} title="No emails yet" /> : (
          <div className="adm-list">
            {d.emails.map((m) => {
              const [label, tone] = STATUS[m.status] || [m.status, 'neutral']
              return (
                <div key={m.id} className="adm-mail">
                  <span className={`pill ${tone}`}>{label}</span>
                  <div className="grow">
                    <b>{m.form_id || 'Test email'} · {FOR[m.audience]}{m.audience !== 'TEST' && ` · ${m.audience === 'APPROVER' && m.event === 'APPROVED' ? 'Next step' : EVENT[m.event] || m.event}`}</b>
                    <small className="muted">{fmtDateTime(m.created_at)} · for {[m.to_name, m.to_email].filter(Boolean).join(' · ') || 'nobody'}{m.sent_to && m.sent_to !== m.to_email ? ` · went to ${m.sent_to}` : ''}</small>
                    {m.note && <small className={m.status === 'FAILED' ? 'field-error' : 'muted'}>{m.note}</small>}
                  </div>
                  <button className="btn ghost sm" onClick={async () => { const out = await api(`email/${m.id}`, token).catch((e) => ({ error: e.message })); if (out.signIn) signOut(); else if (out.error) toast(out.error, 'bad'); else setView(out) }}><Eye size={14} />View</button>
                  {(m.status === 'FAILED' || m.status === 'SKIPPED') && <button className="btn ghost sm" disabled={busy} onClick={() => act(`email/${m.id}/send`, {}, m.to_email)}><Send size={14} />Send again</button>}
                </div>
              )
            })}
          </div>
        )}
      </section>

      <Modal open={goLive} onClose={() => setGoLive(false)} title="Send to the real people?"
        footer={<><button className="btn ghost" onClick={() => setGoLive(false)}>Keep test mode</button>
          <button className="btn primary" disabled={busy} onClick={async () => { if (await save({ test_only: false }, 'Emails now go to the real people')) setGoLive(false) }}>Send to real people</button></>}>
        <p>From now on, every submitted or approved form sends an email to the real approver and requester. Test forms do too.</p>
      </Modal>
      <Modal open={!!view} onClose={() => setView(null)} title={view?.subject || ''}>
        {view && <iframe className="adm-view" title="Email" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={view.html.replace('<body', '<head><base target="_blank"></head><body')} />}
      </Modal>
    </>
  )
}
