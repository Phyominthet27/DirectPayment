// 31-Dec-26  E-mail notifications (db/01h_dp_upgrade_v131.sql).
//   Submit / Edit      -> the FIRST approver of the route only
//   Approve            -> the next approver + the requester
//   Reject / Paid      -> the requester
// queueMail writes the e-mails into dp.email_log in the same transaction as the submit / decision; flushMail sends them
// after the commit. So a mail problem never stops a payment request, and nothing is sent for a request that was not saved.
// Settings in .env (never sent to the browser):
//   APP_URL                     the address people open, e.g. https://payment.example.com  (used by the "Open form" button)
//   MAIL_FROM                   the sender, e.g. Direct Payment <noreply@example.com>
//   MAIL_HOST, MAIL_PORT, MAIL_USER, MAIL_PASSWORD             a normal mail server (SMTP), or
//   MAIL_M365_TENANT, MAIL_M365_CLIENT_ID, MAIL_M365_SECRET    Microsoft 365 (app with the Mail.Send permission)
import nodemailer from 'nodemailer'

const URL_MARK = '{{APP_URL}}'           // put in when the e-mail is sent, so "Send again" uses today's address
const NOTE_MARK = '<!--TEST-NOTE-->'
const MAX_TRIES = 3

const one = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim()
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const money = (n, cur) => `${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${cur || 'MMK'}`
const roleOf = (role) => String(role || '').replace(/\s*\(.*\)$/, '')
export const isEmail = (s) => /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(String(s || '')) && String(s).length <= 254
const isDemo = (s) => /\.(local|test|invalid|localhost)$/i.test(String(s || ''))     // the website's demo users have no mailbox
const KIND = { SUPPORTING: 'Supporting', MARKETING: 'Marketing', SUPPLIER: 'Supplier' }

