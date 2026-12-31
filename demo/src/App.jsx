import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import DemoLogin from './pages/DemoLogin'
import MainMenu from './pages/MainMenu'
import NewRequest from './pages/NewRequest'
import MyRequests from './pages/MyRequests'
import Approvals from './pages/Approvals'
import RequestDetail from './pages/RequestDetail'
import HowItWorks from './pages/HowItWorks'
import SampleRoutes from './pages/SampleRoutes'
import Admin, { AdminLogin } from './pages/Admin'
import { adminApi, adminToken, keepAdminToken } from './lib/adminApi'
import { dbPayload, dbSubmit, dbDeleteDraft, dbCancel, stepsFromDb } from './lib/dbSave'
import { dbLists, dbRequests, dbSaveOn, fromDb } from './lib/dbLoad'
import { forgetPayeeNames } from './lib/payeeBanks'
import { USERS, routeFor, loadRequests, nextFormId, resetRequests, saveRequests, loadDrafts, saveDrafts, amountInWords, linesForSave, billToOf, applyDbLists, freshForm } from './data'

const Ctx = createContext(null)
export const useDemo = () => useContext(Ctx)

export default function App() {
  const [user, setUser] = useState(() => {
    try { return USERS.find((u) => u.id === sessionStorage.getItem('dp-demo-user') && (!u.isAdmin || adminToken())) || null } catch { return null }
  })
  const [askAdmin, setAskAdmin] = useState(false)         // the admin was picked and the server wants a password
  const [requests, setRequests] = useState(loadRequests)
  // the ref always holds the latest list, so several submits in a row (drafts) each get their own form number
  const reqRef = useRef(requests)
  /* 31-Dec-26: with a database, the requests come from it (every person sees the same ones, an e-mail link opens on any PC);
     the browser's own list (samples) is used only without one. mode: null = asking the server, 'db', 'local' */
  const modeRef = useRef(null)
  const [mode, setMode] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const setAll = (next) => { reqRef.current = next; setRequests(next) }
  const changes = useRef(0)                       // a list asked for before a change here is old: ask again
  const version = useRef(null)
  const update = (fn) => { changes.current++; const next = fn(reqRef.current); if (modeRef.current !== 'db') saveRequests(next); setAll(next) }
  /* The form's lists and rules follow the admin pages: asked at the start, with every refresh, and on leaving the admin pages.
     The server answers "same" while nothing changed there. */
  const listsVersion = useRef(null)
  const [listsError, setListsError] = useState(null)
  const [, drawLists] = useState(null)
  const refreshLists = async () => {
    const out = await dbLists(listsVersion.current).catch(() => null)
    if (!out) return
    if (out.version && !out.same) {
      applyDbLists(out)
      if (listsVersion.current) forgetPayeeNames()
      listsVersion.current = out.version
      drawLists(out.version)                              // draw the page again with the new lists
    }
    setListsError(out.error || null)
  }
  const refresh = async () => {
    const before = changes.current
    const out = await dbRequests(version.current).catch(() => (modeRef.current === 'db' ? { error: 'The server does not answer' } : { db: false }))
    if (out.db === false || (out.error && out.db === undefined && modeRef.current !== 'db')) { modeRef.current = 'local'; setMode('local'); return }
    if (modeRef.current !== 'db') { modeRef.current = 'db'; setAll([]) }
    if (!out.error && !out.same && before !== changes.current) return refresh()
    if (!out.error && !out.same) { version.current = out.version; setAll(out.requests.map(fromDb)) }
    setLoadError(out.error || null)
    setMode('db')
  }
  useEffect(() => {
    refreshLists().finally(refresh)
    const ask = () => { if (!document.hidden && modeRef.current !== 'local') refreshLists().finally(refresh) }
    const t = setInterval(ask, 30_000)
    window.addEventListener('focus', ask)
    return () => { clearInterval(t); window.removeEventListener('focus', ask) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const onAdmin = !!user?.isAdmin
  const wasAdmin = useRef(onAdmin)
  useEffect(() => { if (wasAdmin.current && !onAdmin && modeRef.current !== 'local') refreshLists(); wasAdmin.current = onAdmin }, [onAdmin]) // eslint-disable-line react-hooks/exhaustive-deps
  // approve / reject, GL, Cashier's bank, AI check: saved in the database; the answer is the request as it is now
  const saveOn = async (formId, what, body) => {
    const r0 = reqRef.current.find((r) => r.formId === formId)
    const out = await dbSaveOn(what, r0, user, body)
    if (out.request) update((list) => list.map((r) => (r.formId === formId ? fromDb(out.request) : r)))
    else refresh()                                // e.g. somebody else decided first: show it
    return out.request ? {} : { error: out.error || 'Not saved' }
  }

  const [drafts, setDrafts] = useState(loadDrafts)
  const draftRef = useRef(drafts)
  const updateDrafts = (fn) => { const next = fn(draftRef.current); draftRef.current = next; saveDrafts(next); setDrafts(next) }
  // draft = { draftId, form (fields + file names), aiCheck?, savedAt, requesterId }; files are on the server under draftId
  // dbId = its dp.requests row (DRAFT), kept when the draft is saved again
  const saveDraft = (d) => updateDrafts((list) => [{ dbId: list.find((x) => x.draftId === d.draftId)?.dbId, ...d, requesterId: user.id, savedAt: new Date().toISOString() },
    ...list.filter((x) => x.draftId !== d.draftId)])
  const deleteDraft = (draftId, { keepFiles } = {}) => {
    const d = draftRef.current.find((x) => x.draftId === draftId)
    updateDrafts((list) => list.filter((x) => x.draftId !== draftId))
    if (!keepFiles) fetch(`/api/files/${encodeURIComponent(draftId)}`, { method: 'DELETE' }).catch(() => {})
    dbDeleteDraft(d?.dbId)                    // only a DRAFT row is deleted; a submitted one stays
  }
  // submit one saved draft: new form number, files move to it, draft removed
  const submitDraft = async (saved) => {
    const d = { ...saved, form: freshForm(saved.form) }
    const db = await dbSubmit(dbPayload(d.form, d.aiCheck, user, { dbId: d.dbId, folder: d.draftId }))
    if (db.error) throw new Error(db.error)
    const created = submit({ ...d.form, amount: Number(d.form.amount), amountText: amountInWords(d.form.amount, d.form.currency), lines: linesForSave(d.form),
      billTo: billToOf(d.form.kind === 'SUPPLIER' ? d.form.paymentFor : d.form.expenseFor),   // follows the BU (07-Dec-26)
      ...(d.aiCheck && { aiCheck: d.aiCheck }) }, db.db ? db : null)
    let filesOk = false
    try {
      const res = await fetch(`/api/files/${encodeURIComponent(d.draftId)}/move/${encodeURIComponent(created.formId)}`, { method: 'POST' })
      filesOk = res.ok
    } catch { /* files stay with the draft id */ }
    if (filesOk) patchRequest(created.formId, { filesSaved: true })
    deleteDraft(d.draftId, { keepFiles: !filesOk })
    return { created, filesOk }
  }

  const enter = (u, token = '') => { keepAdminToken(token); setAskAdmin(false); setUser(u); try { sessionStorage.setItem('dp-demo-user', u.id) } catch { /* ignore */ } }
  // the admin gets a session from the server (server/admin.mjs); the other demo users need none. -> { error } when it is refused
  const signIn = async (u) => {
    if (!u.isAdmin) { enter(u); return {} }
    const out = await adminApi('login', '', { name: u.name }).catch(() => ({ error: 'The server does not answer. Try again.' }))
    if (out.needPassword) { setAskAdmin(true); return {} }
    if (!out.token) return { error: out.error || 'Not signed in' }
    enter(u, out.token)
    return {}
  }
  const signOut = () => { keepAdminToken(''); setUser(null); try { sessionStorage.removeItem('dp-demo-user') } catch { /* ignore */ } }

  // Submit a new request: number it, build its route, first step waits.
  // db = { formId, steps, dbId } when the database took it (dp.submit_request): its number and steps are used
  const submit = (form, db = null) => {
    const now = new Date().toISOString()
    let created
    update((list) => {
      const formId = db?.formId || nextFormId(form.kind, form.branch, list)
      const route = routeFor(form)
      const steps = db ? stepsFromDb(db.steps)
        : route.steps.map((s, i) => ({ ...s, status: i === 0 ? 'PENDING' : 'WAITING', assignedAt: i === 0 ? now : null }))
      created = { ...form, formId, status: 'IN_APPROVAL', submittedAt: now, steps, tier: route.tier || null,
        routeSource: db ? 'db' : route.source, ...(db && { dbId: db.dbId }),
        requesterId: user.id, requesterName: form.requesterName, requesterEmail: user.email,
        history: [{ action: 'Submitted', by: form.requesterName, at: now }] }
      return [created, ...list]
    })
    return created
  }

  // Approve / reject the pending step. Cashier approving = PAID. -> { error } when the database refuses
  // banks = the Cashier's bank changes, saved together with the approval (31-Dec-26)
  const decide = async (formId, approve, comment, banks = []) => {
    const r0 = reqRef.current.find((r) => r.formId === formId)
    if (r0?.dbId) return saveOn(formId, 'decide', { stepNo: r0.steps.find((s) => s.status === 'PENDING')?.stepNo, approve, comment, banks })
    decideLocal(formId, approve, comment)
    return {}
  }
  const decideLocal = (formId, approve, comment) => update((list) => list.map((r) => {
    if (r.formId !== formId) return r
    const now = new Date().toISOString()
    const i = r.steps.findIndex((s) => s.status === 'PENDING')
    if (i < 0) return r
    const steps = r.steps.map((s, k) => {
      if (k === i) return { ...s, status: approve ? 'APPROVED' : 'REJECTED', actedAt: now, comment: comment || null }
      if (approve && k === i + 1) return { ...s, status: 'PENDING', assignedAt: now }
      return s
    })
    const last = i === r.steps.length - 1
    const status = !approve ? 'REJECTED' : last ? 'PAID' : 'IN_APPROVAL'
    const step = r.steps[i]
    const action = !approve ? 'Rejected' : last ? 'Paid' : 'Approved'
    return { ...r, steps, status, history: [...r.history, { action, by: `${step.approverName} (${step.role})`, at: now, comment }] }
  }))

  /* Cancel (user 07-Dec-26): the requester cancels their own request while it is in approval and NOBODY has
     acted on it yet (user 08-Dec-26: no step approved). Kept (not deleted) with who / when / why; the waiting steps
     become CANCELLED; it no longer counts in "% paid" of its invoices. */
  const canCancel = (r) => !!r && r.status === 'IN_APPROVAL' && r.requesterId === user?.id
    && !r.steps.some((s) => s.status === 'APPROVED' || s.actedAt)
  // -> { error } when the database refuses (then nothing changes here either)
  const cancelRequest = async (formId, reason) => {
    const r0 = reqRef.current.find((r) => r.formId === formId)
    if (r0?.dbId) {
      const db = await dbCancel(r0.dbId, user.email, reason).catch((e) => ({ error: e.message }))
      if (db.error) return { error: db.error }
    }
    cancelLocal(formId, reason)
    return {}
  }
  /* Edit (user 15-Dec-26): same rule as Cancel. The request keeps its form number; the route is worked out again and
     starts at step 1. db = { steps } when the database took the change. */
  const editRequest = (formId, form, db, changes) => {
    let edited
    update((list) => list.map((r) => {
      if (r.formId !== formId || !canCancel(r)) return r
      const now = new Date().toISOString()
      const route = routeFor(form)
      const steps = db ? stepsFromDb(db.steps)
        : route.steps.map((s, i) => ({ ...s, status: i === 0 ? 'PENDING' : 'WAITING', assignedAt: i === 0 ? now : null }))
      edited = { ...r, ...form, formId, status: 'IN_APPROVAL', steps, tier: route.tier || null, routeSource: db ? 'db' : route.source,
        editedAt: now, history: [...r.history, { action: 'Edited', by: `${r.requesterName} (requester)`, at: now, comment: changes || null },
          { action: 'Submitted again', by: r.requesterName, at: now }] }
      return edited
    }))
    return edited
  }
  const cancelLocal = (formId, reason) => update((list) => list.map((r) => {
    if (r.formId !== formId || !canCancel(r) || !String(reason || '').trim()) return r
    const now = new Date().toISOString()
    return { ...r, status: 'CANCELLED', cancelledAt: now, cancelledBy: r.requesterName, cancelReason: reason.trim(),
      steps: r.steps.map((s) => (s.status === 'PENDING' || s.status === 'WAITING' ? { ...s, status: 'CANCELLED' } : s)),
      history: [...r.history, { action: 'Cancelled', by: `${r.requesterName} (requester)`, at: now, comment: reason.trim() }] }
  }))

  // small changes to one request (AI check result, files saved, ...)
  const patchRequest = (formId, patch) => update((list) => list.map((r) => (r.formId === formId ? { ...r, ...patch } : r)))

  const reset = () => { const list = resetRequests(); if (modeRef.current !== 'db') setAll(list); draftRef.current = []; setDrafts([]) }

  if (onAdmin) return <Admin onSignOut={signOut} />           // only the admin; for everybody else #/admin is the main menu
  if (askAdmin) return <AdminLogin onToken={(t) => enter(USERS.find((u) => u.isAdmin), t)} onBack={() => setAskAdmin(false)} />
  if (!user) return <DemoLogin onPick={signIn} />
  if (!mode) return <div className="page muted">Loading…</div>

  const home = user.isApprover ? '/inbox' : '/new'
  return (
    <Ctx.Provider value={{ user, requests, submit, decide, saveOn, dbOn: mode === 'db', loadError, listsError, patchRequest, reset, signOut, canCancel, cancelRequest, editRequest,
      drafts: drafts.filter((d) => d.requesterId === user.id), saveDraft, deleteDraft, submitDraft }}>
      <Routes>
        <Route path="/menu" element={<MainMenu />} />
        <Route element={<Layout />}>
          <Route path="/new" element={user.isRequester ? <NewRequest /> : <Navigate to={home} replace />} />
          <Route path="/mine" element={user.isRequester ? <MyRequests /> : <Navigate to={home} replace />} />
          <Route path="/drafts" element={<Navigate to={user.isRequester ? '/new' : home} replace />} />
          <Route path="/inbox" element={user.isApprover ? <Approvals /> : <Navigate to={home} replace />} />
          <Route path="/all" element={<MyRequests all />} />
          <Route path="/how" element={<HowItWorks />} />
          <Route path="/routes" element={<SampleRoutes />} />
          <Route path="/requests/:formId" element={<RequestDetail />} />
          <Route path="*" element={<Navigate to="/menu" replace />} />
        </Route>
      </Routes>
    </Ctx.Provider>
  )
}
