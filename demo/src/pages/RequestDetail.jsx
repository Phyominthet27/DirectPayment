import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Ban, Check, Copy, X, Paperclip, Printer, MessageSquare, Sparkles, ExternalLink, Pencil } from 'lucide-react'
import { useDemo } from '../App'
import { ChainTimeline, Modal, SearchSelect, Spinner, StatusPill, useToast } from '../components/ui'
import AiCheckResult, { HumanCheckPill } from '../components/AiCheck'
import { bankChoices, noAccountText, usePayeeAccounts } from '../lib/payeeBanks'
import AiProgress from '../components/AiProgress'
import useStickySide from '../components/useStickySide'
import { aiBody } from '../lib/dbLoad'
import { KINDS, branchName, currencyName, daysSince, fmtDateTime, money, invoicePaymentsIn, canStep, glNameOf, leftToPay, usesLines, linesForAi, actsOn, stepRole, hasPart, formInvoiceAmount, invoiceAmountOf, needsBankInfo } from '../data'

const acctLabel = (bank, acct) => (String(acct || '').startsWith(bank || '\u0000') ? acct : [bank, acct].filter(Boolean).join(' · '))

/* Cashier's bank choice (user 18-Dec-26): our account at the requester's bank may be short, so the Cashier may pay to
   another bank account of the payee. The requester's choice stays as it was; this box shows the Cashier's.
   31-Dec-26 (user): nothing is saved here. draft = { bank, account, reason } waits on this screen and is saved together with
   the approval; the reason is optional. */
function CashierBank({ x, supplier, branch, canEdit, saveWord, draft, onDraft }) {
  const data = usePayeeAccounts(canEdit ? supplier : '', branch)  // the supplier's own accounts, of the line's branch (30-Dec-26)
  const [edit, setEdit] = useState(false)
  const [bank, setBank] = useState('')
  const [acct, setAcct] = useState('')
  const [reason, setReason] = useState('')
  const now = { bank: x.cashierBank || x.bank || '', account: x.cashierBankAccount || x.bankAccount || '' }      // as saved
  const open = () => { const d = draft || now; setBank(d.bank); setAcct(d.account); setReason(draft?.reason || ''); setEdit(true) }
  if (edit) {
    const { banks } = bankChoices(data)
    const same = acct === now.account && bank === now.bank
    const only = data.status === 'db' && banks.length === 1 && bankChoices(data, banks[0]).accts.length === 1 && banks[0] === now.bank && bankChoices(data, banks[0]).accts[0].value === now.account
    return (
      <span className="bank-edit">
        <SearchSelect value={bank} options={banks} onChange={(b) => { setBank(b); const a = bankChoices(data, b).accts; setAcct(a.length === 1 ? a[0].value : '') }} />
        <SearchSelect value={acct} options={bankChoices(data, bank).accts} disabled={!bank} onChange={setAcct} />
        {data.status === 'error' && <span className="field-error">{data.error}</span>}
        {data.status === 'db' && !banks.length && <span className="field-error">{noAccountText(data.all, branch)}</span>}
        {only && <span className="muted small">This is the only account saved for {supplier}. An admin can add another one under Supplier banks.</span>}
        <textarea className="input" rows={2} maxLength={500} aria-label="Reason for the bank change" placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
        <span className="bank-btns">
          <button type="button" className="btn soft sm" disabled={same || !bankChoices(data, bank).accts.some((a) => a.value === acct)} onClick={() => { onDraft({ bank, account: acct, reason: reason.trim() }); setEdit(false) }}><Check size={14} />Use this account</button>
          <button type="button" className="btn ghost sm" onClick={() => setEdit(false)}><X size={14} />Cancel</button>
        </span>
      </span>
    )
  }
  if (draft) {
    return (
      <span className="bank-choice">
        <b>{acctLabel(draft.bank, draft.account)}</b><span className="pill warn">Not saved yet</span>
        {draft.reason && <small>Reason: {draft.reason}</small>}
        <small className="muted">Saved when you click {saveWord}</small>
        <button type="button" className="btn ghost sm" onClick={open}><Pencil size={13} />Change</button>
        <button type="button" className="btn ghost sm" onClick={() => onDraft(null)}><X size={13} />Undo</button>
      </span>
    )
  }
  return (
    <span className="bank-choice">
      {x.cashierBank
        ? <><b>{acctLabel(x.cashierBank, x.cashierBankAccount)}</b>{x.bankChangeReason && <small>Reason: {x.bankChangeReason}</small>}
            <small className="muted">{x.bankChangedBy} · {fmtDateTime(x.bankChangedAt)}</small></>
        : <span className="muted">Same as requester</span>}
      {canEdit && <button type="button" className="btn ghost sm" onClick={open}><Pencil size={13} />Change</button>}
    </span>
  )
}

