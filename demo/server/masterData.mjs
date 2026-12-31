// 31-Dec-26  Admin pages for the setup data: supplier banks, approvers, approval routes, GL accounts, branches ...
// Only called from adminApi AFTER the admin sign-in is checked. Table and column names come from the lists below, never from
// the browser. Every change is checked, saved in one transaction and written to dp.admin_log (db/01i_dp_upgrade_v132.sql).
import { dbRoute } from './db.mjs'
import { inTx } from './dbRequests.mjs'
import { isEmail } from './mail.mjs'

const NOT_SET_UP = 'Changes are not possible yet: run db/01i_dp_upgrade_v132.sql on the database, then refresh.'
const TIERS = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6']

export class Refused extends Error {}                   // a problem the admin can solve; the text is shown as it is
const no = (msg) => { throw new Refused(msg) }

const oneLine = (v) => String(v ?? '').replace(/\s+/g, ' ').trim()
const keyOf = (v) => oneLine(v).toLowerCase()
const same = (a, b) => String(a ?? '') === String(b ?? '')

/* ---------- the tables with one row per item ---------- */
const text = (label, max, o) => ({ kind: 'text', label, max, ...o })
const email = (label, o) => ({ kind: 'email', label, max: 254, ...o })
const person = (label, o) => ({ kind: 'person', label, ...o })
const bool = (label) => ({ kind: 'bool', label })
const one = (label, of, o) => ({ kind: 'one', label, of, need: true, ...o })
const order = { kind: 'int', label: 'Order in the list' }
const gl = { kind: 'code', label: 'GL code', max: 30, need: true }
const need = { need: true }
const BU = ['PG', 'PDG'], IN_USE = bool('In use')

