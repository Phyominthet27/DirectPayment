import { useMemo, useState } from 'react'
import { ArrowRightLeft, FileSearch, Plus, RefreshCw, Search, Users } from 'lucide-react'
import { Empty, Field, Modal, SearchSelect, Segmented, Spinner, useToast } from '../components/ui'
import { useArea } from '../lib/adminApi'
import { fmtDateTime } from '../data'

/* Admin pages for the setup data (31-Dec-26). One description per table below; DataPage draws the list, the search and the
   edit window. The server checks every value again (server/masterData.mjs) and answers in plain words. */

const Pill = ({ tone, children }) => <span className={`pill ${tone}`}>{children}</span>
const inUse = (r) => <Pill tone={r.is_active ? 'good' : 'neutral'}>{r.is_active ? 'In use' : 'Off'}</Pill>
const COMPANY = [{ value: 'PG', label: 'PG' }, { value: 'PDG', label: 'PDG' }]
const OFFICE = [{ value: 'HO', label: 'Head Office' }, { value: 'BR', label: 'Branches' }]
const uniq = (a) => [...new Set(a)]
const branchList = (o, r) => o.branches.filter((b) => b.active || b.code === r.branch_code).map((b) => ({ value: b.code, label: b.name, meta: b.code }))
const branchOf = (o, code) => o.branches.find((b) => b.code === code)?.name || code
export const personOf = (o, id) => o.approvers.find((a) => a.id === id)?.name || ''
export const people = (o, id, none) => [...(none ? [{ value: '', label: none }] : []),
  ...o.approvers.filter((a) => a.active || a.id === id).map((a) => ({ value: a.id, label: a.name, meta: `${a.email || 'no email'}${a.active ? '' : ' · off'}` }))]
const usedText = (u) => [['supporting', 'supporting route'], ['marketing', 'marketing route'], ['supplierRoute', 'supplier step'], ['chargedTo', 'budget'], ['branches', 'branch', 'branches']]
  .filter(([k]) => u[k]).map(([k, w, many]) => `${u[k]} ${u[k] === 1 ? w : many || `${w}s`}`).join(' · ')

