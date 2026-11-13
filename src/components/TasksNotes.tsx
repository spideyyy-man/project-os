import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckSquare, Eye, FileText, Pencil, Pin, PinOff, Plus, Repeat, StickyNote, Trash2 } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Note, NoteInput, PersonalTask, Priority, Project, Recurrence } from "../types";
import { timeAgo, todayISO } from "../lib";
import { MyTasks } from "./MyTasks";
import { Empty, useConfirm } from "./ui";

// ---------- tiny, safe Markdown renderer (React elements only; never injects HTML) ----------
function inline(text: string, key: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\((https?:\/\/[^)\s]+)\))/g;
  let last = 0, m: RegExpExecArray | null, i = 0;
  while ((m = re.exec(text))) {
    out.push(text.slice(last, m.index));
    const t = m[0], k = `${key}-${i++}`;
    if (t.startsWith("`")) out.push(<code key={k}>{t.slice(1, -1)}</code>);
    else if (t.startsWith("**")) out.push(<strong key={k}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith("[")) out.push(<a key={k} href={m[2]} onClick={e => { e.preventDefault(); void api.openUrl(m![2]); }}>{t.slice(1, t.indexOf("]"))}</a>);
    else out.push(<em key={k}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  out.push(text.slice(last));
  return out;
}
export function Markdown({ text }: { text: string }) {
  const blocks: React.ReactNode[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith("```")) { const code: string[] = []; while (++i < lines.length && !lines[i].startsWith("```")) code.push(lines[i]); blocks.push(<pre key={i}><code>{code.join("\n")}</code></pre>); continue; }
    const h = /^(#{1,3})\s+(.*)/.exec(l);
    if (h) { const H = `h${h[1].length}` as "h1"; blocks.push(<H key={i}>{inline(h[2], `h${i}`)}</H>); continue; }
    if (/^\s*[-*]\s+/.test(l)) { const items: string[] = []; while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*]\s+/, "")); i--; blocks.push(<ul key={i}>{items.map((it, n) => <li key={n}>{inline(it, `l${i}-${n}`)}</li>)}</ul>); continue; }
    if (l.trim()) blocks.push(<p key={i}>{inline(l, `p${i}`)}</p>);
  }
  return <div className="md">{blocks}</div>;
}

/** Debounced autosave: saves 700 ms after the last real edit. Changing `resetKey` (e.g. opening another note) sets a new baseline instead of saving. */
function useAutosave<T>(value: T, save: (v: T) => Promise<unknown>, enabled: boolean, resetKey: string = "") {
  const [state, setState] = useState<"saved" | "saving" | "unsaved" | "error">("saved");
  const base = useRef({ key: resetKey, json: JSON.stringify(value) });
  useEffect(() => {
    const json = JSON.stringify(value);
    if (!enabled || base.current.key !== resetKey) { base.current = { key: resetKey, json }; setState("saved"); return; }
    if (json === base.current.json) return;
    setState("unsaved");
    const t = setTimeout(() => { setState("saving"); save(value).then(() => { base.current = { key: resetKey, json }; setState("saved"); }).catch(() => setState("error")); }, 700);
    return () => clearTimeout(t);
  }, [value, enabled, resetKey]);
  return state;
}
const saveLabel = { saved: "Saved", saving: "Saving…", unsaved: "Unsaved changes", error: "Not saved — check the error and try again" };

