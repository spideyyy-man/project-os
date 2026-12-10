import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, CheckCheck, Pause, Play, Square, Timer as TimerIcon, X } from "lucide-react";
import { api, errorMessage } from "../api";
import type { AppNotification, Project, Timer } from "../types";
import { timeAgo, todayISO } from "../lib";
import { useDialog } from "./ui";

/** "22:00-07:00" style range; true if now falls inside it (handles ranges over midnight). */
export function inQuietHours(range: string, now = new Date()): boolean {
  const m = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(range.trim());
  if (!m) return false;
  const [a, b, c] = [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4]), now.getHours() * 60 + now.getMinutes()];
  return a <= b ? c >= a && c < b : c >= a || c < b;
}

export function useNotifications(onError: (s: string) => void) {
  const [items, setItems] = useState<AppNotification[]>([]);
  const poll = useCallback(async () => {
    try {
      const [toasts, quiet] = await Promise.all([api.getSetting("notify.toasts"), api.getSetting("notify.quiet")]);
      setItems(await api.notificationsPoll(todayISO(), toasts !== "0" && !inQuietHours(quiet ?? "")));
    } catch (e) { onError(errorMessage(e)); }
  }, [onError]);
  useEffect(() => { void poll(); const t = setInterval(() => void poll(), 30000); return () => clearInterval(t); }, [poll]);
  return { items, poll, setItems };
}

export function NotificationCenter({ items, refresh, onNavigate, onError }: { items: AppNotification[]; refresh: () => void; onNavigate: (target: string) => void; onError: (s: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const bell = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); bell.current?.focus(); } };
    window.addEventListener("mousedown", close); window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("mousedown", close); window.removeEventListener("keydown", esc); };
  }, [open]);
  const unread = items.filter(n => !n.read).length;
  const mark = (id: number | null, dismiss: boolean) => api.markNotifications(id, dismiss).then(refresh).catch(e => onError(errorMessage(e)));
  const shown = items.filter(n => `${n.title} ${n.body} ${n.category}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div ref={ref}>
      <button ref={bell} className="top-icon" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`} aria-expanded={open} onClick={() => setOpen(!open)}><Bell size={16} />{unread > 0 && <span className="badge">{unread > 9 ? "9+" : unread}</span>}</button>
      {open && <div className="popover" role="dialog" aria-label="Notifications">
        <div className="popover-head"><h3>Notifications</h3><span className="row-actions">
          <button className="icon-btn" title="Mark all read" aria-label="Mark all read" onClick={() => void mark(null, false)}><CheckCheck size={14} /></button>
          <button className="icon-btn" title="Clear all" aria-label="Clear all" onClick={() => void mark(null, true)}><X size={14} /></button></span></div>
        <div style={{ padding: "8px 14px" }}><input className="filter-input" value={q} onChange={e => setQ(e.target.value)} placeholder="Search notifications" aria-label="Search notifications" /></div>
        {shown.length === 0 && <div className="panel-empty" style={{ padding: 16 }}>{items.length ? "No matches." : "You're all caught up. Deadlines, reminders, prompt results and approvals appear here."}</div>}
        {shown.map(n => (
          <div key={n.id} className={`notif${n.read ? "" : " unread"}`} role="button" tabIndex={0}
            onClick={() => { void mark(n.id, false); if (n.target) { onNavigate(n.target); setOpen(false); } }} onKeyDown={e => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.currentTarget.click(); } }}>
            <span className={`cat ${n.priority === "high" ? "high" : ""}`}>{n.category}</span>
            <strong>{n.title}</strong>
            <button className="icon-btn" aria-label="Dismiss" onClick={e => { e.stopPropagation(); void mark(n.id, true); }}><X size={12} /></button>
            <small>{n.body ? `${n.body} · ` : ""}{timeAgo(n.createdAt)}</small>
          </div>))}
      </div>}
    </div>
  );
}

const fmt = (s: number) => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
const IDLE_KEY = "timer.idleExclude";

