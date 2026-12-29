import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Printer } from 'lucide-react'
import RequestDetail from '../pages/RequestDetail'

/* Print several requests at once (user 29-Dec-26): tick them in the list, each one starts on a new page.
   Prints the same page as the Print button inside a request. */

// Ticked requests of the list on screen; a ticked request hidden by a tab / search is not printed
export function usePicked(list) {
  const [ids, setIds] = useState(() => new Set())
  const picked = list.filter((r) => ids.has(r.formId))
  const toggle = (id) => setIds((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n })
  const all = list.length > 0 && picked.length === list.length
  const toggleAll = () => setIds((s) => {
    const n = new Set(s)
    list.forEach((r) => (all ? n.delete(r.formId) : n.add(r.formId)))
    return n
  })
  return { ids, picked, toggle, all, toggleAll }
}

export function PickBox({ pick, formId }) {
  return <label className="pick-box no-print"><input type="checkbox" aria-label={`Select ${formId}`}
    checked={pick.ids.has(formId)} onChange={() => pick.toggle(formId)} /></label>
}

export default function PrintBar({ pick }) {
  const [printing, setPrinting] = useState(null)   // form ids being printed (fixed when the button is clicked)
  const n = pick.picked.length

  useEffect(() => {
    if (!printing) return undefined
    const done = () => setPrinting(null)
    window.addEventListener('afterprint', done)
    const t = setTimeout(() => window.print(), 50)   // timer: only one print window when React runs the effect twice (dev)
    return () => { clearTimeout(t); window.removeEventListener('afterprint', done) }
  }, [printing])

  return (
    <div className="pick-bar no-print">
      <label className="check-all">
        <input type="checkbox" checked={pick.all} onChange={pick.toggleAll}
          ref={(el) => { if (el) el.indeterminate = n > 0 && !pick.all }} />Select all</label>
      <button className="btn soft sm" disabled={!n} onClick={() => setPrinting(pick.picked.map((r) => r.formId))}>
        <Printer size={15} />Print selected{n > 0 && ` (${n})`}</button>
      {printing && createPortal(
        <div className="print-batch">
          {printing.map((id) => <div key={id} className="print-page"><RequestDetail printId={id} /></div>)}
        </div>, document.body)}
    </div>
  )
}