// key: true = cannot be changed after it is added
const AREAS = {
  banks: {
    add: 'Add account', cols: '1.6fr 1fr 1.6fr 1.2fr 90px', head: ['Supplier', 'Branch', 'Bank and account', 'Account holder', 'Status'],
    blank: { supplier_name: '', branch_code: 'HO', account_type: 'BANK', bank_name: '', account_no: '', account_holder: '', bp_code: '', check_note: '', is_active: true },
    cells: (r, o) => [<b>{r.supplier_name}</b>, branchOf(o, r.branch_code), <><span>{r.bank_name}</span><small className="mono muted">{r.account_no}</small></>, r.account_holder || '—',
      r.is_active ? inUse(r) : <Pill tone={r.check_note ? 'warn' : 'neutral'}>{r.check_note ? 'To check' : 'Off'}</Pill>],
    filters: [{ k: 'branch_code', all: 'All branches', options: (o) => o.branches.map((b) => ({ value: b.code, label: b.name })) },
      { k: 'status', all: 'Every status', options: () => [{ value: 'on', label: 'In use' }, { value: 'check', label: 'To check' }, { value: 'off', label: 'Off' }], test: (r, v) => (v === 'on' ? r.is_active : v === 'check' ? !r.is_active && !!r.check_note : !r.is_active && !r.check_note) }],
    fields: [
      { k: 'supplier_name', label: 'Supplier', need: true, type: 'combo', options: (o, r, rows) => uniq([...rows.map((x) => x.supplier_name), ...o.suppliers]).sort((a, b) => a.localeCompare(b)), full: true },
      { k: 'branch_code', label: 'Branch', need: true, type: 'select', options: branchList }, { k: 'account_type', label: 'Type', need: true, type: 'seg', options: [{ value: 'BANK', label: 'Bank' }, { value: 'WALLET', label: 'Wallet' }], also: { bank_name: '' } },
      { k: 'bank_name', label: (r) => (r.account_type === 'WALLET' ? 'Wallet service' : 'Bank'), need: true, type: (r) => (r.account_type === 'WALLET' ? 'select' : 'combo'), options: (o, r) => (r.account_type === 'WALLET' ? o.wallets : o.banks) },
      { k: 'account_no', label: (r) => (r.account_type === 'WALLET' ? 'Phone number' : 'Account number'), need: true, mono: true, hint: 'Digits only' }, { k: 'account_holder', label: 'Account holder' }, { k: 'bp_code', label: 'BP code' },
      { k: 'check_note', label: 'Note', type: 'note', hint: 'Only shown here, for example why the account must be checked' },
      { k: 'is_active', label: 'In use', type: 'switch', hint: 'Off: the form does not offer this account and refuses it' }],
    note: (r) => [r.source_row && `From the Excel file: ${r.source_row}`, r.updated_at && `Last change ${fmtDateTime(r.updated_at.replace(' ', 'T'))}`].filter(Boolean).join(' · '),
  },
  contacts: {
    add: 'Add contact', cols: '1.6fr 1fr 1fr 1.2fr 1.4fr', head: ['Supplier', 'Branch', 'Department', 'Contact person', 'Phone and email'],
    blank: { supplier_name: '', branch_code: 'HO', department: '', contact_person: '', contact_number: '', email: '', bp_code: '', company_reg_no: '' },
    cells: (r, o) => [<b>{r.supplier_name}</b>, branchOf(o, r.branch_code), r.department || '—', r.contact_person || '—', <><span>{r.contact_number || '—'}</span><small className="muted">{r.email}</small></>],
    filters: [{ k: 'branch_code', all: 'All branches', options: (o) => o.branches.map((b) => ({ value: b.code, label: b.name })) }],
    fields: [{ k: 'supplier_name', label: 'Supplier', need: true, key: true, type: 'combo', options: (o, r, rows) => uniq([...rows.map((x) => x.supplier_name), ...o.suppliers]).sort((a, b) => a.localeCompare(b)), full: true },
      { k: 'branch_code', label: 'Branch', need: true, key: true, type: 'select', options: branchList }, { k: 'department', label: 'Department', key: true }, { k: 'contact_person', label: 'Contact person' }, { k: 'contact_number', label: 'Phone' },
      { k: 'email', label: 'Email' }, { k: 'bp_code', label: 'BP code' }, { k: 'company_reg_no', label: 'Company registration no.' }],
  },
  suppliers: {
    text: 'The suppliers of the Supplier form. Local or import decides who does the Account check.', add: 'Add supplier', cols: '2fr 1fr 90px', head: ['Supplier', 'Local or import', 'Status'],
    blank: { supplier_name: '', supplier_type: 'LOCAL', is_active: true },
    cells: (r) => [<b>{r.supplier_name}</b>, r.supplier_type === 'LOCAL' ? 'Local' : 'Import', inUse(r)],
    filters: [{ k: 'supplier_type', all: 'Local and import', options: () => [{ value: 'LOCAL', label: 'Local' }, { value: 'IMPORT', label: 'Import' }] }],
    fields: [{ k: 'supplier_name', label: 'Supplier', need: true, key: true, full: true }, { k: 'supplier_type', label: 'Local or import', need: true, type: 'seg', options: [{ value: 'LOCAL', label: 'Local' }, { value: 'IMPORT', label: 'Import' }] },
      { k: 'is_active', label: 'In use', type: 'switch', hint: 'Off: the Supplier form does not offer it' }],
  },
  gl: {
    name: (r) => `${r.expense_type} · ${r.sub_expense}`, text: 'The form fills the GL account from Expense for, Expense type and Sub expense.', add: 'Add sub expense', cols: '70px 1.4fr 1.4fr 1.8fr 150px', head: ['For', 'Expense type', 'Sub expense', 'GL account', 'Status'],
    blank: { bu: 'PG', expense_type: '', sub_expense: '', gl_code: '', gl_name: '', sort_order: '', is_sample: false, is_active: true },
    cells: (r) => [r.bu, r.expense_type, <b>{r.sub_expense}</b>, <><span className="mono">{r.gl_code}</span><small className="muted">{r.gl_name}</small></>, <>{inUse(r)}{r.is_sample && <Pill tone="warn">Sample</Pill>}</>],
    filters: [{ k: 'bu', all: 'PG and PDG', options: () => COMPANY }, { k: 'is_sample', all: 'Real and sample codes', options: () => [{ value: 'true', label: 'Sample codes' }, { value: 'false', label: 'Real codes' }] }],
    fields: [{ k: 'bu', label: 'Expense for', need: true, key: true, type: 'seg', options: COMPANY, also: { expense_type: '' } },
      { k: 'expense_type', label: 'Expense type', need: true, key: true, type: 'select', options: (o, r) => uniq(o.types.filter((t) => t.bu === r.bu && t.active).map((t) => t.name)).sort() },
      { k: 'sub_expense', label: 'Sub expense', need: true, key: true, full: true }, { k: 'gl_code', label: 'GL code', need: true, mono: true, also: (r, old) => (old?.is_sample ? { is_sample: false } : {}) }, { k: 'gl_name', label: 'GL name', need: true },
      { k: 'sort_order', label: 'Order in the list', hint: 'Empty: last' }, { k: 'is_sample', label: 'Sample code', type: 'switch', hint: 'On: the form says “Sample code” next to it' },
      { k: 'is_active', label: 'In use', type: 'switch', hint: 'Off: the form does not offer this sub expense' }],
  },
  supplierGl: {
    text: 'The Supplier form fills the GL account from the supplier and Payment for. A supplier without one cannot be submitted.', add: 'Add GL account', cols: '2fr 90px 1.8fr 90px', head: ['Supplier', 'For', 'GL account', 'Status'],
    blank: { supplier_name: '', bu: 'PG', gl_code: '', gl_name: '', is_active: true },
    cells: (r) => [<b>{r.supplier_name}</b>, r.bu, <><span className="mono">{r.gl_code}</span><small className="muted">{r.gl_name}</small></>, inUse(r)],
    filters: [{ k: 'bu', all: 'PG and PDG', options: () => COMPANY }],
    fields: [{ k: 'supplier_name', label: 'Supplier', need: true, key: true, type: 'select', options: (o) => o.suppliers, full: true }, { k: 'bu', label: 'Payment for', need: true, key: true, type: 'seg', options: COMPANY },
      { k: 'gl_code', label: 'GL code', need: true, mono: true }, { k: 'gl_name', label: 'GL name' }, { k: 'is_active', label: 'In use', type: 'switch' }],
  },
  approvers: {
    text: 'A new name, email or temporary approver counts in every route of this person. Forms already in approval keep the old one.', add: 'Add approver', cols: '1.4fr 1.6fr 1.6fr 1.8fr 90px',
    head: ['Name', 'Email', 'Temporary approver', 'Approves in', 'Status'], blank: { approver_name: '', approver_email: '', temp_approver_name: '', temp_approver_email: '', is_active: true },
    cells: (r) => [<b>{r.approver_name}</b>, r.approver_email || '—', r.temp_approver_name ? <><span>{r.temp_approver_name}</span><small className="muted">{r.temp_approver_email}</small></> : '—', <span className="small">{usedText(r.used) || '—'}</span>, inUse(r)],
    filters: [{ k: 'status', all: 'Everybody', options: () => [{ value: 'used', label: 'In a route' }, { value: 'free', label: 'In no route' }, { value: 'temp', label: 'With a temporary approver' }, { value: 'off', label: 'Off' }],
      test: (r, v) => (v === 'off' ? !r.is_active : v === 'temp' ? !!r.temp_approver_name : (Object.keys(r.used).length > 0) === (v === 'used')) }],
    fields: [{ k: 'approver_name', label: 'Name', need: true }, { k: 'approver_email', label: 'Email', need: true }, { k: 'temp_approver_name', label: 'Temporary approver', hint: 'While this person is away. Empty: nobody' }, { k: 'temp_approver_email', label: 'Temporary approver’s email' },
      { k: 'is_active', label: 'In use', type: 'switch', hint: 'Off: cannot be chosen in a route any more' }],
    note: (r) => (usedText(r.used) ? `Approves in: ${usedText(r.used)}` : 'Approves in no route'),
  },
  branches: {
    name: (r) => r.branch_name, add: 'Add branch', cols: '1.4fr 1.2fr 1.2fr 1.4fr 90px', head: ['Branch', 'Branch in charge', 'HO account', 'Cashier', 'Status'],
    blank: { branch_code: '', branch_name: '', is_mini: false, bic_approver_id: '', mini_t2_approver_id: '', mini_t3_approver_id: '', branch_account_name: '', branch_account_email: '', ho_account_id: '', cashier_name: '', cashier_email: '', cashier_email2: '', is_active: true },
    cells: (r, o) => [<><b>{r.branch_name}</b><small className="muted">{r.branch_code}{r.is_mini ? ' · mini branch' : ''}</small></>, personOf(o, r.bic_approver_id) || '—', personOf(o, r.ho_account_id) || '—', <><span>{r.cashier_name}</span><small className="muted">{r.cashier_email}</small></>, inUse(r)],
    fields: [{ k: 'branch_code', label: 'Branch code', need: true, key: true, mono: true, hint: 'Capital letters, part of the form number' }, { k: 'branch_name', label: 'Branch name', need: true },
      { k: 'bic_approver_id', label: 'Branch in charge', type: 'person', none: 'Nobody', show: (r) => r.branch_code !== 'HO' }, { k: 'ho_account_id', label: 'HO account', type: 'person', none: 'No HO account step', show: (r) => r.branch_code !== 'HO' },
      { k: 'branch_account_name', label: 'Branch account', need: true, show: (r) => r.branch_code !== 'HO' }, { k: 'branch_account_email', label: 'Branch account email', need: true, show: (r) => r.branch_code !== 'HO' },
      { k: 'cashier_name', label: 'Cashier', need: true }, { k: 'cashier_email', label: 'Cashier email', need: true }, { k: 'cashier_email2', label: 'Second cashier email', hint: 'This mailbox can act too' },
      { k: 'is_mini', label: 'Mini branch', type: 'switch', hint: 'Its own approvers for Admin and WH & Logistic expenses', show: (r) => r.branch_code !== 'HO' },
      { k: 'mini_t2_approver_id', label: 'Mini branch: approver for T2', type: 'person', none: 'As in the route', show: (r) => r.is_mini }, { k: 'mini_t3_approver_id', label: 'Mini branch: approver for T3 and above', type: 'person', none: 'As in the route', show: (r) => r.is_mini },
      { k: 'is_active', label: 'In use', type: 'switch', show: (r) => r.branch_code !== 'HO' }],
  },
  expenseTypes: {
    name: (r) => r.expense_type, text: 'What the form offers under Expense type. A new one also needs an approval route.', add: 'Add expense type', cols: '1fr 1fr 80px 1.8fr 170px', head: ['Form', 'Office', 'For', 'Expense type', 'Status'],
    blank: { kind: 'SUPPORTING', office: 'HO', bu: 'PG', expense_type: '', sort_order: '', is_active: true },
    cells: (r) => [r.kind === 'MARKETING' ? 'Marketing' : 'Supporting', r.office === 'HO' ? 'Head Office' : 'Branches', r.bu, <b>{r.expense_type}</b>, <>{inUse(r)}{r.is_active && !r.has_route && <Pill tone="warn">No route</Pill>}</>],
    filters: [{ k: 'kind', all: 'Every form', options: () => [{ value: 'SUPPORTING', label: 'Supporting' }, { value: 'MARKETING', label: 'Marketing' }] }, { k: 'office', all: 'Every office', options: () => OFFICE }, { k: 'bu', all: 'PG and PDG', options: () => COMPANY }],
    fields: [{ k: 'kind', label: 'Form type', need: true, key: true, type: 'seg', options: [{ value: 'SUPPORTING', label: 'Supporting' }, { value: 'MARKETING', label: 'Marketing' }] }, { k: 'office', label: 'Office', need: true, key: true, type: 'seg', options: OFFICE },
      { k: 'bu', label: 'Expense for', need: true, key: true, type: 'seg', options: COMPANY }, { k: 'sort_order', label: 'Order in the list', hint: 'Empty: last' }, { k: 'expense_type', label: 'Expense type', need: true, key: true, full: true },
      { k: 'is_active', label: 'In use', type: 'switch', hint: 'Off: the form does not offer it' }],
  },
  supplierRoute: {
    text: 'The same people for every supplier payment, any amount.', cols: '60px 1.2fr 1fr 1.6fr', head: ['Step', 'Role', 'Suppliers', 'Approver'],
    cells: (r, o) => [r.step_no, <b>{r.role}</b>, { ALL: 'All', LOCAL: 'Local', IMPORT: 'Import' }[r.supplier_type], r.approver_id ? personOf(o, r.approver_id) : <><span>{r.approver_name}</span><small className="muted">{[r.approver_email, r.temp_approver_email].filter(Boolean).join(' · ')}</small></>],
    name: (r) => `Step ${r.step_no}: ${r.role}`,
    fields: [{ k: 'approver_id', label: 'Approver', type: 'person', none: 'A mailbox (type it below)', full: true }, { k: 'approver_name', label: 'Name', need: true, show: (r) => !r.approver_id }, { k: 'approver_email', label: 'Email', need: true, show: (r) => !r.approver_id },
      { k: 'temp_approver_name', label: 'Temporary approver', show: (r) => !r.approver_id }, { k: 'temp_approver_email', label: 'Second email', hint: 'This mailbox can act too', show: (r) => !r.approver_id }],
  },
  chargedTo: {
    text: 'The budget decides who does the Account check and the AR principal check.', cols: '1.4fr 1.4fr 1.6fr', head: ['Charged to', 'Account check (Head Office)', 'AR principal check'],
    cells: (r, o) => [<b>{r.budget_source}</b>, personOf(o, r.acc_check_id), r.ar_from_rule ? 'From the marketing route' : personOf(o, r.ar_check_id) || 'No AR step'],
    name: (r) => r.budget_source,
    fields: [{ k: 'acc_check_id', label: 'Account check', need: true, type: 'person', full: true }, { k: 'ar_from_rule', label: 'AR principal check from the marketing route', type: 'switch', hint: 'On: each brand has its own AR person' },
      { k: 'ar_check_id', label: 'AR principal check', type: 'person', none: 'No AR step', show: (r) => !r.ar_from_rule, full: true }],
  },
}