/* ---------------- how e-mails leave: settings of this server ---------------- */
export function mailServer(env) {
  const from = one(env.MAIL_FROM || env.MAIL_USER)
  const address = (from.match(/<([^>]+)>/)?.[1] || from).trim()
  const m365 = !!(env.MAIL_M365_TENANT || env.MAIL_M365_CLIENT_ID || env.MAIL_M365_SECRET)
  const missing = [
    ...(m365 ? ['MAIL_M365_TENANT', 'MAIL_M365_CLIENT_ID', 'MAIL_M365_SECRET'].filter((k) => !env[k]) : env.MAIL_HOST ? [] : ['MAIL_HOST']),
    ...(isEmail(address) ? [] : ['MAIL_FROM']),
  ]
  const appUrl = one(env.APP_URL).replace(/\/+(#\/?)?$/, '')
  return { ready: !missing.length, missing, via: m365 ? 'Microsoft 365' : 'SMTP', host: m365 ? '' : one(env.MAIL_HOST), from, address,
    appUrl: appUrl || `http://localhost:${Number(env.PORT) || 5190}`, appUrlSet: /^https?:\/\/\S+$/i.test(appUrl) }
}

let smtp = null, smtpKey = ''
function smtpOf(env) {
  const port = Number(env.MAIL_PORT) || 587
  const key = [env.MAIL_HOST, port, env.MAIL_USER, env.MAIL_PASSWORD].join('\n')
  if (key !== smtpKey) {
    smtp?.close()
    smtp = nodemailer.createTransport({
      host: env.MAIL_HOST, port, secure: port === 465, requireTLS: port === 587,       // the password never goes over an open line
      ...(env.MAIL_USER && { auth: { user: env.MAIL_USER, pass: env.MAIL_PASSWORD || '' } }),
      connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
    })
    smtpKey = key
  }
  return smtp
}

let token = null
async function m365Token(env) {
  const key = [env.MAIL_M365_TENANT, env.MAIL_M365_CLIENT_ID, env.MAIL_M365_SECRET].join('\n')
  if (token?.key === key && token.until > Date.now()) return token.value
  const res = await fetch(`${env.MAIL_M365_LOGIN_URL || 'https://login.microsoftonline.com'}/${encodeURIComponent(env.MAIL_M365_TENANT)}/oauth2/v2.0/token`, {
    method: 'POST', signal: AbortSignal.timeout(20_000),
    body: new URLSearchParams({ client_id: env.MAIL_M365_CLIENT_ID, client_secret: env.MAIL_M365_SECRET, grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default' }),
  })
  const out = await res.json().catch(() => ({}))
  if (!res.ok || !out.access_token) throw new Error(`Microsoft 365 sign-in: ${one(out.error_description || out.error || `HTTP ${res.status}`).slice(0, 300)}`)
  token = { key, value: out.access_token, until: Date.now() + (Number(out.expires_in) || 3600) * 1000 - 120_000 }
  return token.value
}

async function deliver(env, server, { to, subject, html, text }) {
  if (server.via === 'SMTP') { await smtpOf(env).sendMail({ from: server.from, to, subject, html, text }); return }
  const res = await fetch(`${env.MAIL_M365_GRAPH_URL || 'https://graph.microsoft.com'}/v1.0/users/${encodeURIComponent(server.address)}/sendMail`, {
    method: 'POST', signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Bearer ${await m365Token(env)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { subject, body: { contentType: 'HTML', content: html }, toRecipients: [{ emailAddress: { address: to } }] }, saveToSentItems: false }),
  })
  if (!res.ok) {
    if (res.status === 401) token = null
    const out = await res.json().catch(() => ({}))
    throw new Error(`Microsoft 365: ${one(out.error?.message || `HTTP ${res.status}`).slice(0, 300)}`)
  }
}

/* ---------------- what the e-mail says ---------------- */
const row = (k, v) => (v ? `<tr><td style="padding:6px 12px 6px 0;color:#667085;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="padding:6px 0;color:#101828">${esc(v)}</td></tr>` : '')

function build({ r, lines, steps, files }, { audience, headline, detail, role }) {
  const total = money(r.amount, r.currency)
  const overview = [
    ['Form number', r.form_id], ['Form type', KIND[r.kind] || r.kind], ['Amount', total], ['Requester', [r.requester_name, r.requester_position].filter(Boolean).join(' · ')],
    ['Department', r.department], ['Branch', r.branch_name || r.branch_code], ['Payment for', r.payment_for], ['Expense for', r.expense_for],
    ['Expense type', r.expense_type], ['Charged to', r.budget_source], ['Supplier', r.supplier_name], ['Payment type', r.payment_type],
    ['Description', r.description], ['Attachments', files ? `${files} file${files > 1 ? 's' : ''}` : ''],
  ].filter(([, v]) => v)
  const shown = lines.slice(0, 15), more = lines.length - shown.length
  const flow = steps.map((s) => ({ APPROVED: '✔', PENDING: '➜', REJECTED: '✖' }[s.status] || '·') + ` ${s.role} – ${s.approver_name}`)
  const link = `${URL_MARK}/#/requests/${encodeURIComponent(r.form_id)}?for=${encodeURIComponent(audience === 'APPROVER' ? roleOf(role) : 'requester')}`
  const td = 'padding:8px 10px;border-top:1px solid #eaecf0;vertical-align:top'
  const html = `<!doctype html><html><body style="margin:0;background:#f4f5f9;font-family:'Segoe UI',Arial,sans-serif;font-size:14px;color:#101828">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#fff;border:1px solid #e4e7ec;border-radius:12px">
<tr><td style="padding:22px 26px 0">${NOTE_MARK}
<div style="color:#4f46e5;font-size:12px;font-weight:600">Direct Payment Request</div>
<div style="font-size:19px;font-weight:700;margin:6px 0">${esc(headline)}</div>
<div style="color:#475467">${esc(detail)}</div></td></tr>
<tr><td style="padding:18px 26px 4px"><a href="${esc(link)}" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;font-weight:600;padding:11px 22px;border-radius:8px">Open form</a></td></tr>
<tr><td style="padding:10px 26px"><table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px">${overview.map(([k, v]) => row(k, v)).join('')}</table></td></tr>
${shown.length ? `<tr><td style="padding:6px 26px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;border:1px solid #eaecf0;border-top:0">
${shown.map((l) => `<tr><td style="${td}"><b>${esc(l.sub_expense || `Line ${l.line_no}`)}</b><br><span style="color:#667085">${esc([l.supplier_name, l.payment_type, l.description].filter(Boolean).join(' · '))}</span></td><td align="right" style="${td};white-space:nowrap">${esc(money(l.amount, l.currency))}</td></tr>`).join('')}
${more > 0 ? `<tr><td colspan="2" style="${td};color:#667085">and ${more} more in the form</td></tr>` : ''}</table></td></tr>` : ''}
<tr><td style="padding:12px 26px 6px;color:#475467;font-size:13px"><b>Approval flow</b><br>${flow.map(esc).join('<br>')}</td></tr>
<tr><td style="padding:10px 26px 22px;color:#98a2b3;font-size:12px">If the button does not work, open this address:<br><a href="${esc(link)}" style="color:#4f46e5;word-break:break-all">${esc(link)}</a><br>This is an automatic email. Please do not reply.</td></tr>
</table></td></tr></table></body></html>`
  const text = [headline, detail, '', `Open form: ${link}`, '', ...overview.map(([k, v]) => `${k}: ${v}`), '',
    ...shown.map((l) => `- ${[l.sub_expense, l.supplier_name, l.payment_type, l.description].filter(Boolean).join(' · ')}: ${money(l.amount, l.currency)}`),
    ...(more > 0 ? [`- and ${more} more in the form`] : []), '', 'Approval flow:', ...flow].join('\n')
  return { html, text }
}

/* ---------------- put the e-mails of one event in dp.email_log (inside the caller's transaction) ---------------- */
let hasTables = false                                  // a database without 01h still works, without e-mails
export async function mailTables(c) {
  hasTables ||= (await c.query(`SELECT to_regclass('dp.email_log') IS NOT NULL AND to_regclass('dp.email_settings') IS NOT NULL AS ok`)).rows[0].ok
  return hasTables
}

// event: SUBMITTED | RESUBMITTED | APPROVED | REJECTED | PAID; stepNo = the step that was decided
export async function queueMail(c, requestId, event, { stepNo = null, comment = null } = {}) {
  await c.query('SAVEPOINT mail')
  try {
    if (await mailTables(c)) await queue(c, requestId, event, stepNo, comment)
    await c.query('RELEASE SAVEPOINT mail')
  } catch (e) {                                        // the request / decision is saved anyway
    await c.query('ROLLBACK TO SAVEPOINT mail')
    console.log(`[mail] ${event} of request ${requestId}: ${e.message}`)
  }
}

async function queue(c, requestId, event, stepNo, comment) {
  const { rows: [set] } = await c.query('SELECT * FROM dp.email_settings WHERE id = 1')
  if (!set?.is_on) return
  const { rows: [r] } = await c.query('SELECT * FROM dp.requests WHERE request_id = $1', [requestId])
  const { rows: lines } = await c.query('SELECT * FROM dp.request_lines WHERE request_id = $1 ORDER BY line_no', [requestId])
  const { rows: steps } = await c.query('SELECT * FROM dp.steps WHERE request_id = $1 ORDER BY step_no', [requestId])
  const { rows: [{ n: files }] } = await c.query('SELECT count(*)::int AS n FROM dp.files WHERE request_id = $1', [requestId])
  const about = { r, lines, steps, files }
  const add = async (m) => {
    const { html, text } = build(about, m)
    await c.query(`INSERT INTO dp.email_log (request_id, form_id, audience, event, step_no, to_name, to_email, subject, body_html, body_text)
                   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [requestId, r.form_id, m.audience, event, m.stepNo ?? null, m.name, one(m.email) || null, one(m.subject).slice(0, 300), html, text])
  }
  const total = money(r.amount, r.currency)
  const next = steps.find((s) => s.status === 'PENDING')

  // the approver whose turn it is now (and the person standing in for them, who may decide too); nobody further down the route
  if (set.to_approver && next && ['SUBMITTED', 'RESUBMITTED', 'APPROVED'].includes(event)) {
    const people = [{ name: next.approver_name, email: next.approver_email },
      ...(next.temp_approver_email ? [{ name: next.temp_approver_name, email: next.temp_approver_email }] : [])]
    const again = event === 'RESUBMITTED' ? ' The requester changed it and sent it again.' : ''
    for (const p of people) {
      await add({ audience: 'APPROVER', stepNo: next.step_no, role: next.role, ...p,
        subject: `Approval needed: ${r.form_id} · ${total} · ${r.requester_name}`,
        headline: `${r.form_id} is waiting for your approval`,
        detail: `Dear ${p.name || next.role}, ${r.requester_name} asks to pay ${total}. Your step: ${next.role} (${next.step_no} of ${steps.length}).${again}` })
    }
  }
  const done = steps.find((s) => s.step_no === stepNo)
  if (set.to_requester && done && ['APPROVED', 'REJECTED', 'PAID'].includes(event)) {
    const by = `${done.approver_name} (${done.role})`
    const words = { APPROVED: [`Approved by ${done.role}: ${r.form_id} · ${total}`, `${r.form_id} was approved by ${done.role}`, `Approved by ${by}.${next ? ` It now waits for ${next.approver_name} (${next.role}).` : ''}`],
      REJECTED: [`Rejected: ${r.form_id} · ${total}`, `${r.form_id} was rejected`, `Rejected by ${by}.`],
      PAID: [`Paid: ${r.form_id} · ${total}`, `${r.form_id} is approved and paid`, `Completed by ${by}. All steps are finished.`] }[event]
    const why = comment ? (event === 'REJECTED' ? ` Reason: ${comment}` : ` Remarks: ${comment}`) : ''
    await add({ audience: 'REQUESTER', name: r.requester_name, email: r.requester_email,
      subject: words[0], headline: words[1], detail: `Dear ${r.requester_name}, ${words[2]}${why}` })
  }
}

/* ---------------- send what is waiting ---------------- */
// the e-mail as it leaves (also the admin page's "View")
export function finish(env, m, testFor = null) {
  const server = mailServer(env)
  const note = testFor ? `<div style="background:#fffaeb;border:1px solid #fedf89;color:#93370d;border-radius:8px;padding:9px 12px;margin-bottom:14px;font-size:13px">Test mode: this email is for ${esc(testFor)}</div>` : ''
  return { subject: `${testFor ? `[TEST for ${one(testFor)}] ` : ''}${m.subject}`,
    html: m.body_html.replaceAll(URL_MARK, () => esc(server.appUrl)).replace(NOTE_MARK, () => note),
    text: `${testFor ? `Test mode: this email is for ${testFor}\n\n` : ''}${m.body_text.replaceAll(URL_MARK, () => server.appUrl)}` }
}
export const personOf = (m) => [m.to_name, m.to_email && `<${m.to_email}>`].filter(Boolean).join(' ') || 'nobody'

const end = (db, id, status, note, sentTo = null) => db.query(
  `UPDATE dp.email_log SET status = $2::varchar, note = $3, sent_to = $4, sent_at = CASE WHEN $2::varchar = 'SENT' THEN now() END WHERE email_id = $1`, [id, status, note, sentTo])

async function sendOne(db, env, m) {
  const { rows: [set] } = await db.query('SELECT * FROM dp.email_settings WHERE id = 1')
  const isTest = m.audience === 'TEST'
  if (!isTest) {
    if (!set.is_on || !(m.audience === 'APPROVER' ? set.to_approver : set.to_requester)) return end(db, m.email_id, 'SKIPPED', 'Switched off on the admin page')
    if (m.audience === 'APPROVER') {
      const { rows: [s] } = await db.query('SELECT status FROM dp.steps WHERE request_id = $1 AND step_no = $2', [m.request_id, m.step_no])
      if (s?.status !== 'PENDING') return end(db, m.email_id, 'SKIPPED', 'This step is not waiting any more')
    }
  }
  const redirect = !isTest && set.test_only
  const to = redirect ? set.test_to : m.to_email
  if (!isEmail(to)) return end(db, m.email_id, 'FAILED', redirect ? 'No test address on the admin page' : `No valid email address for ${m.to_name || 'this person'}`)
  if (isDemo(to)) return end(db, m.email_id, 'SKIPPED', 'Demo user: no real mailbox')
  const server = mailServer(env)
  if (!server.ready) return end(db, m.email_id, 'FAILED', `The mail server is not set up: ${server.missing.join(', ')} missing in .env`)
  try {
    await deliver(env, server, { to, ...finish(env, m, redirect ? personOf(m) : null) })
  } catch (e) {
    const why = one(e.message).slice(0, 500)
    console.log(`[mail] ${m.form_id || 'test'} (${m.audience}): ${why}`)
    if (isTest || m.attempts >= MAX_TRIES) return end(db, m.email_id, 'FAILED', why, to)
    return db.query(`UPDATE dp.email_log SET status = 'QUEUED', note = $2, next_try_at = now() + interval '1 minute' * attempts WHERE email_id = $1`, [m.email_id, why])
  }
  return end(db, m.email_id, 'SENT', null, to)
}

// SKIP LOCKED: two servers on one database never send the same e-mail twice.
// SENDING for over 10 minutes = the server stopped in the middle: tried again
export async function flushMail(db, env) {
  if (!db || !(await mailTables(db))) return
  for (;;) {
    const { rows } = await db.query(
      `UPDATE dp.email_log SET status = 'SENDING', attempts = attempts + 1, claimed_at = now()
        WHERE email_id IN (SELECT email_id FROM dp.email_log
                            WHERE (status = 'QUEUED' AND next_try_at <= now()) OR (status = 'SENDING' AND claimed_at < now() - interval '10 minutes')
                            ORDER BY email_id LIMIT 5 FOR UPDATE SKIP LOCKED)
        RETURNING *`)
    if (!rows.length) return
    for (const m of rows.sort((a, b) => a.email_id - b.email_id)) await sendOne(db, env, m)
  }
}
// after a submit / decision: do not make the person wait for the mail server
export const flushSoon = (db, env) => { flushMail(db, env).catch((e) => console.log(`[mail] ${e.message}`)) }

let timer = null
export function startMailer(getDb, env) {
  if (timer) return
  timer = setInterval(() => flushSoon(getDb(), env), 60_000)      // the tries that failed, and what a restart left behind
  timer.unref()
}