function PersonalTasks({ intent, onError }: { intent: number; onError: (s: string) => void }) {
  const [tasks, setTasks] = useState<PersonalTask[]>([]);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [prio, setPrio] = useState<Priority>("medium");
  const [rec, setRec] = useState<Recurrence>("none");
  const [labels, setLabels] = useState("");
  const [view, setView] = useState<"list" | "board">("list");
  const input = useRef<HTMLInputElement>(null);
  const load = useCallback(() => api.listPersonal().then(setTasks).catch(e => onError(errorMessage(e))), [onError]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (intent) input.current?.focus(); }, [intent]);
  const today = todayISO();
  const add = (e: React.FormEvent) => { e.preventDefault(); api.addPersonal(title, prio, due || null, labels, rec).then(() => { setTitle(""); setDue(""); setRec("none"); setLabels(""); return load(); }).catch(err => onError(errorMessage(err))); };
  const row = (t: PersonalTask) => (
    <div key={t.id} className={`ptask${t.done ? " done" : ""}`}>
      <input type="checkbox" checked={t.done} aria-label={`Done: ${t.title}`} onChange={e => api.setPersonalDone(t.id, e.target.checked).then(load).catch(err => onError(errorMessage(err)))} />
      <strong>{t.title}</strong>
      {t.recurrence !== "none" && <span className="chip"><Repeat size={10} /> {t.recurrence}</span>}
      {t.labels && t.labels.split(",").map(l => <span key={l} className="chip accent">{l.trim()}</span>)}
      <span className={`prio ${t.priority}`}>{t.priority}</span>
      {t.dueDate && <span className={`chip ${!t.done && t.dueDate < today ? "bad" : t.dueDate === today ? "warn" : ""}`}>{t.dueDate}</span>}
      <button className="icon-btn" aria-label={`Delete ${t.title}`} onClick={() => api.deletePersonal(t.id).then(load).catch(err => onError(errorMessage(err)))}><Trash2 size={13} /></button>
    </div>);
  const cols: [string, PersonalTask[]][] = [["Overdue", tasks.filter(t => !t.done && t.dueDate && t.dueDate < today)], ["Open", tasks.filter(t => !t.done && !(t.dueDate && t.dueDate < today))], ["Done", tasks.filter(t => t.done).slice(0, 30)]];
  return (
    <div className="panel">
      <form className="task-add" onSubmit={add}>
        <input ref={input} value={title} onChange={e => setTitle(e.target.value)} placeholder="Quick add a personal task…" aria-label="New personal task" />
        <select value={prio} onChange={e => setPrio(e.target.value as Priority)} aria-label="Priority">{["low", "medium", "high", "critical"].map(p => <option key={p}>{p}</option>)}</select>
        <input type="date" value={due} onChange={e => setDue(e.target.value)} aria-label="Due date" />
        <select value={rec} onChange={e => setRec(e.target.value as Recurrence)} aria-label="Repeat"><option value="none">No repeat</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select>
        <input style={{ maxWidth: 120 }} value={labels} onChange={e => setLabels(e.target.value)} placeholder="labels" aria-label="Labels (comma separated)" />
        <button className="primary-btn tiny" type="submit" disabled={!title.trim()}><Plus size={13} /> Add</button>
      </form>
      <div className="view-switch">{(["list", "board"] as const).map(v => <button key={v} className={view === v ? "active" : ""} onClick={() => setView(v)}>{v}</button>)}</div>
      {tasks.length === 0 ? <div className="panel-empty">No personal tasks. They don't need a project and never affect project progress.</div>
        : view === "list" ? tasks.map(row)
        : <div className="kanban" style={{ gridTemplateColumns: "repeat(3,minmax(200px,1fr))" }}>{cols.map(([n, l]) => <div key={n} className="kanban-col"><header>{n}<span>{l.length}</span></header>{l.map(row)}</div>)}</div>}
    </div>
  );
}

