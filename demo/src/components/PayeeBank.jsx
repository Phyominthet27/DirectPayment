/* Payee of a Bank Transfer / Cheque (30-Dec-26): the supplier's own accounts from dp.payee_banks.
   value / onChange = the sub-expense line or the Supplier form. */
import { useId } from 'react'
import { Field, SearchSelect } from './ui'
import { bankChoices, holderOf, usePayeeAccounts } from '../lib/payeeBanks'

export default function PayeeBankFields({ value, supplier, onChange }) {
  const data = usePayeeAccounts(supplier)
  const { status, accounts } = data
  const { banks, accts } = bankChoices(data, value.bank)
  const db = status === 'db'
  const holder = db ? holderOf(accounts, value.bank, value.bankAccount) : ''
  // the account holder is the payee name; without one the requester types it
  const pick = (bank, bankAccount) => {
    const next = db ? holderOf(accounts, bank, bankAccount) : ''
    onChange({ bank, bankAccount, ...(next ? { payeeName: next } : holder ? { payeeName: '' } : {}) })
  }
  const pickBank = (bank) => { const a = bankChoices(data, bank).accts; pick(bank, a.length === 1 ? a[0].value : '') }
  const gone = db && value.bankAccount && !accts.some((a) => a.value === value.bankAccount)
  const problem = status === 'error' ? data.error
    : gone ? 'The saved account is not in this supplier’s list. Choose again.'
    : db && !banks.length ? 'No bank account is ready for this supplier. Ask Finance to add or check it.' : null
  return (
    <>
      <Field label="Payee's bank" required error={problem} hint={status === 'sample' ? 'Sample list' : null}>
        <SearchSelect value={value.bank} options={banks} disabled={!banks.length} onChange={pickBank}
          placeholder={status === 'none' ? 'Fill the supplier first' : status === 'loading' ? 'Loading…' : banks.length ? 'Choose bank…' : 'No account'} />
      </Field>
      <Field label="Payee's bank account" required>
        <SearchSelect value={value.bankAccount} disabled={!accts.length} options={accts}
          placeholder={value.bank && banks.length ? 'Choose account…' : 'Choose the bank first'} onChange={(no) => pick(value.bank, no)} />
      </Field>
      <Field label="Payee name" required hint={holder ? 'Account holder' : null}>
        <input className="input" value={value.payeeName || ''} readOnly={!!holder && value.payeeName === holder} onChange={(e) => onChange({ payeeName: e.target.value })} />
      </Field>
    </>
  )
}

/* Payment type "Pay": the supplier's saved wallet numbers. Choosing one fills service, phone and payee name. */
export function SavedWallet({ value, supplier, onChange }) {
  const { status, accounts } = usePayeeAccounts(supplier)
  const list = status === 'db' ? accounts.filter((a) => a.type === 'WALLET') : []
  if (!list.length) return null
  const opts = [...new Map(list.map((a) => [`${a.bank}|${a.accountNo}`, a])).entries()]
    .map(([k, a]) => ({ value: k, label: `${a.bank} · ${a.accountNo}`, meta: [a.holder, a.branch].filter(Boolean).join(' · ') }))
  return (
    <Field label="Saved wallet number" className="span3">
      <SearchSelect value={`${value.payService}|${value.payPhone}`} options={opts} placeholder="Choose, or type the number below…"
        onChange={(k) => {
          const [payService, payPhone] = k.split('|')
          onChange({ payService, payPhone, payeeName: holderOf(list, payService, payPhone) })
        }} />
    </Field>
  )
}

/* Supplier box of a sub-expense line: free text, with the names that have saved accounts as suggestions */
export function SupplierInput({ names, ...props }) {
  const id = useId()
  return (
    <>
      <input className="input" list={id} autoComplete="off" {...props} />
      <datalist id={id}>{names.map((n) => <option key={n.name} value={n.name}>{n.branches}</option>)}</datalist>
    </>
  )
}
