// 31-Dec-26  Admin pages: e-mail notifications on / off (dp.email_settings), the list of e-mails (dp.email_log) and the setup data
// (masterData.mjs). Everything here except the sign-in itself needs an admin session: nobody else gets an answer.
// The website has no real login yet: "Demo Admin" is picked in the user list like the other demo users (user, 31-Dec-26).
// ADMIN_PASSWORD in .env (8 characters or more) = the admin is asked for it. Empty = no password: whoever opens the website can be the admin.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { finish, flushMail, isEmail, mailServer, mailTables, personOf } from './mail.mjs'
import { masterData } from './masterData.mjs'

const HOURS = 8
const sessions = new Map()                             // token -> { end, name }; a restart signs the admin out
let wrong = []                                         // times of wrong passwords
const hash = (s) => createHash('sha256').update(String(s)).digest()

// name = who it is, for the change history (everybody shares the one admin password)
export function adminLogin(env, password, name) {
  const real = String(env.ADMIN_PASSWORD || '')
  const now = Date.now()
  if (real) {
    if (real.length < 8) return [503, { error: 'ADMIN_PASSWORD in demo/.env is too short: use 8 characters or more, or leave it empty for no password. Then restart the website.' }]
    if (!password) return [401, { error: 'Type the admin password', needPassword: true }]
    wrong = wrong.filter((t) => now - t < 5 * 60_000)
    if (wrong.length >= 5) return [429, { error: 'Too many wrong passwords. Please wait 5 minutes.' }]
    if (!timingSafeEqual(hash(password), hash(real))) { wrong.push(now); return [401, { error: 'Wrong password' }] }
  }
  for (const [t, s] of sessions) if (s.end < now) sessions.delete(t)
  const token = randomBytes(32).toString('hex')
  sessions.set(token, { end: now + HOURS * 3600_000, name: String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 100) })
  return [200, { token }]
}
const adminOf = (req) => { const s = sessions.get(String(req.headers['x-admin-token'] || '')); return s && s.end > Date.now() ? s : null }

const LIST = `SELECT email_id::int AS id, form_id, audience, event, to_name, to_email, sent_to, subject, status, note, attempts,
                     created_at::timestamptz AS created_at, sent_at::timestamptz AS sent_at FROM dp.email_log`

async function state(db, env) {
  const { rows: [s] } = await db.query('SELECT is_on, to_approver, to_requester, test_only, test_to, updated_at::timestamptz AS updated_at FROM dp.email_settings WHERE id = 1')
  const { ready, missing, via, host, from, appUrl, appUrlSet } = mailServer(env)     // never the password
  const { rows } = await db.query(`${LIST} ORDER BY email_id DESC LIMIT 100`)
  return { db: true, settings: s, server: { ready, missing, via, host, from, appUrl, appUrlSet }, emails: rows }
}

// parts = the address after /api/admin
export async function adminApi(req, res, parts, { db, env, send, readJson }) {
  if (req.method === 'POST' && parts[0] === 'login') { const p = await readJson(req); return send(res, ...adminLogin(env, p.password, p.name)) }
  const admin = adminOf(req)
  if (!admin) return send(res, 401, { error: 'Please sign in', signIn: true })
  if (req.method === 'POST' && parts[0] === 'logout') { sessions.delete(req.headers['x-admin-token']); return send(res, 200, {}) }
  if (!db) return send(res, 200, { db: false })
  if (parts[0] === 'data') return send(res, ...(await masterData(db, req.method, parts.slice(1), req.method === 'POST' ? await readJson(req) : null, admin.name)))
  try {
    if (!(await mailTables(db))) return send(res, 409, { db: true, error: 'Email notifications are not set up in the database yet: run db/01h_dp_upgrade_v131.sql, then refresh.' })
    if (req.method === 'GET' && parts[0] === 'email' && parts.length === 1) return send(res, 200, await state(db, env))

    if (req.method === 'POST' && parts[0] === 'email' && parts.length === 1) {
      const p = await readJson(req)
      const flags = ['is_on', 'to_approver', 'to_requester', 'test_only']
      if (flags.some((k) => typeof p[k] !== 'boolean')) return send(res, 400, { error: 'Bad settings' })
      const testTo = String(p.test_to || '').trim() || null
      if (testTo && !isEmail(testTo)) return send(res, 422, { error: 'The test address is not a valid email address' })
      if (p.is_on && p.test_only && !testTo) return send(res, 422, { error: 'Type the test address first' })
      await db.query(`UPDATE dp.email_settings SET is_on = $1, to_approver = $2, to_requester = $3, test_only = $4, test_to = $5, updated_at = now() WHERE id = 1`,
        [...flags.map((k) => p[k]), testTo])
      return send(res, 200, await state(db, env))
    }

    // a test e-mail to one address: works also while notifications are off
    if (req.method === 'POST' && parts[0] === 'email' && parts[1] === 'test') {
      const to = String((await readJson(req)).to || '').trim()
      if (!isEmail(to)) return send(res, 422, { error: 'Type a valid email address' })
      const say = 'This is a test email from the Direct Payment admin page. The mail server works.'
      const { rows: [{ id }] } = await db.query(
        `INSERT INTO dp.email_log (audience, event, to_email, subject, body_html, body_text)
         VALUES ('TEST', 'TEST', $1, 'Direct Payment test email', $2, $3) RETURNING email_id AS id`,
        [to, `<!doctype html><html><body style="font-family:'Segoe UI',Arial,sans-serif;font-size:14px"><p>${say}</p></body></html>`, say])
      return send(res, 200, await sentNow(db, env, id))
    }

    const id = /^\d{1,15}$/.test(parts[1] || '') ? parts[1] : null
    if (id && parts[0] === 'email') {
      const { rows: [m] } = await db.query('SELECT * FROM dp.email_log WHERE email_id = $1', [id])
      if (!m) return send(res, 404, { error: 'Email not found' })
      if (req.method === 'GET' && parts.length === 2) {                                    // View
        const { rows: [s] } = await db.query('SELECT test_only FROM dp.email_settings WHERE id = 1')
        const { subject, html } = finish(env, m, m.audience !== 'TEST' && s.test_only ? personOf(m) : null)
        return send(res, 200, { subject, html })
      }
      if (req.method === 'POST' && parts[2] === 'send') {                                  // Send again
        const { rowCount } = await db.query(`UPDATE dp.email_log SET status = 'QUEUED', attempts = 0, note = NULL, next_try_at = now()
                                              WHERE email_id = $1 AND status <> 'SENDING'`, [id])
        if (!rowCount) return send(res, 409, { error: 'This email is being sent now' })
        return send(res, 200, await sentNow(db, env, id))
      }
    }
    return send(res, 404, { error: 'Not found' })
  } catch (e) {
    console.log(`[admin] ${e.message}`)
    return send(res, 502, { error: `Database: ${e.message}` })
  }
}

async function sentNow(db, env, id) {
  await flushMail(db, env)
  const { rows: [email] } = await db.query(`${LIST} WHERE email_id = $1`, [id])
  return { email }
}
