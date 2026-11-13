import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Folder, FolderSearch, LayoutList, Plus, Search } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Capture, Project, ProjectSummary } from "../types";
import { initials, timeAgo } from "../lib";
import { clamp, damp, useFrameLoop, useMotionLevel } from "../motion";
import { useTerminals } from "./TerminalDock";
import { Empty } from "./ui";
import { matchesProject, orderByActivity } from "../projectOrder";

/** Depth between consecutive cards and where the focused card sits in front of the camera (px). */
const STEP = 560, FOCUS = 240;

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

/** Ambient particles drifting toward the camera; speed follows camera travel. Drawn on one canvas, paused when hidden. */
function useParticles(canvas: React.RefObject<HTMLCanvasElement | null>, velocity: React.RefObject<number>, active: boolean) {
  const pts = useRef(Array.from({ length: 90 }, () => ({ x: Math.random() * 2 - 1, y: Math.random() * 2 - 1, z: Math.random() })));
  const color = useRef("");
  useFrameLoop(dt => {
    const c = canvas.current; if (!c) return;
    const ctx = c.getContext("2d"); if (!ctx) return;
    if (!color.current) color.current = getComputedStyle(c).color;
    const w = c.clientWidth, h = c.clientHeight;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = color.current;
    const v = velocity.current ?? 0;
    const step = (0.035 + Math.min(1.2, Math.abs(v) / 900)) * dt * (v < -1 ? -1 : 1); // travelling back makes particles recede
    for (const p of pts.current) {
      p.z -= step;
      if (p.z <= 0.02) { p.z = 1; p.x = Math.random() * 2 - 1; p.y = Math.random() * 2 - 1; }
      if (p.z > 1) p.z = 0.03;
      const sx = w / 2 + (p.x / p.z) * w * 0.18, sy = h / 2 + (p.y / p.z) * h * 0.18;
      if (sx < 0 || sx > w || sy < 0 || sy > h) continue;
      ctx.globalAlpha = (1 - p.z) * 0.55;
      ctx.beginPath(); ctx.arc(sx, sy, (1 - p.z) * 1.6 + 0.3, 0, Math.PI * 2); ctx.fill();
    }
  }, active);
}

