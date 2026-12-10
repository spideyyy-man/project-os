import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Copy, FileDiff } from "lucide-react";
import { api, errorMessage } from "../api";
import type { CommitDetail, HistoryEntry } from "../types";
import { stamp } from "../lib";
import { DiffView } from "./GitPage";
import { Empty } from "./ui";

export type HistoryRange = "today" | "7d" | "30d" | "month" | "all";
export const RANGES: { id: HistoryRange; label: string }[] = [
  { id: "today", label: "Today" }, { id: "7d", label: "Past 7 days" }, { id: "30d", label: "Past 30 days" }, { id: "month", label: "This month" }, { id: "all", label: "All time" },
];

/** Start of a range in unix seconds, in this computer's local time (null = all time). */
export function rangeStart(range: HistoryRange, now = new Date()): number | null {
  const d = new Date(now);
  if (range === "today") { d.setHours(0, 0, 0, 0); return Math.floor(d.getTime() / 1000); }
  if (range === "month") { return Math.floor(new Date(now.getFullYear(), now.getMonth(), 1).getTime() / 1000); }
  if (range === "7d") return Math.floor(now.getTime() / 1000) - 7 * 86400;
  if (range === "30d") return Math.floor(now.getTime() / 1000) - 30 * 86400;
  return null;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

function Expanded({ projectId, hash, onError, onNotice }: { projectId: string; hash: string; onError: (s: string) => void; onNotice: (s: string) => void }) {
  const [detail, setDetail] = useState<CommitDetail | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [diff, setDiff] = useState("");
  const [mode, setMode] = useState<"unified" | "split">("unified");
  useEffect(() => { api.gitCommitDetail(projectId, hash).then(setDetail).catch(e => onError(errorMessage(e))); }, [projectId, hash, onError]);
  useEffect(() => {
    setDiff(""); if (!file) return;
    let live = true; // only the file that is still selected may fill the diff
    api.gitCommitFileDiff(projectId, hash, file).then(d => { if (live) setDiff(d); }).catch(e => { if (live) setDiff(errorMessage(e)); });
    return () => { live = false; };
  }, [projectId, hash, file]);
  const copy = () => navigator.clipboard.writeText(hash).then(() => onNotice("Commit hash copied")).catch(() => onError("Could not copy to the clipboard"));
  if (!detail) return <div className="commit-expanded"><span className="hint">Loading commit…</span></div>; // a failure is reported through onError and the row can be collapsed
  const [subject, ...rest] = detail.message.split("\n");
  return (
    <div className="commit-expanded">
      <div className="commit-meta">
        <div><strong>{subject}</strong>{rest.join("\n").trim() && <pre className="commit-body">{rest.join("\n").trim()}</pre>}</div>
        <dl>
          <dt>Author</dt><dd>{detail.author} <span className="hint">&lt;{detail.email}&gt;</span></dd>
          <dt>Authored</dt><dd className="mono">{stamp(detail.authoredAt)}</dd>
          {detail.committedAt !== detail.authoredAt && <><dt>Committed</dt><dd className="mono">{stamp(detail.committedAt)}</dd></>}
          <dt>Hash</dt><dd><code className="mono">{detail.hash}</code> <button className="text-btn" onClick={copy} aria-label="Copy full commit hash"><Copy size={12} /> Copy</button></dd>
          {detail.parents.length > 1 && <><dt>Merge of</dt><dd className="mono">{detail.parents.map(p => p.slice(0, 7)).join(" + ")}</dd></>}
        </dl>
      </div>
      <div className="commit-files" role="list" aria-label="Changed files">
        {detail.files.length === 0 && <span className="hint">No file changes (an empty or merge commit).</span>}
        {detail.files.map(f => <button key={f.path} role="listitem" className={file === f.path ? "commit-file active" : "commit-file"} onClick={() => setFile(file === f.path ? null : f.path)}>
          <FileDiff size={12} /><span className="mono path" title={f.path}>{f.path}</span>
          {f.insertions === null ? <span className="hint">binary</span> : <><span className="add">+{f.insertions}</span><span className="del">−{f.deletions}</span></>}
        </button>)}
      </div>
      {file && <div className="commit-diff">
        <div className="toolbar-row"><span className="mono hint">{file}</span>
          <div className="segmented" role="radiogroup" aria-label="Diff layout">{(["unified", "split"] as const).map(m => <button key={m} role="radio" aria-checked={mode === m} onClick={() => setMode(m)}>{m === "split" ? "Side by side" : "Unified"}</button>)}</div></div>
        {diff ? <DiffView raw={diff} mode={mode} /> : <span className="hint">Loading diff…</span>}
      </div>}
    </div>
  );
}

/** Newest-first commit history with date filters; one commit expands at a time. Shared by Git Tracker and the workspace. */
export function CommitTimeline({ projectId, refreshKey, onError, onNotice }: { projectId: string; refreshKey: unknown; onError: (s: string) => void; onNotice: (s: string) => void }) {
  const [range, setRange] = useState<HistoryRange>("30d");
  const [items, setItems] = useState<HistoryEntry[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    let live = true; // switching the range quickly: only the newest answer is shown
    setItems(null);
    api.gitHistory(projectId, rangeStart(range), 500).then(h => { if (live) setItems(h); }).catch(e => { if (live) { setItems([]); onError(errorMessage(e)); } });
    return () => { live = false; };
  }, [projectId, range, onError, refreshKey]);
  return (
    <div className="panel commit-timeline">
      <div className="panel-heading"><div><h3>Commits</h3><p>{items ? `${plural(items.length, "commit")}${items.length >= 500 ? " (showing the newest 500)" : ""} · newest first` : "Loading…"}</p></div>
        <div className="segmented" role="radiogroup" aria-label="Time range">{RANGES.map(r => <button key={r.id} role="radio" aria-checked={range === r.id} onClick={() => { setRange(r.id); setOpen(null); }}>{r.label}</button>)}</div></div>
      {items && items.length === 0 && <Empty icon={<FileDiff size={20} />} title="No commits in this range" body={range === "all" ? "This repository has no commits yet." : "Pick a longer range to see older history."} />}
      {items?.map(c => <div key={c.hash} className={open === c.hash ? "commit-line open" : "commit-line"}>
        <button className="commit-summary" aria-expanded={open === c.hash} onClick={() => setOpen(open === c.hash ? null : c.hash)}>
          {open === c.hash ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <span className="msg">{c.subject}</span>
          <code className="mono">{c.hash.slice(0, 7)}</code>
          <span className="when mono">{stamp(c.at)}</span>
          <span className="files">{plural(c.files, "file")}</span>
        </button>
        {open === c.hash && <Expanded projectId={projectId} hash={c.hash} onError={onError} onNotice={onNotice} />}
      </div>)}
    </div>
  );
}
