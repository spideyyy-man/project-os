import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, GitBranch, GitCommit, GitMerge, GitPullRequestArrow, Minus, Plus, RefreshCw, TriangleAlert } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Branch, LogEntry, OpResult, Project, RepoStatus } from "../types";
import { timeAgo } from "../lib";
import { Empty, Kpi, Skeleton, useConfirm } from "./ui";

// ---------- diff parsing (pure, tested) ----------
export interface DiffLine { kind: "add" | "del" | "ctx" | "hunk" | "meta"; text: string; old: number | null; new: number | null }
export function parseDiff(raw: string): DiffLine[] {
  const out: DiffLine[] = [];
  let o = 0, n = 0;
  for (const line of raw.split("\n")) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (h) { o = Number(h[1]); n = Number(h[2]); out.push({ kind: "hunk", text: line, old: null, new: null }); continue; }
    if (/^(diff |index |--- |\+\+\+ |new file|deleted file|similarity|rename |old mode|new mode|Binary)/.test(line) || (!out.some(l => l.kind === "hunk") && line)) { out.push({ kind: "meta", text: line, old: null, new: null }); continue; }
    if (line.startsWith("+")) out.push({ kind: "add", text: line.slice(1), old: null, new: n++ });
    else if (line.startsWith("-")) out.push({ kind: "del", text: line.slice(1), old: o++, new: null });
    else if (line.startsWith("\\")) out.push({ kind: "meta", text: line, old: null, new: null });
    else if (line.length || out.length) out.push({ kind: "ctx", text: line.slice(1), old: o++, new: n++ });
  }
  while (out.length && out[out.length - 1].kind === "ctx" && out[out.length - 1].text === "") out.pop();
  return out;
}

/** Pairs deletions with following additions so side-by-side rows line up. */
export function sideBySide(lines: DiffLine[]): [DiffLine | null, DiffLine | null][] {
  const rows: [DiffLine | null, DiffLine | null][] = [];
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    if (l.kind === "del") {
      const dels: DiffLine[] = [], adds: DiffLine[] = [];
      while (lines[i]?.kind === "del") dels.push(lines[i++]);
      while (lines[i]?.kind === "add") adds.push(lines[i++]);
      for (let k = 0; k < Math.max(dels.length, adds.length); k++) rows.push([dels[k] ?? null, adds[k] ?? null]);
    } else if (l.kind === "add") { rows.push([null, l]); i++; }
    else { rows.push([l, l]); i++; }
  }
  return rows;
}

