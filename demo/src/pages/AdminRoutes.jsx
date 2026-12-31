import { useEffect, useMemo, useState } from 'react'
import { ChevronsDown, FileSearch, Trash2 } from 'lucide-react'
import { ChainTimeline, Empty, Field, Modal, SearchSelect, Segmented, Spinner, useToast } from '../components/ui'
import { useAdmin, useArea } from '../lib/adminApi'
import { Foot, ListBar, Loading, people, personOf, useClose } from './AdminData'
import { LISTS } from '../data'

/* Approval routes (31-Dec-26): one route = an expense type (Supporting) or a brand (Marketing), with the approvers of the six
   amount tiers. Server: server/masterData.mjs (ROUTES). */
const TIERS = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6']
const COMPANY = [{ value: 'PG', label: 'PG' }, { value: 'PDG', label: 'PDG' }]
const OFFICE = [{ value: 'HO', label: 'Head Office' }, { value: 'BR', label: 'Branches' }]
const uniq = (a) => [...new Set(a)]
const WHO = {
  supporting: [['dpt', 'Department approver', true], ['mgt', 'Management'], ['acc', 'Account check'], ['fin', 'Finance', true]],
  marketing: [['dpt', 'Department approver'], ['mgt', 'Management'], ['ar', 'AR principal check'], ['fin', 'Finance', true]],
}
const whoOf = (area, r) => WHO[area].filter(([k]) => !(k === 'acc' && r.office === 'BR'))        // branches: the branch list decides the account steps
const KEY = { supporting: ['office', 'bu', 'expense_type', 'department'], marketing: ['bu', 'expense_type', 'principal', 'brand'] }
const keyOf = (area, r) => KEY[area].map((k) => r[k]).join('|')
const titleOf = (area, r) => (area === 'supporting' ? [r.expense_type, r.department].filter(Boolean).join(' · ') : r.expense_type === 'Marketing' ? `${r.principal} · ${r.brand}` : r.expense_type)
const placeOf = (area, r) => (area === 'supporting' ? `${r.office === 'HO' ? 'Head Office' : 'Branches'} · ${r.bu}` : `Marketing · ${r.bu}`)
const limitOf = (o, t, cur = 'MMK') => {
  const max = (x) => o.tiers.find((l) => l.currency === cur && l.tier === x)?.max
  return t === 'T6' ? `over ${Number(max('T5')).toLocaleString('en-US')}` : `up to ${Number(max(t)).toLocaleString('en-US')}`
}