// key = the columns that find the row; they cannot be changed later (except on supplier banks, which have their own number)
const AREAS = {
  banks: {
    table: 'payee_banks', key: ['payee_bank_id'], auto: true, stamp: true, order: 'lower(supplier_name), branch_code, bank_name, account_no',
    more: 'source_row, updated_at::text AS updated_at',
    fields: { supplier_name: text('Supplier', 200, need), branch_code: { kind: 'branch', label: 'Branch', need: true }, account_type: one('Type', ['BANK', 'WALLET']),
      bank_name: text('Bank or wallet', 100, need), account_no: { kind: 'digits', label: 'Account number', max: 50, need: true },
      account_holder: text('Account holder', 200), bp_code: text('BP code', 20), check_note: { kind: 'note', label: 'Note', max: 2000 }, is_active: IN_USE },
    item: (r) => `${r.supplier_name} · ${r.branch_code} · ${r.bank_name} ${r.account_no}`,
    taken: 'This account is already saved for this supplier and branch',
    async check(c, v, old, bad) {
      if (/;/.test(v.supplier_name)) bad('The supplier name cannot contain “;”')
      if (v.account_type === 'WALLET') {
        const { rows } = await c.query(`SELECT 1 FROM dp.lists WHERE list_name = 'pay_service' AND value = $1 AND is_active`, [v.bank_name])
        if (!rows.length) bad('Choose the wallet service from the list')
        if (v.is_active && !/^09\d{7,9}$/.test(v.account_no)) bad('A wallet number must be a mobile number that starts with 09')
      }
      if (v.is_active && v.bank_name === 'Unknown bank') bad('Choose the real bank before you switch this account on')
      if (!old) {                                         // the same supplier written another way: keep the saved spelling
        const { rows } = await c.query(`SELECT supplier_name FROM dp.payee_banks WHERE lower(regexp_replace(btrim(supplier_name), '\\s+', ' ', 'g')) = $1 LIMIT 1`, [keyOf(v.supplier_name)])
        if (rows.length) v.supplier_name = rows[0].supplier_name
      }
      v.account_label = [v.bank_name, v.account_no, v.account_holder].filter(Boolean).join(' · ').slice(0, 200)
    },
  },
  contacts: {
    table: 'payee_contacts', key: ['supplier_name', 'branch_code', 'department'], stamp: true, order: 'lower(supplier_name), branch_code, department',
    fields: { supplier_name: text('Supplier', 200, need), branch_code: { kind: 'branch', label: 'Branch', need: true }, department: text('Department', 50),
      contact_person: text('Contact person', 200), contact_number: text('Phone', 200), email: text('Email', 500), bp_code: text('BP code', 20), company_reg_no: text('Company registration no.', 100) },
    item: (r) => [r.supplier_name, r.branch_code, r.department].filter(Boolean).join(' · '),
    taken: 'This supplier, branch and department already has a contact',
  },
  approvers: {
    table: 'approvers', key: ['approver_id'], stamp: true, order: 'lower(approver_name)',
    fields: { approver_name: text('Name', 200, need), approver_email: email('Email', need), temp_approver_name: text('Temporary approver', 200),
      temp_approver_email: email('Temporary approver’s email'), is_active: IN_USE },
    item: (r) => r.approver_name,
    async newKey(c) { return { approver_id: (await c.query('SELECT COALESCE(max(approver_id), 0) + 1 AS id FROM dp.approvers')).rows[0].id } },
    async check(c, v, old, bad) {
      if (!v.temp_approver_name !== !v.temp_approver_email) bad('A temporary approver needs a name and an email')
      if (v.temp_approver_email && keyOf(v.temp_approver_email) === keyOf(v.approver_email)) bad('The temporary approver must be somebody else')
      if (v.is_active && v.approver_email) {
        const { rows } = await c.query('SELECT approver_name FROM dp.approvers WHERE lower(approver_email) = lower($1) AND is_active AND approver_id <> $2 LIMIT 1', [v.approver_email, old?.approver_id || 0])
        if (rows.length) bad(`${rows[0].approver_name} already uses this email`)
      }
      if (old?.is_active && !v.is_active) {
        const n = Object.values((await usedIn(c))[old.approver_id] || {}).reduce((a, b) => a + b, 0)
        if (n) bad(`${old.approver_name} still approves in ${n} place${n > 1 ? 's' : ''}. Use “Give the routes to someone else” first`)
      }
    },
  },
  suppliers: {
    table: 'suppliers', key: ['supplier_name'], order: 'lower(supplier_name)',
    fields: { supplier_name: text('Supplier', 200, need), supplier_type: one('Local or import', ['LOCAL', 'IMPORT']), is_active: IN_USE },
    item: (r) => r.supplier_name, taken: 'This supplier is already in the list',
    async check(c, v, old, bad) {
      if (old) return
      const { rows } = await c.query('SELECT supplier_name FROM dp.suppliers WHERE lower(supplier_name) = lower($1) LIMIT 1', [v.supplier_name])
      if (rows.length) bad(`“${rows[0].supplier_name}” is already in the list`)
    },
  },
  gl: {
    table: 'sub_expense_types', key: ['bu', 'expense_type', 'sub_expense'], order: 'bu DESC, expense_type, sort_order, sub_expense', sortIn: ['bu', 'expense_type'],
    fields: { bu: one('Expense for', BU), expense_type: text('Expense type', 100, need), sub_expense: text('Sub expense', 100, need), gl_code: gl,
      gl_name: text('GL name', 200, need), sort_order: order, is_sample: bool('Sample code'), is_active: IN_USE },
    item: (r) => `${r.bu} · ${r.expense_type} · ${r.sub_expense}`, taken: 'This sub expense is already in the list',
    async check(c, v, old, bad) {
      if (old || !v.expense_type) return
      const { rows } = await c.query('SELECT 1 FROM dp.expense_types WHERE bu = $1 AND expense_type = $2 LIMIT 1', [v.bu, v.expense_type])
      if (!rows.length) bad(`${v.bu} has no expense type “${v.expense_type}”`)
    },
  },
  supplierGl: {
    table: 'supplier_gl', key: ['bu', 'supplier_name'], order: 'lower(supplier_name), bu',
    fields: { supplier_name: text('Supplier', 200, need), bu: one('Payment for', BU), gl_code: gl, gl_name: text('GL name', 200), is_active: IN_USE },
    item: (r) => `${r.supplier_name} · ${r.bu}`, taken: 'This supplier already has a GL account for this company',
    async check(c, v, old, bad) {
      if (old || !v.supplier_name) return
      const { rows } = await c.query('SELECT 1 FROM dp.suppliers WHERE supplier_name = $1', [v.supplier_name])
      if (!rows.length) bad('Choose a supplier from the supplier list')
    },
  },
  expenseTypes: {
    table: 'expense_types', key: ['kind', 'office', 'bu', 'expense_type'], order: 'kind DESC, office DESC, bu DESC, sort_order, expense_type', sortIn: ['kind', 'office', 'bu'],
    more: `CASE kind WHEN 'MARKETING' THEN EXISTS (SELECT 1 FROM dp.rule_marketing m WHERE m.bu = t.bu AND m.expense_type = t.expense_type)
                ELSE EXISTS (SELECT 1 FROM dp.rule_supporting s WHERE s.office = t.office AND s.bu = t.bu AND s.expense_type = t.expense_type) END AS has_route`,
    fields: { kind: one('Form type', ['SUPPORTING', 'MARKETING']), office: one('Office', ['HO', 'BR']), bu: one('Expense for', BU),
      expense_type: text('Expense type', 100, need), sort_order: order, is_active: IN_USE },
    item: (r) => `${r.kind === 'MARKETING' ? 'Marketing' : 'Supporting'} · ${r.office} · ${r.bu} · ${r.expense_type}`, taken: 'This expense type is already in the list',
  },
  branches: {
    table: 'branches', key: ['branch_code'], order: `branch_code <> 'HO', branch_name`,
    fields: { branch_code: text('Branch code', 10, need), branch_name: text('Branch name', 100, need), is_mini: bool('Mini branch'), bic_approver_id: person('Branch in charge'),
      mini_t2_approver_id: person('Mini branch: approver for T2'), mini_t3_approver_id: person('Mini branch: approver for T3 and above'),
      branch_account_name: text('Branch account', 200), branch_account_email: email('Branch account email'), ho_account_id: person('HO account'),
      cashier_name: text('Cashier', 200, need), cashier_email: email('Cashier email', need), cashier_email2: email('Second cashier email'), is_active: IN_USE },
    item: (r) => `${r.branch_name} (${r.branch_code})`, taken: 'This branch code is already used',
    check(c, v, old, bad) {
      if (!old && !/^[A-Z]{2,10}$/.test(v.branch_code)) bad('The branch code must be 2 to 10 capital letters')
      if (v.branch_code === 'HO') { if (!v.is_active) bad('Head Office cannot be switched off') } else if (!v.branch_account_name || !v.branch_account_email) bad('A branch needs a branch account name and email')
    },
  },
  supplierRoute: {
    table: 'rule_supplier', key: ['step_no', 'supplier_type'], order: `step_no, supplier_type DESC`, fixed: true, more: 'step_no, supplier_type, role',
    fields: { approver_id: person('Approver'), approver_name: text('Name', 200), approver_email: email('Email'), temp_approver_name: text('Temporary approver', 200), temp_approver_email: email('Second email') },
    item: (r) => `Supplier form · step ${r.step_no} ${r.role}${r.supplier_type === 'ALL' ? '' : ` (${r.supplier_type === 'LOCAL' ? 'local' : 'import'} suppliers)`}`,
    check(c, v, old, bad) {
      if (v.approver_id) for (const k of ['approver_name', 'approver_email', 'temp_approver_name', 'temp_approver_email']) v[k] = null
      else if (!v.approver_name || !v.approver_email) bad('Choose an approver, or type a name and an email')
    },
  },
  chargedTo: {
    table: 'rule_charged_to', key: ['budget_source'], order: 'budget_source', fixed: true, more: 'budget_source',
    fields: { acc_check_id: person('Account check', need), ar_from_rule: bool('AR principal check from the marketing route'), ar_check_id: person('AR principal check') },
    item: (r) => `Charged to ${r.budget_source}`,
    check(c, v) { if (v.ar_from_rule) v.ar_check_id = null },
  },
  permissions: {
    table: 'step_permissions', key: ['permission', 'role'], order: 'permission, role', fixed: true, stamp: true, by: 'updated_by', more: 'permission, role',
    fields: { is_allowed: bool('Allowed') },
    item: (r) => `${{ edit_gl: 'Change the GL account', edit_bank: 'Change the payee bank', export_all: 'Export all requests' }[r.permission] || r.permission} · ${r.role}`,
  },
}

