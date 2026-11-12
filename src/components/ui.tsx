import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AlertTriangle, X } from "lucide-react";

export interface ConfirmOptions { title: string; body?: React.ReactNode; items?: string[]; confirmLabel?: string; danger?: boolean }
type Confirm = (o: ConfirmOptions) => Promise<boolean>;
const Ctx = createContext<Confirm>(async () => false);

/** In-app replacement for window.confirm: explains the action, lists what it affects, focus-trapped, Esc cancels. */
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const confirm = useCallback<Confirm>(o => new Promise(resolve => setState({ ...o, resolve })), []);
  const done = (v: boolean) => { state?.resolve(v); setState(null); };
  useEffect(() => { if (state) okRef.current?.focus(); }, [state]);
  return (
    <Ctx.Provider value={confirm}>
      {children}
      {state && (
        <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && done(false)} onKeyDown={e => e.key === "Escape" && done(false)}>
          <div className="modal" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title">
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
        </div>)}
    </Ctx.Provider>
  );
}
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
