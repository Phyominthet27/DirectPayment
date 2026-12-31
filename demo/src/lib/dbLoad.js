// 31-Dec-26  Requests from the database (server/dbApprovals.mjs), so everybody sees the same requests and the same step.
// No database in .env -> { db: false }: the demo keeps its requests in this browser as before.
import { USERS, linesSummary, usesLines } from '../data'
import { aiRow, call } from './dbSave'

// the form's lists and rules; since = the version we have -> { same: true } when nothing changed
export const dbLists = (since) => call('/api/db/lists', { since })

const iso = (v) => (v ? new Date(v).toISOString() : null)
const num = (v) => (v == null ? null : Number(v))
const payMode = (x) => (Number(x.pay_percent) < 100 && Number(x.invoice_amount) > 0
  ? { payMode: 'part', payPct: String(Number(x.pay_percent)), invoiceAmount: String(Number(x.invoice_amount)) } : { payMode: 'full', payPct: '' })
// the columns a request (Supplier form) and a sub-expense line share
const shared = (x) => ({
  glCode: x.gl_code || '', glName: x.gl_name || '', glEdited: !!x.gl_edited, glDefault: x.gl_default || '',
  ...(x.gl_edited_by && { glEditedBy: x.gl_edited_by, glEditedAt: iso(x.gl_edited_at) }),
  subExpense: x.sub_expense || '', currency: x.currency || 'MMK', amount: num(x.amount), amountText: x.amount_text || '', ...payMode(x),
  paymentType: x.payment_type || '', payeeName: x.payee_name || '', bank: x.payee_bank || '', bankAccount: x.payee_bank_account || '',
  cashierBank: x.cashier_bank || null, cashierBankAccount: x.cashier_bank_account || null, bankChangedBy: x.bank_changed_by || null, bankChangedAt: iso(x.bank_changed_at),
  bankChangeReason: x.bank_change_reason || null,
  payService: x.pay_service || '', payPhone: x.pay_phone || '', description: x.description || '', principal: x.principal || '', brand: x.brand || '',
})

// one request from the server -> the shape every screen uses
export function fromDb({ request: r, lines, steps, files, history, ai, filesSaved }) {
  const sup = r.kind === 'SUPPLIER'
  const ls = lines.map((l) => ({ id: `L${l.line_no}`, lineNo: l.line_no, ...shared(l), supplier: l.supplier_name || '', branch: l.branch_code || r.branch_code }))
  const sums = usesLines(r.kind) && ls.length ? linesSummary(ls) : {}
  return {
    formId: r.form_id, dbId: Number(r.request_id), kind: r.kind, status: r.status, branch: r.branch_code, tier: r.tier || null, routeSource: 'db',
    expenseFor: r.expense_for || '', expenseType: r.expense_type || '', paymentFor: r.payment_for || '', billTo: r.bill_to || '', budgetSource: r.budget_source || '',
    supplier: sup ? r.supplier_name || '' : '', supplierName: sup ? '' : r.supplier_name || '',
    ...shared(r), ...sums, amount: num(r.amount), currency: r.currency, lines: usesLines(r.kind) ? ls : undefined,
    requesterId: USERS.find((u) => u.email === r.requester_email)?.id || null, requesterName: r.requester_name, requesterEmail: r.requester_email,
    requesterPosition: r.requester_position || '', department: r.department || '', ccEmails: r.cc_emails || '',
    submittedAt: iso(r.submitted_at), ...(r.copied_from_form && { copiedFrom: r.copied_from_form }),
    ...(r.status === 'CANCELLED' && { cancelledAt: iso(r.cancelled_at), cancelledBy: r.cancelled_by_name, cancelReason: r.cancel_reason }),
    attachments: files.map((f) => ({ name: f.file_name, size: Number(f.size_bytes) || 0, type: f.content_type, group: f.file_group === 'OTHER' ? 'other' : 'voucher' })),
    filesSaved, ...(ai && { aiCheck: ai }),
    steps: steps.map((s) => ({ stepNo: s.step_no, role: s.role, approverName: s.approver_name, approverEmail: s.approver_email || '', temp: s.temp_approver_name || '',
      forWhat: '', status: s.status, assignedAt: iso(s.assigned_at), actedAt: iso(s.acted_at), comment: s.remarks || null })),
    history: history.map((h) => ({ action: h.action, by: h.by_name || '', at: iso(h.at), comment: h.comment || null })),
  }
}

// -> { db: false } | { same: true } | { version, requests } | { error }
export const dbRequests = (since) => call('/api/db/requests', { since })
/* what an approver saves on a request: what = decide (with the Cashier's bank changes) | gl | ai-check -> { request } (as it is now) | { error } */
export const dbSaveOn = (what, r, user, body) => call(`/api/db/${what}`, { dbId: r.dbId, by: { name: user.name, email: user.email }, ...body })
  .catch((e) => ({ error: e.message }))
export const aiBody = (aiCheck, r) => ({ aiCheck: aiRow(aiCheck, r.amount, r.currency) })