/* ---------- the routes: one item = six rows, one per amount tier ---------- */
const ROLE = { dpt: 'Department approver', mgt: 'Management', acc: 'Account check', ar: 'AR principal check', fin: 'Finance' }
const ROUTES = {
  supporting: {
    table: 'rule_supporting', key: ['office', 'bu', 'expense_type', 'department'], who: { dpt: 'dpt_approver_id', mgt: 'mgt_approver_id', acc: 'acc_check_id', fin: 'fin_approver_id' },
    order: 'office DESC, bu DESC, expense_type, department, tier',
    item: (r) => ['Supporting', r.office, r.bu, r.expense_type, r.department].filter(Boolean).join(' · '),
    async checkNew(c, r) {
      if (!['HO', 'BR'].includes(r.office) || !BU.includes(r.bu)) no('Choose the office and Expense for')
      if (!['', 'Warehouse', 'Finance'].includes(r.department) || (r.department && r.expense_type !== 'Export Payment')) no('Only Export Payment has its own routes for Warehouse and Finance')
      await typeExists(c, `kind = 'SUPPORTING' AND office = $3 AND bu = $1 AND expense_type = $2`, [r.bu, r.expense_type, r.office])
    },
    empty: (k, r) => (k === 'dpt' || k === 'fin' ? true : k === 'acc' && r.office === 'BR' ? 'never' : false),
    stillUsed: `SELECT 1 FROM dp.expense_types t WHERE t.kind = 'SUPPORTING' AND t.office = $1 AND t.bu = $2 AND t.expense_type = $3 AND t.is_active
                   AND NOT EXISTS (SELECT 1 FROM dp.rule_supporting s WHERE s.office = $1 AND s.bu = $2 AND s.expense_type = $3 AND s.department <> $4)`,
  },
  marketing: {                                            // acc_check_id is not used by any route: "Charged to" decides the Account check
    table: 'rule_marketing', key: ['bu', 'expense_type', 'principal', 'brand'], who: { dpt: 'dpt_approver_id', mgt: 'mgt_approver_id', ar: 'ar_check_id', fin: 'fin_approver_id' },
    order: 'bu DESC, expense_type, lower(principal), lower(brand), tier', extra: { source_group: (r) => r.bu },
    item: (r) => ['Marketing', r.bu, r.expense_type, r.principal, r.brand].join(' · '),
    async checkNew(c, r) {
      if (!BU.includes(r.bu)) no('Choose Expense for')
      if (!r.principal || !r.brand) no('Type the principal and the brand')
      if (r.principal.length > 110 || r.brand.length > 210) no('The principal or brand name is too long')
      await typeExists(c, `kind = 'MARKETING' AND bu = $1 AND expense_type = $2`, [r.bu, r.expense_type])
      const { rows } = await c.query('SELECT principal, brand FROM dp.rule_marketing WHERE bu = $1 AND expense_type = $2 AND (expense_type <> $3 OR (lower(principal) = lower($4) AND lower(brand) = lower($5))) LIMIT 1',
        [r.bu, r.expense_type, 'Marketing', r.principal, r.brand])
      if (rows.length) no(r.expense_type === 'Marketing' ? `${rows[0].principal} / ${rows[0].brand} already has a route` : `${r.expense_type} has one route for every brand. Change that one`)
    },
    empty: (k) => (k === 'fin' ? 'was' : false),            // a few old routes have no Finance approver: they can be changed, not made
    stillUsed: `SELECT 1 FROM dp.expense_types t WHERE t.kind = 'MARKETING' AND t.bu = $1 AND t.expense_type = $2 AND t.is_active
                   AND NOT EXISTS (SELECT 1 FROM dp.rule_marketing m WHERE m.bu = $1 AND m.expense_type = $2 AND (m.principal, m.brand) <> ($3, $4))`,
  },
}
async function typeExists(c, where, args) {
  if (!args[1]) no('Choose the expense type')
  if (!(await c.query(`SELECT 1 FROM dp.expense_types WHERE ${where} LIMIT 1`, args)).rows.length) no(`“${args[1]}” is not an expense type of ${args[0]} there. Add it under Expense types first`)
}