const KW = /\b(fn|let|const|var|function|return|if|else|for|while|match|impl|pub|use|mod|struct|enum|class|interface|type|import|export|from|async|await|def|self|true|false|null|None|new)\b/g;
function highlight(text: string): React.ReactNode {
  const parts: React.ReactNode[] = [];
  const re = /(\/\/.*$|#(?!\[).*$|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`|\b\d+(?:\.\d+)?\b)/g;
  let last = 0, m: RegExpExecArray | null, k = 0;
  const words = (s: string) => s.split(KW).map((w, i) => (i % 2 ? <span key={`k${k++}`} className="tok-k">{w}</span> : w));
  while ((m = re.exec(text))) {
    parts.push(...words(text.slice(last, m.index)));
    const t = m[0];
    parts.push(<span key={`t${k++}`} className={t.startsWith("//") || t.startsWith("#") ? "tok-c" : /^\d/.test(t) ? "tok-n" : "tok-s"}>{t}</span>);
    last = m.index + t.length;
  }
  parts.push(...words(text.slice(last)));
  return parts;
}

export function DiffView({ raw, mode }: { raw: string; mode: "unified" | "split" }) {
  const lines = useMemo(() => parseDiff(raw), [raw]);
  if (!raw.trim()) return <div className="panel-empty">No changes to show.</div>;
  if (!lines.some(l => l.kind === "hunk")) return <pre className="report">{raw}</pre>;
  const cell = (l: DiffLine | null, side: "old" | "new") => {
    if (!l) return <><td className="ln" /><td /></>;
    const cls = l.kind === "add" ? "add" : l.kind === "del" ? "del" : "";
    return <><td className={`ln ${cls}`}>{side === "old" ? l.old ?? "" : l.new ?? ""}</td><td className={`side ${cls}`}>{l.kind === "add" ? "+" : l.kind === "del" ? "-" : " "}{highlight(l.text)}</td></>;
  };
  return (
    <div className="diff"><table><tbody>
      {mode === "unified"
        ? lines.map((l, i) => l.kind === "hunk" || l.kind === "meta"
            ? <tr key={i} className={l.kind}><td colSpan={3}>{l.text}</td></tr>
            : <tr key={i} className={l.kind}><td className="ln">{l.old ?? ""}</td><td className="ln">{l.new ?? ""}</td><td>{l.kind === "add" ? "+" : l.kind === "del" ? "-" : " "}{highlight(l.text)}</td></tr>)
        : sideBySide(lines).map(([a, b], i) => a && (a.kind === "hunk" || a.kind === "meta")
            ? <tr key={i} className={a.kind}><td colSpan={4}>{a.text}</td></tr>
            : <tr key={i}>{cell(a && a.kind !== "add" ? a : null, "old")}{cell(b && b.kind !== "del" ? b : null, "new")}</tr>)}
    </tbody></table></div>
  );
}

const statusChar = (f: { index: string; worktree: string; conflict: boolean }, staged: boolean) => (f.conflict ? "U" : staged ? f.index : f.worktree === "?" ? "?" : f.worktree);

/** The Git workspace for one project (used on the Git page and in the project workspace). */
export function GitPanel({ project, onError, onNotice }: { project: Project; onError: (s: string) => void; onNotice: (s: string) => void }) {
  const [status, setStatus] = useState<RepoStatus | null>(null);
  const [unavailable, setUnavailable] = useState("");
  const [branches, setBranches] = useState<Branch[]>([]);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [sel, setSel] = useState<{ path: string; staged: boolean } | null>(null);
  const [diff, setDiff] = useState("");
  const [mode, setMode] = useState<"unified" | "split">("unified");
  const [msg, setMsg] = useState("");
  const [view, setView] = useState<"changes" | "history" | "branches">("changes");
  const [commit, setCommit] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [out, setOut] = useState<OpResult | null>(null);
  const [newBranch, setNewBranch] = useState("");
  const [compare, setCompare] = useState<{ a: string; b: string; result: [string, string] | null }>({ a: "", b: "", result: null });
  const confirm = useConfirm();

  const load = useCallback(async () => {
    try {
      const s = await api.gitStatus(project.id);
      setStatus(s); setUnavailable("");
      const [b, l] = await Promise.all([api.gitBranches(project.id), api.gitLog(project.id, null, 150)]);
      setBranches(b); setLog(l);
    } catch (e) { setUnavailable(errorMessage(e)); }
  }, [project.id]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!sel) { setDiff(""); return; }
    api.gitDiff(project.id, sel.path, sel.staged).then(setDiff).catch(e => setDiff(String(errorMessage(e))));
  }, [sel, project.id, status]);
  useEffect(() => { if (commit) api.gitShow(project.id, commit).then(setDiff).catch(e => onError(errorMessage(e))); }, [commit, project.id, onError]);

  const op = async (label: string, fn: () => Promise<OpResult>, ok: string) => {
    setBusy(label); setOut(null);
    try { const r = await fn(); setOut(r); if (r.ok) onNotice(ok); await load(); }
    catch (e) { onError(errorMessage(e)); } finally { setBusy(""); }
  };

  if (unavailable) return <Empty icon={<GitBranch size={20} />} title="Git is not available for this project" body={unavailable} />;
  if (!status) return <Skeleton rows={5} />;
  const staged = status.files.filter(f => f.index !== " " && f.index !== "?");
  const unstaged = status.files.filter(f => f.worktree !== " " || f.index === "?");
  const conflicts = status.files.filter(f => f.conflict);
  const local = branches.filter(b => !b.remote);
  const fileList = (files: typeof status.files, isStaged: boolean) => files.map(f => (
    <div key={`${isStaged}-${f.path}`} className={`file-row${sel?.path === f.path && sel.staged === isStaged && !commit ? " active" : ""}`} role="button" tabIndex={0}
      onClick={() => { setCommit(null); setSel({ path: f.path, staged: isStaged }); }} onKeyDown={e => e.key === "Enter" && (e.currentTarget as HTMLElement).click()}>
      <span className={`st st-${statusChar(f, isStaged)}`}>{statusChar(f, isStaged)}</span><span className="path" title={f.path}>{f.path}</span>
      <button className="act" aria-label={isStaged ? `Unstage ${f.path}` : `Stage ${f.path}`} onClick={e => { e.stopPropagation(); void op("stage", () => (isStaged ? api.gitUnstage : api.gitStage)(project.id, [f.path]), isStaged ? "Unstaged" : "Staged"); }}>{isStaged ? <Minus size={10} /> : <Plus size={10} />}</button>
    </div>));

  return (
    <div>
      <div className="kpi-grid">
        <Kpi label="Branch" value={<span style={{ fontSize: 15 }}>{status.branch ?? "detached"}</span>} sub={status.upstream ? `tracks ${status.upstream}` : "no upstream"} />
        <Kpi label="Changes" value={status.files.length} sub={`${staged.length} staged`} tone={status.files.length ? "warn" : undefined} />
        <Kpi label="Ahead / behind" value={`${status.ahead} / ${status.behind}`} sub={status.upstream ? "vs upstream (last fetch)" : "—"} tone={status.behind ? "warn" : undefined} />
        <Kpi label="Commits" value={log.length >= 150 ? "150+" : log.length} sub={status.lastCommit ? `last ${timeAgo(status.lastCommit[2])}` : "none yet"} />
        <Kpi label="Remotes" value={status.remotes.length} sub={status.remotes[0]?.[1] ?? "none"} />
        <Kpi label="Health" value={<span style={{ fontSize: 15 }}>{conflicts.length ? "Conflicts" : status.merging ? "Merging" : status.files.length ? "Uncommitted" : "Clean"}</span>} tone={conflicts.length ? "bad" : status.merging || status.files.length ? "warn" : "ok"} sub={conflicts.length ? `${conflicts.length} file(s)` : status.files.length ? `${status.files.length} changed file(s)` : "nothing pending"} />
      </div>
      {(status.merging || conflicts.length > 0) && <div className="unavailable" style={{ display: "flex", gap: 8, alignItems: "center" }}><TriangleAlert size={14} />
        {conflicts.length ? `${conflicts.length} conflicted file(s). Resolve them in your editor, stage, and commit — or abort the merge.` : "A merge is in progress."}
        <button className="secondary-btn tiny" style={{ marginLeft: "auto" }} onClick={async () => { if (await confirm({ title: "Abort the merge?", body: "Restores the branch to its state before the merge started. Changes made while resolving conflicts are discarded.", danger: true, confirmLabel: "Abort merge" })) void op("abort", () => api.gitMergeAbort(project.id), "Merge aborted"); }}>Abort merge</button></div>}
      <div className="toolbar-row">
        <div className="view-switch" role="tablist">{(["changes", "history", "branches"] as const).map(v => <button key={v} role="tab" aria-selected={view === v} className={view === v ? "active" : ""} onClick={() => { setView(v); setCommit(null); }}>{v}</button>)}</div>
        <button className="secondary-btn tiny" onClick={() => void load()}><RefreshCw size={12} /> Refresh</button>
        <button className="secondary-btn tiny" disabled={!!busy} onClick={() => void op("fetch", () => api.gitFetch(project.id), "Fetched")}><RefreshCw size={12} /> Fetch</button>
        <button className="secondary-btn tiny" disabled={!!busy || !status.upstream} title={status.upstream ? "Fast-forward only; never creates merge commits or discards work" : "No upstream branch"} onClick={() => void op("pull", () => api.gitPull(project.id), "Pulled")}><ArrowDown size={12} /> Pull</button>
        <button className="secondary-btn tiny" disabled={!!busy || !status.branch} onClick={async () => {
          const ok = await confirm({ title: `Push ${status.branch}?`, body: status.upstream ? `Sends ${status.ahead} commit(s) to ${status.upstream}. Never force-pushes.` : `No upstream yet: publishes ${status.branch} to origin and tracks it.`, confirmLabel: "Push" });
          if (ok) void op("push", () => api.gitPush(project.id), "Pushed");
        }}><ArrowUp size={12} /> Push</button>
        {busy && <span className="hint"><span className="spinner" style={{ display: "inline-block", verticalAlign: -2 }} /> {busy}…</span>}
      </div>
      {out && <div className={`op-output${out.ok ? "" : " bad"}`}>{out.ok ? "" : "Failed — Git said:\n"}{out.output || (out.ok ? "Done." : "No output")}</div>}

      {view === "changes" && <div className="git-grid" style={{ marginTop: 10 }}>
        <div className="panel">
          <div className="panel-heading"><div><h3>Staged ({staged.length})</h3></div>{staged.length > 0 && <button className="text-btn" onClick={() => void op("unstage", () => api.gitUnstage(project.id, staged.map(f => f.path)), "Unstaged all")}>Unstage all</button>}</div>
          {staged.length ? fileList(staged, true) : <div className="panel-empty">Nothing staged.</div>}
          <div className="panel-heading" style={{ marginTop: 14 }}><div><h3>Changes ({unstaged.length})</h3></div>{unstaged.length > 0 && <button className="text-btn" onClick={() => void op("stage", () => api.gitStage(project.id, unstaged.map(f => f.path)), "Staged all")}>Stage all</button>}</div>
          {unstaged.length ? fileList(unstaged, false) : <div className="panel-empty">Working tree clean.</div>}
          <form className="stack-form" style={{ marginTop: 14 }} onSubmit={e => { e.preventDefault(); void op("commit", () => api.gitCommit(project.id, msg), "Committed").then(() => setMsg("")); }}>
            <textarea rows={3} value={msg} onChange={e => setMsg(e.target.value)} placeholder="Commit message" aria-label="Commit message" />
            <button className="primary-btn tiny" type="submit" disabled={!staged.length || !msg.trim() || !!busy}><GitCommit size={13} /> Commit {staged.length} file(s)</button>
            <p className="hint">Your repository's own Git hooks run as usual. Discarding changes is intentionally not offered here.</p>
          </form>
        </div>
        <div className="panel">
          <div className="panel-heading"><div><h3 className="mono">{sel?.path ?? "Select a file"}</h3><p>{sel ? (sel.staged ? "staged changes" : "working tree changes") : "Click a changed file to see its diff"}</p></div>
            <div className="segmented" role="radiogroup" aria-label="Diff layout">{(["unified", "split"] as const).map(m => <button key={m} role="radio" aria-checked={mode === m} onClick={() => setMode(m)}>{m === "split" ? "Side by side" : "Unified"}</button>)}</div></div>
          {sel && <DiffView raw={diff} mode={mode} />}
        </div>
      </div>}

      {view === "history" && <div className="git-grid" style={{ marginTop: 10 }}>
        <div className="panel list-pane" style={{ padding: 0 }}>
          {log.length === 0 && <div className="panel-empty" style={{ padding: 14 }}>No commits yet.</div>}
          {log.map(c => <button key={c.hash} className="commit-row" style={commit === c.hash ? { background: "var(--surface-3)" } : undefined} onClick={() => setCommit(c.hash)}>
            <code>{c.hash.slice(0, 7)}</code><strong>{c.subject}</strong>{c.refs && <span className="chip accent">{c.refs.replace("HEAD -> ", "")}</span>}<small>{c.author} · {timeAgo(c.at)}</small></button>)}
        </div>
        <div className="panel">{commit ? <><div className="panel-heading"><div><h3>Commit {commit.slice(0, 10)}</h3></div><div className="segmented">{(["unified", "split"] as const).map(m => <button key={m} role="radio" aria-checked={mode === m} onClick={() => setMode(m)}>{m === "split" ? "Side by side" : "Unified"}</button>)}</div></div>
          <pre className="report" style={{ maxHeight: 140 }}>{diff.split("\ndiff --git")[0]}</pre><DiffView raw={diff.slice(diff.indexOf("diff --git"))} mode={mode} /></> : <div className="panel-empty">Select a commit to see its details.</div>}</div>
      </div>}

      {view === "branches" && <div className="git-grid" style={{ marginTop: 10 }}>
        <div className="panel">
          <div className="panel-heading"><div><h3>Branches</h3><p>{local.length} local · {branches.length - local.length} remote</p></div></div>
          {branches.map(b => <div key={b.name} className="attn-row"><span><GitBranch size={12} /> <span className="mono">{b.name}</span>{b.current && <span className="chip ok">current</span>}{b.remote && <span className="chip">remote</span>}<small>{b.upstream ? ` → ${b.upstream}` : ""} · {timeAgo(b.committedAt)}</small></span>
            {!b.current && <span className="row-actions">
              <button className="secondary-btn tiny" onClick={async () => { if (!status.files.length || await confirm({ title: `Switch to ${b.name}?`, body: "You have uncommitted changes. Git carries them over if they don't conflict and refuses otherwise — nothing is discarded." })) void op("checkout", () => api.gitCheckout(project.id, b.name), `Switched to ${b.name}`); }}>Checkout</button>
              <button className="secondary-btn tiny" onClick={async () => { if (await confirm({ title: `Merge ${b.name} into ${status.branch}?`, body: "Creates a merge commit if needed. If there are conflicts you can resolve them or abort the merge.", confirmLabel: "Merge" })) void op("merge", () => api.gitMerge(project.id, b.name), "Merged"); }}><GitMerge size={12} /> Merge</button>
            </span>}</div>)}
          <form className="task-add" style={{ marginTop: 12 }} onSubmit={e => { e.preventDefault(); void op("branch", () => api.gitCreateBranch(project.id, newBranch.trim(), true), `Created ${newBranch}`).then(() => setNewBranch("")); }}>
            <input value={newBranch} onChange={e => setNewBranch(e.target.value)} placeholder="new-branch-name" aria-label="New branch name" />
            <button className="secondary-btn tiny" type="submit" disabled={!newBranch.trim()}><Plus size={12} /> Create & switch</button>
          </form>
        </div>
        <div className="panel">
          <div className="panel-heading"><div><h3>Compare branches</h3><p>Commits in B that are not in A, and the files that differ</p></div><GitPullRequestArrow size={16} /></div>
          <div className="toolbar-row">
            {(["a", "b"] as const).map(k => <select key={k} aria-label={`Branch ${k.toUpperCase()}`} value={compare[k]} onChange={e => setCompare({ ...compare, [k]: e.target.value, result: null })}><option value="">{k.toUpperCase()}…</option>{branches.map(b => <option key={b.name} value={b.name}>{b.name}</option>)}</select>)}
            <button className="secondary-btn tiny" disabled={!compare.a || !compare.b} onClick={() => api.gitCompare(project.id, compare.a, compare.b).then(r => setCompare({ ...compare, result: r })).catch(e => onError(errorMessage(e)))}>Compare</button>
          </div>
          {compare.result && <><pre className="report">{compare.result[0] || "No commits."}</pre><pre className="report">{compare.result[1] || "No file differences."}</pre></>}
          <div className="panel-heading" style={{ marginTop: 14 }}><div><h3>Remotes</h3></div></div>
          {status.remotes.length === 0 && <div className="panel-empty">No remotes configured.</div>}
          {status.remotes.map(([n, u]) => <div key={n} className="attn-row"><span className="mono">{n}</span><small className="mono">{u}</small></div>)}
          <AddRemote onAdd={(n, u) => void op("remote", () => api.gitAddRemote(project.id, n, u), `Remote ${n} added`)} />
        </div>
      </div>}
    </div>
  );
}

