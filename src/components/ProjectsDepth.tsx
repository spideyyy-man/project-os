import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Folder, Inbox as InboxIcon, LayoutList, Plus, Search } from "lucide-react";
import { listen } from "@tauri-apps/api/event";
import { api, errorMessage } from "../api";
import type { Capture, Project, ProjectSummary } from "../types";
import { initials, timeAgo } from "../lib";
import { useMotionLevel } from "../motion";
import { useImmersive3D } from "../scene/palette";
import type { SceneCard, SceneController } from "./scenes/ProjectsScene";
import { useTerminals } from "./TerminalDock";
import { Empty, typingTarget } from "./ui";
import { matchesProject, orderByActivity } from "../projectOrder";
import { reuseUnchanged } from "../stable";

const ProjectsScene = lazy(() => import("./scenes/ProjectsScene"));

const thumbCache = new Map<string, string>(); // capture id → data URL, kept across visits

export interface DepthItem { project: Project; summary: ProjectSummary | null; capture: Capture | null }

function Card({ item, server, onOpen, refFn, flat }: { item: DepthItem; server: boolean; onOpen: () => void; refFn?: (el: HTMLButtonElement | null) => void; flat: boolean }) {
  const { project: p, summary: s, capture: c } = item;
  const [img, setImg] = useState<string | null>(c ? thumbCache.get(c.id) ?? null : null);
  useEffect(() => {
    if (!c || thumbCache.has(c.id)) { setImg(c ? thumbCache.get(c.id) ?? null : null); return; }
    let live = true;
    api.previewImage(c.id, true).then(u => { thumbCache.set(c.id, u); if (live) setImg(u); }).catch(() => { if (live) setImg(null); }); // missing file → fallback visual
    return () => { live = false; };
  }, [c]);
  const tilt = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (flat) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
    e.currentTarget.style.setProperty("--ry", `${x * 14}deg`); e.currentTarget.style.setProperty("--rx", `${-y * 12}deg`);
  };
  const untilt = (e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.style.setProperty("--ry", "0deg"); e.currentTarget.style.setProperty("--rx", "0deg"); };
  const status = !s?.folderExists && p.primaryPath ? { t: "Folder missing", k: "bad" } : p.status === "paused" ? { t: "On hold", k: "" } : { t: p.status, k: p.status === "active" ? "ok" : "" };
  const preview = c ? `Preview ${timeAgo(c.capturedAt)}` : s?.lastCaptureOk === false ? "Last capture failed" : "No preview yet";
  return (
    <button ref={refFn} className="depth-card" onClick={onOpen} onMouseMove={tilt} onMouseLeave={untilt} aria-label={`Open ${p.name}`}>
      <span className="depth-card-inner">
        <span className="depth-card-media">{img ? <img src={img} alt="" draggable={false} /> : <span className="depth-card-fallback" aria-hidden="true"><span>{initials(p.name)}</span><small>{c ? "Preview image unavailable" : preview}</small></span>}</span>
        <span className="depth-card-shade" />
        <span className="depth-card-head"><strong>{p.name}</strong><span>{p.description || "No description yet"}</span></span>
        <span className="depth-card-foot">
          <span className={`chip ${status.k}`}>{status.t}</span>
          {s?.claudeActive && <span className="chip ok"><span className="dot ok live" /> Claude active</span>}
          <span className="depth-when">{s?.lastActivity ? timeAgo(s.lastActivity) : "No recorded activity"}</span>
        </span>
        <span className="depth-card-details" aria-hidden="true">
          {p.techStack && <span className="depth-tech">{p.techStack.split(/[,•·/]/).map(t => t.trim()).filter(Boolean).slice(0, 5).map(t => <span key={t} className="chip">{t}</span>)}</span>}
          <span className="depth-grid">
            <span><small>LAST WORKED</small><b>{s?.lastActivity ? `${timeAgo(s.lastActivity)} · ${s.lastActivityKind}` : "Nothing recorded"}</b></span>
            <span><small>CLAUDE</small><b>{s?.claudeLast ? `${s.claudeActive ? "Active" : timeAgo(s.claudeLast)}${s.claudeSummary ? ` · ${s.claudeSummary}` : ""}` : "No linked session"}</b></span>
            <span><small>BRANCH</small><b className="mono">{s?.branch ?? (s?.folderExists ? "No Git repository" : "—")}</b></span>
            <span><small>SERVER</small><b>{server ? "Running" : "Not running"}</b></span>
            <span><small>PREVIEW</small><b>{preview}</b></span>
            <span><small>STATUS</small><b>{status.t}</b></span>
          </span>
          <span className="depth-progress"><small>PROGRESS</small><i><em style={{ width: `${s?.progress ?? 0}%` }} /></i><b>{s?.progress == null ? "No data" : `${Math.round(s.progress)}%`}</b></span>
        </span>
      </span>
    </button>
  );
}