/* ---------- where an approver is used: { id: { supporting: 3, branches: 1 } } (routes, not tiers) ---------- */
const USES = {
  supporting: ['rule_supporting', '(x.office, x.bu, x.expense_type, x.department)', ['dpt_approver_id', 'mgt_approver_id', 'acc_check_id', 'fin_approver_id']],
  marketing: ['rule_marketing', '(x.bu, x.expense_type, x.principal, x.brand)', ['dpt_approver_id', 'mgt_approver_id', 'ar_check_id', 'fin_approver_id']],
  branches: ['branches', 'x.branch_code', ['bic_approver_id', 'mini_t2_approver_id', 'mini_t3_approver_id', 'ho_account_id']],
  supplierRoute: ['rule_supplier', '(x.step_no, x.supplier_type)', ['approver_id']],
  chargedTo: ['rule_charged_to', 'x.budget_source', ['acc_check_id', 'ar_check_id']],
}
async function usedIn(c) {
  const { rows } = await c.query(Object.entries(USES).map(([area, [table, key, cols]]) =>
    `SELECT '${area}' AS area, p.id, count(DISTINCT ${key})::int AS n FROM dp.${table} x CROSS JOIN LATERAL (VALUES ${cols.map((k) => `(x.${k})`).join(', ')}) p(id) WHERE p.id IS NOT NULL GROUP BY p.id`).join(' UNION ALL '))
  const out = {}
  for (const r of rows) (out[r.id] ??= {})[r.area] = r.n
  return out
}

