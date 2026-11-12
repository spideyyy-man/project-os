import { useEffect, useMemo, useState } from "react";
import { BarChart3, Download, FileDown, Info } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Analytics, Project } from "../types";
import { formatMinutes, formatPercent, todayISO } from "../lib";
import { BarChart, Donut, Heatmap, LineChart } from "./Charts";
import { AnalyticsPage as HealthPage } from "./Intel";
import { Empty, Kpi, Skeleton } from "./ui";

const shift = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const C = { a: "var(--accent-strong)", b: "var(--accent-2)", c: "var(--ok)", d: "var(--warn)", e: "var(--bad-strong)", f: "var(--accent-3)", g: "var(--text-4)" };
const STATUS_COLORS: Record<string, string> = { planning: C.b, active: C.c, paused: C.d, completed: C.a, archived: C.g };

/** CSV text for the daily series; values are numbers/ISO days only, so no quoting is needed. */
export function toCsv(a: Analytics): string {
  const head = "day,tasks_completed,tasks_created,personal_completed,commits,claude_sessions,terminal_sessions,measured_minutes,manual_minutes,jobs_completed,jobs_failed";
  return [head, ...a.days.map(d => [d.day, d.tasksCompleted, d.tasksCreated, d.personalCompleted, d.commits, d.claudeSessions, d.terminalSessions, d.measuredMinutes, d.manualMinutes, d.jobsCompleted, d.jobsFailed].join(","))].join("\n") + "\n";
}

