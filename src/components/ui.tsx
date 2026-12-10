import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AlertTriangle, X } from "lucide-react";

export interface ConfirmOptions { title: string; body?: React.ReactNode; items?: string[]; confirmLabel?: string; danger?: boolean }
type Confirm = (o: ConfirmOptions) => Promise<boolean>;
const Ctx = createContext<Confirm>(async () => false);

const FOCUSABLE = "a[href],button,input,select,textarea,[tabindex]";
/**
 * Modal behaviour for the element you attach the returned ref to: Tab stays inside it, Escape calls `onClose` (when given),
 * focus moves in when it opens and goes back to whatever opened it when it closes.
 */
export function useDialog<T extends HTMLElement>(onClose?: () => void) {
  const ref = useRef<T>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  // Read while rendering: an autoFocus field has already taken focus by the time effects run.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const items = () => [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(n => n.tabIndex >= 0 && !(n as HTMLButtonElement).disabled && n.getClientRects().length > 0);
    if (!el.contains(document.activeElement)) (items()[0] ?? el).focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && closeRef.current) { e.stopPropagation(); closeRef.current(); return; }
      if (e.key !== "Tab") return;
      const list = items();
      if (!list.length) { e.preventDefault(); return; }
      const first = list[0], last = list[list.length - 1], at = document.activeElement;
      if (e.shiftKey && (at === first || !el.contains(at))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (at === last || !el.contains(at))) { e.preventDefault(); first.focus(); }
    };
    el.addEventListener("keydown", key);
    return () => { el.removeEventListener("keydown", key); if (opener?.isConnected) opener.focus(); };
  }, [opener]);
  return ref;
}

type ConfirmState = ConfirmOptions & { resolve: (v: boolean) => void };
function ConfirmDialog({ state, done }: { state: ConfirmState; done: (v: boolean) => void }) {
  const ref = useDialog<HTMLDivElement>(() => done(false));
  const okRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { okRef.current?.focus(); }, []);
  return (
    <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && done(false)}>
      <div className="modal" ref={ref} role="alertdialog" aria-modal="true" aria-labelledby="confirm-title">
        <div className="modal-head"><div><div className="eyebrow">{state.danger ? "CONFIRM — HIGH RISK" : "CONFIRM"}</div><h2 id="confirm-title">{state.title}</h2></div>
          <button className="icon-btn" aria-label="Cancel" onClick={() => done(false)}><X size={18} /></button></div>
        {state.danger && <div className="unavailable" style={{ display: "flex", gap: 8 }}><AlertTriangle size={14} /> This cannot be undone from Project OS.</div>}
        {state.body && <div className="hint">{state.body}</div>}
        {state.items && state.items.length > 0 && <div className="confirm-list">{state.items.map(i => <div key={i}>{i}</div>)}</div>}
        <div className="modal-actions">
          <button className="secondary-btn" onClick={() => done(false)}>Cancel</button>
          <button ref={okRef} className={state.danger ? "danger-btn" : "primary-btn"} onClick={() => done(true)}>{state.confirmLabel ?? "Continue"}</button>
        </div>
      </div>
    </div>
  );
}

/** In-app replacement for window.confirm: explains the action, lists what it affects, focus-trapped, Esc cancels. */
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<ConfirmState | null>(null);
  // A second request while one is open cancels the first, so no caller waits forever.
  const confirm = useCallback<Confirm>(o => new Promise(resolve => setState(prev => { prev?.resolve(false); return { ...o, resolve }; })), []);
  const done = (v: boolean) => { state?.resolve(v); setState(null); };
  return (
    <Ctx.Provider value={confirm}>
      {children}
      {state && <ConfirmDialog state={state} done={done} />}
    </Ctx.Provider>
  );
}
/** True when a key event comes from a text field, so a page's own shortcuts must leave it alone. */
export const typingTarget = (e: { target: EventTarget }) => !!(e.target as HTMLElement).closest?.("input, textarea, select, [contenteditable=true]");

export const useConfirm = () => useContext(Ctx);

export function Kpi({ label, value, sub, tone, onClick }: { label: string; value: React.ReactNode; sub?: string; tone?: "ok" | "warn" | "bad"; onClick?: () => void }) {
  const inner = <><small>{label}</small><strong>{value}</strong>{sub && <span>{sub}</span>}</>;
  return onClick ? <button className={`kpi ${tone ?? ""}`} onClick={onClick}>{inner}</button> : <div className={`kpi ${tone ?? ""}`}>{inner}</div>;
}

export function Empty({ icon, title, body, children }: { icon: React.ReactNode; title: string; body: string; children?: React.ReactNode }) {
  return <div className="empty-state compact"><div className="empty-icon">{icon}</div><h3>{title}</h3><p>{body}</p>{children && <div className="empty-actions">{children}</div>}</div>;
}

export function Skeleton({ rows = 3 }: { rows?: number }) {
  return <div aria-busy="true" aria-label="Loading">{Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton" style={{ width: `${90 - i * 12}%` }} />)}</div>;
}

/** A project picker limited to projects that have a local folder (needed for terminals, Git, previews). */
export function ProjectSelect({ projects, value, onChange, label = "Project", allowNone }: { projects: { id: string; name: string; primaryPath: string | null }[]; value: string; onChange: (id: string) => void; label?: string; allowNone?: string }) {
  return (
    <select aria-label={label} value={value} onChange={e => onChange(e.target.value)}>
      {allowNone !== undefined && <option value="">{allowNone}</option>}
      {projects.filter(p => p.primaryPath).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
  );
}