/* ---------- reading ---------- */
async function options(db) {
  const q = async (sql) => (await db.query(sql)).rows
  const [approvers, branches, types, wallets, banks, suppliers, tiers, [{ log }]] = await Promise.all([
    q(`SELECT approver_id AS id, approver_name AS name, approver_email AS email, is_active AS active FROM dp.approvers ORDER BY lower(approver_name)`),
    q(`SELECT branch_code AS code, branch_name AS name, is_active AS active FROM dp.branches ORDER BY branch_code <> 'HO', branch_name`),
    q(`SELECT kind, office, bu, expense_type AS name, is_active AS active FROM dp.expense_types ORDER BY sort_order, expense_type`),
    q(`SELECT value FROM dp.lists WHERE list_name = 'pay_service' AND is_active ORDER BY sort_order`),
    q(`SELECT bank_name AS value FROM dp.payee_banks WHERE account_type = 'BANK' AND bank_name <> 'Unknown bank' GROUP BY 1 ORDER BY count(*) DESC, 1`),
    q(`SELECT supplier_name AS name FROM dp.suppliers WHERE is_active ORDER BY lower(supplier_name)`),
    q(`SELECT currency, tier, max_amount::float8 AS max FROM dp.amount_tiers ORDER BY currency, tier`),
    q(`SELECT to_regclass('dp.admin_log') IS NOT NULL AS log`),
  ])
  return { approvers, branches, types, wallets: wallets.map((r) => r.value), banks: banks.map((r) => r.value), suppliers: suppliers.map((r) => r.name), tiers, canSave: log, ...(!log && { why: NOT_SET_UP }) }
}

const selectOf = (a) => `SELECT ${[...new Set([...a.key, ...Object.keys(a.fields)])].map((k) => `t.${k}`).join(', ')}${a.more ? `, ${a.more}` : ''} FROM dp.${a.table} t ORDER BY ${a.order}`
function grouped(rt, rows) {
  const out = new Map()
  for (const r of rows) {
    const k = rt.key.map((x) => r[x]).join('|')
    if (!out.has(k)) out.set(k, { ...Object.fromEntries(rt.key.map((x) => [x, r[x]])), tiers: {} })
    out.get(k).tiers[r.tier] = Object.fromEntries(Object.entries(rt.who).map(([w, col]) => [w, r[col]]))
  }
  return [...out.values()]
}
const LIMITS = 'SELECT currency, tier, max_amount::float8 AS max_amount FROM dp.amount_tiers ORDER BY currency, tier'
const byCurrency = (rows) => Object.values(rows.reduce((o, r) => { (o[r.currency] ??= { currency: r.currency })[r.tier] = r.max_amount; return o }, {})).map(({ T6: _open, ...r }) => r)

async function list(db, area) {
  if (area === 'log') {
    const { rows } = await db.query(`SELECT log_id::int AS id, changed_at::timestamptz AS at, changed_by AS by, area, action, item, before_row AS before, after_row AS after FROM dp.admin_log ORDER BY log_id DESC LIMIT 300`)
    return rows
  }
  if (area === 'tiers') return byCurrency((await db.query(LIMITS)).rows)
  if (ROUTES[area]) return grouped(ROUTES[area], (await db.query(`SELECT * FROM dp.${ROUTES[area].table} ORDER BY ${ROUTES[area].order}`)).rows)
  const { rows } = await db.query(selectOf(AREAS[area]))
  if (area !== 'approvers') return rows
  const used = await usedIn(db)
  return rows.map((r) => ({ ...r, used: used[r.approver_id] || {} }))
}

/* ---------- saving ---------- */
// one box -> the value for the table; throws in plain words
async function clean(c, f, raw, was) {
  const s = f.kind === 'note' ? String(raw ?? '').trim() : oneLine(raw)
  const empty = () => { if (f.need) no(`${f.label} is empty`); return null }
  if (f.kind === 'bool') return raw === true
  if (f.kind === 'digits') { const d = s.replace(/[\s-]/g, ''); if (!d) return empty(); if (!/^\d+$/.test(d)) no(`${f.label}: only digits`); if (d.length > f.max) no(`${f.label} is too long`); return d }
  if (!s) return empty()
  if (f.max && s.length > f.max) no(`${f.label} is too long (${f.max} characters at most)`)
  if (f.kind === 'one' && !f.of.includes(s)) no(`${f.label}: choose from the list`)
  if (f.kind === 'email' && !isEmail(s)) no(`${f.label} is not a valid email address`)
  if (f.kind === 'code' && !/^[0-9A-Za-z-]+$/.test(s)) no(`${f.label}: only letters, digits and “-”`)
  if (f.kind === 'int') { if (!/^\d{1,5}$/.test(s)) no(`${f.label} must be a whole number`); return Number(s) }
  if (f.kind === 'person') return personId(c, f.label, s, was)
  if (f.kind === 'branch' && !(await c.query('SELECT 1 FROM dp.branches WHERE branch_code = $1 AND (is_active OR branch_code = $2)', [s, was ?? ''])).rows.length) no(`${f.label}: choose from the list`)
  return s
}
async function personId(c, label, raw, was) {
  const id = /^\d{1,9}$/.test(String(raw)) ? Number(raw) : no(`${label}: choose from the list`)
  if (!(await c.query('SELECT 1 FROM dp.approvers WHERE approver_id = $1 AND (is_active OR approver_id = $2)', [id, was ?? 0])).rows.length) no(`${label}: this approver is switched off or missing`)
  return id
}

