import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Bot, Download, Folder, GitBranch, Lightbulb } from "lucide-react";
import { api, errorMessage } from "../api";
import type { HistoryItem, Project, ProjectSummary } from "../types";
import { clock12, localDayRange } from "../calendarDays";
import { daySeries, lastDays, promptOutcomes, repoActivity, seriesCsv, sessionsByProject } from "../insights";
import { stamp, timeAgo } from "../lib";
import { useMotionLevel } from "../motion";
import { useImmersive3D } from "../scene/palette";
import type { SceneNode } from "./scenes/AnalyticsScene";
import { BarChart } from "./Charts";

type Node = "projects" | "repos" | "sessions" | "insights";
/** Bounded space: left, top, right, bottom. Scrolling walks this order and stops at the ends. */
const ORDER: Node[] = ["projects", "insights", "repos", "sessions"];
const NODE: Record<Node, { label: string; side: "left" | "right" | "top" | "bottom"; icon: React.ReactNode; turn: string }> = {
  projects: { label: "Projects", side: "left", icon: <Folder size={22} />, turn: "rotateY(24deg) translateX(120px)" },
  repos: { label: "Repositories", side: "right", icon: <GitBranch size={22} />, turn: "rotateY(-24deg) translateX(-120px)" },
  sessions: { label: "Claude sessions", side: "bottom", icon: <Bot size={22} />, turn: "rotateX(20deg) translateY(-80px)" },
  insights: { label: "Development insights", side: "top", icon: <Lightbulb size={22} />, turn: "rotateX(-20deg) translateY(80px)" },
};
const RANGES = [7, 30, 60] as const;
const ENTER_MS = 650;
const AnalyticsScene = lazy(() => import("./scenes/AnalyticsScene"));

