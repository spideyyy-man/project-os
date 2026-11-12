// TerminalManager (frontend half). xterm instances live here, outside React, so pages can mount/unmount panes
// freely: a terminal keeps its scrollback and its backend process until the user stops it.
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { listen } from "@tauri-apps/api/event";
import { api, desktopAvailable } from "./api";
import type { TermInfo } from "./types";

interface Entry { info: TermInfo; term: Terminal; fit: FitAddon; search: SearchAddon; el: HTMLDivElement; seq: number; restart: (() => Promise<TermInfo>) | null }
const entries = new Map<string, Entry>();
const owners = new Map<string, HTMLElement[]>();
const subs = new Set<() => void>();
let snapshot: TermInfo[] = [];
const emit = () => { snapshot = [...entries.values()].map(e => e.info).sort((a, b) => a.startedAt - b.startedAt); subs.forEach(f => f()); };

const DARK = { background: "#0b0e14", foreground: "#d8deea", cursor: "#c6c0ff", selectionBackground: "#6a60ee66", black: "#1b2130", brightBlack: "#5f6b80", blue: "#80b7f6", green: "#62d6a8", red: "#ff8f86", yellow: "#e8bb6a", magenta: "#d3a8ff", cyan: "#6fd3e6" };
const LIGHT = { background: "#fbfbfd", foreground: "#1d2433", cursor: "#4d42d8", selectionBackground: "#5b50e633", black: "#1d2433", brightBlack: "#8a93a5", blue: "#1b5fb6", green: "#0f7a53", red: "#b42318", yellow: "#8a5a00", magenta: "#7339c2", cyan: "#0b7285" };
const theme = () => (document.documentElement.dataset.theme === "light" ? LIGHT : DARK);
let fontSize = 12;

function create(info: TermInfo, restart: Entry["restart"]): Entry {
  const term = new Terminal({ fontFamily: '"Cascadia Code","Cascadia Mono",Consolas,monospace', fontSize, theme: theme(), cursorBlink: true, scrollback: 10000, allowProposedApi: true });
  const fit = new FitAddon(); const search = new SearchAddon();
  term.loadAddon(fit); term.loadAddon(search);
  const el = document.createElement("div"); el.style.height = "100%";
  term.open(el);
  term.onData(d => { if (entries.get(info.id)?.info.running) void api.termWrite(info.id, d).catch(() => undefined); });
  term.onResize(({ rows, cols }) => { if (entries.get(info.id)?.info.running) void api.termResize(info.id, rows, cols).catch(() => undefined); });
  // Ctrl+Shift+C / Ctrl+Shift+V copy and paste; plain Ctrl+C still reaches the program as an interrupt.
  term.attachCustomKeyEventHandler(ev => {
    if (ev.type !== "keydown" || !ev.ctrlKey || !ev.shiftKey) return true;
    if (ev.code === "KeyC") { void navigator.clipboard.writeText(term.getSelection()); return false; }
    if (ev.code === "KeyV") { void navigator.clipboard.readText().then(t => api.termWrite(info.id, t)); return false; }
    return true;
  });
  const e: Entry = { info, term, fit, search, el, seq: 0, restart };
  entries.set(info.id, e);
  return e;
}

let started = false;
/** Subscribes to backend events once and re-attaches terminals that survived a reload of the UI. */
export async function initTerminals() {
  if (started || !desktopAvailable) return;
  started = true;
  await listen<{ id: string; seq: number; data: string }>("term-data", ({ payload }) => {
    const e = entries.get(payload.id);
    if (e && payload.seq > e.seq) { e.seq = payload.seq; e.term.write(payload.data); }
  });
  await listen<TermInfo>("term-exit", ({ payload }) => {
    const e = entries.get(payload.id);
    if (!e) return;
    e.info = payload;
    e.term.write(`\r\n\x1b[2m[process exited${payload.exitCode !== null ? ` with code ${payload.exitCode}` : ""}]\x1b[0m\r\n`);
    emit();
  });
  for (const info of await api.termList()) {
    const e = create(info, null);
    const [buf, seq] = await api.termBuffer(info.id);
    e.term.write(buf); e.seq = seq;
  }
  emit();
}

async function adopt(spawn: () => Promise<TermInfo>): Promise<TermInfo> {
  const info = await spawn();
  const e = entries.get(info.id) ?? create(info, spawn);
  const [buf, seq] = await api.termBuffer(info.id).catch(() => ["", 0] as [string, number]);
  if (seq > e.seq) { e.term.write(buf); e.seq = seq; }
  emit();
  return info;
}

const SIZE = { rows: 30, cols: 120 };
export const terminals = {
  list: () => snapshot,
  subscribe(fn: () => void) { subs.add(fn); return () => { subs.delete(fn); }; },
  shell: (shell: string, projectId: string | null) => adopt(() => api.termSpawnShell(shell, projectId, SIZE.rows, SIZE.cols)),
  claude: (projectId: string, resume: string | null) => adopt(() => api.termSpawnClaude(projectId, resume, SIZE.rows, SIZE.cols)),
  preview: (configId: string) => adopt(() => api.termSpawnPreview(configId, SIZE.rows, SIZE.cols)),
  async kill(id: string) { await api.termKill(id); },
  /** Restart = stop (if running), drop the old tab, start the same thing again. */
  async restart(id: string) {
    const e = entries.get(id);
    if (!e?.restart) throw new Error("This terminal was started before the window reloaded and cannot be restarted; open a new one.");
    if (e.info.running) { await api.termKill(id); await new Promise(r => setTimeout(r, 400)); }
    await this.close(id).catch(() => undefined);
    return adopt(e.restart);
  },
  async close(id: string) {
    const e = entries.get(id);
    if (e?.info.running) throw new Error("Stop the process before closing this terminal");
    await api.termClose(id).catch(() => undefined);
    e?.term.dispose(); entries.delete(id); owners.delete(id); emit();
  },
  /** Shows the terminal in `host`. If it is already shown elsewhere it moves here, and returns there on detach. */
  attach(id: string, host: HTMLElement) {
    const e = entries.get(id); if (!e) return;
    owners.set(id, [...(owners.get(id) ?? []).filter(h => h !== host), host]);
    host.appendChild(e.el);
    requestAnimationFrame(() => { try { e.fit.fit(); } catch { /* hidden host */ } e.term.focus(); });
  },
  detach(id: string, host: HTMLElement) {
    const rest = (owners.get(id) ?? []).filter(h => h !== host && h.isConnected);
    owners.set(id, rest);
    const e = entries.get(id), top = rest[rest.length - 1];
    if (e && top) { top.appendChild(e.el); requestAnimationFrame(() => { try { e.fit.fit(); } catch { /* hidden */ } }); }
  },
  fit(id: string) { const e = entries.get(id); try { e?.fit.fit(); } catch { /* not visible */ } },
  clear(id: string) { entries.get(id)?.term.clear(); },
  find(id: string, q: string, back = false) { const e = entries.get(id); return e ? (back ? e.search.findPrevious(q) : e.search.findNext(q)) : false; },
  setFontSize(px: number) { fontSize = px; entries.forEach(e => { e.term.options.fontSize = px; try { e.fit.fit(); } catch { /* hidden */ } }); },
  retheme() { entries.forEach(e => { e.term.options.theme = theme(); }); },
};