function IdlePrompt({ seconds, name, onKeep, onExclude }: { seconds: number; name: string; onKeep: () => void; onExclude: () => void }) {
  const ref = useDialog<HTMLDivElement>(onKeep);
  return (
    <div className="modal-backdrop"><div className="modal" ref={ref} role="alertdialog" aria-modal="true" aria-labelledby="idle-t">
      <div className="modal-head"><div><div className="eyebrow">TIME TRACKING</div><h2 id="idle-t">You were away for {Math.round(seconds / 60)} minutes</h2></div></div>
      <p className="hint">No keyboard or mouse input was detected while the timer for {name} was running. Only the fact that input happened is checked, never what was typed.</p>
      <div className="modal-actions">
        <button className="secondary-btn" onClick={onKeep}>Keep the time</button>
        <button className="primary-btn" onClick={onExclude}>Exclude idle time</button>
      </div></div></div>
  );
}

/** Running timer in the top bar. Idle periods above the threshold are offered for exclusion when you come back. */
export function TimerPill({ projects, onError, onNotice, version }: { projects: Project[]; onError: (s: string) => void; onNotice: (s: string) => void; version: number }) {
  const [t, setT] = useState<Timer | null>(null);
  const [tick, setTick] = useState(0);
  const [idlePrompt, setIdlePrompt] = useState<number | null>(null);
  const idleSince = useRef<number | null>(null);
  // A fresh reading restarts the on-screen seconds, so a stopped timer never leaks its ticks into the next one.
  const load = useCallback(() => api.timerGet().then(r => { setTick(0); setT(r); }).catch(e => onError(errorMessage(e))), [onError]);
  useEffect(() => { void load(); }, [load, version]);
  useEffect(() => { if (!t?.running) return; const i = setInterval(() => setTick(x => x + 1), 1000); return () => clearInterval(i); }, [t?.running]);
  useEffect(() => {
    if (!t?.running) return;
    const check = async () => {
      const [secs, limit] = await Promise.all([api.idleSeconds(), api.getSetting("tracking.idle_minutes")]);
      const threshold = (Number(limit) || 10) * 60;
      if (secs >= threshold && idleSince.current === null) idleSince.current = Date.now() / 1000 - secs;
      if (secs < 30 && idleSince.current !== null) { setIdlePrompt(Math.round(Date.now() / 1000 - idleSince.current)); idleSince.current = null; }
    };
    const i = setInterval(() => void check().catch(() => undefined), 20000); // idle detection is best effort
    return () => { clearInterval(i); idleSince.current = null; };
  }, [t?.running]);
  if (!t) return null;
  const elapsed = t.elapsedSeconds + (t.running ? tick : 0);
  const excluded = () => { try { return Number(localStorage.getItem(IDLE_KEY)) || 0; } catch { return 0; } };
  const run = (p: Promise<unknown>) => p.then(() => { setTick(0); return load(); }).catch(e => onError(errorMessage(e)));
  const name = projects.find(p => p.id === t.projectId)?.name ?? "project";
  return (
    <>
      <div className={`timer-pill${t.running ? " running" : ""}`} title={`Timer for ${name}${t.note ? ` — ${t.note}` : ""}`}>
        <TimerIcon size={12} style={{ color: t.running ? "var(--ok)" : "var(--text-3)" }} />{fmt(elapsed)}
        <button aria-label={t.running ? "Pause timer" : "Resume timer"} onClick={() => void run(api.timerPause(t.running))}>{t.running ? <Pause size={11} /> : <Play size={11} />}</button>
        <button aria-label="Stop timer and record time" onClick={() => void api.timerStop(excluded()).then(m => { try { localStorage.removeItem(IDLE_KEY); } catch { /* ignore */ } onNotice(m > 0 ? `Recorded ${m} min on ${name}` : "Timer stopped (under a minute, nothing recorded)"); setT(null); }).catch(e => onError(errorMessage(e)))}><Square size={10} /></button>
      </div>
      {idlePrompt !== null && <IdlePrompt seconds={idlePrompt} name={name} onKeep={() => setIdlePrompt(null)}
        onExclude={() => { try { localStorage.setItem(IDLE_KEY, String(excluded() + idlePrompt)); } catch { /* storage unavailable: the idle time stays counted */ } setIdlePrompt(null); }} />}
    </>
  );
}
