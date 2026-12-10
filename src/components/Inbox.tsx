import { useCallback, useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Check, FolderSearch, Github, RefreshCw, Search, X } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Candidate, InboxStatus, Workspace } from "../types";
import { timeAgo } from "../lib";
import { useDialog } from "./ui";

/** How long a scan took, from whole seconds: "under a second", "48 s", "3 min 05 s". */
export const scanTook = (s: number) => s < 1 ? "under a second" : s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;

/** Inbox rows still waiting for a decision (not tracked, not ignored), optionally filtered by text. */
export function pending(items: Candidate[], q: string, showIgnored = false): Candidate[] {
  const t = q.trim().toLowerCase();
  return items.filter(c => !c.alreadyTracked && (showIgnored ? c.ignored : !c.ignored) && (!t || `${c.name} ${c.path} ${c.language}`.toLowerCase().includes(t)));
}

/** Count of inbox folders waiting for a decision; reloads on the backend's `inbox-changed` event and whenever `version` changes. */
export function useInboxCount(version: unknown) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const load = () => api.inbox().then(items => setN(pending(items, "").length)).catch(() => setN(0));
    load();
    const un = listen("inbox-changed", load);
    return () => { void un.then(f => f()); };
  }, [version]);
  return n;
}

/**
 * Project folders the automatic drive scan found. Tick the ones that are projects and add them in one go;
 * ignore the rest so they never come back.
 */