const rowKey = (s, r) => [r.payee_bank_id, r.step_no, r.supplier_type, r.budget_source, r.approver_id, ...s.fields.filter((f) => f.key).map((f) => r[f.k])].join('|')
const searchable = (r) => Object.values(r).filter((v) => typeof v === 'string' || typeof v === 'number').join(' ').toLowerCase()

/* The top of every list: search, filters, count, Add */
export function ListBar({ q, setQ, filters = [], values, setValue, options, shown, total, add, onAdd, onRefresh }) {
  return (
    <div className="toolbar">
      <span className="input-icon"><Search size={16} /><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" aria-label="Search" /></span>
      {filters.map((f) => (
        <select key={f.k} className="input w-auto" aria-label={f.all} value={values[f.k] || ''} onChange={(e) => setValue(f.k, e.target.value)}>
          <option value="">{f.all}</option>
          {f.options(options).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      ))}
      <span className="muted small">{shown === total ? total : `${shown} of ${total}`}</span>
      <span className="grow" />
      <button className="btn ghost sm" onClick={onRefresh}><RefreshCw size={14} />Refresh</button>
      {add && <button className="btn primary" onClick={onAdd}><Plus size={16} />{add}</button>}
    </div>
  )
}

export function Loading({ error, load }) {
  if (error) return <div className="card section"><div className="alert bad">{error}</div><button className="btn soft adm-gap" onClick={load}><RefreshCw size={15} />Try again</button></div>
  return <div className="card section"><Spinner label="Loading…" /></div>
}

export function DataPage({ area }) {
  const s = AREAS[area]
  const { d, error, load, save } = useArea(area)
  const [q, setQ] = useState('')
  const [values, setValues] = useState({})
  const [edit, setEdit] = useState(null)                // { was: row | null, row }
  const [give, setGive] = useState(null)
  const rows = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return (d?.rows || []).filter((r) => (s.filters || []).every((f) => !values[f.k] || (f.test ? f.test(r, values[f.k]) : String(r[f.k]) === values[f.k])) && (!words.length || words.every((w) => searchable(r).includes(w))))
  }, [d, q, values, s])
  if (!d) return <Loading error={error} load={load} />
  const o = d.options
  const open = (r) => setEdit(r ? { was: r, row: { ...r } } : { was: null, row: { ...s.blank } })

  return (
    <>
      {s.text && <p className="muted small adm-text">{s.text}</p>}
      {!o.canSave && <div className="alert warn">{o.why}</div>}
      {error && <div className="alert bad">{error}</div>}
      <ListBar q={q} setQ={setQ} filters={s.filters} values={values} setValue={(k, v) => setValues((x) => ({ ...x, [k]: v }))} options={o} shown={rows.length} total={d.rows.length} add={s.add} onAdd={() => open(null)} onRefresh={load} />
      {!rows.length ? <Empty icon={FileSearch} title={d.rows.length ? 'Nothing found' : 'Nothing here yet'} /> : (
        <div className="card table-card">
          <div className="t-row th" style={{ gridTemplateColumns: s.cols }}>{s.head.map((h) => <span key={h}>{h}</span>)}</div>
          {rows.map((r) => (
            <button type="button" key={rowKey(s, r)} className="t-row adm-tr" style={{ gridTemplateColumns: s.cols }} onClick={() => open(r)}>{s.cells(r, o).map((c, i) => <span key={i}>{c}</span>)}</button>
          ))}
        </div>
      )}
      {edit && <EditRow s={s} area={area} item={edit} rows={d.rows} options={o} onClose={() => setEdit(null)} onSave={(row) => save(area, { was: edit.was, row })}
        extra={area === 'approvers' && edit.was && Object.keys(edit.was.used).length > 0 && <button type="button" className="btn soft sm" onClick={() => { setGive(edit.was); setEdit(null) }}><ArrowRightLeft size={14} />Give the routes to someone else</button>} />}
      {give && <HandOver from={give} options={o} onClose={() => setGive(null)} onSave={(to) => save('approvers/handover', { from: give.approver_id, to })} />}
    </>
  )
}

