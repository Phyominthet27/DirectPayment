import { Link, useLocation } from 'react-router-dom'
import { LayoutGrid, ArrowRight, ShieldCheck } from 'lucide-react'
import { USERS, branchName, actsOn } from '../data'

/* Demo only: pick who you are. The real site signs in through the company Access Portal like PAF. */
export default function DemoLogin({ onPick }) {
  /* "Open form" in an e-mail (31-Dec-26): #/requests/DPF-HO-50001?for=Finance. The address stays, so the form opens right after
     the pick; the users who can act on it come first. With a real login this step goes away. */
  const loc = useLocation()
  const formId = loc.pathname.startsWith('/requests/') ? decodeURIComponent(loc.pathname.split('/')[2] || '') : ''
  const role = formId ? new URLSearchParams(loc.search).get('for') : null
  const fits = (u) => !!role && (role === 'requester' ? !!u.isRequester : actsOn(u, { role }))
  const users = [...USERS.filter(fits), ...USERS.filter((u) => !fits(u))]
  return (
    <div className="login">
      <section className="login-hero">
        <div className="brand big">
          <div className="brand-mark"><LayoutGrid size={22} /></div>
          <div><div className="brand-name">Online Approval</div><div className="brand-sub">Pahtama Group</div></div>
        </div>
        <div className="hero-copy">
          <h2>Direct Payment Request</h2>
        </div>
        <div className="hero-foot">Demo</div>
      </section>

      <section className="login-panel">
        <div className="login-card">
          <h3>{formId ? `Open ${formId}` : 'Pick a demo user'}</h3>
          <p className="muted">{formId ? (role && role !== 'requester' ? `This form was sent to: ${role}. Pick a user to open it.` : 'Pick a user to open it.') : 'Sample users'}</p>
          <div className="demo-users">
            {users.map((u) => (
              <button key={u.id} className={`demo-user ${fits(u) ? 'fits' : ''}`} onClick={() => onPick(u)}>
                <span className="avatar">{u.name.split(' ').map((p) => p[0]).join('').slice(0, 2)}</span>
                <span className="grow">
                  <b>{u.name}</b>
                  <small className="muted">{u.position} · {branchName(u.branch)}</small>
                </span>
                <span className={`pill ${u.isApprover ? 'info' : 'neutral'}`}>{u.isApprover ? 'Approver' : 'Requester'}</span>
                <ArrowRight size={16} />
              </button>
            ))}
          </div>
          {!formId && <Link to="/admin" className="btn ghost sm adm-gap"><ShieldCheck size={15} />Admin sign-in</Link>}
        </div>
      </section>
    </div>
  )
}
