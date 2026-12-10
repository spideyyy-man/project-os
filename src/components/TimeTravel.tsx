import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Bot, CalendarClock, CheckSquare, ChevronLeft, ChevronRight, Flag, GitCommit, Lock, Plus, SquareTerminal } from "lucide-react";
import { api, errorMessage } from "../api";
import type { HistoryItem } from "../types";
import { bucketByDay, clock12, dayKind, dayOfTs, hhmm12, isoOf, localDayRange, localMonthRange, monthCells } from "../calendarDays";
import { todayISO } from "../lib";
import { useMotionLevel } from "../motion";
import { hasWebGL } from "../scene/palette";
import type { CalItem } from "./CalendarView";

const WARP_MS = 950, SWAP_MS = 850, RETURN_FADE_MS = 300, RETURN_MS = 850;
const WarpScene = lazy(() => import("./scenes/WarpScene"));
const KIND: Record<string, { label: string; icon: React.ReactNode }> = {
  claude: { label: "Claude session", icon: <Bot size={14} /> }, commit: { label: "Commit", icon: <GitCommit size={14} /> }, prompt: { label: "Scheduled prompt", icon: <CalendarClock size={14} /> },
  terminal: { label: "Terminal", icon: <SquareTerminal size={14} /> }, task: { label: "Task completed", icon: <CheckSquare size={14} /> }, project: { label: "Project event", icon: <Flag size={14} /> },
};
const longDay = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const monthTitle = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" });
const shiftMonth = (iso: string, n: number) => { const [y, m] = iso.split("-").map(Number); return isoOf(new Date(y, m - 1 + n, 1)); };

const NONE: HistoryItem[] = [];
type Phase = "month" | "warping" | "day" | "leaving" | "returning";

/** Monthly calendar with a forward "time travel" into a day. Past days are a read-only record built only from stored data. */
export function TimeTravel({ planned, onAddEvent, onError }: { planned: CalItem[]; onAddEvent: (day: string) => void; onError: (s: string) => void }) {
  const today = todayISO();
  const motion = useMotionLevel();
  const [month, setMonth] = useState(today.slice(0, 8) + "01");
  // The records are tagged with their month, so a month whose load is pending or failed is never drawn with another month's data.
  const [loaded, setLoaded] = useState<{ month: string; items: HistoryItem[] }>({ month: "", items: NONE });
  const wanted = useRef("");
  const [day, setDay] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("month");
  const [origin, setOrigin] = useState("50% 50%");
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const later = (ms: number, fn: () => void) => { timers.current.push(window.setTimeout(fn, ms)); };

  // Load the month being looked at (or the selected day's month). Today's view refreshes every minute so "so far" stays true.
  const viewMonth = day ? day.slice(0, 8) + "01" : month;
  const history = loaded.month === viewMonth ? loaded.items : NONE;
  const load = useCallback(() => {
    const [a, b] = localMonthRange(viewMonth); wanted.current = viewMonth;
    return api.calendarHistory(a, b).then(items => { if (wanted.current === viewMonth) setLoaded({ month: viewMonth, items }); }).catch(e => onError(errorMessage(e)));
  }, [viewMonth, onError]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (day !== today) return; const t = setInterval(() => void load(), 60000); return () => clearInterval(t); }, [day, today, load]);

  const buckets = useMemo(() => bucketByDay(history), [history]);
  const plannedByDay = useMemo(() => { const m = new Map<string, number>(); planned.forEach(p => m.set(p.day, (m.get(p.day) ?? 0) + 1)); return m; }, [planned]);

  const open = (iso: string, el: HTMLElement) => {
    if (phase !== "month") return; // an interrupted transition never stacks
    if (motion !== "full") { setDay(iso); setPhase("day"); return; }
    const grid = el.closest(".tt-grid")!.getBoundingClientRect(), r = el.getBoundingClientRect();
    setOrigin(`${r.left - grid.left + r.width / 2}px ${r.top - grid.top + r.height / 2}px`);
    setDay(iso); setPhase("warping");
    later(SWAP_MS, () => setPhase("day"));
  };
  const back = () => {
    if (phase !== "day") return;
    if (day) setMonth(day.slice(0, 8) + "01");
    if (motion !== "full") { setPhase("month"); setDay(null); return; }
    setPhase("leaving");
    later(RETURN_FADE_MS, () => { setPhase("returning"); setDay(null); later(RETURN_MS, () => setPhase("month")); });
  };
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") back(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); });

  const showDay = day && (phase === "day" || phase === "leaving");
  return (
    <div className={`tt tt-phase-${phase}`} style={{ ["--warp-ms" as string]: `${WARP_MS}ms`, ["--return-ms" as string]: `${RETURN_MS}ms` }}>
      {!showDay && <MonthGrid month={month} today={today} buckets={buckets} plannedByDay={plannedByDay} origin={origin} onOpen={open}
        onPrev={() => setMonth(m => shiftMonth(m, -1))} onNext={() => setMonth(m => shiftMonth(m, 1))} onToday={() => setMonth(today.slice(0, 8) + "01")} />}
      {phase === "warping" && day && <div className="tt-tunnel" aria-hidden="true">{hasWebGL() && <Suspense fallback={null}><WarpScene /></Suspense>}<span>{longDay(day)}</span></div>}
      {showDay && <DayView day={day} today={today} history={history} planned={planned.filter(p => p.day === day)} onBack={back} onAddEvent={onAddEvent} />}
    </div>
  );
}