function Notes({ projects, intent, onError }: { projects: Project[]; intent: number; onError: (s: string) => void }) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [q, setQ] = useState("");
  const [folder, setFolder] = useState("");
  const [cur, setCur] = useState<(NoteInput & { id: string | null }) | null>(null);
  const [preview, setPreview] = useState(false);
  const confirm = useConfirm();
  const load = useCallback(() => api.listNotes(q).then(setNotes).catch(e => onError(errorMessage(e))), [q, onError]);
  useEffect(() => { const t = setTimeout(() => void load(), 150); return () => clearTimeout(t); }, [load]);
  const created = useRef<string | null>(null);
  const blankNote = (): NoteInput & { id: null } => { created.current = null; return ({ id: null, title: "", body: "", folder, tags: "", pinned: false, projectId: null }); };
  useEffect(() => { if (intent) setCur(blankNote()); }, [intent]);
  const state = useAutosave(cur, async c => {
    if (!c || (!c.id && !c.title.trim() && !c.body.trim())) return;
    // A new note gets its id from the first save; later saves reuse it even if state hasn't caught up (no duplicates).
    const saved = await api.saveNote(c.id ?? created.current, c);
    if (!c.id) { created.current = saved.id; setCur(x => (x && !x.id ? { ...x, id: saved.id } : x)); }
    void load();
  }, !!cur, cur?.id ?? (cur ? "new" : ""));
  const folders = useMemo(() => [...new Set(notes.map(n => n.folder).filter(Boolean))].sort(), [notes]);
  const shown = notes.filter(n => !folder || n.folder === folder);
  return (
    <div className="notes-grid">
      <div className="panel list-pane">
        <div className="btn-row" style={{ marginBottom: 8 }}><input className="filter-input" value={q} onChange={e => setQ(e.target.value)} placeholder="Search notes" aria-label="Search notes" />
          <button className="primary-btn tiny" onClick={() => setCur(blankNote())}><Plus size={13} /> Note</button></div>
        <div className="suggest-list" style={{ marginBottom: 8 }}><button className={`chip ${folder ? "" : "accent"}`} onClick={() => setFolder("")}>All</button>{folders.map(f => <button key={f} className={`chip ${folder === f ? "accent" : ""}`} onClick={() => setFolder(f)}>{f}</button>)}</div>
        {shown.length === 0 && <div className="panel-empty">{q ? "No notes match." : "No notes yet."}</div>}
        {shown.map(n => <button key={n.id} className={`list-item${cur?.id === n.id ? " active" : ""}`} onClick={() => { setCur({ ...n }); setPreview(false); }}>
          {n.pinned ? <Pin size={13} style={{ color: "var(--accent-text)" }} /> : <FileText size={13} />}<div><strong>{n.title || "Untitled"}</strong><small>{n.folder ? `${n.folder} · ` : ""}{timeAgo(n.updatedAt)}{n.tags ? ` · ${n.tags}` : ""}</small></div></button>)}
      </div>
      {cur ? <div className="panel note-editor">
        <div className="btn-row">
          <input className="title" style={{ flex: 1 }} value={cur.title} onChange={e => setCur({ ...cur, title: e.target.value })} placeholder="Untitled note" aria-label="Note title" />
          <span className="save-state" aria-live="polite">{saveLabel[state]}</span>
          <button className="icon-btn" aria-label={cur.pinned ? "Unpin" : "Pin"} onClick={() => setCur({ ...cur, pinned: !cur.pinned })}>{cur.pinned ? <PinOff size={15} /> : <Pin size={15} />}</button>
          <button className="icon-btn" aria-label={preview ? "Edit" : "Preview"} onClick={() => setPreview(!preview)}>{preview ? <Pencil size={15} /> : <Eye size={15} />}</button>
          {cur.id && <button className="icon-btn" aria-label="Delete note" onClick={async () => { if (await confirm({ title: `Delete “${cur.title || "Untitled"}”?`, confirmLabel: "Delete", danger: true })) api.deleteNote(cur.id!).then(() => { setCur(null); return load(); }).catch(e => onError(errorMessage(e))); }}><Trash2 size={15} /></button>}
        </div>
        <div className="toolbar-row">
          <input className="filter-input" style={{ maxWidth: 160 }} value={cur.folder} onChange={e => setCur({ ...cur, folder: e.target.value })} placeholder="Folder" aria-label="Folder" list="note-folders" />
          <datalist id="note-folders">{folders.map(f => <option key={f} value={f} />)}</datalist>
          <input className="filter-input" style={{ maxWidth: 220 }} value={cur.tags} onChange={e => setCur({ ...cur, tags: e.target.value })} placeholder="tags, comma separated" aria-label="Tags" />
          <select value={cur.projectId ?? ""} onChange={e => setCur({ ...cur, projectId: e.target.value || null })} aria-label="Project"><option value="">No project</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        </div>
        {preview ? <Markdown text={cur.body} /> : <textarea value={cur.body} onChange={e => setCur({ ...cur, body: e.target.value })} placeholder={"Markdown supported: # heading, **bold**, *italic*, `code`, - lists, [links](https://…)"} aria-label="Note body" />}
      </div> : <Empty icon={<StickyNote size={20} />} title="Pick or create a note" body="Notes save automatically and stay on this computer." />}
    </div>
  );
}