/* GL account for the step allowed to change it (08-Dec-26): shows the requester's GL; only "Edit" opens the box */
function GlCell({ line, onSave }) {
  const [edit, setEdit] = useState(false)
  const [v, setV] = useState(line.glCode || '')
  const changed = v.trim() !== '' && v.trim() !== (line.glCode || '')
  const save = () => { onSave(v); setEdit(false) }
  const close = () => { setV(line.glCode || ''); setEdit(false) }
  if (!edit) {
    return (
      <span className="gl-cell">
        <span className="mono">{line.glCode || '—'}</span>
        <button type="button" className="btn ghost sm" onClick={() => setEdit(true)}><Pencil size={13} />Edit</button>
      </span>
    )
  }
  return (
    <span className="gl-cell">
      <input className="input mono" value={v} inputMode="numeric" aria-label="GL account" autoFocus
        onChange={(e) => setV(e.target.value.replace(/[^0-9A-Za-z-]/g, ''))}
        onKeyDown={(e) => { if (e.key === 'Enter' && changed) save(); if (e.key === 'Escape') close() }} />
      <button type="button" className="btn soft sm" disabled={!changed} onClick={save}><Check size={14} />Save</button>
      <button type="button" className="btn ghost sm" onClick={close}><X size={14} />Cancel</button>
    </span>
  )
}

function KV({ k, v, mono }) {
  return <div className="kv"><span>{k}</span><b className={mono ? 'mono' : ''}>{v || '—'}</b></div>
}