/** Analytics as a small bounded space around you: four destinations, each opening a conventional detail view. */
export function AnalyticsSpace({ projects, onOpenProject, onError, onNotice }: { projects: Project[]; onOpenProject: (id: string) => void; onError: (s: string) => void; onNotice: (s: string) => void }) {
  const motion = useMotionLevel();
  const immersive = useImmersive3D();
  const [range, setRange] = useState<(typeof RANGES)[number]>(30);
  const [history, setHistory] = useState<HistoryItem[] | null>(null);
  const [summaries, setSummaries] = useState<ProjectSummary[]>([]);
  const [failed, setFailed] = useState(false);
  const [focus, setFocus] = useState<Node | null>(null);
  const [open, setOpen] = useState<Node | null>(null);
  const [entering, setEntering] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const days = useMemo(() => lastDays(range), [range]);
  const request = useRef(0);
  const load = useCallback(() => {
    const id = ++request.current; // answers that arrive after a newer request are ignored
    const from = localDayRange(days[0])[0], to = localDayRange(days[days.length - 1])[1];
    return Promise.all([api.calendarHistory(from, to), api.projectSummaries()]).then(([h, s]) => { if (id === request.current) { setHistory(h); setSummaries(s); setFailed(false); } }).catch(e => { if (id === request.current) { setFailed(true); onError(errorMessage(e)); } });
  }, [days, onError]);
  useEffect(() => { setHistory(null); void load(); }, [load]); // a new range never shows the previous range's numbers
  const loadingText = failed ? "Recorded activity could not be loaded." : "Loading…";
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []); // no transition outlives the page

  const scope = useMemo(() => new Set(projects.map(p => p.name)), [projects]);
  const items = useMemo(() => (history ?? []).filter(h => !h.projectName || scope.has(h.projectName)), [history, scope]);
  const series = useMemo(() => daySeries(items, days), [items, days]);
  const repos = useMemo(() => repoActivity(items, days), [items, days]);
  const sessions = useMemo(() => items.filter(h => h.kind === "claude").sort((a, b) => b.at - a.at), [items]);
  const outcomes = useMemo(() => promptOutcomes(items), [items]);
  const ordered = summaries.filter(s => projects.some(p => p.id === s.projectId));
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const preview: Record<Node, string> = {
    projects: `${ordered.filter(s => s.lastActivity && s.lastActivity >= localDayRange(days[0])[0]).length} with recorded activity`,
    repos: `${sum(series.commits)} commits across ${repos.length} repositor${repos.length === 1 ? "y" : "ies"}`,
    sessions: `${sessions.length} session${sessions.length === 1 ? "" : "s"}${sessions.some(s => s.ongoing) ? " · one in progress" : ""}`,
    insights: `${sum(series.tasks)} tasks completed · ${outcomes.completed + outcomes.failed + outcomes.other} prompt runs`,
  };

  const activeProjects = ordered.filter(s => s.lastActivity && s.lastActivity >= localDayRange(days[0])[0]).length;
  const runs = outcomes.completed + outcomes.failed + outcomes.other;
  const nodes: SceneNode[] = useMemo(() => history === null ? ORDER.map(id => ({ id, label: NODE[id].label, value: "…", caption: failed ? "Could not load recorded activity" : "Loading recorded activity" })) : [
    { id: "projects", label: "Projects", value: String(activeProjects), caption: `with recorded activity in ${range} days` },
    { id: "repos", label: "Repositories", value: String(sum(series.commits)), caption: `commits across ${repos.length} repositor${repos.length === 1 ? "y" : "ies"}` },
    { id: "sessions", label: "Claude sessions", value: String(sessions.length), caption: sessions.some(s => s.ongoing) ? "one in progress now" : `in the last ${range} days` },
    { id: "insights", label: "Development insights", value: String(sum(series.tasks) + runs), caption: `${sum(series.tasks)} tasks completed · ${runs} prompt runs` },
  ], [history, failed, activeProjects, range, series, repos.length, sessions, runs]); // eslint-disable-line react-hooks/exhaustive-deps
  const totals = useMemo(() => series.commits.map((c, i) => c + series.sessions[i] + series.prompts[i]), [series]);

  const go = (n: Node) => {
    if (motion !== "full") { setOpen(n); return; }
    if (entering) return;
    setFocus(n); setEntering(true);
    timer.current = window.setTimeout(() => { setEntering(false); setOpen(n); }, ENTER_MS);
  };
  const key = (e: React.KeyboardEvent) => {
    const dir: Record<string, Node> = { ArrowLeft: "projects", ArrowRight: "repos", ArrowUp: "insights", ArrowDown: "sessions" };
    if (dir[e.key]) { e.preventDefault(); setFocus(dir[e.key]); }
    else if (e.key === "Enter" && focus) { e.preventDefault(); go(focus); }
    else if (e.key === "Escape") setFocus(null);
  };
  useEffect(() => {
    const el = stage.current; if (!el || open) return;
    let last = 0;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (Date.now() - last < 350 || Math.abs(e.deltaY) < 8) return; // one step per gesture
      last = Date.now();
      setFocus(f => { const i = f ? ORDER.indexOf(f) : -1; const n = Math.min(ORDER.length - 1, Math.max(0, i + (e.deltaY > 0 ? 1 : -1))); return ORDER[n]; });
    };
    const move = (e: PointerEvent) => { const r = el.getBoundingClientRect(); el.style.setProperty("--px", `${((e.clientX - r.left) / r.width - 0.5) * 8}deg`); el.style.setProperty("--py", `${-((e.clientY - r.top) / r.height - 0.5) * 6}deg`); };
    el.addEventListener("wheel", wheel, { passive: false }); el.addEventListener("pointermove", move);
    return () => { el.removeEventListener("wheel", wheel); el.removeEventListener("pointermove", move); };
  }, [open]);

  const rangePicker = <div className="segmented" role="radiogroup" aria-label="Time range">{RANGES.map(r => <button key={r} role="radio" aria-checked={range === r} onClick={() => setRange(r)}>{r} days</button>)}</div>;

  const heading = <div className="page-heading"><div><div className="eyebrow">ANALYTICS</div><h1>Development activity</h1><p>Projects, repositories, Claude sessions and basic insights, from recorded data only.</p></div></div>;

  if (open) return (
    <div className="page-wrap">{heading}<div className="an-detail motion-fade-in">
      <div className="an-detail-head">
        <button className="secondary-btn tiny" onClick={() => { setOpen(null); setFocus(open); }}><ArrowLeft size={13} /> Analytics space</button>
        <h2>{NODE[open].label}</h2>
        {rangePicker}
      </div>
      {history === null ? <p className="hint" role="status">{loadingText} {failed && <button className="text-btn" onClick={() => void load()}>Try again</button>}</p> : <>
        {open === "projects" && <div className="panel">
          <table className="data-table"><thead><tr><th>Project</th><th>Last recorded activity</th><th>Branch</th><th>Claude</th><th>Progress</th></tr></thead><tbody>
            {ordered.map(s => { const p = projects.find(x => x.id === s.projectId)!; return (
              <tr key={s.projectId} className="clickable" onClick={() => onOpenProject(s.projectId)}><td><button className="link-btn" onClick={e => { e.stopPropagation(); onOpenProject(s.projectId); }}><strong>{p.name}</strong></button></td>
                <td>{s.lastActivity ? <>{s.lastActivityKind} · <span className="mono">{timeAgo(s.lastActivity)}</span></> : <span className="hint">Nothing recorded</span>}</td>
                <td className="mono">{s.branch ?? <span className="hint">—</span>}</td>
                <td>{s.claudeActive ? <span className="chip ok">active</span> : s.claudeLast ? timeAgo(s.claudeLast) : <span className="hint">none linked</span>}</td>
                <td>{s.progress == null ? <span className="hint">No data</span> : `${Math.round(s.progress)}%`}</td></tr>); })}
          </tbody></table>
          {ordered.length === 0 && <p className="panel-empty">No projects yet.</p>}
        </div>}
        {open === "repos" && <div className="an-cards">
          {repos.length === 0 && <p className="panel-empty">No commits recorded in the last {range} days. Commits appear after a project's Git history is imported or synced.</p>}
          {repos.map(r => <div key={r.project} className="panel an-repo"><div className="an-repo-top"><strong>{r.project}</strong><span className="mono">{r.commits} commit{r.commits === 1 ? "" : "s"}</span></div>
            <Spark values={r.perDay} label={`${r.project} commits per day`} />
            <small>Latest: {r.last.title} · <span className="mono">{stamp(r.last.at)}</span></small></div>)}
        </div>}
        {open === "sessions" && <div className="an-split">
          <div className="panel"><h3>Recent sessions</h3>
            {sessions.length === 0 && <p className="panel-empty">No Claude sessions recorded in the last {range} days.</p>}
            {sessions.slice(0, 60).map((s, i) => <div key={i} className="attn-row"><span style={{ minWidth: 0 }}><strong>{s.title}</strong><small> · {s.projectName ?? "not linked"} · {s.detail}</small></span>
              <small className="mono">{s.ongoing ? "in progress" : `${stamp(s.at)}${s.end ? ` – ${clock12(s.end)}` : ""}`}</small></div>)}</div>
          <div className="panel"><h3>By project</h3>{sessionsByProject(items).map(r => <div key={r.project} className="attn-row"><span>{r.project}</span><strong className="mono">{r.sessions}</strong></div>)}</div>
        </div>}
        {open === "insights" && <div className="an-insights">
          <div className="an-kpis">
            <div className="kpi"><small>COMMITS</small><strong>{sum(series.commits)}</strong></div>
            <div className="kpi"><small>CLAUDE SESSIONS</small><strong>{sum(series.sessions)}</strong></div>
            <div className="kpi"><small>PROMPT RUNS</small><strong>{outcomes.completed + outcomes.failed + outcomes.other}</strong><span>{outcomes.completed} completed · {outcomes.failed} failed</span></div>
            <div className="kpi"><small>TASKS COMPLETED</small><strong>{sum(series.tasks)}</strong></div>
          </div>
          <div className="panel"><div className="panel-heading"><div><h3>Recorded activity per day</h3><p>Commits, Claude sessions and prompt runs, from stored records only (your local days).</p></div>
            <button className="secondary-btn tiny" onClick={() => api.writeExport(`project-os-activity-${days[0]}-to-${days[days.length - 1]}.csv`, seriesCsv(series)).then(p => onNotice(`Exported to ${p}`)).catch(e => onError(errorMessage(e)))}><Download size={13} /> CSV</button></div>
            <BarChart labels={days.map(d => d.slice(5))} label="Recorded activity per day" series={[{ name: "Commits", color: "var(--ok)", values: series.commits }, { name: "Claude sessions", color: "var(--accent)", values: series.sessions }, { name: "Prompt runs", color: "var(--info)", values: series.prompts }]} /></div>
          <p className="hint">Not shown here by design: hours worked, token usage and productivity scores.</p>
        </div>}
      </>}
    </div></div>
  );

  if (immersive) return (
    <div ref={stage} className={`scene-page an-stage${entering ? " entering" : ""}`} tabIndex={0} onKeyDown={key}
      aria-label="Analytics space. Projects to the left, repositories to the right, insights above, Claude sessions below. Drag to look around." aria-roledescription="3D analytics space">
      <Suspense fallback={<div className="scene-fill scene-loading" />}>
        <AnalyticsScene nodes={nodes} focus={focus} entering={entering} totals={totals} caption={`Recorded activity per day · last ${range} days`} onPick={go} />
      </Suspense>
      {entering && <div className="scene-flash" aria-hidden="true" />}
      <div className="scene-hud-top"><div className="depth-head an-hud-head">
        <div><div className="eyebrow">ANALYTICS</div><h1>Development activity</h1></div>
        <span className="hint">Drag to look around · arrows or scroll turn to a destination · Enter opens</span>
        {rangePicker}
      </div></div>
      <div className="scene-hud-bottom an-hud">
        {ORDER.map(n => <button key={n} className={`an-node side-${NODE[n].side}${focus === n ? " focus" : ""}`} onFocus={() => setFocus(n)} onClick={() => go(n)}
          aria-label={`${NODE[n].label}: ${preview[n]}`}><span className="an-icon">{NODE[n].icon}</span><span><strong>{NODE[n].label}</strong><small>{history === null ? loadingText : preview[n]}</small></span></button>)}
        {focus && <button className="primary-btn" onClick={() => go(focus)}>Open {NODE[focus].label} <ArrowRight size={15} /></button>}
      </div>
    </div>
  );

  return (
    <div className="page-wrap">{heading}<div className="an-wrap">
      <div className="an-bar"><span className="hint">Use the arrow keys or scroll to look around; Enter or click opens a destination.</span>{rangePicker}</div>
      <div ref={stage} className={`an-stage${entering ? " entering" : ""}${focus ? ` look-${NODE[focus].side}` : ""}`} tabIndex={0} onKeyDown={key}
        aria-label="Analytics space. Projects to the left, repositories to the right, insights above, Claude sessions below." aria-roledescription="3D analytics space">
        <div className="an-world" style={{ transform: focus ? NODE[focus].turn : undefined }}>
          <div className="an-center" aria-hidden="true"><span className="an-beacon" /><span className="an-you">You</span><span className="an-platform" /></div>
          {ORDER.map(n => <button key={n} className={`an-node side-${NODE[n].side}${focus === n ? " focus" : ""}`} onFocus={() => setFocus(n)} onClick={() => go(n)}
            aria-label={`${NODE[n].label}: ${preview[n]}`}>
            <span className="an-icon">{NODE[n].icon}</span><strong>{NODE[n].label}</strong><small>{history === null ? loadingText : preview[n]}</small></button>)}
        </div>
      </div>
    </div></div>
  );
}

/** Tiny per-day bar sparkline (no axes). */
function Spark({ values, label }: { values: number[]; label: string }) {
  const max = Math.max(1, ...values);
  return <svg className="an-spark" viewBox={`0 0 ${values.length * 4} 24`} preserveAspectRatio="none" role="img" aria-label={label}>
    {values.map((v, i) => <rect key={i} x={i * 4} y={24 - (v / max) * 24} width={3} height={(v / max) * 24} />)}</svg>;
}