/* Closing with unsaved changes asks first (a click beside the window must not lose the work) */
export function useClose(dirty, onClose) {
  const [ask, setAsk] = useState(false)
  return { ask: ask && dirty, close: () => (dirty && !ask ? setAsk(true) : onClose()), onClose }
}
export function Foot({ guard, busy, canSave, dirty, onSave, label = 'Save', left }) {
  return (
    <>
      <span className="grow">{guard.ask ? <span className="warn-text small">Your changes are not saved.</span> : left}</span>
      <button type="button" className="btn ghost" onClick={guard.close}>{guard.ask ? 'Close without saving' : dirty ? 'Cancel' : 'Close'}</button>
      <button type="button" className="btn primary" disabled={busy || !dirty || !canSave} onClick={onSave}>{busy && <Spinner />}{label}</button>
    </>
  )
}

const val = (x, ...a) => (typeof x === 'function' ? x(...a) : x)
function EditRow({ s, area, item, rows, options: o, onClose, onSave, extra }) {
  const toast = useToast()
  const [row, setRow] = useState(item.row)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const isNew = !item.was
  const dirty = Object.keys(row).some((k) => (row[k] ?? '') !== (item.row[k] ?? ''))
  const guard = useClose(dirty, onClose)
  const put = (f, v) => setRow((r) => ({ ...r, [f.k]: v, ...(v !== r[f.k] ? val(f.also, r, item.was) : null) }))
  const save = async () => {
    setBusy(true); setError(null)
    const out = await onSave(row)
    setBusy(false)
    if (out.error) { setError(out.error); return }
    toast(out.unchanged ? 'Nothing changed' : 'Saved', out.unchanged ? 'info' : 'good')
    onClose()
  }
  const box = (f) => {
    const type = val(f.type, row) || 'text', locked = f.key && !isNew, v = row[f.k] ?? ''
    const list = type === 'person' ? people(o, item.was?.[f.k], f.none) : val(f.options, o, row, rows)
    if (locked) return <div className="input readonly">{(Array.isArray(list) && list.find((x) => x.value === v)?.label) || v || '—'}</div>
    if (type === 'seg') return <div><Segmented size="sm" value={v} options={list} onChange={(x) => put(f, x)} /></div>
    if (type === 'select' || type === 'person') return <SearchSelect value={v} options={list} onChange={(x) => put(f, x)} />
    if (type === 'combo') return <SearchSelect custom value={v} options={list} onChange={(x) => put(f, x)} />
    if (type === 'note') return <textarea className="input" rows={2} value={v} onChange={(e) => put(f, e.target.value)} />
    return <input className={`input ${f.mono ? 'mono' : ''}`} value={v} onChange={(e) => put(f, e.target.value)} />
  }
  const title = isNew ? s.add : s.name?.(item.was) || item.was[s.fields[0].k]
  return (
    <Modal open size="wide" onClose={guard.close} title={title} subtitle={item.was && s.note?.(item.was)}
      footer={<Foot guard={guard} busy={busy} canSave={o.canSave} dirty={dirty} onSave={save} label={isNew ? 'Add' : 'Save'} left={extra} />}>
      <div className="grid g2 adm-form" data-area={area}>
        {s.fields.filter((f) => !f.show || f.show(row)).map((f) => (f.type === 'switch' ? (
          <div key={f.k} className="adm-check span3">
            <button type="button" role="switch" aria-checked={!!row[f.k]} aria-label={f.label} className={`switch ${row[f.k] ? 'on' : ''}`} onClick={() => put(f, !row[f.k])}><span /></button>
            <span><b>{f.label}</b>{f.hint && <small className="muted">{f.hint}</small>}</span>
          </div>
        ) : (
          <div key={f.k} className={f.full || f.type === 'note' ? 'span3' : ''}>
            <Field as="div" label={val(f.label, row)} required={f.need && !(f.key && !isNew)} hint={f.key && !isNew ? null : f.hint}>{box(f)}</Field>
          </div>
        )))}
      </div>
      {!isNew && s.fields.some((f) => f.key) && s.add && <p className="muted small">To use another name, add a new one and switch this one off.</p>}
      {error && <div className="alert bad" role="alert">{error}</div>}
    </Modal>
  )
}