function MonthGrid({ month, today, buckets, plannedByDay, origin, onOpen, onPrev, onNext, onToday }: {
  month: string; today: string; buckets: Map<string, Record<string, number>>; plannedByDay: Map<string, number>; origin: string;
  onOpen: (iso: string, el: HTMLElement) => void; onPrev: () => void; onNext: () => void; onToday: () => void;
}) {
  const cells = monthCells(month);
  return (
    <section className="tt-month" style={{ transformOrigin: origin }} aria-label={monthTitle(month)}>
      <div className="tt-head">
        <h2>{monthTitle(month)}</h2>
        <div className="btn-row"><button className="icon-btn" onClick={onPrev} aria-label="Previous month"><ChevronLeft size={16} /></button>
          <button className="secondary-btn tiny" onClick={onToday}>Today</button>
          <button className="icon-btn" onClick={onNext} aria-label="Next month"><ChevronRight size={16} /></button></div>
      </div>
      <div className="tt-grid" role="grid">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(d => <span key={d} className="tt-dow" role="columnheader">{d}</span>)}
        {cells.map(iso => {
          const rec = buckets.get(iso) ?? {};
          const total = Object.values(rec).reduce((a, b) => a + b, 0);
          const plan = plannedByDay.get(iso) ?? 0;
          const summary = [rec.claude && `${rec.claude} Claude session${rec.claude > 1 ? "s" : ""}`, rec.commit && `${rec.commit} commit${rec.commit > 1 ? "s" : ""}`, rec.prompt && `${rec.prompt} prompt run${rec.prompt > 1 ? "s" : ""}`,
            plan && `${plan} planned`].filter(Boolean).join(" · ");
          return (
            <button key={iso} role="gridcell" className={`tt-cell${iso.slice(0, 7) !== month.slice(0, 7) ? " out" : ""}${iso === today ? " today" : ""}`}
              onClick={e => onOpen(iso, e.currentTarget)} aria-label={`${longDay(iso)}${summary ? `: ${summary}` : ": nothing recorded"}`} title={summary || "Nothing recorded"}>
              <span className="tt-num">{Number(iso.slice(8))}</span>
              {total > 0 && <span className="tt-marks" aria-hidden="true">
                {rec.claude ? <i className="m-claude" /> : null}{rec.commit ? <i className="m-commit" /> : null}{rec.prompt ? <i className="m-prompt" /> : null}
                {(rec.terminal || rec.task || rec.project) ? <i className="m-other" /> : null}<b>{total}</b></span>}
              {plan > 0 && <span className="tt-plan" aria-hidden="true" />}
            </button>);
        })}
      </div>
      <p className="tt-legend"><i className="m-claude" /> Claude <i className="m-commit" /> Commits <i className="m-prompt" /> Scheduled prompts <i className="m-other" /> Other activity <span className="tt-plan-key" /> Planned · Only recorded activity is marked.</p>
    </section>
  );
}

