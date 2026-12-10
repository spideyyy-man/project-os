import { useEffect, useMemo, useRef, useState } from "react";
import { Bot, Camera, CalendarClock, CheckSquare, Folder, GitBranch, Globe, ListPlus, Play, Search, SquareTerminal, StickyNote, Timer } from "lucide-react";
import { api } from "../api";
import type { Project, SearchHit, Session } from "../types";
import { timeAgo } from "../lib";
import { useDialog } from "./ui";

export interface PaletteActions {
  go: (page: string) => void;
  openProject: (id: string, tab?: string) => void;
  resume: (projectId: string, sessionId: string | null) => void;
  terminal: (projectId: string | null) => void;
  intent: (page: string, action: string) => void;
  startTimer: (projectId: string) => void;
  capture: (projectId: string) => void;
}
interface Item { id: string; section: string; label: string; hint?: string; icon: React.ReactNode; run: () => void; keywords?: string }

/** Ranks by all query words appearing (label first), keeping section order otherwise. */
export function filterItems<T extends { label: string; hint?: string; keywords?: string }>(items: T[], q: string): T[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  return items.map(i => {
    const hay = `${i.label} ${i.hint ?? ""} ${i.keywords ?? ""}`.toLowerCase();
    if (!words.every(w => hay.includes(w))) return null;
    return { i, score: words.filter(w => i.label.toLowerCase().includes(w)).length };
  }).filter((x): x is { i: T; score: number } => !!x).sort((a, b) => b.score - a.score).map(x => x.i);
}

