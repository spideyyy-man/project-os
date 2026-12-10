import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, GitBranch, Search } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Project, RepoStatus } from "../types";
import { timeAgo } from "../lib";
import { useImmersive3D } from "../scene/palette";
import type { GateController, SceneGate, SceneInsets } from "./scenes/GitScene";
import { matchesProject } from "../projectOrder";
import { Empty, typingTarget } from "./ui";

const GitScene = lazy(() => import("./scenes/GitScene"));
/** Portal light and list dot per local state; the same soft palette as the gateway (jade = clean, amber = changes, coral = conflicts). */
const STATE_COLOR: Record<string, string> = { ok: "#4fd1a5", warn: "#ffb454", bad: "#ff6b6b", "": "#8a93a6" };
type Info = RepoStatus | string; // string = why Git is unavailable for that folder

/** Newest commit first; repos whose status failed or has no commits go last. */
export function orderRepos<T extends { id: string }>(repos: T[], info: Record<string, Info | undefined>): T[] {
  const at = (id: string) => { const s = info[id]; return s && typeof s !== "string" && s.lastCommit ? s.lastCommit[2] : -1; };
  return [...repos].sort((a, b) => at(b.id) - at(a.id));
}

function Gate({ p, info, onOpen, entering }: { p: Project; info: Info | undefined; onOpen: () => void; entering: boolean }) {
  const { s, local, sync, branch } = view(info);
  return (
    <button className={entering ? "gate entering" : "gate"} onClick={onOpen} aria-label={`Open repository ${p.name}`}>
      <span className="gate-floor" aria-hidden="true" />
      <span className="gate-frame" aria-hidden="true"><span className="gate-pillar l" /><span className="gate-pillar r" /><span className="gate-arch" /><span className="gate-portal" /></span>
      <span className="gate-label">
        <strong>{p.name}</strong>
        <span className="mono">{branch}</span>
        <span className="gate-chips"><span className={`chip ${local.k}`}>{local.t}</span>{sync && <span className="chip">{sync}</span>}</span>
        {s?.lastCommit && <span className="gate-last">{s.lastCommit[1].slice(0, 46)} · {timeAgo(s.lastCommit[2])}</span>}
      </span>
    </button>
  );
}