function AddRemote({ onAdd }: { onAdd: (name: string, url: string) => void }) {
  const [n, setN] = useState("origin"); const [u, setU] = useState("");
  return <form className="task-add" style={{ marginTop: 8 }} onSubmit={e => { e.preventDefault(); onAdd(n.trim(), u.trim()); }}>
    <input style={{ maxWidth: 90 }} value={n} onChange={e => setN(e.target.value)} aria-label="Remote name" /><input value={u} onChange={e => setU(e.target.value)} placeholder="https://github.com/you/repo.git" aria-label="Remote URL" />
    <button className="secondary-btn tiny" type="submit" disabled={!u.trim()}>Add remote</button></form>;
}

/** Git Tracker page: every registered repository at a glance, then one repository in detail. */
export function GitPage({ projects, initialProjectId, onError, onNotice }: { projects: Project[]; initialProjectId: string | null; onError: (s: string) => void; onNotice: (s: string) => void }) {
  const repos = projects.filter(p => p.primaryPath);
  const [sel, setSel] = useState<string | null>(initialProjectId);
  const [summary, setSummary] = useState<Record<string, RepoStatus | string>>({});
  useEffect(() => {
    let alive = true;
    (async () => { for (const p of repos) { const s = await api.gitStatus(p.id).catch(e => errorMessage(e)); if (!alive) return; setSummary(m => ({ ...m, [p.id]: s })); } })();
    return () => { alive = false; };
  }, [repos.length]);
  const current = repos.find(p => p.id === sel);
  return (
    <div className="page-wrap">
      <div className="page-heading"><div><div className="eyebrow">GIT TRACKER</div><h1>{current ? current.name : "Repositories"}</h1><p>{current ? current.primaryPath : "Status of every registered repository. Commit counts and activity describe Git history, not productivity."}</p></div>
        {current && <button className="secondary-btn" onClick={() => setSel(null)}>All repositories</button>}</div>
      {current ? <GitPanel key={current.id} project={current} onError={onError} onNotice={onNotice} />
        : repos.length === 0 ? <Empty icon={<GitBranch size={20} />} title="No repositories yet" body="Register a project with a local folder (or discover existing folders) to track its Git repository." />
        : <div className="panel" style={{ padding: 0 }}><table className="data-table"><thead><tr><th>Repository</th><th>Branch</th><th>Changes</th><th>Ahead/behind</th><th>Last commit</th><th>Remote</th></tr></thead><tbody>
            {repos.map(p => { const s = summary[p.id]; const ok = s && typeof s !== "string";
              return <tr key={p.id} className="clickable" onClick={() => setSel(p.id)}><td><strong>{p.name}</strong><div className="hint mono">{p.primaryPath}</div></td>
                {!s ? <td colSpan={5}><span className="hint">Checking…</span></td> : !ok ? <td colSpan={5}><span className="hint">{s as string}</span></td> : <>
                  <td className="mono">{s.branch ?? "detached"}</td><td>{s.files.length ? <span className="chip warn">{s.files.length}</span> : <span className="chip ok">clean</span>}{s.files.some(f => f.conflict) && <span className="chip bad">conflicts</span>}</td>
                  <td>{s.upstream ? `${s.ahead} / ${s.behind}` : <span className="hint">no upstream</span>}</td><td>{s.lastCommit ? <>{s.lastCommit[1].slice(0, 50)} <span className="hint">· {timeAgo(s.lastCommit[2])}</span></> : "—"}</td><td className="hint mono">{s.remotes[0]?.[0] ?? "none"}</td></>}
              </tr>; })}
          </tbody></table></div>}
    </div>
  );
}