export function ProjectsDepth({ projects, onOpen, onNew, onDiscover, onList, onError }: {
  projects: Project[]; onOpen: (id: string) => void; onNew: () => void; onDiscover: () => void; onList: () => void; onError: (s: string) => void;
}) {
  const motion = useMotionLevel();
  const immersive = motion === "full";
  const [summaries, setSummaries] = useState<ProjectSummary[]>([]);
  const [captures, setCaptures] = useState<Capture[]>([]);
  const [query, setQuery] = useState("");
  const [focus, setFocus] = useState(0);
  const terms = useTerminals();
  const load = useCallback(() => Promise.all([api.projectSummaries(), api.latestPreviews()]).then(([s, c]) => { setSummaries(s); setCaptures(c); }).catch(e => onError(errorMessage(e))), [onError]);
  useEffect(() => { void load(); }, [load]);

  const items: DepthItem[] = useMemo(() => orderByActivity(projects, summaries).map(p => ({
    project: p, summary: summaries.find(s => s.projectId === p.id) ?? null, capture: captures.find(c => c.projectId === p.id) ?? null,
  })), [projects, summaries, captures]);
  const serverFor = (id: string) => terms.some(t => t.kind === "preview" && t.projectId === id && t.running);

  // ---- camera (refs only: no React state changes per frame) ----
  const stage = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const particles = useRef<HTMLCanvasElement>(null);
  const cards = useRef<(HTMLButtonElement | null)[]>([]);
  const focusRef = useRef(0);
  const layoutDirty = useRef(true); // first frame, resize or a new card list must lay out once
  useEffect(() => { layoutDirty.current = true; }, [items]);
  const cam = useRef(0), target = useRef(0), vel = useRef(0), mouse = useRef({ x: 0, y: 0, tx: 0, ty: 0 }), width = useRef(1200);
  const maxZ = Math.max(0, (items.length - 1) * STEP);
  const goTo = useCallback((i: number) => { target.current = clamp(i, 0, Math.max(0, items.length - 1)) * STEP; }, [items.length]);

  useEffect(() => {
    const el = stage.current; if (!el || !immersive) return;
    const wheel = (e: WheelEvent) => { e.preventDefault(); target.current = clamp(target.current + e.deltaY * 1.1, 0, maxZ); };
    const move = (e: PointerEvent) => {
      if ((e.target as Element | null)?.closest?.(".depth-card")) return; // hold the scene still while aiming at a card
      const r = el.getBoundingClientRect(); mouse.current.tx = ((e.clientX - r.left) / r.width) * 2 - 1; mouse.current.ty = ((e.clientY - r.top) / r.height) * 2 - 1; };
    const ro = new ResizeObserver(() => { width.current = el.clientWidth; layoutDirty.current = true; });
    el.addEventListener("wheel", wheel, { passive: false }); el.addEventListener("pointermove", move); ro.observe(el);
    return () => { el.removeEventListener("wheel", wheel); el.removeEventListener("pointermove", move); ro.disconnect(); };
  }, [immersive, maxZ]);

  useFrameLoop(dt => {
    const m = mouse.current;
    // Once camera and pointer have settled, stop restyling: an idle page costs nothing and cards hold still.
    const moving = Math.abs(target.current - cam.current) > 0.3 || Math.abs(m.tx - m.x) > 0.002 || Math.abs(m.ty - m.y) > 0.002 || layoutDirty.current;
    if (!moving) { vel.current = 0; return; }
    layoutDirty.current = false;
    const prev = cam.current;
    cam.current = damp(cam.current, target.current, 6, dt);
    if (Math.abs(target.current - cam.current) <= 0.3) cam.current = target.current;
    vel.current = (cam.current - prev) / Math.max(dt, 1e-3);
    m.x = damp(m.x, m.tx, 4, dt); m.y = damp(m.y, m.ty, 4, dt);
    if (world.current) world.current.style.transform = `translateX(${-m.x * 28}px) rotateY(${m.x * 2.4}deg) rotateX(${-m.y * 1.6}deg)`;
    const spread = clamp(width.current * 0.23, 210, 380);
    let nearest = 0, best = Infinity;
    cards.current.forEach((el, i) => {
      if (!el) return;
      const side = i % 2 === 0 ? -1 : 1; // first project left, second right, …
      const rel = cam.current - i * STEP;           // 0 when this card is in focus
      const z = rel - FOCUS;
      const prox = Math.max(0, 1 - Math.abs(rel) / (STEP * 1.65));
      const pop = Math.sin(prox * Math.PI);         // slides toward the centre while approaching, back out after passing
      const x = side * (spread - pop * 48), y = 0;
      const rot = -side * (20 - pop * 6);
      const opacity = z > 140 ? clamp(1 - (z - 140) / 220, 0, 1) : clamp(1 - (-z - STEP * 2.2) / (STEP * 3), 0, 1);
      el.style.transform = `translate3d(${x}px, ${y}px, ${z}px) rotateY(${rot}deg)`;
      el.style.opacity = String(opacity);
      el.style.visibility = opacity < 0.01 ? "hidden" : "visible";
      el.style.zIndex = String(1000 - i);
      if (Math.abs(rel) < best) { best = Math.abs(rel); nearest = i; }
    });
    if (nearest !== focusRef.current) { focusRef.current = nearest; setFocus(nearest); }
  }, immersive && items.length > 0);
  useParticles(particles, vel, immersive && items.length > 0);

  const key = (e: React.KeyboardEvent) => {
    const i = focusRef.current;
    if (["ArrowUp", "ArrowRight", "w", "W"].includes(e.key)) { e.preventDefault(); goTo(i + 1); }
    else if (["ArrowDown", "ArrowLeft", "s", "S"].includes(e.key)) { e.preventDefault(); goTo(i - 1); }
    else if (e.key === "Home") { e.preventDefault(); goTo(0); }
    else if (e.key === "End") { e.preventDefault(); goTo(items.length - 1); }
    else if (e.key === "Enter" && items[i]) { e.preventDefault(); onOpen(items[i].project.id); }
  };

  const matches = query.trim() ? items.map((it, i) => ({ it, i })).filter(({ it }) => matchesProject(it.project, query)) : [];
  const pick = (i: number) => {
    setQuery("");
    if (immersive) { goTo(i); stage.current?.focus(); }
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
        <button className="secondary-btn" onClick={onDiscover}><FolderSearch size={15} /> Discover</button>
        <button className="primary-btn" onClick={onNew}><Plus size={16} /> New project</button>
      </div>
    </div>
  );

  if (projects.length === 0) return <div className="depth-page">{header}<Empty icon={<Folder size={20} />} title="No projects yet" body="Register a project by hand, or discover existing folders in an approved directory.">
    <button className="primary-btn small" onClick={onNew}><Plus size={14} /> New project</button><button className="secondary-btn small" onClick={onDiscover}>Discover</button></Empty></div>;

  if (!immersive) return (
    <div className="depth-page">{header}
      <div className="depth-flat">{items.map(it => <div key={it.project.id} id={`flat-${it.project.id}`} className="depth-flat-slot">
        <Card item={it} server={serverFor(it.project.id)} onOpen={() => onOpen(it.project.id)} flat /></div>)}</div>
    </div>
  );

  return (
    <div className="depth-page immersive">
      {header}
      <div className="depth-stage" ref={stage} tabIndex={0} onKeyDown={key} aria-label={`Projects in depth. ${items.length} projects. Scroll or use arrow keys to travel, Enter to open.`} aria-roledescription="3D project sequence">
        <canvas ref={particles} className="depth-particles" aria-hidden="true" />
        <div className="depth-world" ref={world}>
          {items.map((it, i) => <Card key={it.project.id} item={it} server={serverFor(it.project.id)} onOpen={() => onOpen(it.project.id)} flat={false}
            refFn={el => { cards.current[i] = el; }} />)}
        </div>
        <div className="depth-rail" aria-label="Jump to project">{items.map((it, i) =>
          <button key={it.project.id} className={i === focus ? "active" : ""} onClick={() => goTo(i)} aria-label={`Go to ${it.project.name}`} title={it.project.name} />)}</div>
        <div className="depth-hint"><span className="mono">{focus + 1} / {items.length}</span> Scroll or ↑ ↓ to travel · Enter opens · <b>{items[focus]?.project.name}</b></div>
      </div>
    </div>
  );
}