export function RouteList({ area }) {
  const { d, error, load, save } = useArea(area)
  const [q, setQ] = useState('')
  const [values, setValues] = useState({})
  const [edit, setEdit] = useState(null)
  const rows = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return (d?.rows || []).map((r) => {
      const who = whoOf(area, r).map(([k, label]) => ({ k, label, names: uniq(TIERS.map((t) => r.tiers[t]?.[k]).filter(Boolean)).map((id) => personOf(d.options, id)) })).filter((x) => x.names.length)
      return { r, who, text: `${KEY[area].map((k) => r[k]).join(' ')} ${who.flatMap((x) => x.names).join(' ')}`.toLowerCase() }
    }).filter(({ r, text }) => Object.entries(values).every(([k, v]) => !v || r[k] === v) && words.every((w) => text.includes(w)))
  }, [d, q, values, area])
  if (!d) return <Loading error={error} load={load} />
  const o = d.options
  const filters = [...(area === 'supporting' ? [{ k: 'office', all: 'Every office', options: () => OFFICE }] : []), { k: 'bu', all: 'PG and PDG', options: () => COMPANY },
    { k: 'expense_type', all: 'Every expense type', options: () => uniq(d.rows.map((r) => r.expense_type)).sort().map((v) => ({ value: v, label: v })) }]
  const cols = '1.4fr 1fr 3fr'
  return (
    <>
      <p className="muted small adm-text">{area === 'supporting' ? 'Branch forms also get the Branch in charge, Branch account and HO account from Branches. The Cashier always comes last.' : 'The Account check comes from “Charged to”. Branch forms also get the branch steps from Branches. The Cashier always comes last.'}</p>
      {!o.canSave && <div className="alert warn">{o.why}</div>}
      {error && <div className="alert bad">{error}</div>}
      <ListBar q={q} setQ={setQ} filters={filters} values={values} setValue={(k, v) => setValues((x) => ({ ...x, [k]: v }))} options={o} shown={rows.length} total={d.rows.length} add="Add route"
        onAdd={() => setEdit({ was: null, row: area === 'supporting' ? { office: 'HO', bu: 'PG', expense_type: '', department: '', tiers: {} } : { bu: 'PG', expense_type: 'Marketing', principal: '', brand: '', tiers: {} } })} onRefresh={load} />
      {!rows.length ? <Empty icon={FileSearch} title="Nothing found" /> : (
        <div className="card table-card">
          <div className="t-row th" style={{ gridTemplateColumns: cols }}><span>{area === 'supporting' ? 'Expense type' : 'Principal and brand'}</span><span>Where</span><span>Approvers</span></div>
          {rows.map(({ r, who }) => (
            <button type="button" key={keyOf(area, r)} className="t-row adm-tr" style={{ gridTemplateColumns: cols }} onClick={() => setEdit({ was: r, row: r })}>
              <span><b>{titleOf(area, r)}</b></span><span>{placeOf(area, r)}</span>
              <span className="adm-who">{who.map((x) => <span key={x.k}><small className="muted">{x.label}</small>{x.names.join(', ')}</span>)}</span>
            </button>
          ))}
        </div>
      )}
      {edit && <RouteEditor area={area} item={edit} rows={d.rows} options={o} onClose={() => setEdit(null)} onSave={(row) => save(area, { was: edit.was, row })} onRemove={() => save(`${area}/remove`, { was: edit.was })} />}
    </>
  )
}

