// 31-Dec-26  Requests from the database, and everything an approver saves: approve / reject, GL, Cashier's bank, AI check.
// So a request opened from an e-mail link on another PC shows the same form, and every approver sees the same step.
import fs from 'node:fs'
import path from 'node:path'
import { inTx, insertAiCheck } from './dbRequests.mjs'
import { checkPayeeBanks } from './payeeBanks.mjs'
import { queueMail } from './mail.mjs'

// TIMESTAMP columns are in the database's time zone: ::timestamptz makes them right whatever this server's zone is
const at = (t, ...cols) => cols.map((c) => `${t}.${c}::timestamptz AS ${c}`).join(', ')

async function rowsOf(c, ids, uploads) {
  if (!ids.length) return []
  const q = async (sql) => (await c.query(sql, [ids])).rows
  const reqs = await q(`SELECT r.*, ${at('r', 'submitted_at', 'finished_at', 'cancelled_at', 'gl_edited_at', 'bank_changed_at')},
                               (SELECT o.form_id FROM dp.requests o WHERE o.request_id = r.copied_from) AS copied_from_form
                          FROM dp.requests r WHERE r.request_id = ANY($1::bigint[]) ORDER BY r.submitted_at DESC, r.request_id DESC`)
  const lines = await q(`SELECT l.*, ${at('l', 'gl_edited_at', 'bank_changed_at')} FROM dp.request_lines l WHERE l.request_id = ANY($1::bigint[]) ORDER BY l.line_no`)
  const steps = await q(`SELECT s.*, ${at('s', 'assigned_at', 'acted_at')} FROM dp.steps s WHERE s.request_id = ANY($1::bigint[]) ORDER BY s.step_no`)
  const files = await q(`SELECT request_id, file_group, file_name, content_type, size_bytes FROM dp.files WHERE request_id = ANY($1::bigint[]) ORDER BY sort_order, file_id`)
  const history = await q(`SELECT h.request_id, h.action, h.by_name, h.comment, ${at('h', 'at')} FROM dp.history h
                            WHERE h.request_id = ANY($1::bigint[]) AND h.action <> 'Saved draft' ORDER BY h.history_id`)
  const ai = await q(`SELECT DISTINCT ON (request_id) request_id, result FROM dp.ai_checks WHERE request_id = ANY($1::bigint[]) ORDER BY request_id, check_id DESC`)
  const by = (list) => list.reduce((m, x) => m.set(x.request_id, [...(m.get(x.request_id) || []), x]), new Map())
  const [L, S, F, H] = [lines, steps, files, history].map(by)
  const A = new Map(ai.map((x) => [x.request_id, x.result]))
  return reqs.map((r) => ({ request: r, lines: L.get(r.request_id) || [], steps: S.get(r.request_id) || [], files: F.get(r.request_id) || [],
    history: H.get(r.request_id) || [], ai: A.get(r.request_id) || null,
    filesSaved: /^[A-Z0-9-]{3,40}$/.test(r.form_id || '') && fs.existsSync(path.join(uploads, r.form_id, 'files.json')) }))
}

/* Every submitted request. since = the version the browser has: { same: true } when nothing changed, so asking often is cheap.
   filesSeq: files are saved just after the submit, without touching the row */
export async function loadRequestsDb(db, uploads, since, filesSeq) {
  const { rows: [v] } = await db.query(
    `SELECT count(*) || '.' || COALESCE(extract(epoch FROM max(updated_at)), 0) AS v FROM dp.requests WHERE status <> 'DRAFT'`)
  const version = `${v.v}.${filesSeq}`
  if (since && since === version) return { same: true, version }
  const { rows } = await db.query(`SELECT request_id FROM dp.requests WHERE status <> 'DRAFT'`)
  return { version, requests: await rowsOf(db, rows.map((x) => x.request_id), uploads) }
}

const idOf = (p) => { const id = Number(p?.dbId); if (!(id > 0)) throw new Error('This request is not in the database'); return id }
const fresh = async (c, id, uploads) => ({ request: (await rowsOf(c, [id], uploads))[0] })
const who = (p) => { const e = String(p?.by?.email || '').trim(); if (!e) throw new Error('Pick a user first'); return e }

/* Approve / reject the waiting step (dp.decide_step), then the e-mails: next approver + requester.
   p.banks = the Cashier's other bank accounts [{ lineNo, bank, account, reason }] (user 31-Dec-26): saved together with the
   approval, all or nothing; with a reject they are not saved.
   TRUE at the end = no real login yet: the demo users decide for the approver and THEIR demo e-mail is recorded */
