/* Small UI pieces, copied from Promotion Approval (frontend/src/components/ui.jsx) so the look is the same. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Search, X, CheckCircle2, AlertTriangle, Info, Loader2, Clock, XCircle } from 'lucide-react'
import { STATUS_META, fmtDateTime } from '../data'

/* ---------------- toast ---------------- */
const ToastCtx = createContext(() => {})
export const useToast = () => useContext(ToastCtx)
export function ToastProvider({ children }) {
  const [items, setItems] = useState([])
  const push = useCallback((msg, tone = 'good') => {
    const id = Math.random()
    setItems((x) => [...x, { id, msg, tone }])
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 3800)
  }, [])
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.tone}`}>
            {t.tone === 'bad' ? <AlertTriangle size={16} /> : t.tone === 'info' ? <Info size={16} /> : <CheckCircle2 size={16} />}
            <span>{t.msg}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}

/* ---------------- modal ---------------- */
export function Modal({ open, onClose, title, subtitle, children, footer, size = '' }) {
  useEffect(() => {
    if (!open) return
    const k = (e) => e.key === 'Escape' && onClose?.()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${size}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <div><h3>{title}</h3>{subtitle && <p className="muted">{subtitle}</p>}</div>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  )
}

/* ---------------- small bits ---------------- */
export function Spinner({ size = 16, label }) {
  return <span className="spinner"><Loader2 size={size} className="spin" />{label && <span>{label}</span>}</span>
}

export function StatusPill({ status }) {
  const m = STATUS_META[status] || { label: status, tone: 'neutral' }
  return <span className={`pill ${m.tone}`}><i className="dot" />{m.label}</span>
}

export function Empty({ icon: Icon = Info, title, children }) {
  return (
    <div className="empty">
      <div className="empty-icon"><Icon size={22} /></div>
      <div className="empty-title">{title}</div>
      {children && <div className="muted">{children}</div>}
    </div>
  )
}

// as="div" around a dropdown or a switch: a click on the label text must not press its first button
export function Field({ label, required, hint, error, children, className = '', as: Box = 'label' }) {
  return (
    <Box className={`field ${className}`}>
      <span className="field-label">{label}{required && <b className="req">*</b>}</span>
      {children}
      {error ? <span className="field-error">{error}</span> : hint && <span className="field-hint">{hint}</span>}
    </Box>
  )
}

export function Segmented({ value, options, onChange, size }) {
  return (
    <div className={`segmented ${size || ''}`} role="radiogroup">
      {options.map((o) => {
        const v = typeof o === 'string' ? o : o.value
        const l = typeof o === 'string' ? o : o.label
        return (
          <button type="button" key={v} role="radio" aria-checked={value === v}
            className={value === v ? 'on' : ''} onClick={() => onChange(v)}>
            {value === v && <Check size={14} />}{l}
          </button>
        )
      })}
    </div>
  )
}

function useOutside(ref, onOut) {
  useEffect(() => {
    const h = (e) => ref.current && !ref.current.contains(e.target) && onOut()
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [ref, onOut])
}

/* Searchable single select. options: strings or [{value,label,meta}]
   custom = a combo box: a value that is not in the list can be typed and used ("Use “…”", or Enter) */
export function SearchSelect({ value, options, onChange, placeholder = 'Select…', disabled, custom = false, emptyText = 'No match' }) {
  const opts = useMemo(() => options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o)), [options])
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const ref = useRef(null)
  useOutside(ref, useCallback(() => setOpen(false), []))
  const list = useMemo(() => {
    const s = q.trim().toLowerCase()
    return s ? opts.filter((o) => o.label.toLowerCase().includes(s) || (o.meta || '').toLowerCase().includes(s)) : opts
  }, [q, opts])
  const cur = opts.find((o) => o.value === value) || (custom && value ? { label: value } : undefined)
  useEffect(() => {
    if (!open) setQ('')
    else if (ref.current?.closest('.modal')) ref.current.querySelector('.ss-pop')?.scrollIntoView({ block: 'nearest' })   // the last box of a window
  }, [open])
  const typed = custom ? q.replace(/\s+/g, ' ').trim() : ''
  const exact = typed && opts.find((o) => o.label.toLowerCase() === typed.toLowerCase())
  const choose = (v) => { onChange(v); setOpen(false) }
  // Enter: the exact name, or the typed one when nothing matches; with several matches the user must click one
  const onKey = (e) => { if (custom && e.key === 'Enter' && typed) { e.preventDefault(); if (exact) choose(exact.value); else if (!list.length) choose(typed) } }
  return (
    <div className={`ss ${open ? 'open' : ''} ${disabled ? 'disabled' : ''}`} ref={ref}>
      <button type="button" className="ss-trigger input" disabled={disabled} onClick={() => setOpen((o) => !o)}>
        <span className={cur ? '' : 'placeholder'}>{cur ? cur.label : placeholder}</span>
        <ChevronDown size={16} />
      </button>
      {open && (
        <div className="ss-pop">
          <div className="ss-search"><Search size={15} /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder={custom ? 'Search or type a name…' : 'Search…'} /></div>
          <div className="ss-list">
            {list.length === 0 && <div className="ss-empty">{q.trim() ? 'No match' : emptyText}</div>}
            {list.map((o) => (
              <button type="button" key={o.value} className={`ss-opt ${o.value === value ? 'sel' : ''}`}
                onClick={() => choose(o.value)}>
                <span>{o.label}{o.meta && <small>{o.meta}</small>}</span>
                {o.value === value && <Check size={15} />}
              </button>
            ))}
            {typed && !exact && <button type="button" className="ss-opt" onClick={() => choose(typed)}><span>Use “{typed}” <small>not in the list</small></span></button>}
          </div>
        </div>
      )}
    </div>
  )
}

/* Vertical approval timeline (same as PAF). */
export function ChainTimeline({ steps, preview }) {
  if (!steps?.length) return <p className="muted small">Choose the form type to see who approves.</p>
  const icon = (s) => {
    if (preview) return <span className="tl-num">{s.stepNo}</span>
    if (s.status === 'APPROVED') return <CheckCircle2 size={18} />
    if (s.status === 'REJECTED') return <XCircle size={18} />
    if (s.status === 'PENDING') return <Clock size={18} />
    return <span className="tl-num">{s.stepNo}</span>
  }
  return (
    <ol className="timeline">
      {steps.map((s) => (
        <li key={s.stepNo} className={`tl ${preview ? '' : (s.status || '').toLowerCase()}`}>
          <div className="tl-mark">{icon(s)}</div>
          <div className="tl-body">
            <div className="tl-who">{s.approverName}</div>
            <div className="tl-role">{s.role}</div>
            {s.forWhat && <div className="tl-when">For {s.forWhat}</div>}
            {s.temp && <div className="tl-when">Away → temporary approver: {s.temp}</div>}
            {!preview && s.actedAt && <div className="tl-when">{s.status === 'APPROVED' ? 'Approved' : 'Rejected'} · {fmtDateTime(s.actedAt)}</div>}
            {!preview && s.status === 'CANCELLED' && <div className="tl-when">Cancelled</div>}
            {!preview && s.comment && <div className="tl-comment">“{s.comment}”</div>}
            {!preview && s.status === 'PENDING' && <div className="tl-when">Waiting since {fmtDateTime(s.assignedAt)}</div>}
          </div>
        </li>
      ))}
    </ol>
  )
}

/* Progress bar of the steps (from PAF Submissions page) */
export function Progress({ steps }) {
  return (
    <div className="progress" aria-label="Approval progress">
      {steps.map((s) => <span key={s.stepNo} className={`seg ${(s.status || '').toLowerCase()}`} title={`${s.role}: ${s.approverName} — ${s.status}`} />)}
    </div>
  )
}