function RouteEditor({ area, item, rows, options: o, onClose, onSave, onRemove }) {
  const toast = useToast()
  const [row, setRow] = useState(item.row)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [remove, setRemove] = useState(false)
  const isNew = !item.was
  const dirty = JSON.stringify(row) !== JSON.stringify(item.row)
  const guard = useClose(dirty, onClose)
  const who = whoOf(area, row)
  const put = (patch) => setRow((r) => ({ ...r, ...patch }))
  const pick = (t, k, v) => setRow((r) => ({ ...r, tiers: { ...r.tiers, [t]: { ...r.tiers[t], [k]: v || null } } }))
  const fill = (k) => setRow((r) => ({ ...r, tiers: Object.fromEntries(TIERS.map((t) => [t, { ...r.tiers[t], [k]: r.tiers.T1?.[k] || null }])) }))
  const run = async (fn, done) => {
    setBusy(true); setError(null)
    const out = await fn()
    setBusy(false); setRemove(false)
    if (out.error) { setError(out.error); return }
    toast(out.unchanged ? 'Nothing changed' : done, out.unchanged ? 'info' : 'good')
    onClose()
  }
  const types = uniq(o.types.filter((t) => (area === 'supporting' ? t.kind === 'SUPPORTING' && t.office === row.office : t.kind === 'MARKETING') && t.bu === row.bu && t.active).map((t) => t.name))
  const principals = uniq(rows.filter((r) => r.bu === row.bu && r.expense_type === 'Marketing').map((r) => r.principal))
  return (
    <Modal open size="xwide" onClose={guard.close} title={isNew ? 'Add route' : titleOf(area, item.was)} subtitle={isNew ? null : placeOf(area, item.was)}
      footer={<Foot guard={guard} busy={busy} canSave={o.canSave} dirty={dirty} onSave={() => run(() => onSave(row), 'Route saved')} label={isNew ? 'Add' : 'Save'}
        left={!isNew && o.canSave && (remove
          ? <><span className="small">Remove this route? New forms will find no approvers for it. </span><button type="button" className="btn danger sm" disabled={busy} onClick={() => run(onRemove, 'Route removed')}>Remove</button> <button type="button" className="btn ghost sm" onClick={() => setRemove(false)}>Keep</button></>
          : <button type="button" className="btn ghost sm" onClick={() => setRemove(true)}><Trash2 size={14} />Remove route</button>)} />}>
      {isNew && (
        <div className="grid g3 adm-gap-b">
          {area === 'supporting' && <Field as="div" label="Office" required><div><Segmented size="sm" value={row.office} options={OFFICE} onChange={(office) => put({ office, expense_type: '', department: '' })} /></div></Field>}
          <Field as="div" label="Expense for" required><div><Segmented size="sm" value={row.bu} options={COMPANY} onChange={(bu) => put({ bu, ...(area === 'supporting' ? { expense_type: '', department: '' } : { principal: '' }) })} /></div></Field>
          {area === 'supporting' && <Field as="div" label="Expense type" required><SearchSelect value={row.expense_type} options={types} onChange={(expense_type) => put({ expense_type, department: '' })} /></Field>}
          {row.expense_type === 'Export Payment' && <Field as="div" label="Department"><SearchSelect value={row.department} options={[{ value: '', label: 'Any department' }, 'Warehouse', 'Finance'].map((x) => (typeof x === 'string' ? { value: x, label: x } : x))} onChange={(department) => put({ department })} /></Field>}
          {area === 'marketing' && <Field as="div" label="Principal" required><SearchSelect custom value={row.principal} options={principals} onChange={(principal) => put({ principal })} /></Field>}
          {area === 'marketing' && <Field label="Brand" required><input className="input" value={row.brand} onChange={(e) => put({ brand: e.target.value })} /></Field>}
          <Field as="div" label="Copy the approvers from" className="span3">
            <SearchSelect value="" placeholder="Another route (optional)" options={rows.map((r) => ({ value: keyOf(area, r), label: titleOf(area, r), meta: placeOf(area, r) }))}
              onChange={(k) => { const from = rows.find((r) => keyOf(area, r) === k); put({ tiers: Object.fromEntries(TIERS.map((t) => [t, Object.fromEntries(who.map(([w]) => [w, from.tiers[t]?.[w] ?? null]))])) }) }} />
          </Field>
        </div>
      )}
      <div className="adm-tiers" style={{ '--n': who.length }}>
        <div className="adm-tier th"><span>Amount (MMK)</span>{who.map(([k, label, need]) => <span key={k}><span>{label}{need && <b className="req">*</b>}</span>
          <button type="button" className="btn ghost xs" title={`Use the T1 ${label} in every tier`} onClick={() => fill(k)}><ChevronsDown size={12} />T1 to all</button></span>)}</div>
        {TIERS.map((t) => (
          <div key={t} className="adm-tier">
            <span><b>{t}</b><small className="muted">{limitOf(o, t)}</small></span>
            {who.map(([k, label, need]) => <SearchSelect key={k} value={row.tiers[t]?.[k] ?? ''} options={people(o, item.was?.tiers[t]?.[k], need ? null : 'No step')} placeholder={need ? `Choose…` : 'No step'} onChange={(v) => pick(t, k, v)} />)}
          </div>
        ))}
      </div>
      {error && <div className="alert bad" role="alert">{error}</div>}
    </Modal>
  )
}