export const decideDb = (db, uploads, p) => inTx(db, async (c) => {
  const id = idOf(p), stepNo = Number(p.stepNo) || 0
  const { rows: [{ ok }] } = await c.query(`SELECT to_regprocedure('dp.decide_step(bigint,integer,boolean,character varying,text,boolean)') IS NOT NULL AS ok`)
  if (!ok) throw new Error('Approvals are not set up in the database (run db/01h_dp_upgrade_v131.sql)')
  if (p.approve === true && Array.isArray(p.banks) && p.banks.length) {
    const { rows: [r] } = await c.query('SELECT * FROM dp.requests WHERE request_id = $1 FOR UPDATE', [id])
    const { rows: [s] } = await c.query(`SELECT step_no FROM dp.steps WHERE request_id = $1 AND status = 'PENDING' ORDER BY step_no LIMIT 1`, [id])
    // decided by somebody else in the meantime: dp.decide_step below says so
    if (r?.status === 'IN_APPROVAL' && s?.step_no === stepNo) for (const b of p.banks) await changeBank(c, r, b, p)
  }
  const { rows: [{ status }] } = await c.query('SELECT dp.decide_step($1, $2, $3, $4, $5, TRUE) AS status',
    [id, stepNo, p.approve === true, who(p), p.comment || null])
  await queueMail(c, id, status === 'IN_APPROVAL' ? 'APPROVED' : status, { stepNo, comment: String(p.comment || '').trim() })
  return fresh(c, id, uploads)
})

/* GL and Cashier's bank: dp.change_* only let the step's approver do it. The demo users act for that approver;
   the history row keeps the demo user's own e-mail. */
async function asApprover(c, id, p, fn, more = '') {
  const me = who(p)
  const { rows: [s] } = await c.query(`SELECT approver_email FROM dp.steps WHERE request_id = $1 AND status = 'PENDING'`, [id])
  const { rows: [h] } = await c.query('SELECT COALESCE(max(history_id), 0) AS last FROM dp.history WHERE request_id = $1', [id])
  await fn(s?.approver_email || '')
  await c.query('UPDATE dp.history SET by_email = $3, comment = comment || $4 WHERE request_id = $1 AND history_id > $2', [id, h.last, me, more])
}

export const changeGlDb = (db, uploads, p) => inTx(db, async (c) => {
  const id = idOf(p)
  await asApprover(c, id, p, (email) => (p.lineNo
    ? c.query('SELECT dp.change_line_gl($1, $2, $3, $4)', [id, Number(p.lineNo), p.glCode, email])
    : c.query('SELECT dp.change_request_gl($1, $2, $3)', [id, p.glCode, email])))
  return fresh(c, id, uploads)
})

// one bank change of the Cashier: b = { lineNo (null = Supplier form), bank, account, reason }, r = the request's row
async function changeBank(c, r, b, p) {
  const id = r.request_id, lineNo = Number(b.lineNo) || null, reason = String(b.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 500) || null
  const { rows: [l] } = lineNo ? await c.query('SELECT * FROM dp.request_lines WHERE request_id = $1 AND line_no = $2', [id, lineNo]) : { rows: [r] }
  if (!l) throw new Error(`This request has no line ${b.lineNo}`)
  if (b.bank === (l.cashier_bank || l.payee_bank) && b.account === (l.cashier_bank_account || l.payee_bank_account)) return      // as it is
  const back = b.bank === l.payee_bank && b.account === l.payee_bank_account
  // the requester's own account again is always fine; another one must be a switched-on account of the same supplier
  if (!back) {
    const pay = { ...l, payee_bank: b.bank, payee_bank_account: b.account }
    try { await checkPayeeBanks(c, lineNo ? r : pay, lineNo ? [pay] : []) }
    catch (e) { throw new Error(e.message.replace(/^Not ready to submit\. /, '')) }
  }
  await asApprover(c, id, p, (email) => (lineNo
    ? c.query('SELECT dp.change_line_bank($1, $2, $3, $4, $5)', [id, lineNo, b.bank, b.account, email])
    : c.query('SELECT dp.change_request_bank($1, $2, $3, $4)', [id, b.bank, b.account, email])), reason ? ` · Reason: ${reason}` : '')
  if (!('bank_change_reason' in l)) return                  // db/01j_dp_upgrade_v133.sql not run: the reason is only in the history
  await c.query(`UPDATE ${lineNo ? 'dp.request_lines' : 'dp.requests'} SET bank_change_reason = $2 WHERE request_id = $1${lineNo ? ' AND line_no = $3' : ''}`,
    [id, back ? null : reason, ...(lineNo ? [lineNo] : [])])
}

// the approver's "Check with AI": information only
export const aiCheckDb = (db, uploads, p) => inTx(db, async (c) => {
  const id = idOf(p)
  await insertAiCheck(c, id, 'APPROVER', who(p), p.by.name, p.aiCheck)
  await c.query('UPDATE dp.requests SET updated_at = now() WHERE request_id = $1', [id])
  return fresh(c, id, uploads)
})
