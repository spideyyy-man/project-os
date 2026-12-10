import { useEffect, useState } from "react";
import { Check, Code2, Folder, FolderSearch, Github, Layers, ListPlus, Plus, Search, Trash2 } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Candidate, ScanHistory, ScanReport, ScanRoot, Workspace } from "../types";
import { formatDate } from "../lib";

interface Props { workspaces: Workspace[]; activeWorkspaceId: string | null; onAdded: () => void; onError: (s: string) => void; onNotice?: (s: string) => void }
const ALL = -1; // "scanning" marker for the scan-all action

export function Discovery({ workspaces, activeWorkspaceId, onAdded, onError, onNotice }: Props) {
  const [roots, setRoots] = useState<ScanRoot[]>([]);
  const [history, setHistory] = useState<ScanHistory[]>([]);
  const [newRoot, setNewRoot] = useState("");
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [scanning, setScanning] = useState<number | null>(null);
  const [scanned, setScanned] = useState(false);
  const [report, setReport] = useState<ScanReport | null>(null);
  const [busy, setBusy] = useState("");
  const [workspaceId, setWorkspaceId] = useState<string>(activeWorkspaceId ?? workspaces[0]?.id ?? "");
  const [deep, setDeep] = useState(false);
  const [adding, setAdding] = useState<{ done: number; total: number } | null>(null);

  const load = () => Promise.all([api.listScanRoots(), api.scanHistory()]).then(([r, h]) => { setRoots(r); setHistory(h); }).catch(e => onError(errorMessage(e)));
  useEffect(() => { void load(); }, []);

  async function approve() {
    try { await api.addScanRoot(newRoot); setNewRoot(""); await load(); } catch (e) { onError(errorMessage(e)); }
  }
  async function removeRoot(r: ScanRoot) {
    try { await api.removeScanRoot(r.id); await load(); } catch (e) { onError(errorMessage(e)); }
  }
  async function scan(r: ScanRoot) {
    setScanning(r.id); setCandidates([]); setReport(null);
    try { const rep = await api.scanProjects(r.id); setCandidates(rep.candidates); setReport(rep); setScanned(true); await load(); } catch (e) { onError(errorMessage(e)); } finally { setScanning(null); }
  }
  async function scanAll() {
    setScanning(ALL); setCandidates([]); setReport(null);
    try { const rep = await api.scanAllProjects(deep); setCandidates(rep.candidates); setReport(rep); setScanned(true); await load(); } catch (e) { onError(errorMessage(e)); } finally { setScanning(null); }
  }
  /** Registers every new, non-ignored candidate one by one; failures are reported, never skipped silently. */
  async function addAll() {
    const todo = candidates.filter(c => !c.alreadyTracked && !c.ignored);
    const failed: string[] = [];
    setAdding({ done: 0, total: todo.length });
    for (const [i, c] of todo.entries()) {
      try { await api.addDiscoveredProject(c, workspaceId || null); setCandidates(old => old.map(x => x.path === c.path ? { ...x, alreadyTracked: true } : x)); }
      catch (e) { failed.push(`${c.name}: ${errorMessage(e)}`); }
      setAdding({ done: i + 1, total: todo.length });
    }
    setAdding(null); onAdded();
    if (failed.length) onError(`Added ${todo.length - failed.length} of ${todo.length}. Not added: ${failed.join("; ")}`);
    else onNotice?.(`Added ${todo.length} project${todo.length === 1 ? "" : "s"}.`);
  }
  async function act(c: Candidate, run: () => Promise<unknown>, patch: Partial<Candidate>) {
    setBusy(c.path);
    try { await run(); setCandidates(old => old.map(x => x.path === c.path ? { ...x, ...patch } : x)); } catch (e) { onError(errorMessage(e)); } finally { setBusy(""); }
  }
  const visible = candidates.filter(c => !c.ignored);
  const hidden = candidates.filter(c => c.ignored);
  const newCount = visible.filter(c => !c.alreadyTracked).length;
  // Everything the scan left out, as reported by the backend: nothing is cut off silently.
  const wasDeep = (report?.depthLimit ?? 0) > 5;
  const deepCount = report?.tooDeep.length ?? 0;
  const limits = report ? [
    ...report.missing.map(p => `Skipped ${p}: folder not found. Reconnect the drive, or remove it from the approved folders.`),
    ...(report.stoppedAt ? [`Stopped at ${report.stoppedAt.toLocaleString()} results in one approved folder, so this list is incomplete. ${wasDeep ? "Approve narrower folders instead of one large one." : "Approve a narrower folder, or use Deep scan, which has a higher limit."}`] : []),
    ...(deepCount ? [`${deepCount.toLocaleString()} folder${deepCount === 1 ? "" : "s"} deeper than ${report.depthLimit} levels ${deepCount === 1 ? "was" : "were"} not opened, for example ${report.tooDeep[0]}. ${wasDeep ? "Approve" : "Use Deep scan, or approve"} a folder closer to ${deepCount === 1 ? "it" : "them"}.`] : []),
  ] : [];

  return (
    <div className="page-wrap">
      <div className="page-heading">
        <div><div className="eyebrow">AUTOMATIC + MANUAL</div><h1>Project discovery</h1><p>Approve folders to scan, then add the repositories you want, one by one or all at once. New Claude Code sessions can also register their folder (Settings → Integrations).</p></div>
        <div className="discovery-badge"><FolderSearch size={16} /> Read-only scan</div>
      </div>
      <div className="scan-panel">
        <div className="scan-title"><div className="scan-icon"><FolderSearch size={20} /></div><div><h3>Approved scan locations</h3><p>Scans never leave these folders and never follow shortcuts/symlinks. Exclusions are configurable in Settings.</p></div></div>
        <div className="scan-controls">
          <div className="path-input"><Folder size={16} /><input value={newRoot} onChange={e => setNewRoot(e.target.value)} onKeyDown={e => e.key === "Enter" && newRoot.trim() && void approve()} placeholder="D:/your/development/folder" aria-label="Folder to approve for scanning" /></div>
          <button className="primary-btn" disabled={!newRoot.trim()} onClick={approve}><Plus size={16} /> Approve folder</button>
        </div>
        {roots.length === 0
          ? <div className="scan-safety">No approved folders yet. Add the parent folder that contains your projects.</div>
          : <div className="root-list">{roots.map(r => (
            <div className="root-row" key={r.id}>
              <Folder size={15} /><code>{r.path}</code>
              <button className="primary-btn tiny" disabled={scanning !== null} onClick={() => scan(r)}>{scanning === r.id ? <><span className="spinner" /> Scanning</> : <><Search size={14} /> {scanned ? "Rescan" : "Scan"}</>}</button>
              <button className="secondary-btn tiny" onClick={() => removeRoot(r)} aria-label={`Remove ${r.path} from approved folders`} title="Forget this approval (files and projects are untouched)"><Trash2 size={14} /></button>
            </div>))}</div>}
        {roots.length > 0 && <div className="scan-all-row">
          <label className="check-row" title="Normal scans stop 5 folders down; a deep scan goes 12 levels down (whole drives, nested workspaces)">
            <input type="checkbox" checked={deep} onChange={e => setDeep(e.target.checked)} /> Deep scan (12 levels instead of 5)</label>
          <button className="primary-btn" disabled={scanning !== null} onClick={scanAll}>{scanning === ALL ? <><span className="spinner" /> Scanning all folders…</> : <><Layers size={15} /> Scan all approved folders</>}</button>
        </div>}
      </div>

      {scanned && <>
        <div className="section-row discovery-results">
          <div><h2>Discovered folders</h2><p>{visible.length} candidates · {visible.filter(c => c.alreadyTracked).length} already tracked{hidden.length ? ` · ${hidden.length} ignored` : ""}</p></div>
          {newCount > 0 && <button className="primary-btn small" disabled={adding !== null} onClick={addAll}>{adding ? `Adding ${adding.done} / ${adding.total}…` : <><ListPlus size={14} /> Add all new ({newCount})</>}</button>}
          <label className="inline-select">Add to workspace <select aria-label="Workspace for added projects" value={workspaceId} onChange={e => setWorkspaceId(e.target.value)}>{workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
        </div>
        {limits.map(l => <div className="unavailable" role="status" key={l}>{l}</div>)}
        {visible.length
          ? <div className="candidate-list">{visible.map(c => (
            <div className="candidate" key={c.path}>
              <div className="candidate-icon"><Code2 size={18} /></div>
              <div className="candidate-main">
                <strong>{c.name}</strong><small>{c.path}</small>
                <div className="marker-row"><span>{c.language}</span>{c.markers.slice(0, 5).map(m => <code key={m}>{m}</code>)}</div>
                {c.gitRemote && <small className="remote"><Github size={12} />{c.gitRemote}</small>}
                {c.possibleMatch && !c.alreadyTracked && <small className="dup-warn">Possible duplicate of existing project “{c.possibleMatch}”. Review before adding.</small>}
              </div>
              <div className="candidate-actions">
                {c.alreadyTracked ? <span className="tracked"><Check size={14} /> Tracked</span> : <>
                  <button className="secondary-btn tiny" disabled={busy === c.path} onClick={() => act(c, () => api.ignoreCandidate(c.path), { ignored: true })}>Ignore</button>
                  <button className="primary-btn tiny" disabled={busy === c.path} onClick={() => act(c, async () => { await api.addDiscoveredProject(c, workspaceId || null); onAdded(); }, { alreadyTracked: true })}>{busy === c.path ? "Adding…" : <><Plus size={14} /> Add project</>}</button>
                </>}
              </div>
            </div>))}</div>
          : <div className="empty-state compact"><Check size={22} /><h3>No new projects found</h3><p>Try a parent folder or add a project manually.</p></div>}
        {hidden.length > 0 && <div className="ignored-list">{hidden.map(c => <span key={c.path}>{c.name} <button className="text-btn" onClick={() => act(c, () => api.unignoreCandidate(c.path), { ignored: false })}>Restore</button></span>)}</div>}
      </>}

      {history.length > 0 && <div className="panel history-panel"><div className="panel-heading"><div><h3>Scan history</h3><p>Most recent scans</p></div></div>
        {history.slice(0, 6).map(h => <div className="event-row" key={h.id}><i /><div><strong>{h.rootPath}</strong><small>{h.found} found · {h.newCandidates} new · {formatDate(h.scannedAt)}</small></div></div>)}</div>}
    </div>
  );
}
