import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Bot, ChevronDown, ChevronUp, Columns2, Eraser, Play, Plus, RotateCw, Search, Square, SquareTerminal, X } from "lucide-react";
import { terminals } from "../terminals";
import { errorMessage } from "../api";
import type { Project, TermInfo } from "../types";
import { useConfirm } from "./ui";

export const useTerminals = () => useSyncExternalStore(terminals.subscribe, terminals.list);

const KIND_ICON = { shell: SquareTerminal, claude: Bot, preview: Play } as const;

/** One terminal view. The xterm element is re-parented here, so mounting/unmounting never affects the process. */
export function TerminalPane({ info, focused, onFocus, onError, projectName }: { info: TermInfo; focused?: boolean; onFocus?: () => void; onError: (s: string) => void; projectName?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [searching, setSearching] = useState(false);
  const [q, setQ] = useState("");
  const confirm = useConfirm();
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    terminals.attach(info.id, el);
    const ro = new ResizeObserver(() => terminals.fit(info.id));
    ro.observe(el);
    return () => { ro.disconnect(); terminals.detach(info.id, el); };
  }, [info.id]);
  const run = (p: Promise<unknown>) => p.catch(e => onError(errorMessage(e)));
  const Icon = KIND_ICON[info.kind] ?? SquareTerminal;
  return (
    <div className={`term-pane${focused ? " focused" : ""}`} onMouseDown={onFocus}>
      <div className="term-head">
        <Icon size={11} /><span className="grow" title={info.cwd}>{info.title}{projectName ? ` · ${projectName}` : ""} · <span className="mono">{info.cwd}</span>{info.pid ? ` · pid ${info.pid}` : ""}</span>
        <span className={`dot ${info.running ? "ok live" : info.exitCode === 0 ? "" : "bad"}`} title={info.running ? "Running" : `Exited ${info.exitCode ?? ""}`} />
        <button aria-label="Search output" title="Search (Ctrl+Shift+F)" onClick={() => setSearching(s => !s)}><Search size={12} /></button>
        <button aria-label="Clear" title="Clear" onClick={() => terminals.clear(info.id)}><Eraser size={12} /></button>
        <button aria-label="Restart" title="Restart" onClick={async () => { if (!info.running || await confirm({ title: `Restart “${info.title}”?`, body: "The running process and its child processes will be stopped, then started again." })) void run(terminals.restart(info.id)); }}><RotateCw size={12} /></button>
        {info.running && <button aria-label="Stop process" title="Stop process tree" onClick={async () => { if (await confirm({ title: `Stop “${info.title}”?`, body: "The process and everything it started (for example a dev server's child processes) will be terminated.", confirmLabel: "Stop", danger: false })) void run(terminals.kill(info.id)); }}><Square size={12} /></button>}
      </div>
      {searching && <form className="term-search" onSubmit={e => { e.preventDefault(); if (!terminals.find(info.id, q)) onError(`“${q}” not found in this terminal's output`); }}>
        <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Find in output" aria-label="Find in terminal output" onKeyDown={e => { if (e.key === "Escape") setSearching(false); if (e.key === "Enter" && e.shiftKey) { e.preventDefault(); terminals.find(info.id, q, true); } }} />
        <button type="button" className="icon-btn" aria-label="Close search" onClick={() => setSearching(false)}><X size={12} /></button>
      </form>}
      <div className="term-host" ref={host} />
      {!info.running && <div className="term-exit">Exited{info.exitCode !== null ? ` (${info.exitCode})` : ""}</div>}
    </div>
  );
}

const loadNum = (k: string, d: number) => { try { const v = Number(localStorage.getItem(k)); return v > 0 ? v : d; } catch { return d; } };