const names = async (c) => { const m = new Map((await c.query('SELECT approver_id, approver_name FROM dp.approvers')).rows.map((r) => [r.approver_id, r.approver_name])); return (id) => (id == null ? '' : `${m.get(id) || '?'} (${id})`) }
// a row in words, for the history: { "Bank": "KBZ Bank", "In use": "Yes" }
const inWords = (a, r, name) => r && Object.fromEntries(Object.entries(a.fields).map(([k, f]) => [f.label, f.kind === 'person' ? name(r[k]) : f.kind === 'bool' ? (r[k] ? 'Yes' : 'No') : String(r[k] ?? '')]))
const log = (c, by, area, action, item, before, after) => c.query('INSERT INTO dp.admin_log (changed_by, area, action, item, before_row, after_row) VALUES ($1, $2, $3, $4, $5, $6)',
  [by || null, area, action, item.slice(0, 500), before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null])

const CHANGED = 'Somebody else changed this in the meantime. Nothing was saved. Close this window and open it again.'
const where = (key) => key.map((k, i) => `${k} = $${i + 1}`).join(' AND ')

async function saveRow(c, area, { was, row }, by) {
  const a = AREAS[area], cols = Object.keys(a.fields)
  let old = null
  if (was) {
    old = (await c.query(`SELECT * FROM dp.${a.table} WHERE ${where(a.key)} FOR UPDATE`, a.key.map((k) => was[k]))).rows[0]
    if (!old || cols.some((k) => !same(old[k], was[k]))) no(CHANGED)
  } else if (a.fixed) no('Rows cannot be added here')

  const v = {}, problems = [], bad = (m) => problems.push(m)
  for (const k of cols) {
    if (old && a.key.includes(k)) { v[k] = old[k]; continue }
    try { v[k] = await clean(c, a.fields[k], row?.[k], old?.[k]) } catch (e) { if (!(e instanceof Refused)) throw e; bad(e.message) }
  }
  for (const k of a.key) if (a.fields[k] && v[k] === null) v[k] = ''                                                // department '' = any
  if (!problems.length) await a.check?.(c, v, old, bad)
  if (problems.length) no(`${problems.join('. ')}.`)
  if ('sort_order' in v && v.sort_order === null) {                                                                  // empty = last
    v.sort_order = (await c.query(`SELECT COALESCE(max(sort_order), 0) + 1 AS n FROM dp.${a.table} WHERE ${where(a.sortIn)}`, a.sortIn.map((k) => v[k]))).rows[0].n
  }
  if (old && cols.every((k) => same(old[k], v[k]))) return { unchanged: true }

  const name = await names(c)
  if (old) {
    const set = Object.keys(v).filter((k) => !a.key.includes(k))
    await c.query(`UPDATE dp.${a.table} SET ${set.map((k, i) => `${k} = $${a.key.length + i + 1}`).join(', ')}${a.stamp ? ', updated_at = now()' : ''}${a.by ? `, ${a.by} = $${a.key.length + set.length + 1}` : ''} WHERE ${where(a.key)}`,
      [...a.key.map((k) => old[k]), ...set.map((k) => v[k]), ...(a.by ? [by || 'admin'] : [])])
  } else {
    Object.assign(v, await a.newKey?.(c))
    const set = Object.keys(v)
    await c.query(`INSERT INTO dp.${a.table} (${set.join(', ')}) VALUES (${set.map((_, i) => `$${i + 1}`).join(', ')})`, set.map((k) => v[k]))
  }
  await log(c, by, area, old ? 'CHANGE' : 'ADD', a.item({ ...old, ...v }), inWords(a, old, name), inWords(a, v, name))
  return {}
}