/** Repository gates in a left-to-right row. Selecting one flies through its portal (Immersive) or opens it directly. */
export function GitGates({ repos, onOpen, onError }: { repos: Project[]; onOpen: (id: string) => void; onError: (s: string) => void }) {
  const immersive = useImmersive3D();
  const [info, setInfo] = useState<Record<string, Info>>({});
  const [query, setQuery] = useState("");
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    let alive = true;
    (async () => { for (const p of repos) { const s = await api.gitStatus(p.id).catch(e => errorMessage(e)); if (!alive) return; setInfo(m => ({ ...m, [p.id]: s })); } })().catch(e => onError(errorMessage(e)));
    return () => { alive = false; };
  }, [repos, onError]);
  const ordered = useMemo(() => orderRepos(repos, info), [repos, info]);

  const control = useRef<GateController | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState(0);
  const list = useRef<HTMLElement>(null);
  useEffect(() => { list.current?.children[focus]?.scrollIntoView({ block: "nearest" }); }, [focus]); // the list follows travel
  // What the panels cover, so the scene can centre the gates in the free area (re-measured whenever any of them resizes).
  const hudTop = useRef<HTMLDivElement>(null), hudBottom = useRef<HTMLDivElement>(null), insets = useRef<SceneInsets | null>(null);
  const immersiveReady = immersive && repos.length > 0;
  useLayoutEffect(() => {
    const st = stage.current; if (!immersiveReady || !st) return;
    const measure = () => {
      const s = st.getBoundingClientRect(), l = list.current?.getBoundingClientRect(), t = hudTop.current?.getBoundingClientRect(), b = hudBottom.current?.getBoundingClientRect();
      insets.current = { left: l ? Math.max(0, l.right - s.left + 16) : 0, top: t ? Math.max(0, t.bottom - s.top) : 0, bottom: b ? Math.max(0, s.bottom - b.top) : 0 };
    };
    measure();
    const ro = new ResizeObserver(measure);
    for (const el of [st, list.current, hudTop.current, hudBottom.current]) if (el) ro.observe(el);
    return () => ro.disconnect();
  }, [immersiveReady, ordered.length]);
  const gatesData: SceneGate[] = useMemo(() => ordered.map(p => {
    const v = view(info[p.id]);
    return { id: p.id, name: p.name, branch: v.branch, local: v.local.t, color: STATE_COLOR[v.local.k] ?? STATE_COLOR[""], sync: v.sync, last: v.last };
  }), [ordered, info]);

  const enter = (i: number) => { if (ordered[i]) control.current?.open(i); };
  const key = (e: React.KeyboardEvent) => {
    const c = control.current; if (!c) return;
    if (typingTarget(e)) return; // the search box shares this handler: W, S, arrows, Home and End are text there
    if (["ArrowUp", "ArrowRight", "w", "W"].includes(e.key)) { e.preventDefault(); c.step(1); }
    else if (["ArrowDown", "ArrowLeft", "s", "S"].includes(e.key)) { e.preventDefault(); c.step(-1); }
    else if (e.key === "Home") { e.preventDefault(); c.goTo(0); }
    else if (e.key === "End") { e.preventDefault(); c.goTo(ordered.length - 1); }
    else if (e.key === "Enter" && !(e.target as HTMLElement).closest("button")) { e.preventDefault(); enter(focus); } // a focused button keeps its own Enter
  };
  const matches = query.trim() ? ordered.map((p, i) => ({ p, i })).filter(({ p }) => matchesProject(p, query)) : [];
  const pick = (i: number) => { setQuery(""); if (immersive) { control.current?.goTo(i); stage.current?.focus(); } else document.getElementById(`gate-${ordered[i]?.id}`)?.scrollIntoView({ block: "center" }); };

  const head = (
    <div className="depth-head">
      <div><div className="eyebrow">GIT TRACKER{repos.length ? ` · ${repos.length} ${repos.length === 1 ? "REPOSITORY" : "REPOSITORIES"}` : ""}</div><h1>Repositories</h1></div>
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
  const cur = ordered[focus], curView = cur ? view(info[cur.id]) : null;
  return (
    <div className="scene-page depth-stage" ref={stage} tabIndex={0} onKeyDown={key}
      aria-label={`Repository gates. ${ordered.length} repositories. Scroll or use arrow keys to travel, Enter to open.`} aria-roledescription="3D repository gates">
      <Suspense fallback={<div className="scene-fill scene-loading" />}>
        <GitScene gates={gatesData} control={control} onFocus={setFocus} onOpen={onOpen} onLeave={() => setLeaving(true)} insets={insets} />
      </Suspense>
      {leaving && <div className="scene-flash" aria-hidden="true" />}
      <div className="scene-hud-top" ref={hudTop}>{head}</div>
      {/* Every repository by name, with its state; the one in front is highlighted. Click to travel there. */}
      <nav className="repo-list" aria-label="Repositories" ref={list}>{ordered.map((p, i) => {
        const v = view(info[p.id]);
        return <button key={p.id} className={i === focus ? "active" : ""} aria-current={i === focus || undefined} style={{ ["--repo" as string]: STATE_COLOR[v.local.k] ?? STATE_COLOR[""] }}
          title={`${p.name} · ${v.branch} · ${v.local.t}`} onClick={() => { control.current?.goTo(i); stage.current?.focus(); }}>
          <span className="repo-dot" aria-hidden="true" /><span className="repo-name">{p.name}</span><small><span className="mono">{v.branch}</span> · {v.local.t}</small>
        </button>;
      })}</nav>
      {cur && curView && <div className="scene-hud-bottom" ref={hudBottom}>
        <div className="scene-focus">
          <span className="mono">{String(focus + 1).padStart(2, "0")} / {String(ordered.length).padStart(2, "0")}</span>
          <strong>{cur.name}</strong>
          <small><span className="mono">{curView.branch}</span> · {curView.local.t}{curView.sync ? ` · ${curView.sync}` : ""}</small>
        </div>
        <span className="depth-hint">Scroll or ← → to move · Enter walks through the gate</span>
        <button className="primary-btn" aria-label={`Open repository ${cur.name}`} onClick={() => enter(focus)}>Enter <ArrowRight size={15} /></button>
      </div>}
    </div>
  );
}

/** Branch, local state, sync and last commit for one repository, shared by the flat tile and the 3D gate. */
function view(info: Info | undefined) {
  const s = info && typeof info !== "string" ? info : null;
  const conflicts = s?.files.filter(f => f.conflict).length ?? 0;
  const local = !info ? { t: "Checking…", k: "" } : !s ? { t: "Git unavailable", k: "bad" } : conflicts ? { t: `${conflicts} conflicted`, k: "bad" }
    : s.files.length ? { t: `${s.files.length} changed`, k: "warn" } : { t: "Clean", k: "ok" };
  const sync = !s ? "" : !s.upstream ? "no upstream" : s.ahead || s.behind ? `↑${s.ahead} ↓${s.behind}` : "in sync";
  const branch = s?.branch ?? (s ? "detached HEAD" : typeof info === "string" ? "—" : "…");
  const last = s?.lastCommit ? `${s.lastCommit[1].slice(0, 60)} · ${timeAgo(s.lastCommit[2])}` : "";
  return { s, local, sync, branch, last };
}
