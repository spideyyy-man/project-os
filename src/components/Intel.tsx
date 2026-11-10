import { useCallback, useEffect, useState } from "react";
import { BookOpen, Check, Copy, FileText, Gauge, History, Lightbulb, Plus, RotateCcw, Scale, X } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Debt, Decision, Health, Insight, Knowledge, KnowledgeInput, Milestone, Project, Reliability, Revision, Task } from "../types";
import { HEALTH_LABEL, formatDate, todayISO } from "../lib";
import { ClassBadge } from "./Engineering";

type OnError = (s: string) => void;
const KINDS = ["architecture", "stack", "api", "schema", "component", "environment", "deployment", "lesson", "bug", "solution", "limitation", "note"];

export const HealthPill = ({ h }: { h: Health | null }) => h
  ? <span className={`health h-${h.status}`} title={h.score !== null ? `${h.score}/100` : "Not enough data for a score"}>{HEALTH_LABEL[h.status]}{h.score !== null ? ` · ${h.score}` : ""}</span>
  : <span className="health">…</span>;

// ---------- Health ----------
export function HealthTab({ project, onError }: { project: Project; onError: OnError }) {
  const [h, setH] = useState<Health | null>(null);
  useEffect(() => { api.projectHealth(project.id, todayISO()).then(setH).catch(e => onError(errorMessage(e))); }, [project.id, onError]);
  if (!h) return <div className="panel-empty">Calculating…</div>;
  return (
    <div>
      <div className="health-head"><HealthPill h={h} /><p>Each dimension starts at 100 and loses the points shown. Dimensions without data are left out, not counted as healthy; at least two are needed for a composite score. Weights can be changed in Settings.</p></div>
      <div className="health-grid">
        {h.dimensions.map(d => (
          <div className="panel" key={d.name}>
            <div className="panel-heading"><div><h3>{d.name}</h3><p>weight {d.weight}</p></div><strong className="dim-score">{d.score ?? "—"}</strong></div>
            {d.factors.map((f, i) => <div className="attn-row" key={i}><span>{f.label}<small>{f.evidence}</small></span><strong className={f.impact < 0 ? "warn" : ""}>{f.impact}</strong></div>)}
            {d.missing.length > 0 && <div className="missing">Missing: {d.missing.join("; ")}</div>}
          </div>))}
      </div>
      {h.suggestions.length > 0 && <div className="stage-note"><Lightbulb size={16} /><div><strong>What would improve it</strong>{h.suggestions.map(s => <p key={s}>{s}</p>)}</div></div>}
    </div>
  );
}

// ---------- Knowledge / decisions / debt ----------
export function KnowledgeTab({ project, tasks, milestones, onError }: { project: Project; tasks: Task[]; milestones: Milestone[]; onError: OnError }) {
  const [items, setItems] = useState<Knowledge[]>([]);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [debt, setDebt] = useState<Debt[]>([]);
  const [section, setSection] = useState<"knowledge" | "decisions" | "debt">("knowledge");
  const load = useCallback(() => Promise.all([api.listKnowledge(project.id), api.listDecisions(project.id), api.listDebt(project.id)])
    .then(([k, d, t]) => { setItems(k); setDecisions(d); setDebt(t); }).catch(e => onError(errorMessage(e))), [project.id, onError]);
  useEffect(() => { void load(); }, [load]);
  return (
    <div>
      <div className="view-switch" role="group" aria-label="Knowledge section">
        {([["knowledge", `Knowledge (${items.length})`], ["decisions", `Decisions (${decisions.length})`], ["debt", `Debt & issues (${debt.filter(d => d.status === "open").length} open)`]] as const).map(([v, l]) =>
          <button key={v} className={section === v ? "active" : ""} aria-pressed={section === v} onClick={() => setSection(v)}>{l}</button>)}
      </div>
      {section === "knowledge" && <KnowledgeList projectId={project.id} items={items} onChanged={load} onError={onError} />}
      {section === "decisions" && <DecisionList projectId={project.id} decisions={decisions} tasks={tasks} milestones={milestones} onChanged={load} onError={onError} />}
      {section === "debt" && <DebtList projectId={project.id} debt={debt} onChanged={load} onError={onError} />}
    </div>
  );
}

