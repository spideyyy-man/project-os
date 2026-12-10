// TerminalManager (frontend half). xterm instances live here, outside React, so pages can mount/unmount panes
// freely: a terminal keeps its scrollback and its backend process until the user stops it.
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { listen } from "@tauri-apps/api/event";
import { api, desktopAvailable } from "./api";
import type { TermInfo } from "./types";
import { ChunkMerger, holdEarly, type Chunk } from "./termStream";

interface Entry { info: TermInfo; term: Terminal; fit: FitAddon; search: SearchAddon; el: HTMLDivElement; stream: ChunkMerger; restart: (() => Promise<TermInfo>) | null }
const entries = new Map<string, Entry>();
const early = new Map<string, Chunk[]>(); // live output seen before its terminal entry exists
const owners = new Map<string, HTMLElement[]>();
const subs = new Set<() => void>();
let snapshot: TermInfo[] = [];
const emit = () => { snapshot = [...entries.values()].map(e => e.info).sort((a, b) => a.startedAt - b.startedAt); subs.forEach(f => f()); };

const DARK = { background: "#121316", foreground: "#e2dfd9", cursor: "#e8935c", selectionBackground: "#d9824a55", black: "#23262b", brightBlack: "#67645f", blue: "#82a6d8", green: "#62c08f", red: "#ec7a72", yellow: "#d8b44c", magenta: "#c49ac9", cyan: "#7fc4c4" };
const LIGHT = { background: "#ffffff", foreground: "#1a1917", cursor: "#b65f2c", selectionBackground: "#b65f2c33", black: "#1a1917", brightBlack: "#958f86", blue: "#2c5e9c", green: "#1f7a4f", red: "#b3261e", yellow: "#866700", magenta: "#7a3f86", cyan: "#1d6e6e" };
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
  const stream = new ChunkMerger(d => term.write(d), early.get(info.id));
  early.delete(info.id);
  const e: Entry = { info, term, fit, search, el, stream, restart };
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
    if (e) e.stream.push(payload); else holdEarly(early, payload.id, payload);
  });
  await listen<TermInfo>("term-exit", ({ payload }) => {
    const e = entries.get(payload.id);
    if (!e) return;
    e.info = payload;
    e.term.write(`\r\n\x1b[2m[process exited${payload.exitCode !== null ? ` with code ${payload.exitCode}` : ""}]\x1b[0m\r\n`);
    emit();
  });
  try {
    for (const info of await api.termList()) {
      if (entries.has(info.id)) continue;
      const e = create(info, null);
      // A terminal whose scrollback cannot be read still shows up, just empty.
      const [buf, seq] = await api.termBuffer(info.id).catch(() => ["", 0] as [string, number]);
      e.stream.replay(buf, seq);
    }
  } finally { emit(); }
}

async function adopt(spawn: () => Promise<TermInfo>): Promise<TermInfo> {
  const info = await spawn();
  const e = entries.get(info.id) ?? create(info, spawn);
  const [buf, seq] = await api.termBuffer(info.id).catch(() => ["", 0] as [string, number]);
  e.stream.replay(buf, seq);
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
