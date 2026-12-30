// 30-Dec-26  Supplier bank accounts from the database (dp.payee_banks, server/payeeBanks.mjs).
// No database in .env -> the sample BANKS of data.js, as before.
import { useEffect, useState } from 'react'
import { BANKS } from '../data'

const FAIL = 'Cannot load the supplier bank accounts.'
async function ask(url, body) {
  const res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined)
  const out = await res.json().catch(() => ({ error: FAIL }))
  if (!res.ok && !out.error) out.error = FAIL
  return out
}

// null = no database (sample list); throws when the database cannot answer
export async function fetchAccounts(suppliers) {
  const out = await ask('/api/db/payee-accounts', { suppliers })
  if (out.error) throw new Error(out.error)
  return out.db === false ? null : out.accounts
}

// supplier names to suggest; db = the server has a database
let namesOnce = null
export function usePayeeNames() {
  const [v, setV] = useState({ db: false, names: [] })
  useEffect(() => {
    let on = true
    namesOnce ??= ask('/api/db/payee-names').catch(() => ({ error: FAIL })).then((out) => {
      if (out.error) namesOnce = null                    // ask again next time
      return { db: out.db !== false, names: out.names || [] }
    })
    namesOnce.then((x) => { if (on) setV(x) })
    return () => { on = false }
  }, [])
  return v
}

/* accounts of one supplier -> { status: 'none' | 'loading' | 'sample' | 'db' | 'error', accounts, error }
   Never the accounts of the supplier typed before: until the new answer is here the list is empty. */
export function usePayeeAccounts(supplier) {
  const name = String(supplier || '').replace(/\s+/g, ' ').trim()
  const [v, setV] = useState({ name: null })
  useEffect(() => {
    let on = true
    const t = setTimeout(() => {
      fetchAccounts(name ? [name] : [])
        .then((accounts) => { if (on) setV({ name, status: !accounts ? 'sample' : name ? 'db' : 'none', accounts: accounts || [] }) })
        .catch((e) => { if (on) setV({ name, status: 'error', accounts: [], error: e.message || FAIL }) })
    }, name ? 300 : 0)
    return () => { on = false; clearTimeout(t) }
  }, [name])
  if (v.status === 'sample') return v
  return v.name === name ? v : { status: 'loading', accounts: [] }
}

const uniq = (a) => [...new Set(a)]
// Bank / account dropdowns for one supplier
export function bankChoices({ status, accounts }, bank) {
  if (status === 'sample') return { banks: Object.keys(BANKS), accts: (BANKS[bank] || []).map((a) => ({ value: a, label: a })) }
  const list = accounts.filter((a) => a.type === 'BANK')
  const nos = uniq(list.filter((a) => a.bank === bank).map((a) => a.accountNo))
  return {
    banks: uniq(list.map((a) => a.bank)),
    accts: nos.map((no) => {
      const same = list.filter((a) => a.bank === bank && a.accountNo === no)
      return { value: no, label: no, meta: [same.find((a) => a.holder)?.holder, uniq(same.map((a) => a.branch)).join(', ')].filter(Boolean).join(' · ') }
    }),
  }
}
export const holderOf = (accounts, bank, no) => accounts.find((a) => a.bank === bank && a.accountNo === no && a.holder)?.holder || ''
// another supplier: the payee chosen for the one before must not stay
export const NO_PAYEE = { payeeName: '', bank: '', bankAccount: '', payService: '', payPhone: '' }