// printId: shown inside "Print selected" (components/PrintSelected.jsx) instead of the request in the address
export default function RequestDetail({ printId }) {
  const params = useParams()
  const formId = printId || params.formId
  const { user, requests, decide, saveOn, patchRequest, canCancel, cancelRequest } = useDemo()
  const [cancelOpen, setCancelOpen] = useState(false)
  const [cancelWhy, setCancelWhy] = useState('')
  const toast = useToast()
  const nav = useNavigate()
  const sideRef = useStickySide()
  const [decision, setDecision] = useState(null)
  const [comment, setComment] = useState('')
  const [saving, setSaving] = useState(false)
  const [bankDrafts, setBankDrafts] = useState({})           // the Cashier's bank changes, not saved yet: form + line -> { bank, account, reason }
  const [ai, setAi] = useState({ busy: false, error: null })
  const r = requests.find((x) => x.formId === formId)

  // Approver: read the saved attachments with AI and compare the invoice total(s) with the Amount
  const runAiCheck = async () => {
    setAi({ busy: true, error: null, startedAt: Date.now() })
    try {
      const res = await fetch('/api/check-invoice', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ formId: r.formId, form: { amount: r.amount, currency: r.currency, ...(usesLines(r.kind) && { lines: linesForAi(r) }) } }) })
      const body = await res.json().catch(() => ({ error: `AI check failed (${res.status})` }))
      if (!res.ok) throw new Error(body.error || `AI check failed (${res.status})`)
      const aiCheck = { ...body, checkedBy: user.name, ...(r.aiCheck?.pay && { pay: r.aiCheck.pay }) }   // keep the requester's Full / Part %
      if (r.dbId) { const out = await saveOn(r.formId, 'ai-check', aiBody(aiCheck, r)); if (out.error) throw new Error(`The AI check was not saved: ${out.error}`) }
      else patchRequest(r.formId, { aiCheck })
      setAi({ busy: false, error: null })
    } catch (e) {
      setAi({ busy: false, error: e.message })
    }
  }
  // button at the top: run the check and jump down to the result
  const checkFromTop = () => {
    document.getElementById('ai-check')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    runAiCheck()
  }
  if (!r) return <div className="page"><div className="alert bad">Request {formId} not found.</div></div>

  const k = KINDS[r.kind]
  /* "Pay the rest" (07-Dec-26): an invoice of this request not paid in full yet (all requests counted, rejected not)
     -> a new request with the same details and the same invoice file */
  const allPaid = invoicePaymentsIn(requests)
  const unpaid = user.isApprover ? [] : leftToPay(r, allPaid)
  const pending = r.steps.find((s) => s.status === 'PENDING')
  const canDecide = r.status === 'IN_APPROVAL' && actsOn(user, pending) && pending
  const isCashier = stepRole(pending?.role) === 'Cashier'
  const lines = r.lines?.length ? r.lines : null   // sub-expense lines (Supporting + Marketing, 02-Dec-26)
  const isMktR = !!lines                           // every line has Principal + Brand + Branch (Supporting too, 02-Dec-26)
  // GL account: only the steps allowed in STEP_PERMISSIONS may change it (05-Dec-26: Finance only)
  const canEditGl = !!(lines && canDecide && canStep(pending.role, 'edit_gl'))
  const canEditGlSup = !!(r.kind === 'SUPPLIER' && canDecide && canStep(pending.role, 'edit_gl'))
  // saved in the database (31-Dec-26); a request that is only in this browser: patch it here
  const saveDb = async (what, body, done) => { const out = await saveOn(r.formId, what, body); toast(out.error ? `Not saved: ${out.error}` : done, out.error ? 'bad' : 'good') }
  const saveSupplierGl = (code) => {
    const glCode = code.trim()
    if (!glCode || glCode === r.glCode) return
    if (r.dbId) { saveDb('gl', { glCode }, `GL changed to ${glCode}`); return }
    const original = r.glDefault || r.glCode
    const at = new Date().toISOString(), by = `${pending.approverName} (${pending.role})`
    patchRequest(r.formId, {
      glCode, glName: glNameOf(glCode), glDefault: original, glEdited: glCode !== original, glEditedBy: by, glEditedAt: at,
      history: [...r.history, { action: 'GL changed', by, at, comment: `${r.supplier}: ${r.glCode || '—'} → ${glCode}` }],
    })
    toast(`GL changed to ${glCode}`)
  }
  const saveGl = (i, code) => {
    const l = lines[i]
    const glCode = code.trim()
    if (!glCode || glCode === l.glCode) return
    if (r.dbId) { saveDb('gl', { lineNo: l.lineNo, glCode }, `Line ${i + 1}: GL changed to ${glCode}`); return }
    const original = l.glDefault || l.glCode
    const at = new Date().toISOString(), by = `${pending.approverName} (${pending.role})`
    patchRequest(r.formId, {
      lines: lines.map((x, k) => (k === i ? { ...x, glCode, glName: glNameOf(glCode), glDefault: original, glEdited: glCode !== original, glEditedBy: by, glEditedAt: at } : x)),
      history: [...r.history, { action: 'GL changed', by, at, comment: `Line ${i + 1} ${l.subExpense || ''}: ${l.glCode || '—'} → ${glCode}` }],
    })
    toast(`Line ${i + 1}: GL changed to ${glCode}`)
  }

  // Cashier's bank choice (18-Dec-26): only the step allowed 'edit_bank' (Cashier); i = line index, null = Supplier form
  const canEditBank = !!(canDecide && canStep(pending.role, 'edit_bank'))
  const hasBank = (x) => !!x.bank && needsBankInfo(r.kind, r.branch, x.paymentType)
  const bankBox = (x) => hasBank(x) && (!!x.cashierBank || canEditBank)
  const saveWord = isCashier ? 'Mark as paid' : 'Approve'
  const draftKey = (i) => `${r.formId}#${i ?? ''}`
  const bankProps = (x, i) => ({ x, canEdit: canEditBank, saveWord, draft: canEditBank ? bankDrafts[draftKey(i)] : null,
    onDraft: (d) => setBankDrafts(({ [draftKey(i)]: _old, ...rest }) => (d ? { ...rest, [draftKey(i)]: d } : rest)) })
  const bankChanges = !canEditBank ? [] : (lines ? lines.map((x, i) => ({ x, i })) : [{ x: r, i: null }])
    .map((b) => ({ ...b, draft: bankDrafts[draftKey(b.i)] })).filter((b) => b.draft && hasBank(b.x))
  // a request that is only in this browser: the changes go into it just before the approval
  const saveBanksHere = () => {
    const at = new Date().toISOString(), by = `${pending.approverName} (${pending.role})`
    const patchOf = ({ x, draft: d }) => (d.bank === x.bank && d.account === x.bankAccount          // the requester's own bank again = no Cashier choice
      ? { cashierBank: null, cashierBankAccount: null, bankChangedBy: null, bankChangedAt: null, bankChangeReason: null }
      : { cashierBank: d.bank, cashierBankAccount: d.account, bankChangedBy: by, bankChangedAt: at, bankChangeReason: d.reason || null })
    patchRequest(r.formId, {
      ...(lines ? { lines: lines.map((y, k) => { const b = bankChanges.find((z) => z.i === k); return b ? { ...y, ...patchOf(b) } : y }) } : patchOf(bankChanges[0])),
      history: [...r.history, ...bankChanges.map(({ x, i, draft: d }) => ({ action: 'Bank changed', by, at,
        comment: `${i == null ? '' : `Line ${i + 1}: `}${x.cashierBankAccount || x.bankAccount || '—'} → ${d.account}${d.reason ? ` · Reason: ${d.reason}` : ''}` }))],
    })
  }

  const confirm = async () => {
    setSaving(true)
    const approve = decision === 'APPROVE', changes = approve ? bankChanges : []
    if (changes.length && !r.dbId) saveBanksHere()
    const out = await decide(r.formId, approve, comment.trim(), changes.map(({ x, i, draft }) => ({ lineNo: i == null ? null : x.lineNo, ...draft })))
    setSaving(false)
    if (out.error) { toast(`Not saved: ${out.error}`, 'bad'); setDecision(null); return }
    toast(decision === 'APPROVE' ? (isCashier ? `${r.formId} marked as paid` : `${r.formId} approved`) : `${r.formId} rejected`, decision === 'APPROVE' ? 'good' : 'bad')
    setDecision(null); setComment(''); setBankDrafts({})
  }

  return (
    <div className="detail">
      <div className="detail-main">
        <div className={`detail-hero tone-${k.tone}`}>
          <div className="dh-tools">
            <button className="btn ghost sm" onClick={() => (window.history.state?.idx > 0 ? nav(-1) : nav(user.isApprover ? '/inbox' : '/mine'))}><ArrowLeft size={15} />Back</button>
            <button className="btn ghost sm" onClick={() => window.print()}><Printer size={15} />Print</button>
            {user.isRequester && r.requesterId === user.id && (
              <button className="btn ghost sm" onClick={() => nav(`/new?copy=${encodeURIComponent(r.formId)}`)}><Copy size={15} />Copy to new request</button>)}
            {canCancel(r) && <button className="btn ghost sm" onClick={() => nav(`/new?edit=${encodeURIComponent(r.formId)}`)}><Pencil size={15} />Edit request</button>}
            {canCancel(r) && <button className="btn danger-soft sm" onClick={() => setCancelOpen(true)}><Ban size={15} />Cancel request</button>}
          </div>
          <div className="dh-row">
            <div>
              <div className="dh-ids"><span className="mono">{r.formId}</span><StatusPill status={r.status} /><span className={`chan-badge tone-${k.tone}`}>{k.label}</span>{user.isApprover && r.aiCheck?.needsHumanValidation && <HumanCheckPill />}</div>
              <h2>{r.kind === 'SUPPLIER' ? r.supplier : r.kind === 'MARKETING' ? `${r.principal} · ${r.brand}` : [r.expenseType, r.subExpense].filter(Boolean).join(' · ') || 'Supporting'}</h2>
              <div className="muted">{branchName(r.branch)} · {r.requesterName} · {r.department} · submitted {daysSince(r.submittedAt)} days ago
                {r.copiedFrom && <> · copied from <a href={`#/requests/${encodeURIComponent(r.copiedFrom)}`}>{r.copiedFrom}</a></>}</div>
            </div>
            <div className="dh-cost"><small>Amount</small><b className="mono">{money(r.amount, r.currency)}</b>
              <small>{r.amountText}</small></div>
          </div>
          {r.status === 'CANCELLED' && (
            <div className="alert small cancel-note">Cancelled by {r.cancelledBy} · {fmtDateTime(r.cancelledAt)} · “{r.cancelReason}”</div>
          )}
          {unpaid.length > 0 && (
            <div className="rest-bar">
              {unpaid.map((x) => (
                <div key={`${x.i.file_name}#${x.i.page || 0}`} className="rest-row">
                  <span>Invoice <b className="mono">{x.i.invoice_no}</b>{x.total != null && <> · {money(x.total, r.currency)}</>} · paid {x.paid}% · left <b>{x.left}%</b></span>
                  <button className="btn primary sm" onClick={() => nav(`/new?later=${encodeURIComponent(r.formId)}&inv=${encodeURIComponent(`${x.i.file_name}#${x.i.page || 0}`)}`)}>
                    Pay the rest ({x.left}%)</button>
                </div>
              ))}
            </div>
          )}
          {canDecide && (
            <div className="decide-bar">
              <span><b>Waiting for you</b> · {pending.role}
                {canEditBank && (lines || [r]).some(hasBank) && <small className="muted bank-hint">{bankChanges.length
                  ? `${bankChanges.length} bank change${bankChanges.length > 1 ? 's' : ''}, saved when you click ${saveWord}`
                  : 'To pay to another bank account, click Change next to it below'}</small>}</span>
              <div className="grow" />
              {r.filesSaved && <button className="btn soft" disabled={ai.busy} onClick={checkFromTop}>
                {ai.busy ? <Spinner /> : <Sparkles size={16} />}Check with AI</button>}
              <button className="btn danger-soft" onClick={() => setDecision('REJECT')}><X size={16} />Reject</button>
              <button className="btn success" onClick={() => setDecision('APPROVE')}><Check size={16} />{isCashier ? 'Mark as paid' : 'Approve'}</button>
            </div>
          )}
        </div>

        <section className="card section">
          <h3 className="h3">Payment details</h3>
          <div className="kv-grid">
            {r.kind === 'SUPPLIER'
              ? <><KV k="Payment for" v={r.paymentFor} /><KV k="Supplier" v={r.supplier} />
                  {/* Supplier GL: from the supplier; only steps allowed in step_permissions may change it (05-Dec-26) */}
                  <KV k="GL account" v={<>
                    {canEditGlSup ? <GlCell line={r} onSave={saveSupplierGl} /> : <span className="mono">{r.glCode || '—'}</span>}
                    {r.glEdited && <span className="pill warn" style={{ marginLeft: 6 }} title={r.glEditedBy ? `${r.glEditedBy} · was ${r.glDefault || '—'}` : undefined}>changed</span>}
                  </>} /></>
              : <><KV k="Expense for" v={r.expenseFor} /><KV k="Expense type" v={r.expenseType} />
                  {!lines && r.subExpense && <><KV k="Sub expense" v={r.subExpense} /><KV k="GL account" v={<><span className="mono">{r.glCode}</span>{r.glEdited && <span className="pill warn" style={{ marginLeft: 6 }}>changed by requester</span>}</>} /></>}</>}
            <KV k="Bill to" v={r.billTo} />{r.kind !== 'SUPPLIER' && !lines && <KV k="Supplier name(s)" v={r.supplierName} />}
            {!lines && <KV k="Payment type" v={r.paymentType} />}
            {!lines && r.payService && <><KV k="Pay service" v={r.payService} /><KV k="Pay phone no" v={r.payPhone} mono /><KV k="Payee name" v={r.payeeName} /></>}
            {!lines && (r.bank || r.bankAccountNo) && <><KV k="Payee name" v={r.payeeName} />
              <KV k="Payee's bank" v={r.bank} /><KV k="Payee's bank account" v={r.bankAccount || r.bankAccountNo} mono={!r.bankAccount} />
              {bankBox(r) && <KV k="Cashier's bank account" v={<CashierBank {...bankProps(r, null)} supplier={r.kind === 'SUPPLIER' ? r.supplier : r.supplierName} />} />}</>}
            <KV k="Currency" v={currencyName(r.currency)} /><KV k="Amount" v={money(r.amount, r.currency)} mono />
            {hasPart(r) && <KV k="Invoice amount" v={money(formInvoiceAmount(r), r.currency)} mono />}
            <KV k="Form number" v={r.formId} mono />
          </div>
          {!lines && r.description && <div className="note"><MessageSquare size={15} />{r.description}</div>}
        </section>

        {/* Sub-expense lines (Supporting, 02-Dec-26): approvers see each sub expense here, no need to open the Excel */}
        {lines && (
          <section className="card section">
            <h3 className="h3">Sub expenses ({lines.length})</h3>
            {/* one card per line (user 18-Dec-26): labelled boxes instead of a 9-column table, nothing cut off */}
            <div className="ln-list">
              {lines.map((l, i) => (
                <div key={l.id || i} className="ln-card">
                  <div className="ln-head">
                    <span className="line-no">{i + 1}</span>
                    <div className="ln-title"><b>{l.subExpense || '—'}</b><small className="muted">{l.amountText}</small></div>
                    <div className="ln-amt"><b className="mono">{money(l.amount, l.currency)}</b>
                      {l.payMode === 'part' && <small className="muted">{l.payPct}% of {money(invoiceAmountOf(l), l.currency)}</small>}</div>
                  </div>
                  <div className="kv-grid">
                    {isMktR && <><KV k="Principal" v={l.principal || (r.kind === 'MARKETING' && r.principal)} /><KV k="Brand" v={l.brand} />
                      <KV k="Branch" v={l.branch ? branchName(l.branch) : ''} /></>}
                    <KV k="GL account" v={<>
                      {canEditGl ? <GlCell line={l} onSave={(code) => saveGl(i, code)} /> : <span className="mono">{l.glCode || '—'}</span>}
                      {l.glEdited && <span className="pill warn" style={{ marginLeft: 6 }} title={l.glEditedBy ? `${l.glEditedBy} · was ${l.glDefault || '—'}` : undefined}>changed</span>}
                    </>} />
                    <KV k="Supplier" v={l.supplier} />
                    <KV k="Payment type" v={l.paymentType} />
                    {l.payeeName && <KV k="Payee name" v={l.payeeName} />}
                    {l.payService && <><KV k="Pay service" v={l.payService} /><KV k="Pay phone no" v={l.payPhone} mono /></>}
                  </div>
                  {l.bank && (
                    <div className="ln-bank">
                      <div className="kv"><span>{bankBox(l) ? "Requester's bank account" : "Payee's bank account"}</span><b>{acctLabel(l.bank, l.bankAccount)}</b></div>
                      {bankBox(l) && <div className="kv cashier"><span>Cashier's bank account</span>
                        <b><CashierBank {...bankProps(l, i)} supplier={l.supplier} branch={l.branch} /></b></div>}
                    </div>
                  )}
                  {l.description && <div className="note"><MessageSquare size={15} />{l.description}</div>}
                </div>
              ))}
              <div className="ln-total"><span>Total</span><b className="mono">{money(r.amount, r.currency)}</b></div>
            </div>
          </section>
        )}

        {r.kind === 'MARKETING' && (
          <section className="card section">
            <h3 className="h3">Marketing</h3>
            <div className="kv-grid">
              {!lines && <><KV k="Principal" v={r.principal} /><KV k="Brand" v={r.brand} /></>}<KV k="Charged to" v={r.budgetSource} />
            </div>
          </section>
        )}

        <section className="card section">
          <h3 className="h3">Requester</h3>
          <div className="kv-grid">
            <KV k="Name" v={r.requesterName} /><KV k="Position" v={r.requesterPosition} /><KV k="Department" v={r.department} />
            <KV k="Branch" v={branchName(r.branch)} /><KV k="Submitted" v={fmtDateTime(r.submittedAt)} /><KV k="CC" v={r.ccEmails ? <span className="cc-list">{String(r.ccEmails).split(/\s*[;,]\s*/).filter(Boolean).map((m) => <span key={m} className="chip static">{m}</span>)}</span> : null} />
          </div>
        </section>

        <section className="card section">
          <h3 className="h3">Attachments</h3>
          {/* two groups (07-Dec-26): Vouchers (read by the AI) and Other documents; older requests: all are vouchers */}
          {r.attachments?.length ? [['voucher', 'Vouchers (invoices / receipts)'], ['other', 'Other documents']].map(([g, title]) => {
            const list = r.attachments.filter((a) => (a.group === 'other' ? 'other' : 'voucher') === g)
            return list.length > 0 && (
              <div key={g} className="att-group">
                <div className="att-title">{title} <span className="muted">({list.length})</span></div>
                <div className="files">{list.map((a, i) => r.filesSaved
                  ? <a key={i} className="file link" href={`/api/files/${encodeURIComponent(r.formId)}/${encodeURIComponent(a.name)}`} target="_blank" rel="noreferrer">
                      <Paperclip size={15} /><span className="grow">{a.name}</span><ExternalLink size={14} /></a>
                  : <div key={i} className="file"><Paperclip size={15} /><span className="grow">{a.name}</span></div>)}</div>
              </div>
            )
          }) : <p className="muted small">No files</p>}
          {r.attachments?.length > 0 && !r.filesSaved && <p className="muted small">Sample files (not stored)</p>}
        </section>

        {/* Approvers only: AI reads the invoices and compares the total with the Amount. Information only. */}
        {user.isApprover && (
          <section className="card section" id="ai-check">
            <div className="section-head">
              <div className="grow"><h3 className="h3">AI check</h3></div>
              <button className="btn soft" disabled={!r.filesSaved || ai.busy} onClick={runAiCheck}
                title={r.filesSaved ? 'Read the attachments with AI' : 'No stored files to check'}>
                {ai.busy ? <Spinner /> : <Sparkles size={16} />}{r.aiCheck ? 'Check again' : 'Check with AI'}
              </button>
            </div>
            {ai.busy && <AiProgress startedAt={ai.startedAt} files={r.attachments?.filter((a) => a.group !== 'other').length || 1} phase="read" />}
            {ai.error && <div className="alert bad">{ai.error}</div>}
            {r.aiCheck && <AiCheckResult result={r.aiCheck} amount={r.amount} invoiceAmount={hasPart(r) ? formInvoiceAmount(r) : null} expect={{ billTo: r.billTo, supplier: r.kind === 'SUPPLIER' ? r.supplier : r.supplierName, description: r.description || '', lines: r.lines, paidBefore: invoicePaymentsIn(requests, r.formId) }} />}
            {!r.aiCheck && !ai.busy && !ai.error && <p className="muted small">{r.filesSaved ? 'Not checked yet' : 'No stored files to check'}</p>}
          </section>
        )}
      </div>

      <aside className="builder-side" ref={sideRef}>
        <div className="card side-card">
          <div className="side-title">Approval flow</div>
          <ChainTimeline steps={r.steps} />
        </div>
        <div className="card side-card">
          <div className="side-title">History</div>
          <ol className="history">
            {r.history.slice().reverse().map((h, i) => (
              <li key={i}><b>{h.action}</b> · {h.by}<small className="muted">{fmtDateTime(h.at)}{h.comment ? ` — ${h.comment}` : ''}</small></li>
            ))}
          </ol>
        </div>
      </aside>

      <Modal open={!!decision} onClose={() => setDecision(null)}
        title={decision === 'APPROVE' ? `${isCashier ? 'Mark as paid' : 'Approve'} ${r.formId}?` : `Reject ${r.formId}?`}
        footer={<><button className="btn ghost" onClick={() => setDecision(null)}>Cancel</button>
          <button className={`btn ${decision === 'APPROVE' ? 'success' : 'danger'}`} disabled={saving || (decision === 'REJECT' && !comment.trim())} onClick={confirm}>
            {decision === 'APPROVE' ? <Check size={16} /> : <X size={16} />}{decision === 'APPROVE' ? (isCashier ? 'Mark as paid' : 'Approve') : 'Reject'}</button></>}>
        {bankChanges.length > 0 && (decision === 'REJECT'
          ? <div className="alert small bank-sum">Your bank change is not saved when you reject.</div>
          : <div className="bank-sum"><b>Pay to another bank account</b>
              {bankChanges.map(({ x, i, draft: d }) => (
                <div key={i ?? 'r'}>{i != null && <span className="muted">Line {i + 1} · {x.supplier}</span>}
                  <span>{acctLabel(x.cashierBank || x.bank, x.cashierBankAccount || x.bankAccount)} → <b>{acctLabel(d.bank, d.account)}</b></span>
                  {d.reason && <small className="muted">Reason: {d.reason}</small>}</div>))}
            </div>)}
        <label className="field"><span className="field-label">{decision === 'REJECT' ? 'Reason' : 'Remarks'}{decision === 'REJECT' && <b className="req">*</b>}</span>
          <textarea className="input" rows={3} autoFocus value={comment} onChange={(e) => setComment(e.target.value)}
            placeholder={decision === 'REJECT' ? 'Why is this rejected?' : 'Optional'} /></label>
      </Modal>

      {/* Cancel by the requester (07-Dec-26): reason required; kept with its history, not deleted */}
      <Modal open={cancelOpen} onClose={() => setCancelOpen(false)} title={`Cancel ${r.formId}?`}
        footer={<><button className="btn ghost" onClick={() => setCancelOpen(false)}>Keep it</button>
          <button className="btn danger" disabled={!cancelWhy.trim()} onClick={async () => {
            const out = await cancelRequest(r.formId, cancelWhy); setCancelOpen(false)
            if (out.error) { toast(`Not cancelled: ${out.error}`, 'bad'); return }
            setCancelWhy(''); toast(`${r.formId} cancelled`)
          }}><Ban size={16} />Cancel request</button></>}>
        <label className="field"><span className="field-label">Reason<b className="req">*</b></span>
          <textarea className="input" rows={3} autoFocus value={cancelWhy} onChange={(e) => setCancelWhy(e.target.value)}
            placeholder="e.g. Wrong expense type, will submit again" /></label>
      </Modal>
    </div>
  )
}
