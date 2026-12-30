// 30-Dec-26  Supplier bank accounts from dp.payee_banks (v1.30, db/01g_dp_upgrade_v130.sql).
// Only accounts that are switched on (is_active) are offered, and only those can be submitted.

const key = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
const SQL_KEY = `lower(regexp_replace(btrim(supplier_name), '\\s+', ' ', 'g'))`

async function read(db, sql, args) {
  try { return (await db.query(sql, args)).rows }
  catch (e) {
    // 42P01 / 42703 = the table or a column is missing
    if (e.code === '42P01' || e.code === '42703') throw new Error('Supplier bank accounts are not set up in the database (run db/01g_dp_upgrade_v130.sql)')
    throw e
  }
}

// supplier names for the suggestions while typing, each with its branches (no account numbers here)
export const payeeNames = async (db) => ({
  names: await read(db, `SELECT supplier_name AS name, array_agg(DISTINCT branch_code::text) AS branches
                           FROM dp.payee_banks WHERE is_active GROUP BY supplier_name ORDER BY supplier_name`),
})

// the accounts of the suppliers asked for
export async function payeeAccounts(db, suppliers) {
  const keys = [...new Set((Array.isArray(suppliers) ? suppliers : []).map(key).filter(Boolean))].slice(0, 200)
  if (!keys.length) return { accounts: [] }
  return {
    accounts: await read(db, `SELECT supplier_name AS supplier, branch_code AS branch, account_type AS type, bank_name AS bank,
                                     account_no AS "accountNo", account_holder AS holder
                                FROM dp.payee_banks WHERE is_active AND ${SQL_KEY} = ANY($1::text[])
                               ORDER BY supplier_name, bank_name, account_no`, [keys]),
  }
}

/* Before dp.submit_request: a Bank Transfer / Cheque must go to a switched-on account of that supplier.
   The form only offers those, but a draft or a copied request can hold an old one. Branch Marketing has no payee bank.
   A sub-expense line: the account must also be saved for the line's branch (user 30-Dec-26). The Supplier form has no such choice. */
export async function checkPayeeBanks(c, request, lines) {
  if (request.kind === 'MARKETING' && request.office === 'BR') return
  const pays = (request.kind === 'SUPPLIER' ? [{ ...request, branch_code: null, where: 'Payee bank' }]
    : (lines || []).map((l) => ({ ...l, where: `Sub expense line ${l.line_no}` })))
    .filter((x) => /^(Bank Transfer|Cheque)/.test(x.payment_type || '') && x.payee_bank_account)
  if (!pays.length) return
  const { accounts } = await payeeAccounts(c, pays.map((x) => x.supplier_name))
  const bad = pays.filter((x) => !accounts.some((a) => a.type === 'BANK' && key(a.supplier) === key(x.supplier_name)
    && (!x.branch_code || a.branch === x.branch_code) && a.bank === x.payee_bank && a.accountNo === x.payee_bank_account))
  if (bad.length) {
    throw new Error(`Not ready to submit. ${bad.map((x) => `${x.where}: ${x.payee_bank || 'the bank'} ${x.payee_bank_account} is not an active account of ${x.supplier_name || 'the supplier'}${x.branch_code ? ` for branch ${x.branch_code}` : ''}`).join('; ')}. Choose the account again.`)
  }
}