function KnowledgeList({ projectId, items, onChanged, onError }: { projectId: string; items: Knowledge[]; onChanged: () => void; onError: OnError }) {
  const blank: KnowledgeInput = { projectId, kind: "architecture", title: "", body: "", reliability: "unverified", source: "manual", sourceRef: "", confidence: null };
  const [form, setForm] = useState<KnowledgeInput>(blank);
  const [editing, setEditing] = useState<Knowledge | null>(null);
  const [replacing, setReplacing] = useState<string | null>(null);
  const [revs, setRevs] = useState<{ id: string; list: Revision[] } | null>(null);
  const [showOld, setShowOld] = useState(false);
  const run = (fn: () => Promise<unknown>) => fn().then(onChanged).catch(e => onError(errorMessage(e)));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => { replacing ? await api.supersedeKnowledge(replacing, form) : await api.addKnowledge(form); setForm(blank); setReplacing(null); });
  };
  const visible = items.filter(i => showOld || i.reliability !== "outdated");
  return (
    <div className="detail-grid">
      <div className="panel">
        <div className="panel-heading"><div><h3>Project knowledge</h3><p>Every entry records where it came from and how reliable it is</p></div><label className="inline-select"><input type="checkbox" checked={showOld} onChange={e => setShowOld(e.target.checked)} /> show outdated</label></div>
        {visible.length === 0 && <div className="panel-empty">No knowledge recorded yet.</div>}
        {visible.map(k => editing?.id === k.id ? (
          <div className="k-item" key={k.id}>
            <input className="full-input" value={editing.title} onChange={e => setEditing({ ...editing, title: e.target.value })} aria-label="Title" />
            <textarea className="settings-text" rows={4} value={editing.body} onChange={e => setEditing({ ...editing, body: e.target.value })} aria-label="Body" />
            <div className="btn-row">
              <select value={editing.reliability} onChange={e => setEditing({ ...editing, reliability: e.target.value as Reliability })} aria-label="Reliability"><option value="verified">verified</option><option value="inferred">inferred</option><option value="unverified">unverified</option><option value="outdated">outdated</option></select>
              <button className="primary-btn tiny" onClick={() => run(async () => { await api.updateKnowledge(k.id, editing.title, editing.body, editing.reliability); setEditing(null); })}>Save (keeps a revision)</button>
              <button className="secondary-btn tiny" onClick={() => setEditing(null)}>Cancel</button>
            </div>
          </div>) : (
          <div className={`k-item${k.reliability === "outdated" ? " old" : ""}`} key={k.id}>
            <div className="k-head"><span className="tag">{k.kind}</span><ClassBadge c={k.reliability} /><strong>{k.title}</strong></div>
            {k.body && <p className="k-body">{k.body}</p>}
            <small>source: {k.source}{k.sourceRef ? ` (${k.sourceRef})` : ""}{k.confidence !== null ? ` · confidence ${Math.round(k.confidence * 100)}%` : ""} · updated {formatDate(k.updatedAt)}{k.supersededBy ? " · superseded" : ""}</small>
            <div className="btn-row">
              <button className="text-btn" onClick={() => setEditing(k)}>Edit / verify</button>
              {k.reliability !== "outdated" && <button className="text-btn" onClick={() => { setReplacing(k.id); setForm({ ...blank, kind: k.kind, title: k.title, body: k.body }); }}>Supersede</button>}
              <button className="text-btn" onClick={() => api.knowledgeRevisions(k.id).then(list => setRevs({ id: k.id, list })).catch(e => onError(errorMessage(e)))}><History size={12} /> History</button>
            </div>
            {revs?.id === k.id && <div className="history-mini">{revs.list.length === 0 ? <span>No earlier versions.</span> : revs.list.map(r => <span key={r.id}>{formatDate(r.changedAt)}: “{r.title}” ({r.reliability})</span>)}</div>}
          </div>))}
      </div>
      <form className="panel" onSubmit={submit}>
        <div className="panel-heading"><div><h3>{replacing ? "Supersede entry" : "Add knowledge"}</h3><p>{replacing ? "The old entry will be marked outdated and linked to this one" : "Claude-sourced entries can't start as verified"}</p></div><BookOpen size={17} /></div>
        <div className="stack-form">
          <select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })} aria-label="Kind">{KINDS.map(k => <option key={k}>{k}</option>)}</select>
          <input value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="Title" aria-label="Title" />
          <textarea rows={4} value={form.body} onChange={e => setForm({ ...form, body: e.target.value })} placeholder="Details" aria-label="Details" />
          <div className="form-row">
            <select value={form.source} onChange={e => setForm({ ...form, source: e.target.value, reliability: e.target.value === "claude" && form.reliability === "verified" ? "unverified" : form.reliability })} aria-label="Source"><option value="manual">manual</option><option value="session">session</option><option value="commit">commit</option><option value="claude">claude</option><option value="import">import</option></select>
            <select value={form.reliability} onChange={e => setForm({ ...form, reliability: e.target.value as Reliability })} aria-label="Reliability">{(["verified", "inferred", "unverified"] as const).filter(r => !(form.source === "claude" && r === "verified")).map(r => <option key={r}>{r}</option>)}</select>
          </div>
          <input value={form.sourceRef} onChange={e => setForm({ ...form, sourceRef: e.target.value })} placeholder="Source reference (session id, commit, URL…)" aria-label="Source reference" />
          <div className="btn-row"><button className="primary-btn small" type="submit" disabled={!form.title.trim()}><Plus size={14} /> {replacing ? "Supersede" : "Add"}</button>{replacing && <button type="button" className="secondary-btn small" onClick={() => { setReplacing(null); setForm(blank); }}>Cancel</button>}</div>
        </div>
      </form>
    </div>
  );
}