function DayView({ day, today, history, planned, onBack, onAddEvent }: { day: string; today: string; history: HistoryItem[]; planned: CalItem[]; onBack: () => void; onAddEvent: (day: string) => void }) {
  const kind = dayKind(day, today);
  const [from, to] = localDayRange(day);
  const now = Date.now() / 1000;
  // Recorded items that happened on this day, including a session that started the evening before and ran past midnight.
  const recorded = history.filter(h => (h.at >= from && h.at < to) || (h.end !== null && h.at < from && h.end >= from));
  type Row = { key: string; sort: number; time: string; title: string; detail: string; kind: string; project: string | null; planned: boolean; ongoing: boolean };
  const rows: Row[] = [
    ...recorded.map((h, i) => ({ key: `h${i}`, sort: Math.max(h.at, from), time: `${clock12(h.at)}${h.end && h.end - h.at >= 60 ? ` – ${clock12(h.end)}` : ""}${dayOfTs(h.at) !== day ? " (from the day before)" : ""}`,
      title: h.title, detail: h.detail, kind: h.kind, project: h.projectName, planned: false, ongoing: h.ongoing })),
    ...planned.map(p => ({ key: `p${p.id}`, sort: p.time ? from + Number(p.time.slice(0, 2)) * 3600 + Number(p.time.slice(3, 5)) * 60 : from - 1, time: p.time ? hhmm12(p.time) : "All day",
      title: p.label.replace(/^[^\w]*\d{2}:\d{2}\s*/, ""), detail: p.detail ?? "", kind: p.kind, project: null, planned: true, ongoing: false })),
  ].sort((a, b) => a.sort - b.sort);
  const count = (k: string) => recorded.filter(h => h.kind === k).length;
  const projects = [...new Set(recorded.map(h => h.projectName).filter(Boolean))] as string[];
  const repos = projects.map(p => ({ p, commits: recorded.filter(h => h.kind === "commit" && h.projectName === p) })).filter(r => r.commits.length);
  const upcoming = kind === "today" ? rows.filter(r => r.planned && r.sort > now) : [];
  return (
    <section className="tt-day" aria-label={longDay(day)}>
      <div className="tt-day-head">
        <button className="secondary-btn tiny" onClick={onBack}><ArrowLeft size={13} /> {monthTitle(day)}</button>
        <div><h2>{longDay(day)}</h2><span className={`chip ${kind === "today" ? "ok" : ""}`}>{kind === "past" ? "Historical record" : kind === "today" ? "Today so far" : "Planned"}</span></div>
        {kind !== "past" && <button className="primary-btn tiny" onClick={() => onAddEvent(day)}><Plus size={13} /> Add event</button>}
      </div>
      <div className="tt-day-body">
        <ol className="tt-timeline" aria-label="Timeline">
          {rows.length === 0 && <li className="tt-none">{kind === "future" ? "Nothing planned for this day yet." : "Nothing was recorded on this day."}</li>}
          {rows.map(r => <li key={r.key} className={`tt-row tk-${r.kind}${r.planned ? " is-plan" : ""}`}>
            <span className="tt-time mono">{r.time}</span>
            <span className="tt-dot" aria-hidden="true">{KIND[r.kind]?.icon ?? <CalendarClock size={14} />}</span>
            <span className="tt-what"><strong>{r.title}</strong><small>{r.planned ? `Planned · ${r.detail}` : `${KIND[r.kind]?.label ?? r.kind} · ${r.detail}`}{r.project ? ` · ${r.project}` : ""}</small></span>
            {r.ongoing && <span className="chip ok">in progress</span>}
          </li>)}
        </ol>
        <aside className="tt-side">
          <div className="panel"><h3>Day overview</h3>
            <dl className="tt-stats"><dt>Claude sessions</dt><dd>{count("claude")}</dd><dt>Commits</dt><dd>{count("commit")}</dd><dt>Prompt runs</dt><dd>{count("prompt")}</dd>
              <dt>Tasks completed</dt><dd>{count("task")}</dd><dt>Projects touched</dt><dd>{projects.length}</dd><dt>Planned items</dt><dd>{planned.length}</dd></dl></div>
          {repos.length > 0 && <div className="panel"><h3>Repositories</h3>{repos.map(r => <div key={r.p} className="tt-repo"><strong>{r.p}</strong><small>{r.commits.length} commit{r.commits.length > 1 ? "s" : ""}</small>
            {r.commits.slice(0, 3).map((c, i) => <span key={i} className="tt-commit">{c.title}</span>)}</div>)}</div>}
          {kind === "today" && <div className="panel"><h3>Still to come today</h3>{upcoming.length ? upcoming.map(u => <div key={u.key} className="tt-up"><span className="mono">{u.time}</span> {u.title}</div>) : <p className="hint">Nothing else planned today.</p>}</div>}
          {kind === "past" && <p className="tt-readonly"><Lock size={12} /> A record of what happened, built only from stored data. Nothing here can launch, resume or change anything.</p>}
        </aside>
      </div>
    </section>
  );
}
