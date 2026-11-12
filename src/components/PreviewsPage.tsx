import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Check, ExternalLink, Globe, Maximize2, Minimize2, Pencil, Play, Plus, RotateCw, ShieldCheck, Square, Trash2, Wand2, X } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Project, RunConfig, RunConfigInput, TermInfo } from "../types";
import { initials } from "../lib";
import { terminals } from "../terminals";
import { useTerminals } from "./TerminalDock";
import { Empty, useConfirm } from "./ui";

/** Splits a command-line string into args, honouring "double quotes". */
export function splitArgs(s: string): string[] {
  return [...s.matchAll(/"([^"]*)"|(\S+)/g)].map(m => m[1] ?? m[2]);
}
const joinArgs = (a: string[]) => a.map(x => (/\s/.test(x) ? `"${x}"` : x)).join(" ");
export function parseEnv(s: string): [string, string][] {
  return s.split("\n").map(l => l.trim()).filter(l => l && !l.startsWith("#")).map(l => { const i = l.indexOf("="); return (i < 0 ? [l, ""] : [l.slice(0, i).trim(), l.slice(i + 1)]) as [string, string]; });
}
const blank = (): RunConfigInput => ({ name: "", program: "npm", args: ["run", "dev"], cwd: "", env: [], port: null, healthUrl: null, previewUrl: null });
const commandText = (c: RunConfigInput) => `${c.program} ${joinArgs(c.args)}`.trim();
const PALETTE = ["#6a60ee", "#3aa3ff", "#a36bff", "#62d6a8", "#e8bb6a", "#ff9f97"];
const color = (id: string) => PALETTE[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length];

type Health = Record<string, number | "down" | undefined>;

