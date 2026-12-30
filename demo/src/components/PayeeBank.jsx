/* Payee of a Bank Transfer / Cheque (30-Dec-26): the supplier's own accounts from dp.payee_banks.
   value / onChange = the sub-expense line or the Supplier form; branch = the line's Branch (Supplier form: none). */
import { Field, SearchSelect } from './ui'
import { bankChoices, holderOf, noAccountText, usePayeeAccounts } from '../lib/payeeBanks'

export default function PayeeBankFields({ value, supplier, branch, onChange }) {
  const data = usePayeeAccounts(supplier, branch)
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
    : db && !banks.length ? noAccountText(data.all, branch)
    : gone ? 'The saved account is not in this supplier’s list. Choose again.' : null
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
export function SavedWallet({ value, supplier, branch, onChange }) {
  const { status, accounts } = usePayeeAccounts(supplier, branch)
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

/* Supplier box of a sub-expense line (combo box, user 30-Dec-26): the suppliers saved for the line's Branch.
   A shop that is not in the list can be typed; ";" separates suppliers elsewhere, so it is not kept in a name. */
export function SupplierSelect({ names, value, disabled, onChange }) {
  return (
    <SearchSelect value={value} options={names.map((n) => n.name)} disabled={disabled} custom placeholder="Search supplier…"
      emptyText="No saved suppliers for this branch. Type the shop name."
      onChange={(v) => { const s = v.replace(/;/g, ','); if (s !== value) onChange(s) }} />
  )
}
