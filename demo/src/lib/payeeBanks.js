// 30-Dec-26  Supplier bank accounts from the database (dp.payee_banks, server/payeeBanks.mjs).
// No database in .env -> the sample BANKS of data.js, as before.
import { useEffect, useState } from 'react'
import { BANKS, branchName } from '../data'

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

const oneSpace = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
// supplier names to suggest; db = the server has a database, failed = it could not answer
let namesOnce = null
const asking = new Set()                                  // open forms: ask again after an admin changed the accounts
export const forgetPayeeNames = () => { namesOnce = null; asking.forEach((ask) => ask()) }
export function usePayeeNames() {
  const [v, setV] = useState({ db: false, names: [] })
  useEffect(() => {
    let on = true
    const load = () => {
      const mine = namesOnce ??= ask('/api/db/payee-names').catch(() => ({ error: FAIL })).then((out) => {
        if (out.error) namesOnce = null                  // ask again next time
        return { db: out.db !== false, failed: !!out.error, names: out.names || [] }
      })
      mine.then((x) => { if (on && (namesOnce === mine || x.failed)) setV(x) })
    }
    load(); asking.add(load)
    return () => { on = false; asking.delete(load) }
  }, [])
  return v
}

// the suppliers saved for one branch: a line only suggests those of its own Branch (user 30-Dec-26)
export const namesIn = (names, branch) => names.filter((n) => n.branches.includes(branch))
/* The line's Branch changed. A saved supplier the new branch does not have is cleared; one it has keeps its name but the
   payee is chosen again (another branch = other accounts). A shop typed by hand is in no list and stays as it is. */
export function branchChange({ db, names }, supplier, branch) {
  const same = names.filter((n) => oneSpace(n.name) === oneSpace(supplier))
  if (!db || !same.length) return { branch }
  return { branch, ...NO_PAYEE, ...(!namesIn(same, branch).length && { supplier: '' }) }
}

const uniq = (a) => [...new Set(a)]
export const inBranch = (accounts, branch) => (branch ? accounts.filter((a) => a.branch === branch) : accounts)
// why a supplier has no bank account to choose; accounts = all of the supplier's accounts, in any branch
export function noAccountText(accounts, branch, who = 'this supplier') {
  const other = uniq(accounts.filter((a) => a.type === 'BANK' && a.branch !== branch).map((a) => branchName(a.branch)))
  return branch && other.length ? `The bank account of ${who} is saved for ${other.join(', ')}, not ${branchName(branch)}. Check the Branch, or ask Finance.`
    : `No bank account is ready for ${who}. Ask Finance to add or check it.`
}

/* accounts of one supplier -> { status: 'none' | 'loading' | 'sample' | 'db' | 'error', accounts, all, error }
   branch given (a sub-expense line) = only the accounts saved for that branch; all = every branch.
   Never the accounts of the supplier typed before: until the new answer is here the list is empty. */
export function usePayeeAccounts(supplier, branch) {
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
  const now = v.status === 'sample' || v.name === name ? v : { status: 'loading', accounts: [] }
  return { ...now, all: now.accounts, accounts: inBranch(now.accounts, branch) }
}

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