function DecisionList({ projectId, decisions, tasks, milestones, onChanged, onError }: { projectId: string; decisions: Decision[]; tasks: Task[]; milestones: Milestone[]; onChanged: () => void; onError: OnError }) {
  const blank = { title: "", context: "", options: "", selected: "", reasoning: "", decidedOn: todayISO(), relatedTaskId: "", relatedMilestoneId: "", supersedes: "" };
  const [f, setF] = useState(blank);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    api.addDecision({ projectId, ...f, relatedTaskId: f.relatedTaskId || null, relatedMilestoneId: f.relatedMilestoneId || null, supersedes: f.supersedes || null })
      .then(() => { setF(blank); onChanged(); }).catch(err => onError(errorMessage(err)));
  };
  const tTitle = (id: string | null) => tasks.find(t => t.id === id)?.title;
  return (
    <div className="detail-grid">
      <div className="panel">
        <div className="panel-heading"><div><h3>Decision records</h3><p>Context, options, choice and reasoning</p></div><Scale size={17} /></div>
        {decisions.length === 0 && <div className="panel-empty">No decisions recorded.</div>}
        {decisions.map(d => (
          <details className={`decision${d.status === "superseded" ? " old" : ""}`} key={d.id}>
            <summary><strong>{d.title}</strong> <small>{d.decidedOn}{d.status === "superseded" ? " · superseded" : ""}</small></summary>
            {d.context && <p><b>Context.</b> {d.context}</p>}
            {d.options && <p><b>Options.</b> {d.options}</p>}
            <p><b>Selected.</b> {d.selected}</p>
            {d.reasoning && <p><b>Why.</b> {d.reasoning}</p>}
            {(d.relatedTaskId || d.relatedMilestoneId) && <small>Related: {[tTitle(d.relatedTaskId), milestones.find(m => m.id === d.relatedMilestoneId)?.title].filter(Boolean).join(", ")}</small>}
          </details>))}
      </div>
      <form className="panel stack-form" onSubmit={submit}>
        <div className="panel-heading"><div><h3>Record a decision</h3></div></div>
        <input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder="Decision title" aria-label="Decision title" />
        <textarea rows={2} value={f.context} onChange={e => setF({ ...f, context: e.target.value })} placeholder="Context: what forced the decision?" aria-label="Context" />
        <textarea rows={2} value={f.options} onChange={e => setF({ ...f, options: e.target.value })} placeholder="Options considered" aria-label="Options considered" />
        <input value={f.selected} onChange={e => setF({ ...f, selected: e.target.value })} placeholder="Selected approach (required)" aria-label="Selected approach" />
        <textarea rows={2} value={f.reasoning} onChange={e => setF({ ...f, reasoning: e.target.value })} placeholder="Reasoning" aria-label="Reasoning" />
        <div className="form-row">
          <input type="date" value={f.decidedOn} onChange={e => setF({ ...f, decidedOn: e.target.value })} aria-label="Decision date" />
          <select value={f.supersedes} onChange={e => setF({ ...f, supersedes: e.target.value })} aria-label="Supersedes"><option value="">Supersedes nothing</option>{decisions.filter(d => d.status === "accepted").map(d => <option key={d.id} value={d.id}>Supersedes: {d.title}</option>)}</select>
        </div>
        <div className="form-row">
          <select value={f.relatedTaskId} onChange={e => setF({ ...f, relatedTaskId: e.target.value })} aria-label="Related task"><option value="">No related task</option>{tasks.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select>
          <select value={f.relatedMilestoneId} onChange={e => setF({ ...f, relatedMilestoneId: e.target.value })} aria-label="Related milestone"><option value="">No milestone</option>{milestones.map(m => <option key={m.id} value={m.id}>{m.title}</option>)}</select>
        </div>
        <button className="primary-btn small" type="submit" disabled={!f.title.trim() || !f.selected.trim()}><Plus size={14} /> Record decision</button>
      </form>
    </div>
  );
}

