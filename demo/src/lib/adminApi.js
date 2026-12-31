// 31-Dec-26  Calls of the admin pages (server/admin.mjs, server/masterData.mjs). The server refuses everything without the
// admin session; hiding a menu here is only for tidiness.
import { createContext, useCallback, useContext, useEffect, useState } from 'react'

const TOKEN = 'dp-admin-token'
export const adminToken = () => { try { return sessionStorage.getItem(TOKEN) || '' } catch { return '' } }
export const keepAdminToken = (t) => { try { if (t) sessionStorage.setItem(TOKEN, t); else sessionStorage.removeItem(TOKEN) } catch { /* ignore */ } }

export async function adminApi(path, token, body) {
  const res = await fetch(`/api/admin/${path}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Admin-Token': token || '' },
    ...(body && { body: JSON.stringify(body) }) })
  const out = await res.json().catch(() => ({ error: `HTTP ${res.status}` }))
  return res.ok || out.error ? out : { ...out, error: `HTTP ${res.status}` }
}

export const AdminCtx = createContext(null)            // { token, signOut, call(path, body) }
export const useAdmin = () => useContext(AdminCtx)

// one table of the setup data: { d: { rows, options }, error, load, save }
export function useArea(area) {
  const { call } = useAdmin()
  const [got, setGot] = useState({})
  const load = useCallback(async () => {
    const out = await call(`data/${area}`)
    if (out.signIn) return
    setGot(out.db === false ? { area, error: 'This website has no database (DB_HOST in .env is empty), so there is nothing to manage here.' }
      : out.error ? (g) => ({ ...(g.area === area ? g : {}), area, error: out.error }) : { area, d: out })
  }, [area, call])
  useEffect(() => { load() }, [load])
  const save = async (path, body) => {
    const out = await call(`data/${path}`, body)
    if (!out.error) await load()
    return out
  }
  return { ...(got.area === area ? got : {}), load, save }
}