/* ---------- Check a route: which approvers does a form get? Nothing is saved ---------- */
export function CheckRoute() {
  const { call } = useAdmin()
  const { d, error, load } = useArea('marketing')
  const [f, setF] = useState({ kind: 'SUPPORTING', branch: 'HO', expenseFor: 'PG', expenseType: '', department: '', principal: '', brand: '', budgetSource: 'Principal Claims', supplier: '', currency: 'MMK', amount: '' })
  const [out, setOut] = useState(null)
  const set = (patch) => setF((x) => ({ ...x, ...patch }))
  const fixed = f.kind === 'MARKETING' && f.expenseType && f.expenseType !== 'Marketing' ? d?.rows.find((r) => r.bu === f.expenseFor && r.expense_type === f.expenseType) : null
  const principal = fixed?.principal ?? f.principal, brand = fixed?.brand ?? f.brand
  const ready = f.kind === 'SUPPLIER' ? !!f.supplier : !!(f.expenseType && Number(f.amount.replace(/,/g, '')) > 0 && (f.kind !== 'MARKETING' || (principal && brand)))
  const body = ready ? JSON.stringify({ ...f, branch: f.kind === 'SUPPLIER' ? 'HO' : f.branch, amount: Number(f.amount.replace(/,/g, '')), principal, brand, pairs: [{ principal, brand }] }) : ''
  useEffect(() => {
    if (!body) { setOut(null); return undefined }
    let on = true
    const t = setTimeout(async () => { const r = await call('data/route', JSON.parse(body)); if (on) setOut({ body, ...r }) }, 250)
    return () => { on = false; clearTimeout(t) }
  }, [body, call])
  if (!d) return <Loading error={error} load={load} />
  const o = d.options, office = f.branch === 'HO' ? 'HO' : 'BR'
  const types = o.types.filter((t) => t.kind === f.kind && t.office === office && t.bu === f.expenseFor && t.active).map((t) => t.name)
  const mkt = d.rows.filter((r) => r.bu === f.expenseFor && r.expense_type === 'Marketing')
  return (
    <div className="adm-two">
      <section className="card section">
        <div className="grid g2">
          <Field as="div" label="Form type" className="span3"><div><Segmented value={f.kind} options={[{ value: 'SUPPORTING', label: 'Supporting' }, { value: 'MARKETING', label: 'Marketing' }, { value: 'SUPPLIER', label: 'Supplier' }]} onChange={(kind) => set({ kind, expenseType: '' })} /></div></Field>
          {f.kind === 'SUPPLIER' ? <Field as="div" label="Supplier" className="span3"><SearchSelect value={f.supplier} options={o.suppliers} onChange={(supplier) => set({ supplier })} /></Field> : <>
            <Field as="div" label="Branch"><SearchSelect value={f.branch} options={o.branches.filter((b) => b.active).map((b) => ({ value: b.code, label: b.name }))} onChange={(branch) => set({ branch, ...((branch === 'HO') !== (f.branch === 'HO') && { expenseType: '' }) })} /></Field>
            <Field as="div" label="Expense for"><div><Segmented size="sm" value={f.expenseFor} options={COMPANY} onChange={(expenseFor) => set({ expenseFor, expenseType: '', principal: '', brand: '' })} /></div></Field>
            <Field as="div" label="Expense type"><SearchSelect value={f.expenseType} options={types} onChange={(expenseType) => set({ expenseType })} /></Field>
            {f.kind === 'SUPPORTING' && <Field as="div" label="Requester department"><SearchSelect value={f.department} options={LISTS.departments} onChange={(department) => set({ department })} /></Field>}
            {f.kind === 'MARKETING' && <Field as="div" label="Charged to"><SearchSelect value={f.budgetSource} options={LISTS.budgetSource} onChange={(budgetSource) => set({ budgetSource })} /></Field>}
            {f.kind === 'MARKETING' && f.expenseType === 'Marketing' && <>
              <Field as="div" label="Principal"><SearchSelect value={f.principal} options={uniq(mkt.map((r) => r.principal))} onChange={(p) => set({ principal: p, brand: '' })} /></Field>
              <Field as="div" label="Brand"><SearchSelect value={f.brand} options={mkt.filter((r) => r.principal === f.principal).map((r) => r.brand)} onChange={(b) => set({ brand: b })} /></Field></>}
            <Field label="Amount"><input className="input mono" inputMode="numeric" value={f.amount} onChange={(e) => set({ amount: e.target.value.replace(/[^\d.]/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',') })} /></Field>
            <Field as="div" label="Currency"><SearchSelect value={f.currency} options={LISTS.currency.map((c) => c.value)} onChange={(currency) => set({ currency })} /></Field></>}
        </div>
      </section>
      <section className="card section">
        <h3 className="h3">Approvers</h3>
        {!body ? <p className="muted small">Fill in the form to see who approves.</p> : !out || out.body !== body ? <Spinner label="Checking…" />
          : out.error ? <div className="alert bad">{out.error}</div> : !out.steps.length ? <div className="alert warn">No approval route for this form.</div> : <ChainTimeline steps={out.steps} preview />}
      </section>
    </div>
  )
}