const routeRows = async (c, rt, r) => (await c.query(`SELECT * FROM dp.${rt.table} WHERE ${where(rt.key)} ORDER BY tier FOR UPDATE`, rt.key.map((k) => r?.[k] ?? ''))).rows
const routeWords = (rt, tiers, name) => Object.fromEntries(TIERS.flatMap((t) => Object.keys(rt.who).map((w) => [`${t} ${ROLE[w]}`, name(tiers[t]?.[w])])))

async function saveRoute(c, area, { was, row }, by) {
  const rt = ROUTES[area]
  const key = was ? was : Object.fromEntries(rt.key.map((k) => [k, oneLine(row?.[k])]))
  const rows = await routeRows(c, rt, key)
  const old = grouped(rt, rows)[0]?.tiers
  if (was) {
    if (!old || TIERS.some((t) => Object.keys(rt.who).some((w) => !same(old[t]?.[w], was.tiers?.[t]?.[w])))) no(CHANGED)
  } else {
    if (old) no('This route is already in the list. Change that one.')
    await rt.checkNew(c, key)
  }
  const tiers = {}, problems = []
  for (const t of TIERS) {
    tiers[t] = {}
    for (const w of Object.keys(rt.who)) {
      const raw = row?.tiers?.[t]?.[w], before = old?.[t]?.[w], rule = rt.empty(w, key)
      if (raw === null || raw === undefined || raw === '') {
        if (rule === true || (rule === 'was' && !(old && before == null))) problems.push(`${t}: choose the ${ROLE[w]}`)
        tiers[t][w] = null
      } else if (rule === 'never') tiers[t][w] = before ?? null
      else try { tiers[t][w] = await personId(c, `${t} ${ROLE[w]}`, raw, before) } catch (e) { if (!(e instanceof Refused)) throw e; problems.push(e.message) }
    }
  }
  if (problems.length) no(`${problems.slice(0, 4).join('. ')}${problems.length > 4 ? ` (and ${problems.length - 4} more)` : ''}.`)
  const changed = TIERS.filter((t) => Object.keys(rt.who).some((w) => !same(old?.[t]?.[w], tiers[t][w])))
  if (old && !changed.length) return { unchanged: true }

  const cols = Object.entries(rt.who), extra = Object.entries(rt.extra || {})
  for (const t of old ? changed : TIERS) {
    const ids = cols.map(([w]) => tiers[t][w]), k = rt.key.map((x) => key[x])
    if (rows.some((r) => r.tier === t)) await c.query(`UPDATE dp.${rt.table} SET ${cols.map(([, col], i) => `${col} = $${k.length + i + 2}`).join(', ')} WHERE ${where(rt.key)} AND tier = $${k.length + 1}`, [...k, t, ...ids])
    else {
      const all = [...k, t, ...ids, ...extra.map(([, fn]) => fn(key))]
      await c.query(`INSERT INTO dp.${rt.table} (${[...rt.key, 'tier', ...cols.map(([, col]) => col), ...extra.map(([col]) => col)].join(', ')}) VALUES (${all.map((_, i) => `$${i + 1}`).join(', ')})`, all)
    }
  }
  const name = await names(c)
  await log(c, by, area, old ? 'CHANGE' : 'ADD', rt.item(key), old && routeWords(rt, old, name), routeWords(rt, tiers, name))
  return {}
}

async function removeRoute(c, area, { was }, by) {
  const rt = ROUTES[area]
  const old = grouped(rt, await routeRows(c, rt, was))[0]
  if (!old || TIERS.some((t) => Object.keys(rt.who).some((w) => !same(old.tiers[t]?.[w], was.tiers?.[t]?.[w])))) no(CHANGED)
  const key = rt.key.map((k) => old[k])
  if ((await c.query(rt.stillUsed, key)).rows.length) no(`“${old.expense_type}” is still on the form and this is its last route. Switch it off under Expense types first.`)
  await c.query(`DELETE FROM dp.${rt.table} WHERE ${where(rt.key)}`, key)
  await log(c, by, area, 'REMOVE', rt.item(old), routeWords(rt, old.tiers, await names(c)), null)
  return {}
}

