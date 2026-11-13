import { useEffect, useMemo, useRef, useState } from "react";
import { GitBranch, Search } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Project, RepoStatus } from "../types";
import { timeAgo } from "../lib";
import { clamp, useMotionLevel } from "../motion";
import { useDepthScene } from "../depthScene";
import { matchesProject } from "../projectOrder";
import { Empty } from "./ui";

const STEP = 620, FOCUS = 300, ENTER_MS = 420;
type Info = RepoStatus | string; // string = why Git is unavailable for that folder

/** Newest commit first; repos whose status failed or has no commits go last. */
export function orderRepos<T extends { id: string }>(repos: T[], info: Record<string, Info | undefined>): T[] {
  const at = (id: string) => { const s = info[id]; return s && typeof s !== "string" && s.lastCommit ? s.lastCommit[2] : -1; };
  return [...repos].sort((a, b) => at(b.id) - at(a.id));
}

function Gate({ p, info, onOpen, refFn, entering }: { p: Project; info: Info | undefined; onOpen: () => void; refFn?: (el: HTMLButtonElement | null) => void; entering: boolean }) {
  const s = info && typeof info !== "string" ? info : null;
  const conflicts = s?.files.filter(f => f.conflict).length ?? 0;
  const local = !info ? { t: "Checking…", k: "" } : !s ? { t: "Git unavailable", k: "bad" } : conflicts ? { t: `${conflicts} conflicted`, k: "bad" }
    : s.files.length ? { t: `${s.files.length} changed`, k: "warn" } : { t: "Clean", k: "ok" };
  const sync = !s ? "" : !s.upstream ? "no upstream" : s.ahead || s.behind ? `↑${s.ahead} ↓${s.behind}` : "in sync";
  return (
    <button ref={refFn} className={entering ? "gate entering" : "gate"} onClick={onOpen} aria-label={`Open repository ${p.name}`}>
      <span className="gate-floor" aria-hidden="true" />
      <span className="gate-frame" aria-hidden="true"><span className="gate-pillar l" /><span className="gate-pillar r" /><span className="gate-arch" /><span className="gate-portal" /></span>
      <span className="gate-label">
        <strong>{p.name}</strong>
        <span className="mono">{s?.branch ?? (s ? "detached HEAD" : typeof info === "string" ? "—" : "…")}</span>
        <span className="gate-chips"><span className={`chip ${local.k}`}>{local.t}</span>{sync && <span className="chip">{sync}</span>}</span>
        {s?.lastCommit && <span className="gate-last">{s.lastCommit[1].slice(0, 46)} · {timeAgo(s.lastCommit[2])}</span>}
      </span>
    </button>
  );
}