function HandOver({ from, options: o, onClose, onSave }) {
  const toast = useToast()
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const guard = useClose(!!to, onClose)
  const save = async () => {
    setBusy(true); setError(null)
    const out = await onSave(to)
    setBusy(false)
    if (out.error) { setError(out.error); return }
    toast(`${personOf(o, to)} now approves instead of ${from.approver_name}`)
    onClose()
  }
  return (
    <Modal open onClose={guard.close} title={`Routes of ${from.approver_name}`} subtitle={usedText(from.used)}
      footer={<Foot guard={guard} busy={busy} canSave={o.canSave} dirty={!!to} onSave={save} label="Give the routes" />}>
      <Field as="div" label="Who approves from now on?" required><SearchSelect value={to} options={people(o).filter((p) => p.value !== from.approver_id)} placeholder="Search a name…" onChange={setTo} /></Field>
      <p className="muted small">New forms go to this person in every place above. Forms already in approval stay with {from.approver_name}.</p>
      {error && <div className="alert bad" role="alert">{error}</div>}
    </Modal>
  )
}

/* ---------- Who may do what ---------- */
const MAY = [['edit_gl', 'Change the GL account'], ['edit_bank', 'Change the payee bank'], ['export_all', 'Export all requests']]
const ROLES = ['REQUESTER', 'Department approver', 'Management', 'Branch in charge', 'Branch account', 'HO account', 'Account check', 'AR principal check', 'Finance', 'Cashier']
export function Permissions() {
  const toast = useToast()
  const { d, error, load, save } = useArea('permissions')
  const [busy, setBusy] = useState(null)
  if (!d) return <Loading error={error} load={load} />
  const find = (p, role) => d.rows.find((r) => r.permission === p && r.role === role)
  const roles = [...ROLES.filter((x) => d.rows.some((r) => r.role === x)), ...uniq(d.rows.map((r) => r.role)).filter((x) => !ROLES.includes(x))]
  const flip = async (r, label) => {
    setBusy(`${r.permission}|${r.role}`)
    const out = await save('permissions', { was: r, row: { ...r, is_allowed: !r.is_allowed } })
    setBusy(null)
    toast(out.error || `${label}: ${r.role === 'REQUESTER' ? 'Requester' : r.role} ${r.is_allowed ? 'may not' : 'may'}`, out.error ? 'bad' : 'good')
    if (out.error) load()
  }
  const cols = '1.4fr 1fr 1fr 1fr'
  return (
    <>
      <p className="muted small adm-text">What each role may do besides approving. A change counts at once.</p>
      {!d.options.canSave && <div className="alert warn">{d.options.why}</div>}
      <div className="card table-card">
        <div className="t-row th" style={{ gridTemplateColumns: cols }}><span>Role</span>{MAY.map(([k, l]) => <span key={k}>{l}</span>)}</div>
        {roles.map((role) => (
          <div key={role} className="t-row" style={{ gridTemplateColumns: cols }}>
            <span><b>{role === 'REQUESTER' ? 'Requester' : role}</b></span>
            {MAY.map(([k, l]) => {
              const r = find(k, role)
              if (!r || (role === 'REQUESTER' && k !== 'edit_gl')) return <span key={k} className="muted">—</span>
              return <span key={k}><button type="button" role="switch" aria-checked={r.is_allowed} aria-label={`${role}: ${l}`} className={`switch ${r.is_allowed ? 'on' : ''}`} disabled={!!busy || !d.options.canSave} onClick={() => flip(r, l)}><span /></button></span>
            })}
          </div>
        ))}
      </div>
    </>
  )
}

