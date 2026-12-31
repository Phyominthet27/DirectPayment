// 31-Dec-26  The lists and rules the FORM uses, read from the database, so a change on the admin pages shows on the form.
// Same shape as the built-in copies (src/rules.json, src/suppliers.json, src/data.js); src/data.js applyDbLists() puts them in place.
// Everybody who opens the form gets this: no e-mail addresses and no account numbers here.

// changes with every save on the admin pages (dp.admin_log); '0' = nothing changed there yet, or 01i was not run
async function versionOf(db) {
  const { rows: [{ ok }] } = await db.query(`SELECT to_regclass('dp.admin_log') IS NOT NULL AS ok`)
  if (!ok) return '0'
  const { rows: [r] } = await db.query('SELECT COALESCE(max(log_id), 0) AS id, count(*) AS n FROM dp.admin_log')
  return `${r.id}-${r.n}`
}

const id = (v) => (v == null ? '' : String(v))

export async function formLists(db, since) {
  const version = await versionOf(db)                     // before the lists: a change made meanwhile is picked up next time
  if (since && since === version) return { same: true, version }
  const q = async (sql) => (await db.query(sql)).rows
  const [tierRows, people, sup, mkt, charged, steps, branches, suppliers, supGl, types, subs, permissions] = await Promise.all([
    q('SELECT currency, tier, max_amount::float8 AS max FROM dp.amount_tiers ORDER BY currency, tier'),
    q('SELECT approver_id AS id, approver_name AS name, temp_approver_name AS temp FROM dp.approvers'),
    q('SELECT * FROM dp.rule_supporting'),
    q('SELECT bu, expense_type, principal, brand, tier, dpt_approver_id, mgt_approver_id, acc_check_id, ar_check_id, fin_approver_id, source_group FROM dp.rule_marketing ORDER BY lower(principal), lower(brand), tier'),
    q('SELECT budget_source, acc_check_id, ar_from_rule, ar_check_id FROM dp.rule_charged_to'),
    q(`SELECT s.supplier_type, s.role, COALESCE(a.approver_name, s.approver_name) AS name, COALESCE(a.temp_approver_name, s.temp_approver_name) AS temp
         FROM dp.rule_supplier s LEFT JOIN dp.approvers a ON a.approver_id = s.approver_id ORDER BY s.step_no, s.supplier_type DESC`),
    q(`SELECT branch_code AS code, branch_name AS name, is_active AS active, is_mini, bic_approver_id, mini_t2_approver_id, mini_t3_approver_id, ho_account_id, branch_account_name, cashier_name
         FROM dp.branches ORDER BY branch_code <> 'HO', branch_name`),
    q('SELECT supplier_name AS name, supplier_type AS type FROM dp.suppliers WHERE is_active ORDER BY lower(supplier_name)'),
    q('SELECT bu, supplier_name, gl_code, gl_name FROM dp.supplier_gl WHERE is_active'),
    q('SELECT kind, office, bu, expense_type FROM dp.expense_types WHERE is_active ORDER BY sort_order, expense_type'),
    q('SELECT bu, expense_type, sub_expense, gl_code, gl_name, is_sample FROM dp.sub_expense_types WHERE is_active ORDER BY sort_order, sub_expense'),
    q('SELECT permission, role, is_allowed FROM dp.step_permissions'),
  ])

  const tiers = {}
  for (const t of tierRows) (tiers[t.currency] ??= {})[t.tier] = t.max
  const supporting = { HO: {}, BR: {} }
  for (const r of sup) (supporting[r.office][`${r.expense_type}|${r.bu}|${r.department}`] ??= {})[r.tier] = { dpt: id(r.dpt_approver_id), mgt: id(r.mgt_approver_id), acc: id(r.acc_check_id), fin: id(r.fin_approver_id) }
  const marketing = {}, marketingSourceBU = {}, principals = { PG: {}, PDG: {} }, fixedPrincipal = {}
  for (const r of mkt) {
    const k = `${r.bu}|${r.expense_type}|${r.principal}|${r.brand}`
    ;(marketing[k] ??= {})[r.tier] = { dpt: id(r.dpt_approver_id), mgt: id(r.mgt_approver_id), acc: id(r.acc_check_id), ar: id(r.ar_check_id), fin: id(r.fin_approver_id) }
    if (r.source_group !== r.bu) marketingSourceBU[k] = r.source_group
    if (r.expense_type !== 'Marketing') { fixedPrincipal[`${r.bu}|${r.expense_type}`] = { principal: r.principal, brand: r.brand }; continue }
    const brands = (principals[r.bu][r.principal] ??= [])
    if (!brands.includes(r.brand)) brands.push(r.brand)
  }
  const on = branches.filter((b) => b.active)
  const expenseTypes = {}
  for (const t of types) ((expenseTypes[`${t.kind}_${t.office}`] ??= { PG: [], PDG: [] })[t.bu] ??= []).push(t.expense_type)
  const subExpenses = {}
  for (const s of subs) (subExpenses[`${s.bu}|${s.expense_type}`] ??= []).push({ sub: s.sub_expense, glCode: s.gl_code, glName: s.gl_name, sample: s.is_sample })

  return {
    version,
    rules: { tiers, approvers: Object.fromEntries(people.map((p) => [p.id, { name: p.name, temp: p.temp || '' }])), supportingHO: supporting.HO, supportingBR: supporting.BR,
      marketing, marketingSourceBU, principals, fixedPrincipal,
      bic: Object.fromEntries(on.filter((b) => b.code !== 'HO').map((b) => [b.code, { branchName: b.name, mini: b.is_mini, bic: id(b.bic_approver_id), t2: id(b.mini_t2_approver_id), t3: id(b.mini_t3_approver_id),
        hoAcc: id(b.ho_account_id), hasBrAcc: !!b.branch_account_name, hasCashier: !!b.cashier_name, brAccName: b.branch_account_name || '', cashier: b.cashier_name }])),
      hoCashier: on.find((b) => b.code === 'HO')?.cashier_name || '' },
    chargedTo: Object.fromEntries(charged.map((c) => [c.budget_source, { acc: id(c.acc_check_id), ar: c.ar_from_rule ? 'rule' : id(c.ar_check_id) }])),
    supplierRoute: steps.map((s) => ({ role: s.role, approverName: s.name, temp: s.temp || '', for: s.supplier_type })),
    branches: on.map((b) => ({ value: b.code, label: b.name, meta: b.code === 'HO' ? 'Head Office' : 'Branch' })),
    branchNames: Object.fromEntries(branches.map((b) => [b.code, b.name])),      // switched-off branches too: old requests show their name
    suppliers, expenseTypes, subExpenses, permissions,
    supplierGl: Object.fromEntries(supGl.map((g) => [`${g.bu}|${g.supplier_name}`, { glCode: g.gl_code, glName: g.gl_name || '' }])),
  }
}