function DebtList({ projectId, debt, onChanged, onError }: { projectId: string; debt: Debt[]; onChanged: () => void; onError: OnError }) {
  const [f, setF] = useState({ kind: "debt", title: "", detail: "", severity: "medium" });
  const run = (fn: () => Promise<unknown>) => fn().then(onChanged).catch(e => onError(errorMessage(e)));
  return (
    <div className="panel">
      <form className="task-add" onSubmit={e => { e.preventDefault(); if (f.title.trim()) void run(async () => { await api.addDebt(projectId, f.kind, f.title, f.detail, f.severity); setF({ ...f, title: "", detail: "" }); }); }}>
        <select value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })} aria-label="Kind"><option value="debt">Tech debt</option><option value="bug">Bug</option><option value="issue">Known issue</option><option value="limitation">Limitation</option></select>
        <input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder="What is it?" aria-label="Title" />
        <select value={f.severity} onChange={e => setF({ ...f, severity: e.target.value })} aria-label="Severity"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select>
        <button className="primary-btn small" type="submit"><Plus size={14} /> Log</button>
      </form>
      {debt.length === 0 && <div className="panel-empty">Nothing logged.</div>}
      {debt.map(d => (
        <div className={`attn-row${d.status === "resolved" ? " resolved" : ""}`} key={d.id}>
          <span><span className={`prio ${d.severity === "high" ? "critical" : d.severity === "medium" ? "high" : "low"}`}>{d.severity}</span> {d.kind} · {d.title}</span>
          <button className="secondary-btn tiny" onClick={() => run(() => api.setDebtStatus(d.id, d.status === "open"))}>{d.status === "open" ? <><Check size={13} /> Resolve</> : <><RotateCcw size={13} /> Reopen</>}</button>
        </div>))}
    </div>
  );
}

// ---------- Report ----------
export function ReportModal({ project, onClose, onError }: { project: Project; onClose: () => void; onError: OnError }) {
  const [md, setMd] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => { api.projectReport(project.id, todayISO()).then(setMd).catch(e => onError(errorMessage(e))); }, [project.id, onError]);
  const copy = () => navigator.clipboard.writeText(md).then(() => setCopied(true)).catch(() => onError("Clipboard is not available"));
  return (
    <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="modal wide" role="dialog" aria-label="Project report">
        <div className="modal-head"><div><div className="eyebrow">REPORT · CONTEXT FOR A NEW SESSION</div><h2>{project.name}</h2></div><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
        <pre className="report">{md || "Building report…"}</pre>
        <div className="modal-actions"><span className="ok-note">{copied ? "Copied as Markdown" : ""}</span><button className="primary-btn" onClick={copy} disabled={!md}><Copy size={15} /> Copy Markdown</button></div>
      </div>
    </div>
  );
}