/** Repository gates in forward depth. Selecting one flies through its portal (Immersive) or opens it directly. */
export function GitGates({ repos, onOpen, onError }: { repos: Project[]; onOpen: (id: string) => void; onError: (s: string) => void }) {
  const motion = useMotionLevel();
  const immersive = motion === "full";
  const [info, setInfo] = useState<Record<string, Info>>({});
  const [query, setQuery] = useState("");
  const [entering, setEntering] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    (async () => { for (const p of repos) { const s = await api.gitStatus(p.id).catch(e => errorMessage(e)); if (!alive) return; setInfo(m => ({ ...m, [p.id]: s })); } })().catch(e => onError(errorMessage(e)));
    return () => { alive = false; };
  }, [repos, onError]);
  const ordered = useMemo(() => orderRepos(repos, info), [repos, info]);

  const stage = useRef<HTMLDivElement>(null);
  const gates = useRef<(HTMLButtonElement | null)[]>([]);
  const world = useRef<HTMLDivElement>(null);
  const { focus, focusRef, goTo, push, relayout } = useDepthScene({
    stage, count: ordered.length, step: STEP, active: immersive, itemSelector: ".gate",
    layout: ({ cam, mx, my, width }) => {
      if (world.current) world.current.style.transform = `translateX(${-mx * 22}px) rotateY(${mx * 2}deg) rotateX(${-my * 1.2}deg)`;
      const sway = clamp(width * 0.07, 50, 110);
      gates.current.forEach((el, i) => {
        if (!el) return;
        const rel = cam - i * STEP, z = rel - FOCUS;
        const x = (i % 2 === 0 ? -1 : 1) * sway * Math.min(1, Math.abs(rel) / STEP); // the path straightens as a gate comes into focus
        const opacity = z > 160 ? clamp(1 - (z - 160) / 240, 0, 1) : clamp(1 - (-z - STEP * 2.4) / (STEP * 3), 0, 1);
        el.style.transform = `translate3d(${x}px, 0px, ${z}px)`;
        el.style.opacity = String(opacity);
        el.style.visibility = opacity < 0.01 ? "hidden" : "visible";
        el.style.zIndex = String(1000 - i);
      });
    },
  });
  useEffect(() => relayout(), [ordered]); // eslint-disable-line react-hooks/exhaustive-deps

  const enter = (id: string, i: number) => {
    if (!immersive) { onOpen(id); return; }
    goTo(i); push(FOCUS + 120); setEntering(id); // fly through the portal, then open
    window.setTimeout(() => onOpen(id), ENTER_MS);
  };
  const key = (e: React.KeyboardEvent) => {
    const i = focusRef.current;
    if (["ArrowUp", "ArrowRight", "w", "W"].includes(e.key)) { e.preventDefault(); goTo(i + 1); }
    else if (["ArrowDown", "ArrowLeft", "s", "S"].includes(e.key)) { e.preventDefault(); goTo(i - 1); }
    else if (e.key === "Home") { e.preventDefault(); goTo(0); }
    else if (e.key === "End") { e.preventDefault(); goTo(ordered.length - 1); }
    else if (e.key === "Enter" && ordered[i]) { e.preventDefault(); enter(ordered[i].id, i); }
  };
  const matches = query.trim() ? ordered.map((p, i) => ({ p, i })).filter(({ p }) => matchesProject(p, query)) : [];
  const pick = (i: number) => { setQuery(""); if (immersive) { goTo(i); stage.current?.focus(); } else document.getElementById(`gate-${ordered[i]?.id}`)?.scrollIntoView({ block: "center" }); };

  const head = (
    <div className="depth-head">
      <div><div className="eyebrow">GIT TRACKER</div><h1>Repositories</h1></div>
      <div className="depth-search">
        <label className="search-box"><Search size={15} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Find a repository…" aria-label="Find a repository"
          onKeyDown={e => { if (e.key === "Enter" && matches[0]) pick(matches[0].i); if (e.key === "Escape") setQuery(""); }} /></label>
        {matches.length > 0 && <div className="depth-results" role="listbox" aria-label="Matching repositories">{matches.slice(0, 8).map(({ p, i }) =>
          <button key={p.id} role="option" aria-selected={false} onClick={() => pick(i)}><GitBranch size={13} /> {p.name}<small>{p.primaryPath}</small></button>)}</div>}
        {query.trim() && matches.length === 0 && <div className="depth-results"><span className="depth-none">No repository matches “{query}”.</span></div>}
      </div>
      <span className="hint">Local Git works without any remote or GitHub connection.</span>
    </div>
  );

  if (repos.length === 0) return <div className="depth-page">{head}<Empty icon={<GitBranch size={20} />} title="No repositories yet" body="Register a project with a local folder (or discover existing folders) to track its Git repository." /></div>;
  if (!immersive) return <div className="depth-page">{head}<div className="gate-flat">{ordered.map(p => <div key={p.id} id={`gate-${p.id}`}><Gate p={p} info={info[p.id]} onOpen={() => onOpen(p.id)} entering={false} /></div>)}</div></div>;
  return (
    <div className="depth-page immersive">
      {head}
      <div className={entering ? "depth-stage gate-stage entering" : "depth-stage gate-stage"} ref={stage} tabIndex={0} onKeyDown={key}
        aria-label={`Repository gates. ${ordered.length} repositories. Scroll or use arrow keys to travel, Enter to open.`} aria-roledescription="3D repository gates">
        <div className="depth-world" ref={world}>
          {ordered.map((p, i) => <Gate key={p.id} p={p} info={info[p.id]} entering={entering === p.id} onOpen={() => enter(p.id, i)} refFn={el => { gates.current[i] = el; }} />)}
        </div>
        <div className="depth-rail" aria-label="Jump to repository">{ordered.map((p, i) =>
          <button key={p.id} className={i === focus ? "active" : ""} onClick={() => goTo(i)} aria-label={`Go to ${p.name}`} title={p.name} />)}</div>
        <div className="depth-hint"><span className="mono">{focus + 1} / {ordered.length}</span> Scroll or ↑ ↓ to travel · Enter opens · <b>{ordered[focus]?.name}</b></div>
        <div className="gate-veil" aria-hidden="true" />
      </div>
    </div>
  );
}