function Scratchpad({ onError, onNotice }: { onError: (s: string) => void; onNotice: (s: string) => void }) {
  const [body, setBody] = useState<string | null>(null);
  useEffect(() => { api.getScratchpad().then(setBody).catch(e => onError(errorMessage(e))); }, [onError]);
  const state = useAutosave(body, b => api.saveScratchpad(b ?? ""), body !== null);
  const area = useRef<HTMLTextAreaElement>(null);
  const selection = () => { const a = area.current; const s = a ? a.value.slice(a.selectionStart, a.selectionEnd) : ""; return (s || body || "").trim(); };
  const toTask = () => { const t = selection().split("\n")[0].slice(0, 200); if (t) api.addPersonal(t, "medium", null, "", "none").then(() => onNotice("Added to personal tasks")).catch(e => onError(errorMessage(e))); };
  const toNote = () => { const t = selection(); if (t) api.saveNote(null, { title: t.split("\n")[0].slice(0, 80), body: t, folder: "", tags: "scratch", pinned: false, projectId: null }).then(() => onNotice("Saved as a note")).catch(e => onError(errorMessage(e))); };
  if (body === null) return null;
  return (
    <div className="panel note-editor">
      <div className="btn-row"><strong style={{ flex: 1 }}>Scratchpad</strong><span className="save-state">{saveLabel[state]}</span>
        <button className="secondary-btn tiny" onClick={toTask}><CheckSquare size={12} /> Selection → task</button><button className="secondary-btn tiny" onClick={toNote}><StickyNote size={12} /> Selection → note</button></div>
      <textarea ref={area} className="scratch" value={body} onChange={e => setBody(e.target.value)} placeholder="Type anything. It saves automatically." aria-label="Scratchpad" autoFocus />
    </div>
  );
}

export function TasksNotesPage({ projects, intent, onOpenProject, onError, onNotice }: { projects: Project[]; intent: { action: string; at: number } | null; onOpenProject: (id: string) => void; onError: (s: string) => void; onNotice: (s: string) => void }) {
  const [tab, setTab] = useState<"project" | "personal" | "notes" | "scratch">("project");
  useEffect(() => { if (intent?.action === "new-task" || intent?.action === "show-personal") setTab("personal"); if (intent?.action === "new-note" || intent?.action === "show-notes") setTab("notes"); }, [intent]);
  return (
    <div className="page-wrap">
      <div className="page-heading"><div><div className="eyebrow">TASKS & NOTES</div><h1>Everything to do and remember</h1><p>Project tasks, personal tasks, notes and a scratchpad. All of it works offline.</p></div></div>
      <div className="tabs" role="tablist">{([["project", "Project tasks"], ["personal", "Personal tasks"], ["notes", "Notes"], ["scratch", "Scratchpad"]] as const).map(([t, l]) =>
        <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "tab active" : "tab"} onClick={() => setTab(t)}>{l}</button>)}</div>
      {tab === "project" && <div className="page-embed"><MyTasks projects={projects} onOpenProject={onOpenProject} onError={onError} /></div>}
      {tab === "personal" && <PersonalTasks intent={intent?.action === "new-task" ? intent.at : 0} onError={onError} />}
      {tab === "notes" && <Notes projects={projects} intent={intent?.action === "new-note" ? intent.at : 0} onError={onError} />}
      {tab === "scratch" && <Scratchpad onError={onError} onNotice={onNotice} />}
    </div>
  );
}