async function saveTiers(c, { was, row }, by) {
  const cur = String(was?.currency || '')
  const old = byCurrency((await c.query(LIMITS)).rows).find((r) => r.currency === cur)
  const five = TIERS.slice(0, 5)
  if (!old || five.some((t) => !same(old[t], was[t]))) no(CHANGED)
  const v = five.map((t) => { const n = Number(String(row?.[t] ?? '').replace(/,/g, '')); if (!(n > 0) || n > 1e14) no(`${t} must be an amount above 0`); return Math.round(n * 100) / 100 })
  v.forEach((n, i) => { if (i && n <= v[i - 1]) no(`${five[i]} must be more than ${five[i - 1]}`) })
  if (five.every((t, i) => same(old[t], v[i]))) return { unchanged: true }
  for (const [i, t] of five.entries()) await c.query('UPDATE dp.amount_tiers SET max_amount = $3 WHERE currency = $1 AND tier = $2', [cur, t, v[i]])
  const words = (f) => Object.fromEntries(five.map((t, i) => [`${t} up to`, Number(f(t, i)).toLocaleString('en-US')]))
  await log(c, by, 'tiers', 'CHANGE', `Amount limits ${cur}`, words((t) => old[t]), words((_, i) => v[i]))
  return {}
}

// somebody leaves or changes job: every route of one approver goes to another
async function handOver(c, { from, to }, by) {
  const { rows } = await c.query('SELECT approver_id, approver_name, is_active FROM dp.approvers WHERE approver_id = ANY($1::int[])', [[from, to].filter((x) => /^\d{1,9}$/.test(String(x)))])
  const a = rows.find((r) => same(r.approver_id, from)), b = rows.find((r) => same(r.approver_id, to))
  if (!a || !b || a === b) no('Choose who gets the routes')
  if (!b.is_active) no(`${b.approver_name} is switched off`)
  const used = (await usedIn(c))[a.approver_id] || {}
  for (const [table, , cols] of Object.values(USES)) for (const col of table === 'rule_marketing' ? [...cols, 'acc_check_id'] : cols) await c.query(`UPDATE dp.${table} SET ${col} = $2 WHERE ${col} = $1`, [a.approver_id, b.approver_id])
  const moved = Object.values(used).reduce((x, y) => x + y, 0)
  if (!moved) return { unchanged: true }
  await log(c, by, 'approvers', 'CHANGE', `Routes of ${a.approver_name}`, { Approver: `${a.approver_name} (${a.approver_id})` }, { Approver: `${b.approver_name} (${b.approver_id})`, 'Places changed': String(moved) })
  return { moved }
}

/* parts = the address after /api/admin/data. GET :area | POST :area {was, row} | POST :area/remove {was} | POST approvers/handover | POST route
   -> [status, answer] */
export async function masterData(db, method, parts, body, by) {
  const [area, what] = parts
  const isRow = Object.hasOwn(AREAS, area || ''), isRoute = Object.hasOwn(ROUTES, area || '')
  const known = isRow || isRoute || area === 'tiers' || area === 'log'
  try {
    if (method === 'GET' && known && parts.length === 1) {
      const opts = await options(db)
      return [200, { db: true, rows: area === 'log' && !opts.canSave ? [] : await list(db, area), options: opts }]
    }
    if (method === 'POST' && area === 'route' && parts.length === 1) return [200, await dbRoute(db, body)]            // "Check a route": nothing is saved
    const run = method !== 'POST' ? null
      : parts.length === 1 && isRow ? (c) => saveRow(c, area, body, by)
        : parts.length === 1 && isRoute ? (c) => saveRoute(c, area, body, by)
          : parts.length === 1 && area === 'tiers' ? (c) => saveTiers(c, body, by)
            : parts.length === 2 && isRoute && what === 'remove' ? (c) => removeRoute(c, area, body, by)
              : parts.length === 2 && area === 'approvers' && what === 'handover' ? (c) => handOver(c, body, by) : null
    if (!run) return [404, { error: 'Not found' }]
    return [200, await inTx(db, async (c) => {
      if (!(await c.query(`SELECT to_regclass('dp.admin_log') IS NOT NULL AS ok`)).rows[0].ok) no(NOT_SET_UP)
      await c.query(`SELECT pg_advisory_xact_lock(hashtext('dp.admin'))`)                                              // one admin change at a time
      return run(c)
    })]
  } catch (e) {
    if (e instanceof Refused) return [422, { error: e.message }]
    if (e.code === '23505') return [422, { error: `${AREAS[area]?.taken || 'This is already in the list'}.` }]
    if (e.code === '42501') return [409, { error: NOT_SET_UP }]
    if (e.code === '42P01' || e.code === '42703') return [409, { error: 'This table is not set up in the database yet: run db/01g_dp_upgrade_v130.sql and db/01i_dp_upgrade_v132.sql.' }]
    console.log(`[admin] ${area}: ${e.message}`)
    return [502, { error: `Database: ${e.message}` }]
  }
}