export function AnalyticsV2({ projects, onOpenProject, onError, onNotice }: { projects: Project[]; onOpenProject: (id: string) => void; onError: (s: string) => void; onNotice: (s: string) => void }) {
  const today = todayISO();
  const [range, setRange] = useState<{ from: string; to: string; preset: string }>({ from: shift(today, -29), to: today, preset: "30" });
  const [projectId, setProjectId] = useState("");
  const [data, setData] = useState<Analytics | null>(null);
  const [tab, setTab] = useState<"activity" | "health">("activity");
  useEffect(() => { setData(null); api.analytics(range.from, range.to, projectId || null).then(setData).catch(e => onError(errorMessage(e))); }, [range.from, range.to, projectId, onError]);
  const preset = (n: number) => setRange({ from: shift(today, -(n - 1)), to: today, preset: String(n) });
  const t = useMemo(() => {
    if (!data) return null;
    const sum = (k: keyof Analytics["days"][number]) => data.days.reduce((a, d) => a + (d[k] as number), 0);
    const jobs = sum("jobsCompleted") + sum("jobsFailed");
    return { done: sum("tasksCompleted"), created: sum("tasksCreated"), personal: sum("personalCompleted"), commits: sum("commits"), sessions: sum("claudeSessions"), terms: sum("terminalSessions"),
      measured: sum("measuredMinutes"), manual: sum("manualMinutes"), jobsOk: sum("jobsCompleted"), jobsBad: sum("jobsFailed"), success: jobs ? (sum("jobsCompleted") / jobs) * 100 : null };
  }, [data]);
  const labels = data?.days.map(d => d.day) ?? [];
  const exportCsv = () => data && api.writeExport(`project-os-analytics-${range.from}-to-${range.to}.csv`, toCsv(data)).then(p => onNotice(`Exported to ${p}`)).catch(e => onError(errorMessage(e)));

  return (
    <div className="page-wrap printable">
      <div className="page-heading"><div><div className="eyebrow">ANALYTICS</div><h1>What actually happened</h1><p>Built only from recorded data. Each metric's source is listed below; nothing is estimated or filled in.</p></div>
        <div className="btn-row no-print"><button className="secondary-btn tiny" disabled={!data} onClick={() => void exportCsv()}><Download size={13} /> CSV</button><button className="secondary-btn tiny" onClick={() => window.print()} title="Opens the print dialog; choose “Save as PDF”"><FileDown size={13} /> PDF report</button></div></div>
      <div className="tabs no-print" role="tablist">{([["activity", "Activity & time"], ["health", "Health & insights"]] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "tab active" : "tab"} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === "health" ? <div className="page-embed"><HealthPage projects={projects} onOpenProject={onOpenProject} onError={onError} /></div> : <>
        <div className="toolbar-row no-print">
          <div className="segmented" role="radiogroup" aria-label="Date range">{["7", "30", "90"].map(n => <button key={n} role="radio" aria-checked={range.preset === n} onClick={() => preset(Number(n))}>{n} days</button>)}<button role="radio" aria-checked={range.preset === "custom"} onClick={() => setRange({ ...range, preset: "custom" })}>Custom</button></div>
          {range.preset === "custom" && <><input type="date" value={range.from} max={range.to} onChange={e => setRange({ ...range, from: e.target.value })} aria-label="From" /><input type="date" value={range.to} min={range.from} onChange={e => setRange({ ...range, to: e.target.value })} aria-label="To" /></>}
          <select value={projectId} onChange={e => setProjectId(e.target.value)} aria-label="Project filter"><option value="">All projects</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          <span className="hint">{range.from} → {range.to}</span>
        </div>
        {!data || !t ? <Skeleton rows={6} /> : <>
          <div className="kpi-grid">
            <Kpi label="Tasks completed" value={t.done} sub={`${t.created} created${!projectId ? ` · ${t.personal} personal` : ""}`} />
            <Kpi label="Open / overdue" value={`${data.openTasks} / ${data.overdueTasks}`} tone={data.overdueTasks ? "warn" : undefined} sub="right now" />
            <Kpi label="Completion rate" value={t.created ? `${Math.round((t.done / t.created) * 100)}%` : "No data"} sub="completed ÷ created in range" />
            <Kpi label="Measured time" value={formatMinutes(t.measured)} sub="terminal · timer · Claude, de-duplicated" />
            <Kpi label="Manual time" value={formatMinutes(t.manual)} sub="entered by hand" />
            <Kpi label="Commits" value={t.commits} sub="imported Git history" />
            <Kpi label="Claude sessions" value={t.sessions} sub={`${t.terms} terminal sessions`} />
            <Kpi label="Prompt success" value={formatPercent(t.success)} tone={t.jobsBad ? "warn" : undefined} sub={`${t.jobsOk} ok · ${t.jobsBad} failed · wait ${data.approvalWaitMinutes !== null ? formatMinutes(Math.round(data.approvalWaitMinutes)) : "n/a"}`} />
          </div>
          {data.days.every(d => !d.tasksCompleted && !d.commits && !d.measuredMinutes && !d.manualMinutes && !d.claudeSessions && !d.jobsCompleted && !d.jobsFailed)
            ? <Empty icon={<BarChart3 size={20} />} title="No recorded activity in this range" body="Complete tasks, sync Git, use the integrated terminal or the timer, and activity will appear here." />
            : <div className="chart-grid">
              <div className="panel wide"><div className="panel-heading"><div><h3>Tasks and commits per day</h3><p>Commits measure Git history, not productivity</p></div></div>
                <LineChart label="Tasks completed and commits per day" labels={labels} series={[{ name: "Tasks completed", color: C.a, values: data.days.map(d => d.tasksCompleted + d.personalCompleted) }, { name: "Commits", color: C.b, values: data.days.map(d => d.commits) }]} /></div>
              <div className="panel"><div className="panel-heading"><div><h3>Development time (minutes)</h3><p>Measured vs. manually entered</p></div></div>
                <BarChart label="Development minutes per day" labels={labels} series={[{ name: "Measured", color: C.c, values: data.days.map(d => d.measuredMinutes) }, { name: "Manual", color: C.d, values: data.days.map(d => d.manualMinutes) }]} /></div>
              <div className="panel"><div className="panel-heading"><div><h3>Sessions</h3><p>Claude Code and integrated terminals</p></div></div>
                <LineChart area label="Sessions per day" labels={labels} series={[{ name: "Claude", color: C.f, values: data.days.map(d => d.claudeSessions) }, { name: "Terminal", color: C.b, values: data.days.map(d => d.terminalSessions) }]} /></div>
              <div className="panel"><div className="panel-heading"><div><h3>Projects by status</h3></div></div>
                <Donut label="Projects by status" parts={data.statusCounts.map(([s, n]) => ({ name: s === "paused" ? "on hold" : s, value: n, color: STATUS_COLORS[s] ?? C.g }))} /></div>
              <div className="panel"><div className="panel-heading"><div><h3>Activity heatmap</h3><p>Tasks + commits + sessions per day</p></div></div>
                <Heatmap label="Daily activity heatmap" days={data.days.map(d => ({ day: d.day, value: d.tasksCompleted + d.commits + d.claudeSessions + d.personalCompleted }))} /></div>
              <div className="panel"><div className="panel-heading"><div><h3>Scheduled prompts</h3></div></div>
                <BarChart label="Prompt executions per day" labels={labels} series={[{ name: "Completed", color: C.c, values: data.days.map(d => d.jobsCompleted) }, { name: "Failed", color: C.e, values: data.days.map(d => d.jobsFailed) }]} /></div>
            </div>}
          <div className="panel" style={{ marginTop: 12, padding: 0 }}><table className="data-table"><thead><tr><th>Project</th><th>Progress</th><th>Tasks done</th><th>Commits</th><th>Recorded time</th></tr></thead><tbody>
            {data.projects.map(p => <tr key={p.projectId} className="clickable" onClick={() => onOpenProject(p.projectId)}><td>{p.name}</td>
              <td>{p.progress === null ? <span className="hint">No data</span> : <div className="btn-row"><div className="mini-progress" style={{ width: 90 }}><i style={{ width: `${p.progress}%` }} /></div>{Math.round(p.progress)}%</div>}</td>
              <td>{p.tasksCompleted}</td><td>{p.commits}</td><td>{p.minutes ? formatMinutes(p.minutes) : <span className="hint">—</span>}</td></tr>)}
          </tbody></table></div>
          <div className="panel" style={{ marginTop: 12 }}><div className="panel-heading"><div><h3>Data provenance</h3><p>Where each number comes from</p></div><Info size={15} /></div>
            <div className="provenance">{data.provenance.map(([m, s]) => <div key={m}><b>{m}:</b> {s}</div>)}<div><b>Days:</b> days are UTC calendar days.</div></div></div>
        </>}
      </>}
    </div>
  );
}