export function CommandPalette({ pages, projects, contextProjectId, actions, onClose }: { pages: { id: string; label: string; icon: React.ReactNode }[]; projects: Project[]; contextProjectId: string | null; actions: PaletteActions; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  const dialog = useDialog<HTMLDivElement>();
  useEffect(() => { api.listSessions(null).then(s => setSessions(s.slice(0, 40))).catch(() => undefined); }, []); // sessions are an optional extra in the list
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return; }
    let live = true; // a slow answer for an older query must not replace the newest one
    const t = setTimeout(() => api.search(q).then(h => { if (live) setHits(h); }).catch(() => { if (live) setHits([]); }), 150);
    return () => { live = false; clearTimeout(t); };
  }, [q]);

  const items = useMemo<Item[]>(() => {
    const ctx = projects.find(p => p.id === contextProjectId);
    const linked = (s: Session) => s.links.find(l => l.status === "confirmed")?.projectId ?? null;
    const out: Item[] = [];
    if (ctx) {
      const latest = sessions.find(s => linked(s) === ctx.id);
      if (latest) out.push({ id: "ctx-resume", section: `In ${ctx.name}`, label: "Resume latest Claude session", hint: (latest.summary || latest.firstPrompt).slice(0, 60), icon: <Bot size={15} />, run: () => actions.resume(ctx.id, latest.id) });
      out.push({ id: "ctx-new", section: `In ${ctx.name}`, label: "Start new Claude session", icon: <Bot size={15} />, run: () => actions.resume(ctx.id, null) },
        { id: "ctx-term", section: `In ${ctx.name}`, label: "Open terminal here", icon: <SquareTerminal size={15} />, run: () => actions.terminal(ctx.id) },
        { id: "ctx-git", section: `In ${ctx.name}`, label: "Open Git", icon: <GitBranch size={15} />, run: () => actions.openProject(ctx.id, "git") },
        { id: "ctx-prev", section: `In ${ctx.name}`, label: "Open preview", icon: <Globe size={15} />, run: () => actions.openProject(ctx.id, "preview") },
        { id: "ctx-cap", section: `In ${ctx.name}`, label: "Capture preview", hint: "real screenshot of what it is doing now", icon: <Camera size={15} />, run: () => actions.capture(ctx.id), keywords: "screenshot thumbnail" },
        { id: "ctx-timer", section: `In ${ctx.name}`, label: "Start timer", icon: <Timer size={15} />, run: () => actions.startTimer(ctx.id) });
    }
    out.push(
      { id: "a-task", section: "Create", label: "Create task", icon: <CheckSquare size={15} />, run: () => actions.intent("Tasks", "new-task"), keywords: "todo add" },
      { id: "a-note", section: "Create", label: "Create note", icon: <StickyNote size={15} />, run: () => actions.intent("Tasks", "new-note") },
      { id: "a-prompt", section: "Create", label: "Schedule prompt", icon: <CalendarClock size={15} />, run: () => actions.intent("Scheduler", "new-job"), keywords: "claude job automation" },
      { id: "a-project", section: "Create", label: "Register project", icon: <ListPlus size={15} />, run: () => actions.intent("Projects", "new-project") },
      { id: "a-term", section: "Create", label: "Open terminal (home folder)", icon: <SquareTerminal size={15} />, run: () => actions.terminal(null), keywords: "shell powershell" },
    );
    pages.forEach(p => out.push({ id: `nav-${p.id}`, section: "Go to", label: p.label, icon: p.icon, run: () => actions.go(p.id), keywords: "page navigate" }));
    projects.forEach(p => out.push({ id: `p-${p.id}`, section: "Projects", label: p.name, hint: p.primaryPath ?? p.status, icon: <Folder size={15} />, run: () => actions.openProject(p.id), keywords: `${p.techStack} ${p.tags.join(" ")} project` }));
    projects.filter(p => p.primaryPath).forEach(p => out.push({ id: `c-${p.id}`, section: "Capture preview", label: `Capture preview — ${p.name}`, icon: <Camera size={15} />, run: () => actions.capture(p.id), keywords: "screenshot thumbnail" }));
    projects.filter(p => p.primaryPath).forEach(p => out.push({ id: `g-${p.id}`, section: "Git repositories", label: `${p.name} — Git`, hint: p.primaryPath ?? "", icon: <GitBranch size={15} />, run: () => actions.openProject(p.id, "git"), keywords: "repo branch commit" }));
    sessions.forEach(s => {
      const pid = linked(s);
      const pname = projects.find(p => p.id === pid)?.name;
      out.push({ id: `s-${s.id}`, section: "Claude sessions", label: (s.summary || s.firstPrompt || s.id).slice(0, 80), hint: `${pname ?? "unlinked"} · ${s.endedAt ? timeAgo(s.endedAt) : ""}`, icon: <Play size={15} />,
        run: () => (pid ? actions.resume(pid, s.id) : actions.go("Claude")), keywords: "resume session claude" });
    });
    const hitRun = (h: SearchHit) => h.kind === "note" ? () => actions.intent("Tasks", "show-notes") : h.kind === "personal" ? () => actions.intent("Tasks", "show-personal")
      : h.kind === "job" ? () => actions.go("Scheduler") : () => actions.openProject(h.projectId, h.kind === "task" ? "tasks" : undefined);
    const hitIcon = (k: string) => k === "note" ? <StickyNote size={15} /> : k === "personal" ? <CheckSquare size={15} /> : k === "job" ? <CalendarClock size={15} /> : <Search size={15} />;
    hits.forEach(h => out.push({ id: `h-${h.kind}-${h.id}`, section: "Search results", label: h.title, hint: h.subtitle, icon: hitIcon(h.kind), run: hitRun(h) }));
    return out;
  }, [pages, projects, sessions, hits, contextProjectId, actions]);

  const shown = useMemo(() => {
    const f = filterItems(items, q);
    return q ? f.slice(0, 60) : f.filter(i => !i.section.startsWith("Git") && i.section !== "Claude sessions" && i.section !== "Capture preview").slice(0, 40).concat(f.filter(i => i.section === "Claude sessions").slice(0, 5));
  }, [items, q]);
  useEffect(() => setSel(0), [q]);
  useEffect(() => { listRef.current?.querySelector<HTMLElement>("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); }, [sel]);

  const pick = (i: Item | undefined) => { if (!i) return; onClose(); i.run(); };
  const key = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setSel(s => Math.min(shown.length - 1, s + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSel(s => Math.max(0, s - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); pick(shown[sel]); }
    else if (e.key === "Escape") onClose();
  };
  let lastSection = "";
  return (
    <div className="palette-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="palette" ref={dialog} role="dialog" aria-modal="true" aria-label="Command palette" onKeyDown={key}>
        <div className="palette-input"><Search size={16} /><input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search projects, sessions, tasks, or run a command…" aria-label="Command" role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={shown[sel] ? `pal-${sel}` : undefined} /><span className="kbd">Esc</span></div>
        <div className="palette-list" id="palette-list" role="listbox" ref={listRef}>
          {shown.length === 0 && <div className="panel-empty" style={{ padding: 16 }}>Nothing matches “{q}”.</div>}
          {shown.map((i, n) => {
            const head = i.section !== lastSection ? <div className="palette-section">{i.section.toUpperCase()}</div> : null;
            lastSection = i.section;
            return <div key={i.id}>{head}<button id={`pal-${n}`} className="palette-item" role="option" aria-selected={n === sel} onMouseEnter={() => setSel(n)} onClick={() => pick(i)}>{i.icon}<span>{i.label}</span>{i.hint && <small>{i.hint}</small>}</button></div>;
          })}
        </div>
        <div className="palette-foot"><span>↑↓ navigate</span><span>Enter run</span><span>Ctrl+K toggle</span><span>Ctrl+` terminals</span><span>Ctrl+G gateway</span></div>
      </div>
    </div>
  );
}