export function Inbox({ workspaces, activeWorkspaceId, onClose, onAdded, onError, onNotice }: {
  workspaces: Workspace[]; activeWorkspaceId: string | null; onClose: () => void; onAdded: () => void; onError: (s: string) => void; onNotice: (s: string) => void;
}) {
  const [items, setItems] = useState<Candidate[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [status, setStatus] = useState<InboxStatus | null>(null);
  const [q, setQ] = useState("");
  const [showIgnored, setShowIgnored] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [workspaceId, setWorkspaceId] = useState(activeWorkspaceId ?? workspaces[0]?.id ?? "");

  const load = useCallback(() => Promise.all([api.inbox(), api.inboxStatus()]).then(([i, s]) => { setItems(i); setStatus(s); setLoadFailed(false); }).catch(e => { setLoadFailed(true); onError(errorMessage(e)); }), [onError]);
  useEffect(() => {
    void load();
    const un = listen("inbox-changed", () => void load());
    return () => { void un.then(f => f()); };
  }, [load]);
  const dialog = useDialog<HTMLDivElement>(() => { if (!busy) onClose(); });

  const shown = useMemo(() => pending(items ?? [], q, showIgnored), [items, q, showIgnored]);
  const waiting = useMemo(() => pending(items ?? [], "").length, [items]);
  const chosen = shown.filter(c => picked.has(c.path));
  const allPicked = shown.length > 0 && chosen.length === shown.length;
  const toggle = (path: string) => setPicked(p => { const n = new Set(p); if (n.has(path)) n.delete(path); else n.add(path); return n; });

  /** Runs `act` on each chosen folder one by one; failures are listed, never skipped silently. */
  async function each(act: (c: Candidate) => Promise<unknown>, verb: string) {
    const todo = chosen, failed: string[] = [];
    // Applying the action disables its button and may remove the focused row.
    // Move focus to the persistent filter so Tab and Escape stay in the dialog.
    dialog.current?.querySelector<HTMLInputElement>(".search-box input")?.focus();
    setBusy({ done: 0, total: todo.length });
    for (const [i, c] of todo.entries()) {
      try { await act(c); } catch (e) { failed.push(`${c.name}: ${errorMessage(e)}`); }
      setBusy({ done: i + 1, total: todo.length });
    }
    setBusy(null); setPicked(new Set()); await load();
    if (failed.length) onError(`${verb} ${todo.length - failed.length} of ${todo.length}. Not done: ${failed.join("; ")}`);
    else onNotice(`${verb} ${todo.length} folder${todo.length === 1 ? "" : "s"}.`);
  }
  const add = () => each(c => api.addDiscoveredProject(c, workspaceId || null), "Added").then(onAdded);
  const ignore = () => each(c => api.ignoreCandidate(c.path), "Ignored");
  const restore = () => each(c => api.unignoreCandidate(c.path), "Restored");
  const scanNow = () => api.inboxScanNow().then(() => setStatus(s => s && { ...s, scanning: true })).catch(e => onError(errorMessage(e)));
  // The box flips at once; a failed save puts it back and says why.
  const setDrives = (on: boolean) => {
    setStatus(s => s && { ...s, drives: on });
    api.setSetting("scan.drives", on ? "1" : "0").catch(e => { setStatus(s => s && { ...s, drives: !on }); onError(errorMessage(e)); });
  };

  const scanLine = status?.scanning ? "Scanning your drives now. New folders appear here when it finishes."
    : status?.lastScan ? `Last scan ${timeAgo(status.lastScan)}${status.lastDuration != null ? `, took ${scanTook(status.lastDuration)}` : ""}. The next one runs automatically within 30 minutes.`
    : "The first scan starts shortly after Project OS opens.";

  return (
    <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && !busy && onClose()}>
      <div ref={dialog} className="modal inbox" role="dialog" aria-modal="true" aria-label="Projects inbox">
        <div className="modal-head">
          <div><div className="eyebrow">PROJECTS INBOX</div><h2>{waiting ? `${waiting} folder${waiting === 1 ? "" : "s"} to review` : "Nothing to review"}</h2>
            <p className="hint" style={{ margin: "6px 0 0" }}>Found by scanning {status?.drives ? "every drive" : "your approved folders"} (read-only). Tick the real projects and add them, ignore the rest.</p></div>
          <button type="button" className="icon-btn" onClick={onClose} disabled={!!busy} aria-label="Close inbox"><X size={18} /></button>
        </div>

        <div className="inbox-tools">
          <label className="search-box"><Search size={14} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Filter by name, path or language…" aria-label="Filter folders" /></label>
          <label className="inbox-check"><input type="checkbox" checked={allPicked} disabled={!shown.length} onChange={() => setPicked(allPicked ? new Set() : new Set(shown.map(c => c.path)))} /> Select all {shown.length ? `(${shown.length})` : ""}</label>
          <label className="inbox-check"><input type="checkbox" checked={showIgnored} onChange={e => { setShowIgnored(e.target.checked); setPicked(new Set()); }} /> Show ignored</label>
        </div>

        <div className="inbox-list" role="list" aria-busy={items === null}>
          {items === null ? <div className="panel-empty">{loadFailed ? <>The inbox could not be loaded. <button className="text-btn" onClick={() => void load()}>Try again</button></> : "Loading…"}</div>
            : shown.length === 0 ? <div className="panel-empty">{showIgnored ? "No ignored folders." : q ? `No folder matches “${q}”.` : status?.scanning ? "Scanning… folders appear here when the scan finishes." : "Every folder found so far is tracked or ignored."}</div>
            : shown.map(c => (
              <label key={c.path} className={`inbox-row${picked.has(c.path) ? " on" : ""}`} role="listitem">
                <input type="checkbox" checked={picked.has(c.path)} onChange={() => toggle(c.path)} aria-label={`Select ${c.name}`} />
                <span className="inbox-main">
                  <strong>{c.name}</strong><small className="mono">{c.path}</small>
                  {c.possibleMatch && <small className="dup-warn">Possible duplicate of “{c.possibleMatch}”</small>}
                </span>
                <span className="inbox-meta">
                  <span className="chip">{c.language}</span>
                  {c.gitRemote && <span title={c.gitRemote}><Github size={12} /></span>}
                  <small>{c.lastModified ? timeAgo(c.lastModified) : ""}</small>
                </span>
              </label>))}
        </div>

        <div className="inbox-actions">
          {showIgnored
            ? <button className="secondary-btn" disabled={!chosen.length || !!busy} onClick={() => void restore()}>Restore {chosen.length || ""}</button>
            : <>
              <label className="inline-select">Add to <select value={workspaceId} onChange={e => setWorkspaceId(e.target.value)} aria-label="Workspace for added projects">{workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
              <button className="secondary-btn" disabled={!chosen.length || !!busy} onClick={() => void ignore()}>Ignore {chosen.length || ""}</button>
              <button className="primary-btn" disabled={!chosen.length || !!busy} onClick={() => void add()}>{busy ? `Working ${busy.done} / ${busy.total}…` : <><Check size={15} /> Add {chosen.length || ""} as projects</>}</button>
            </>}
        </div>

        <div className="inbox-foot">
          <span><FolderSearch size={13} /> {scanLine}{status?.note ? ` ${status.note}` : ""}</span>
          <label className="inbox-check"><input type="checkbox" checked={status?.drives ?? true} onChange={e => setDrives(e.target.checked)} /> Scan all drives</label>
          <button className="secondary-btn tiny" disabled={status?.scanning} onClick={() => void scanNow()}><RefreshCw size={12} className={status?.scanning ? "spin" : ""} /> {status?.scanning ? "Scanning…" : "Scan now"}</button>
        </div>
      </div>
    </div>
  );
}