/* ---------- Amount limits (T1 ... T6) ---------- */
export function Limits() {
  const { d, error, load, save } = useArea('tiers')
  if (!d) return <Loading error={error} load={load} />
  return (
    <>
      <p className="muted small adm-text">The amount puts a form in a tier, and each tier has its own approvers in the routes. T6 is everything above T5.</p>
      {!d.options.canSave && <div className="alert warn">{d.options.why}</div>}
      {[...d.rows].sort((a, b) => ['MMK', 'USD', 'THB'].indexOf(a.currency) - ['MMK', 'USD', 'THB'].indexOf(b.currency)).map((r) => <LimitCard key={r.currency + JSON.stringify(r)} r={r} canSave={d.options.canSave} onSave={(row) => save('tiers', { was: r, row })} />)}
    </>
  )
}
const FIVE = ['T1', 'T2', 'T3', 'T4', 'T5']
const commas = (v) => { const [a, b] = String(v ?? '').replace(/[^\d.]/g, '').split('.'); return a.replace(/\B(?=(\d{3})+$)/g, ',') + (b === undefined ? '' : `.${b.slice(0, 2)}`) }
function LimitCard({ r, canSave, onSave }) {
  const toast = useToast()
  const start = Object.fromEntries(FIVE.map((t) => [t, commas(r[t])]))
  const [row, setRow] = useState(start)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const dirty = FIVE.some((t) => row[t] !== start[t])
  const go = async (e) => {
    e.preventDefault(); setBusy(true); setError(null)
    const out = await onSave(row)
    setBusy(false)
    if (out.error) setError(out.error); else toast(`Limits for ${r.currency} saved`)
  }
  return (
    <form className="card section" onSubmit={go}>
      <h3 className="h3">{r.currency}</h3>
      <div className="grid g5">{FIVE.map((t) => <Field key={t} label={`${t}: up to`}><input className="input mono" inputMode="decimal" value={row[t]} onChange={(e) => setRow((x) => ({ ...x, [t]: commas(e.target.value) }))} /></Field>)}</div>
      {error && <div className="alert bad" role="alert">{error}</div>}
      <div className="adm-row"><span className="grow" />{dirty && <button type="button" className="btn ghost" onClick={() => { setRow(start); setError(null) }}>Undo</button>}
        <button className="btn primary" disabled={!dirty || busy || !canSave}>{busy && <Spinner />}Save</button></div>
    </form>
  )
}