// ---------- Knowledge page (all projects) ----------
export function KnowledgePage({ projects, onOpenProject, onError }: { projects: Project[]; onOpenProject: (id: string) => void; onError: OnError }) {
  const [items, setItems] = useState<Knowledge[]>([]);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [q, setQ] = useState("");
  const [rel, setRel] = useState("");
  useEffect(() => { Promise.all([api.listKnowledge(null), api.listDecisions(null)]).then(([k, d]) => { setItems(k); setDecisions(d); }).catch(e => onError(errorMessage(e))); }, [onError]);
  const scope = new Set(projects.map(p => p.id));
  const name = (id: string) => projects.find(p => p.id === id)?.name ?? "";
  const match = (s: string) => s.toLowerCase().includes(q.toLowerCase());
  const ks = items.filter(k => scope.has(k.projectId) && (!rel || k.reliability === rel) && (match(k.title) || match(k.body)));
  const ds = decisions.filter(d => scope.has(d.projectId) && (match(d.title) || match(d.selected) || match(d.reasoning)));
  return (
    <div className="page-wrap">
      <div className="page-heading"><div><div className="eyebrow">KNOWLEDGE</div><h1>Engineering knowledge</h1><p>Knowledge and decisions across projects, with how reliable each entry is.</p></div></div>
      <div className="toolbar">
        <div className="search-box"><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search knowledge and decisions…" aria-label="Search knowledge" /></div>
        <select value={rel} onChange={e => setRel(e.target.value)} aria-label="Reliability"><option value="">Any reliability</option><option value="verified">Verified</option><option value="inferred">Inferred</option><option value="unverified">Unverified</option><option value="outdated">Outdated</option></select>
      </div>
      <div className="detail-grid">
        <div className="panel"><div className="panel-heading"><div><h3>Knowledge ({ks.length})</h3></div></div>
          {ks.length === 0 ? <div className="panel-empty">Nothing found. Add knowledge from a project's Knowledge tab.</div> : ks.map(k => (
            <button className="rec-row" key={k.id} onClick={() => onOpenProject(k.projectId)}><div><strong>{k.title}</strong><small><ClassBadge c={k.reliability} /> {k.kind} · {name(k.projectId)} · {k.source}</small></div></button>))}
        </div>
        <div className="panel"><div className="panel-heading"><div><h3>Decisions ({ds.length})</h3></div></div>
          {ds.length === 0 ? <div className="panel-empty">No decisions found.</div> : ds.map(d => (
            <button className="rec-row" key={d.id} onClick={() => onOpenProject(d.projectId)}><div><strong>{d.title}</strong><small>{name(d.projectId)} · {d.decidedOn}{d.status === "superseded" ? " · superseded" : ""} · {d.selected}</small></div></button>))}
        </div>
      </div>
    </div>
  );
}