export function ProjectsDepth({ projects, inboxCount, onOpen, onNew, onDiscover, onList, onError }: {
  projects: Project[]; inboxCount: number; onOpen: (id: string) => void; onNew: () => void; onDiscover: () => void; onList: () => void; onError: (s: string) => void;
}) {
  const motion = useMotionLevel();
  const immersive = useImmersive3D();
  const [summaries, setSummaries] = useState<ProjectSummary[]>([]);
  const [captures, setCaptures] = useState<Capture[]>([]);
  const [query, setQuery] = useState("");
  const terms = useTerminals();
  const load = useCallback(() => Promise.all([api.projectSummaries(), api.latestPreviews()]).then(([s, c]) => { setSummaries(s); setCaptures(c); }).catch(e => onError(errorMessage(e))), [onError]);
  useEffect(() => {
    void load();
    const un = listen("previews-changed", () => void load()); // an automatic preview finished
    return () => { void un.then(f => f()); };
  }, [load]);

  const items: DepthItem[] = useMemo(() => orderByActivity(projects, summaries).map(p => ({
    project: p, summary: summaries.find(s => s.projectId === p.id) ?? null, capture: captures.find(c => c.projectId === p.id) ?? null,
  })), [projects, summaries, captures]);
  const serverFor = (id: string) => terms.some(t => t.kind === "preview" && t.projectId === id && t.running);

  const thumb = useThumbs(captures);
  // Each card owns a canvas texture that is redrawn when its object changes, so an unchanged card keeps the same object.
  const lastCards = useRef(new Map<string, { key: string; item: SceneCard }>());
  const cards: SceneCard[] = useMemo(() => reuseUnchanged(lastCards.current,
    items.map(it => {
      const f = facts(it, serverFor(it.project.id));
      const card: SceneCard = {
        id: it.project.id, name: it.project.name, description: it.project.description || "No description yet", image: thumb(it.capture),
        initials: initials(it.project.name), fallbackNote: it.capture ? "Preview image unavailable" : f.preview,
        status: f.status.t, statusKind: f.status.k as SceneCard["statusKind"], when: it.summary?.lastActivity ? timeAgo(it.summary.lastActivity) : "No recorded activity",
        claudeActive: !!it.summary?.claudeActive, details: f.details, progress: it.summary?.progress ?? null,
      };
      return card;
    })), [items, thumb, terms]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- WebGL scene: camera and cards live in the scene; the page keeps focus for the HUD ----
  const control = useRef<SceneController | null>(null);
  const [focus, setFocus] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const key = (e: React.KeyboardEvent) => {
    const c = control.current; if (!c) return;
    if (typingTarget(e)) return; // the search box shares this handler: W, S, arrows, Home and End are text there
    if (["ArrowUp", "ArrowRight", "w", "W"].includes(e.key)) { e.preventDefault(); c.step(1); }
    else if (["ArrowDown", "ArrowLeft", "s", "S"].includes(e.key)) { e.preventDefault(); c.step(-1); }
    else if (e.key === "Home") { e.preventDefault(); c.goTo(0); }
    else if (e.key === "End") { e.preventDefault(); c.goTo(items.length - 1); }
    else if (e.key === "Enter" && items[focus] && !(e.target as HTMLElement).closest("button")) { e.preventDefault(); c.open(focus); }
  };

  const matches = query.trim() ? items.map((it, i) => ({ it, i })).filter(({ it }) => matchesProject(it.project, query)) : [];
  const pick = (i: number) => {
    setQuery("");
    if (immersive) { control.current?.goTo(i); stage.current?.focus(); }
    else document.getElementById(`flat-${items[i]?.project.id}`)?.scrollIntoView({ behavior: motion === "reduced" ? "auto" : "smooth", block: "center" });
  };

  const header = (
    <div className="depth-head">
      <div><div className="eyebrow">PROJECTS</div><h1>Your work, most recent first</h1></div>
      <div className="depth-search">
        <label className="search-box"><Search size={15} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Find a project by name, tag or technology…" aria-label="Find a project"
          onKeyDown={e => { if (e.key === "Enter" && matches[0]) pick(matches[0].i); if (e.key === "Escape") setQuery(""); }} /></label>
        {matches.length > 0 && <div className="depth-results" role="listbox" aria-label="Matching projects">{matches.slice(0, 8).map(({ it, i }) =>
          <button key={it.project.id} role="option" aria-selected={false} onClick={() => pick(i)}><Folder size={13} /> {it.project.name}<small>{it.project.techStack}</small></button>)}</div>}
        {query.trim() && matches.length === 0 && <div className="depth-results"><span className="depth-none">No project matches “{query}”.</span></div>}
      </div>
      <div className="btn-row">
        <button className="secondary-btn" onClick={onList} title="Filters, list and board views"><LayoutList size={15} /> List & filters</button>
        <button className={inboxCount ? "primary-btn" : "secondary-btn"} onClick={onDiscover} title="Project folders found on your drives"><InboxIcon size={15} /> Inbox{inboxCount ? ` (${inboxCount})` : ""}</button>
        <button className="primary-btn" onClick={onNew}><Plus size={16} /> New project</button>
      </div>
    </div>
  );

  if (projects.length === 0) return <div className="depth-page">{header}<Empty icon={<Folder size={20} />} title="No projects yet" body={inboxCount ? "Your drives were scanned. Review the folders that were found and add the real projects." : "Your drives are scanned automatically; found folders appear in the inbox. You can also create a project by hand."}>
    <button className="primary-btn small" onClick={onNew}><Plus size={14} /> New project</button><button className="secondary-btn small" onClick={onDiscover}>Review found folders{inboxCount ? ` (${inboxCount})` : ""}</button></Empty></div>;

  if (!immersive) return (
    <div className="depth-page">{header}
      <div className="depth-flat">{items.map(it => <div key={it.project.id} id={`flat-${it.project.id}`} className="depth-flat-slot">
        <Card item={it} server={serverFor(it.project.id)} onOpen={() => onOpen(it.project.id)} flat /></div>)}</div>
    </div>
  );

  const cur = items[focus];
  return (
    <div className="scene-page depth-stage" ref={stage} tabIndex={0} onKeyDown={key}
      aria-label={`Projects in depth. ${items.length} projects. Scroll or use arrow keys to travel, Enter to open.`} aria-roledescription="3D project sequence">
      <Suspense fallback={<div className="scene-fill scene-loading" />}>
        <ProjectsScene cards={cards} control={control} onFocus={setFocus} onOpen={onOpen} onLeave={() => setLeaving(true)} />
      </Suspense>
      {leaving && <div className="scene-flash" aria-hidden="true" />}
      <div className="scene-hud-top">{header}</div>
      <div className="depth-rail" aria-label="Jump to project">{items.map((it, i) =>
        <button key={it.project.id} className={i === focus ? "active" : ""} onClick={() => control.current?.goTo(i)} aria-label={`Go to ${it.project.name}`} title={it.project.name} />)}</div>
      {cur && <div className="scene-hud-bottom">
        <div className="scene-focus">
          <span className="mono">{String(focus + 1).padStart(2, "0")} / {String(items.length).padStart(2, "0")}</span>
          <strong>{cur.project.name}</strong>
          <small>{cur.summary?.lastActivity ? `${timeAgo(cur.summary.lastActivity)} · ${cur.summary.lastActivityKind}` : "No recorded activity"}</small>
        </div>
        <span className="depth-hint">Scroll or ↑ ↓ to travel · Click a card or press Enter to open</span>
      </div>}
    </div>
  );
}

/** Status, preview and hover details for one project, shared by the flat card and the 3D card. */
function facts(item: DepthItem, server: boolean) {
  const { project: p, summary: s, capture: c } = item;
  const status = !s?.folderExists && p.primaryPath ? { t: "Folder missing", k: "bad" } : p.status === "paused" ? { t: "On hold", k: "" } : { t: p.status, k: p.status === "active" ? "ok" : "" };
  const preview = c ? `Preview ${timeAgo(c.capturedAt)}` : s?.lastCaptureOk === false ? "Last capture failed" : "No preview yet";
  const details: [string, string][] = [
    ["Last worked", s?.lastActivity ? `${timeAgo(s.lastActivity)} · ${s.lastActivityKind}` : "Nothing recorded"],
    ["Claude", s?.claudeLast ? `${s.claudeActive ? "Active" : timeAgo(s.claudeLast)}${s.claudeSummary ? ` · ${s.claudeSummary}` : ""}` : "No linked session"],
    ["Branch", s?.branch ?? (s?.folderExists ? "No Git repository" : "—")],
    ["Server", server ? "Running" : "Not running"],
    ["Preview", preview],
    ["Status", status.t],
  ];
  return { status, preview, details };
}

/** Loads preview thumbnails (cached across visits); a missing file simply leaves the fallback visual. */
function useThumbs(captures: Capture[]) {
  const [loaded, bump] = useState(0);
  useEffect(() => {
    let live = true;
    captures.filter(c => !thumbCache.has(c.id)).forEach(c => api.previewImage(c.id, true)
      .then(u => { thumbCache.set(c.id, u); if (live) bump(n => n + 1); }).catch(() => {}));
    return () => { live = false; };
  }, [captures]);
  return useCallback((c: Capture | null) => (c ? thumbCache.get(c.id) ?? null : null), [captures, loaded]); // eslint-disable-line react-hooks/exhaustive-deps
}