/* ---------- Change history ---------- */
const AREA_NAME = { banks: 'Supplier bank', contacts: 'Supplier contact', approvers: 'Approver', suppliers: 'Supplier', gl: 'GL account', supplierGl: 'Supplier GL account', expenseTypes: 'Expense type', branches: 'Branch', supporting: 'Route',
  marketing: 'Route', supplierRoute: 'Route', chargedTo: 'Route', permissions: 'Permission', tiers: 'Amount limits' }
const DID = { ADD: ['Added', 'good'], CHANGE: ['Changed', 'info'], REMOVE: ['Removed', 'bad'] }
export function ChangeHistory() {
  const { d, error, load } = useArea('log')
  const [q, setQ] = useState('')
  if (!d) return <Loading error={error} load={load} />
  const rows = d.rows.filter((r) => !q || `${r.item} ${r.by || ''} ${AREA_NAME[r.area]} ${JSON.stringify(r.after || r.before)}`.toLowerCase().includes(q.toLowerCase()))
  const lines = (r) => {
    const b = r.before || {}, a = r.after || {}
    return uniq([...Object.keys(b), ...Object.keys(a)]).filter((k) => (b[k] || '') !== (a[k] || '')).map((k) => ({ k, from: b[k] || '', to: a[k] || '' }))
  }
  return (
    <>
      <p className="muted small adm-text">Every change made on these pages, newest first (the last 300).</p>
      {!d.options.canSave && <div className="alert warn">{d.options.why}</div>}
      <ListBar q={q} setQ={setQ} shown={rows.length} total={d.rows.length} onRefresh={load} />
      {!rows.length ? <Empty icon={Users} title={d.rows.length ? 'Nothing found' : 'No changes yet'} /> : (
        <div className="card table-card">
          {rows.map((r) => {
            const [did, tone] = DID[r.action]
            const all = lines(r)
            return (
              <div key={r.id} className="adm-log">
                <Pill tone={tone}>{did}</Pill>
                <div className="grow">
                  <b>{AREA_NAME[r.area]} · {r.item}</b>
                  <small className="muted">{fmtDateTime(r.at)}{r.by ? ` · ${r.by}` : ''}</small>
                  <details open={r.action === 'CHANGE' && all.length <= 6}>
                    <summary>{r.action === 'CHANGE' ? `${all.length} change${all.length === 1 ? '' : 's'}` : 'Details'}</summary>
                    <ul>{all.map((l) => <li key={l.k}><span className="muted">{l.k}:</span> {r.action === 'CHANGE' && <><s>{l.from || 'empty'}</s> → </>}{(r.action === 'REMOVE' ? l.from : l.to) || 'empty'}</li>)}</ul>
                  </details>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </>
  )
}