export function TerminalDock({ projects, contextProjectId, defaultShell, open, setOpen, onError }: { projects: Project[]; contextProjectId: string | null; defaultShell: string; open: boolean; setOpen: (v: boolean) => void; onError: (s: string) => void }) {
  const list = useTerminals();
  const [active, setActive] = useState<string | null>(null);
  const [split, setSplit] = useState<string | null>(null);
  const [focus, setFocus] = useState<"a" | "b">("a");
  const [height, setHeight] = useState(() => loadNum("dock.height", 300));
  const confirm = useConfirm();
  const prevCount = useRef(list.length);
  useEffect(() => {
    // A newly started terminal becomes the active tab and opens the dock.
    if (list.length > prevCount.current) { setActive(list[list.length - 1].id); setOpen(true); }
    if (active && !list.some(t => t.id === active)) setActive(list[0]?.id ?? null);
    if (split && !list.some(t => t.id === split)) setSplit(null);
    prevCount.current = list.length;
  }, [list, active, split, setOpen]);
  useEffect(() => { document.documentElement.style.setProperty("--dock-h", `${height}px`); try { localStorage.setItem("dock.height", String(height)); } catch { /* storage unavailable */ } }, [height]);

  const name = (id: string | null) => projects.find(p => p.id === id)?.name;
  const current = list.find(t => t.id === active) ?? list[0];
  const second = list.find(t => t.id === split && t.id !== current?.id);
  const run = (p: Promise<unknown>) => p.catch(e => onError(errorMessage(e)));
  const newTerm = (shell: string) => run(terminals.shell(shell, contextProjectId));
  const closeTab = async (t: TermInfo) => {
    if (t.running && !(await confirm({ title: `Stop and close “${t.title}”?`, body: "The process is still running. Closing the tab stops it and everything it started.", confirmLabel: "Stop and close" }))) return;
    if (t.running) { await run(terminals.kill(t.id)); await new Promise(r => setTimeout(r, 500)); }
    await run(terminals.close(t.id));
  };
  const drag = (e: React.MouseEvent) => {
    const startY = e.clientY, startH = height;
    const move = (m: MouseEvent) => setHeight(Math.max(140, Math.min(window.innerHeight - 160, startH + startY - m.clientY)));
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move); window.addEventListener("mouseup", up);
  };

  return (
    <section className={`dock${open ? "" : " collapsed"}`} aria-label="Terminals">
      {open && <div className="dock-resize" onMouseDown={drag} role="separator" aria-orientation="horizontal" aria-label="Resize terminal panel" />}
      <div className="dock-bar">
        <SquareTerminal size={13} style={{ color: "var(--text-3)" }} />
        {list.length === 0 && <span className="hint">No terminals running</span>}
        {list.map(t => { const Icon = KIND_ICON[t.kind] ?? SquareTerminal; return (
          <button key={t.id} className={`dock-tab${t.id === current?.id ? " active" : ""}`} onClick={() => { setActive(t.id); setOpen(true); }} onKeyDown={e => { if (e.key === "Delete") { e.preventDefault(); void closeTab(t); } }} title={`${t.cwd} (Delete closes this terminal)`}>
            <span className={`dot ${t.running ? "ok" : t.exitCode ? "bad" : ""}`} /><Icon size={11} />{t.title}{name(t.projectId) ? ` · ${name(t.projectId)}` : ""}
            <span className="x" role="presentation" aria-hidden="true" onClick={e => { e.stopPropagation(); void closeTab(t); }}><X size={11} /></span>
          </button>); })}
        <div className="dock-actions">
          <select aria-label="New terminal" value="" onChange={e => { if (e.target.value) void newTerm(e.target.value); }}>
            <option value="">+ New…</option><option value="powershell">PowerShell</option><option value="pwsh">PowerShell 7</option><option value="cmd">Command Prompt</option><option value="custom">Custom shell</option>
          </select>
          <button className="icon-btn" aria-label="New terminal with default shell" title={`New ${defaultShell} terminal${contextProjectId ? " in the current project" : ""}`} onClick={() => void newTerm(defaultShell)}><Plus size={14} /></button>
          <button className="icon-btn" aria-label="Split" title="Split view" disabled={list.length < 2} onClick={() => setSplit(split ? null : list.find(t => t.id !== current?.id)?.id ?? null)}><Columns2 size={14} /></button>
          <button className="icon-btn" aria-label={open ? "Collapse terminals" : "Expand terminals"} title="Toggle (Ctrl+`)" onClick={() => setOpen(!open)}>{open ? <ChevronDown size={14} /> : <ChevronUp size={14} />}</button>
        </div>
      </div>
      {open && (current
        ? <div className={`dock-body${second ? " split2" : ""}`}>
            <TerminalPane key={current.id} info={current} focused={!!second && focus === "a"} onFocus={() => setFocus("a")} onError={onError} projectName={name(current.projectId)} />
            {second && <TerminalPane key={second.id} info={second} focused={focus === "b"} onFocus={() => setFocus("b")} onError={onError} projectName={name(second.projectId)} />}
          </div>
        : <div className="dock-body term-empty"><div>Start a terminal with <b>+</b>. Dev servers started from a project's Preview tab run here too, and keep running when you change pages or hide the window.</div></div>)}
    </section>
  );
}