/** Lightweight browser: address bar, refresh, back/forward over the addresses visited here, open externally, fullscreen. */
export function PreviewBrowser({ url: initial, onClose, onError }: { url: string; onClose?: () => void; onError: (s: string) => void }) {
  const [hist, setHist] = useState<{ list: string[]; i: number }>({ list: [initial], i: 0 });
  const [draft, setDraft] = useState(initial);
  const [nonce, setNonce] = useState(0);
  const [full, setFull] = useState(false);
  const url = hist.list[hist.i];
  useEffect(() => setDraft(url), [url]);
  const go = (u: string) => { if (!/^https?:\/\//.test(u)) { onError("Only http(s) addresses can be previewed"); return; } setHist(h => ({ list: [...h.list.slice(0, h.i + 1), u], i: h.i + 1 })); };
  return (
    <div className={`browser${full ? " full" : ""}`}>
      <div className="browser-bar">
        <button className="icon-btn" aria-label="Back" disabled={hist.i === 0} onClick={() => setHist(h => ({ ...h, i: h.i - 1 }))}><ArrowLeft size={14} /></button>
        <button className="icon-btn" aria-label="Forward" disabled={hist.i >= hist.list.length - 1} onClick={() => setHist(h => ({ ...h, i: h.i + 1 }))}><ArrowRight size={14} /></button>
        <button className="icon-btn" aria-label="Refresh" onClick={() => setNonce(n => n + 1)}><RotateCw size={14} /></button>
        <form style={{ flex: 1, display: "flex" }} onSubmit={e => { e.preventDefault(); go(draft.trim()); }}><input value={draft} onChange={e => setDraft(e.target.value)} aria-label="Address" /></form>
        <button className="icon-btn" aria-label="Open in browser" onClick={() => api.openUrl(url).catch(e => onError(errorMessage(e)))}><ExternalLink size={14} /></button>
        <button className="icon-btn" aria-label={full ? "Exit fullscreen" : "Fullscreen"} onClick={() => setFull(!full)}>{full ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button>
        {onClose && <button className="icon-btn" aria-label="Close preview" onClick={onClose}><X size={14} /></button>}
      </div>
      <iframe key={`${url}-${nonce}`} src={url} title="Preview" sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-modals" />
      <div className="hint" style={{ padding: "4px 10px", borderTop: "1px solid var(--border)" }}>Back/forward cover addresses entered here. Sites that forbid embedding (X-Frame-Options) appear blank; use “Open in browser”.</div>
    </div>
  );
}

function ConfigModal({ project, initial, onClose, onSaved }: { project: Project; initial: RunConfig | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<RunConfigInput>(initial ?? blank());
  const [args, setArgs] = useState(joinArgs(f.args));
  const [env, setEnv] = useState(f.env.map(([k, v]) => `${k}=${v}`).join("\n"));
  const [suggest, setSuggest] = useState<RunConfigInput[]>([]);
  const [error, setError] = useState("");
  useEffect(() => { api.suggestRunConfigs(project.id).then(setSuggest).catch(() => undefined); }, [project.id]);
  const use = (s: RunConfigInput) => { setF(s); setArgs(joinArgs(s.args)); setEnv(""); };
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    api.saveRunConfig(project.id, initial?.id ?? null, { ...f, args: splitArgs(args), env: parseEnv(env), healthUrl: f.healthUrl || null, previewUrl: f.previewUrl || null })
      .then(() => { onSaved(); onClose(); }).catch(err => setError(errorMessage(err)));
  };
  return (
    <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <form className="modal wide" onSubmit={save} aria-label="Run configuration">
        <div className="modal-head"><div><div className="eyebrow">{project.name.toUpperCase()}</div><h2>{initial ? "Edit run configuration" : "New run configuration"}</h2></div><button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><X size={18} /></button></div>
        {suggest.length > 0 && !initial && <div className="suggest-list" style={{ marginBottom: 12 }}><span className="hint"><Wand2 size={11} /> Detected (read-only, not approved):</span>{suggest.map(s => <button type="button" key={s.name} className="secondary-btn tiny" onClick={() => use(s)}>{s.name}</button>)}</div>}
        <div className="form-row"><label>Name<input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="Dev server" /></label><label>Program<input value={f.program} onChange={e => setF({ ...f, program: e.target.value })} placeholder="npm, cargo, python, or an absolute path" /></label></div>
        <label>Arguments<input value={args} onChange={e => setArgs(e.target.value)} placeholder='run dev -- --port 5173' className="mono" /></label>
        <div className="form-row three"><label>Working folder (relative)<input value={f.cwd} onChange={e => setF({ ...f, cwd: e.target.value })} placeholder="(project root)" /></label>
          <label>Port<input type="number" value={f.port ?? ""} onChange={e => setF({ ...f, port: e.target.value ? Number(e.target.value) : null })} placeholder="5173" /></label>
          <label>Health-check URL<input value={f.healthUrl ?? ""} onChange={e => setF({ ...f, healthUrl: e.target.value })} placeholder="http://localhost:5173/" /></label></div>
        <label>Preview URL<input value={f.previewUrl ?? ""} onChange={e => setF({ ...f, previewUrl: e.target.value })} placeholder="http://localhost:5173/" /></label>
        <label>Environment variables (KEY=value per line)<textarea rows={3} value={env} onChange={e => setEnv(e.target.value)} className="mono" /></label>
        <p className="form-hint">Nothing runs until you approve the exact command. Changing the program, arguments, folder or environment withdraws the approval. Secrets in environment variables are stored in the local database; prefer a .env file your tool reads itself.</p>
        {error && <div className="error-banner modal-error" role="alert">{error}</div>}
        <div className="modal-actions"><button type="button" className="secondary-btn" onClick={onClose}>Cancel</button><button className="primary-btn" type="submit"><Check size={15} /> Save</button></div>
      </form>
    </div>
  );
}

/** Run configurations and running servers for one project (project workspace tab and the gallery). */
export function ProjectPreviews({ project, onError, onNotice }: { project: Project; onError: (s: string) => void; onNotice: (s: string) => void }) {
  const [configs, setConfigs] = useState<RunConfig[]>([]);
  const [editing, setEditing] = useState<RunConfig | "new" | null>(null);
  const [browse, setBrowse] = useState<string | null>(null);
  const [health, setHealth] = useState<Health>({});
  const terms = useTerminals();
  const confirm = useConfirm();
  const load = useCallback(() => api.listRunConfigs(project.id).then(setConfigs).catch(e => onError(errorMessage(e))), [project.id, onError]);
  useEffect(() => { void load(); }, [load]);
  const runningFor = (c: RunConfig): TermInfo | undefined => terms.find(t => t.kind === "preview" && t.projectId === project.id && t.title === c.name && t.running);
  useEffect(() => {
    const check = () => configs.forEach(c => { if (c.healthUrl) api.previewHealth(c.healthUrl).then(code => setHealth(h => ({ ...h, [c.id]: code }))).catch(() => setHealth(h => ({ ...h, [c.id]: "down" }))); });
    check(); const t = setInterval(check, 10000); return () => clearInterval(t);
  }, [configs]);
  const approve = async (c: RunConfig) => {
    if (await confirm({ title: `Approve “${c.name}”?`, body: <>This exact command will be allowed to run in <span className="mono">{project.primaryPath}{c.cwd ? `\\${c.cwd}` : ""}</span>. Repository scripts can run any code, so only approve commands you trust.</>, items: [commandText(c), ...c.env.map(([k]) => `env ${k}=…`)], confirmLabel: "Approve command" }))
      api.approveRunConfig(c.id).then(() => { onNotice("Command approved"); return load(); }).catch(e => onError(errorMessage(e)));
  };
  const start = (c: RunConfig) => terminals.preview(c.id).then(() => onNotice(`Started ${c.name}`)).catch(e => onError(errorMessage(e)));
  return (
    <div>
      <div className="toolbar-row"><button className="primary-btn tiny" disabled={!project.primaryPath} onClick={() => setEditing("new")}><Plus size={13} /> Run configuration</button>
        {project.liveUrl && <button className="secondary-btn tiny" onClick={() => setBrowse(project.liveUrl)}><Globe size={13} /> Deployed site</button>}</div>
      {configs.length === 0 && <Empty icon={<Play size={20} />} title="No run configurations" body={project.primaryPath ? "Add a dev-server command (Project OS can suggest one from package.json). You approve it before the first run." : "Link a local folder to this project first."} />}
      {configs.map(c => {
        const t = runningFor(c); const h = health[c.id];
        return (
          <div key={c.id} className="session-row">
            <div className="session-main">
              <strong>{c.name} {t ? <span className="chip ok"><span className="dot ok live" /> running · pid {t.pid}</span> : <span className="chip">stopped</span>}
                {c.healthUrl && h !== undefined && (h === "down" ? <span className="chip bad">not responding</span> : <span className={`chip ${h < 500 ? "ok" : "bad"}`}>HTTP {h}</span>)}
                {!c.approved && <span className="chip warn">needs approval</span>}</strong>
              <small className="mono">{commandText(c)}{c.cwd ? ` (in ${c.cwd})` : ""}{c.port ? ` · port ${c.port}` : ""}</small>
              {c.previewUrl && <small className="mono">{c.previewUrl}</small>}
            </div>
            <div className="row-actions">
              {!c.approved ? <button className="primary-btn tiny" onClick={() => void approve(c)}><ShieldCheck size={13} /> Review & approve</button>
                : t ? <><button className="secondary-btn tiny" onClick={() => terminals.restart(t.id).catch(e => onError(errorMessage(e)))}><RotateCw size={13} /> Restart</button>
                    <button className="secondary-btn tiny" onClick={() => terminals.kill(t.id).catch(e => onError(errorMessage(e)))}><Square size={12} /> Stop</button></>
                : <button className="primary-btn tiny" onClick={() => void start(c)}><Play size={13} /> Start</button>}
              {c.previewUrl && <button className="secondary-btn tiny" onClick={() => setBrowse(c.previewUrl)}><Globe size={13} /> Preview</button>}
              <button className="icon-btn" aria-label={`Edit ${c.name}`} onClick={() => setEditing(c)}><Pencil size={13} /></button>
              <button className="icon-btn" aria-label={`Delete ${c.name}`} disabled={!!t} onClick={async () => { if (await confirm({ title: `Delete “${c.name}”?`, body: "Only the configuration is removed; no files are touched.", confirmLabel: "Delete" })) api.deleteRunConfig(c.id).then(load).catch(e => onError(errorMessage(e))); }}><Trash2 size={13} /></button>
            </div>
          </div>);
      })}
      {browse && <div style={{ marginTop: 12 }}><PreviewBrowser url={browse} onClose={() => setBrowse(null)} onError={onError} /></div>}
      {editing && <ConfigModal project={project} initial={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => void load()} />}
    </div>
  );
}

/** Gallery: running previews, local development configurations, deployed sites and completed projects. */
export function PreviewsPage({ projects, onOpenProject, onError }: { projects: Project[]; onOpenProject: (id: string, tab?: string) => void; onError: (s: string) => void }) {
  const [configs, setConfigs] = useState<RunConfig[]>([]);
  const [browse, setBrowse] = useState<string | null>(null);
  const terms = useTerminals();
  useEffect(() => { api.listRunConfigs(null).then(setConfigs).catch(e => onError(errorMessage(e))); }, [onError]);
  const running = terms.filter(t => t.kind === "preview" && t.running);
  const groups: [string, Project[]][] = [
    ["Running now", projects.filter(p => running.some(t => t.projectId === p.id))],
    ["Local development", projects.filter(p => configs.some(c => c.projectId === p.id) && !running.some(t => t.projectId === p.id))],
    ["Deployed", projects.filter(p => p.liveUrl)],
    ["Completed", projects.filter(p => p.status === "completed")],
  ];
  const card = (p: Project) => {
    const cfg = configs.filter(c => c.projectId === p.id);
    const live = running.find(t => t.projectId === p.id);
    const url = cfg.find(c => c.previewUrl)?.previewUrl ?? null;
    return (
      <div className="preview-card" key={p.id} style={{ ["--p" as string]: color(p.id) }}>
        <div className="preview-thumb">{live && url ? <iframe src={url} title={`${p.name} preview`} tabIndex={-1} sandbox="allow-scripts allow-same-origin" /> : initials(p.name)}</div>
        <div className="preview-body">
          <h3>{p.name} {live ? <span className="chip ok"><span className="dot ok live" /> running</span> : cfg.length ? <span className="chip">stopped</span> : null}</h3>
          <p>{p.description || "No description"}</p>
          {p.techStack && <div className="card-stack">{p.techStack.split(/[,;]/).filter(Boolean).slice(0, 4).map(s => <span key={s} className="chip">{s.trim()}</span>)}</div>}
          {url && <small className="mono hint">Local: {url}</small>}{p.liveUrl && <small className="mono hint">Deployed: {p.liveUrl}</small>}
          <div className="btn-row" style={{ marginTop: 4 }}>
            {url && <button className="secondary-btn tiny" onClick={() => setBrowse(url)}><Globe size={12} /> Local preview</button>}
            {p.liveUrl && <button className="secondary-btn tiny" onClick={() => setBrowse(p.liveUrl)}><ExternalLink size={12} /> Deployed</button>}
            <button className="secondary-btn tiny" onClick={() => onOpenProject(p.id, "preview")}>Manage</button>
          </div>
        </div>
      </div>);
  };
  return (
    <div className="page-wrap">
      <div className="page-heading"><div><div className="eyebrow">PREVIEWS</div><h1>Project gallery</h1><p>Start dev servers, check their health and preview them here. Commands run only after you approve them.</p></div></div>
      {browse && <div style={{ marginBottom: 16 }}><PreviewBrowser url={browse} onClose={() => setBrowse(null)} onError={onError} /></div>}
      {groups.every(([, l]) => l.length === 0) && <Empty icon={<Globe size={20} />} title="Nothing to preview yet" body="Open a project, add a run configuration on its Preview tab, or set a deployment URL on the project." />}
      {groups.filter(([, l]) => l.length).map(([title, list]) => <section key={title} style={{ marginBottom: 22 }}><div className="section-row"><div><h2>{title}</h2><p>{list.length} project(s)</p></div></div><div className="preview-grid">{list.map(card)}</div></section>)}
    </div>
  );
}