// ---------- Analytics page + dashboard widget ----------
export function AnalyticsPage({ projects, onOpenProject, onError }: { projects: Project[]; onOpenProject: (id: string) => void; onError: OnError }) {
  const [health, setHealth] = useState<Health[]>([]);
  const [insights, setInsights] = useState<Insight[]>([]);
  const [open, setOpen] = useState<Record<string, number>>({});
  useEffect(() => {
    const t = todayISO();
    Promise.all([api.portfolioHealth(t), api.insights(t), api.listAllTasks()]).then(([h, i, tasks]) => {
      setHealth(h); setInsights(i);
      const c: Record<string, number> = {};
      for (const x of tasks) if (x.status !== "completed" && x.status !== "cancelled") c[x.projectId] = (c[x.projectId] ?? 0) + 1;
      setOpen(c);
    }).catch(e => onError(errorMessage(e)));
  }, [onError]);
  const scope = new Set(projects.map(p => p.id));
  const name = (id: string | null) => projects.find(p => p.id === id)?.name ?? "";
  const rows = health.filter(h => scope.has(h.projectId));
  const max = Math.max(1, ...Object.values(open));
  return (
    <div className="page-wrap">
      <div className="page-heading"><div><div className="eyebrow">ANALYTICS</div><h1>Portfolio health</h1><p>Composite scores with their reasons. Unknown means not enough recorded data.</p></div></div>
      <div className="panel">
        <table className="health-table">
          <thead><tr><th>Project</th><th>Status</th>{["Delivery", "Engineering", "Execution"].map(d => <th key={d}>{d}</th>)}<th>Open tasks</th></tr></thead>
          <tbody>{rows.map(h => (
            <tr key={h.projectId} onClick={() => onOpenProject(h.projectId)}>
              <td><button className="link-btn">{name(h.projectId)}</button></td><td><HealthPill h={h} /></td>
              {h.dimensions.map(d => <td key={d.name} title={d.factors.map(f => `${f.label} (${f.impact})`).join("\n") || d.missing.join("; ")}>{d.score ?? "—"}</td>)}
              <td><div className="bar"><i style={{ width: `${(open[h.projectId] ?? 0) / max * 100}%` }} /><span>{open[h.projectId] ?? 0}</span></div></td>
            </tr>))}</tbody>
        </table>
        {rows.length === 0 && <div className="panel-empty">No projects in this workspace.</div>}
      </div>
      <div className="panel" style={{ marginTop: 12 }}>
        <div className="panel-heading"><div><h3>Engineering intelligence</h3><p>Patterns detected from recorded data. Suggestions only.</p></div><Gauge size={17} /></div>
        <InsightList insights={insights.filter(i => !i.projectId || scope.has(i.projectId))} name={name} onOpenProject={onOpenProject} />
      </div>
    </div>
  );
}

function InsightList({ insights, name, onOpenProject }: { insights: Insight[]; name: (id: string | null) => string; onOpenProject: (id: string) => void }) {
  if (insights.length === 0) return <div className="panel-empty">No stalled projects, repeated blockers or outdated plans detected.</div>;
  return <>{insights.map((i, n) => (
    <button className="rec-row" key={n} onClick={() => i.projectId && onOpenProject(i.projectId)}>
      <span className={`sev sev-${i.severity}`}>{i.severity}</span><div><strong>{i.title}</strong><small>{i.explanation}{i.projectId ? ` · ${name(i.projectId)}` : ""}</small></div>
    </button>))}</>;
}

export function InsightsWidget({ projects, onOpenId, onError }: { projects: Project[]; onOpenId: (id: string) => void; onError: OnError }) {
  const [insights, setInsights] = useState<Insight[]>([]);
  const [health, setHealth] = useState<Health[]>([]);
  useEffect(() => { const t = todayISO(); Promise.all([api.insights(t), api.portfolioHealth(t)]).then(([i, h]) => { setInsights(i); setHealth(h); }).catch(e => onError(errorMessage(e))); }, [onError]);
  const scope = new Set(projects.map(p => p.id));
  const scoped = health.filter(h => scope.has(h.projectId) && h.status !== "not_active");
  const count = (s: string) => scoped.filter(h => h.status === s).length;
  const name = (id: string | null) => projects.find(p => p.id === id)?.name ?? "";
  return (
    <div className="panel">
      <div className="panel-heading"><div><h3>Engineering intelligence</h3><p>Health of active projects and detected risks</p></div><FileText size={17} /></div>
      <div className="health-counts">{(["healthy", "attention", "at_risk", "critical", "insufficient_data"] as const).map(s => <span key={s} className={`health h-${s}`}>{HEALTH_LABEL[s]} · {count(s)}</span>)}</div>
      <InsightList insights={insights.filter(i => !i.projectId || scope.has(i.projectId)).slice(0, 5)} name={name} onOpenProject={onOpenId} />
    </div>
  );
}
