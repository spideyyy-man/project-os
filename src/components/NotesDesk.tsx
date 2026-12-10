import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Archive, ArchiveRestore, Eye, Pencil, Pin, PinOff, Plus, Search, StickyNote, Trash2, X } from "lucide-react";
import { api, errorMessage } from "../api";
import type { Note, NoteInput } from "../types";
import { formatDate } from "../lib";
import { autoPlace, categoryClass, clampToDesk, DESK_CATEGORIES, NOTE_W, noteSaver, noteSize } from "../deskLayout";
import { Markdown, saveLabel, useAutosave } from "./TasksNotes";
import { useConfirm, useDialog } from "./ui";

/** The open note: keeps Tab inside and gives focus back to the note that was opened. Escape is handled by the backdrop, which saves first. */
function Sheet({ className, children }: { className: string; children: React.ReactNode }) {
  const ref = useDialog<HTMLDivElement>();
  return <div ref={ref} className={className} role="dialog" aria-modal="true" aria-label="Note">{children}</div>;
}

type Draft = NoteInput & { id: string | null };
let handledIntent = 0; // module-level: survives the desk unmounting when another tab is shown
const tiltOf = (id: string) => (([...id].reduce((a, c) => a + c.charCodeAt(0), 0) % 9) - 4) * 0.35;

/** Personal notes as paper on a desk: drag (or arrow keys) to arrange, click to read and edit. Independent of projects. */
export function NotesDesk({ intent, onError }: { intent: number; onError: (s: string) => void }) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [archived, setArchived] = useState(false);
  const [cur, setCur] = useState<Draft | null>(null);
  const [preview, setPreview] = useState(false);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const desk = useRef<HTMLDivElement>(null);
  const [deskW, setDeskW] = useState(1000);
  const confirm = useConfirm();

  const load = useCallback(() => api.listNotes(q, archived).then(setNotes).catch(e => onError(errorMessage(e))), [q, archived, onError]);
  // Typing in the search box: only the newest query's answer may replace the list.
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => { api.listNotes(q, archived).then(n => { if (live) setNotes(n); }).catch(e => { if (live) onError(errorMessage(e)); }); }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [q, archived, onError]);
  useEffect(() => {
    const el = desk.current; if (!el) return;
    const ro = new ResizeObserver(() => setDeskW(el.clientWidth)); ro.observe(el); return () => ro.disconnect();
  }, []);
  const saver = useMemo(() => noteSaver<Draft, Note>(api.saveNote), []);
  const blank = (): Draft => { saver.reset(); return { id: null, title: "", body: "", folder: cat || "Ideas", tags: "", pinned: false, projectId: null, archived: false }; };
  // A "new note" request (e.g. from the command palette) opens the editor once, not every time the desk is shown again.
  useEffect(() => { if (intent && intent !== handledIntent) { handledIntent = intent; setCur(blank()); setPreview(false); } }, [intent]); // eslint-disable-line react-hooks/exhaustive-deps
  const state = useAutosave(cur, async c => {
    if (!c || (!c.id && !c.title.trim() && !c.body.trim())) return;
    const saved = await saver.save(c); // a new note gets its id from the first save
    if (!c.id) setCur(x => (x && !x.id ? { ...x, id: saved.id } : x));
    void load();
  }, !!cur, cur?.id ?? (cur ? "new" : ""), e => onError(errorMessage(e)));

  // Closing never loses typing: an edit still waiting for the autosave delay is saved first, and a save already
  // running is waited for. If that save fails the sheet stays open.
  const close = async () => {
    try {
      if (cur && (state === "unsaved" || state === "error") && (cur.id || saver.created() || cur.title.trim() || cur.body.trim())) await saver.save(cur);
      else await saver.idle();
    } catch (e) { onError(errorMessage(e)); return; }
    setCur(null); void load();
  };

  const categories = useMemo(() => [...new Set([...DESK_CATEGORIES, ...notes.map(n => n.folder).filter(Boolean)])], [notes]);
  const shown = notes.filter(n => !cat || n.folder === cat);
  const placed = shown.map((n, i) => {
    const auto = autoPlace(i, deskW, [...n.id].reduce((a, c) => a + c.charCodeAt(0), 0));
    const d = drag?.id === n.id ? drag : null;
    return { n, x: d ? d.x : n.posX ?? auto.x, y: d ? d.y : n.posY ?? auto.y, w: NOTE_W[noteSize(n.body)] };
  });
  const height = Math.max(560, ...placed.map(p => p.y + 260));

  const save = (id: string, x: number, y: number) => api.moveNote(id, x, y).then(() => setNotes(ns => ns.map(n => (n.id === id ? { ...n, posX: x, posY: y } : n)))).catch(e => onError(errorMessage(e)));
  const startDrag = (e: React.PointerEvent, p: (typeof placed)[number]) => {
    if (e.button !== 0) return;
    const el = e.currentTarget as HTMLElement;
    const sx = e.clientX, sy = e.clientY;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return; // a click, not a drag
      moved = true;
      setDrag({ id: p.n.id, ...clampToDesk(p.x + ev.clientX - sx, p.y + ev.clientY - sy, p.w, deskW) });
    };
    const up = (ev: PointerEvent) => {
      el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up);
      if (moved) { const at = clampToDesk(p.x + ev.clientX - sx, p.y + ev.clientY - sy, p.w, deskW); void save(p.n.id, at.x, at.y).finally(() => setDrag(null)); }
      else { setDrag(null); setCur({ ...p.n }); setPreview(true); }
    };
    el.setPointerCapture(e.pointerId);
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  };
  const nudge = (e: React.KeyboardEvent, p: (typeof placed)[number]) => {
    const step = e.shiftKey ? 64 : 16;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (d) { e.preventDefault(); const at = clampToDesk(p.x + d[0], p.y + d[1], p.w, deskW); void save(p.n.id, at.x, at.y); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setCur({ ...p.n }); setPreview(true); }
  };

  return (
    <div className="desk-page">
      <div className="desk-bar">
        <label className="search-box"><Search size={15} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search notes" aria-label="Search notes" /></label>
        <div className="desk-cats" role="radiogroup" aria-label="Filter by category">
          <button role="radio" aria-checked={!cat} className={!cat ? "chip accent" : "chip"} onClick={() => setCat("")}>All</button>
          {categories.map(c => <button key={c} role="radio" aria-checked={cat === c} className={`chip ${categoryClass(c)}${cat === c ? " accent" : ""}`} onClick={() => setCat(cat === c ? "" : c)}>{c}</button>)}
        </div>
        <button className={archived ? "secondary-btn tiny active" : "secondary-btn tiny"} aria-pressed={archived} onClick={() => setArchived(a => !a)}><Archive size={13} /> {archived ? "Showing archive" : "Archive"}</button>
        <button className="primary-btn tiny" onClick={() => { setCur(blank()); setPreview(false); }}><Plus size={13} /> New note</button>
      </div>
      <div className="desk" ref={desk} style={{ height }} aria-label={archived ? "Archived notes" : "Notes desk. Drag notes to arrange them; with a note focused, arrow keys move it and Enter opens it."}>
        {placed.length === 0 && <div className="desk-empty"><StickyNote size={22} /><h3>{archived ? "Nothing archived" : q || cat ? "No notes match" : "Your desk is clear"}</h3><p>{archived ? "Archived notes appear here." : "Start a note: ideas, things you are learning, small tasks or random thoughts."}</p></div>}
        {placed.map(p => (
          <div key={p.n.id} role="button" tabIndex={0} aria-label={`${p.n.title || "Untitled"}, ${p.n.folder || "no category"}${p.n.pinned ? ", pinned" : ""}`}
            className={`desk-note ${categoryClass(p.n.folder)}${drag?.id === p.n.id ? " dragging" : ""}${p.n.pinned ? " pinned" : ""}`}
            style={{ left: p.x, top: p.y, width: p.w, ["--tilt" as string]: `${tiltOf(p.n.id)}deg` }}
            onPointerDown={e => startDrag(e, p)} onKeyDown={e => nudge(e, p)}>
            {p.n.pinned && <Pin size={13} className="desk-pin" aria-hidden="true" />}
            <strong>{p.n.title || "Untitled"}</strong>
            <span className="desk-preview">{p.n.body.replace(/[#*`>[\]]/g, "").slice(0, noteSize(p.n.body) === "lg" ? 420 : noteSize(p.n.body) === "md" ? 200 : 110) || "Empty note"}</span>
            <span className="desk-foot"><span className="desk-cat">{p.n.folder || "Uncategorised"}</span><span>{formatDate(p.n.updatedAt)}</span></span>
          </div>))}
      </div>

      {cur && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) void close(); }} onKeyDown={e => { if (e.key === "Escape") void close(); }}>
        <Sheet className={`desk-sheet ${categoryClass(cur.folder)}`}>
          <div className="btn-row">
            <input className="title" style={{ flex: 1 }} value={cur.title} onChange={e => setCur({ ...cur, title: e.target.value })} placeholder="Untitled note" aria-label="Note title" autoFocus={!cur.id} />
            <span className="save-state" aria-live="polite">{saveLabel[state]}</span>
            <button className="icon-btn" aria-label={cur.pinned ? "Unpin" : "Pin"} onClick={() => setCur({ ...cur, pinned: !cur.pinned })}>{cur.pinned ? <PinOff size={15} /> : <Pin size={15} />}</button>
            <button className="icon-btn" aria-label={preview ? "Edit" : "Preview"} onClick={() => setPreview(!preview)}>{preview ? <Pencil size={15} /> : <Eye size={15} />}</button>
            {cur.id && <button className="icon-btn" aria-label={cur.archived ? "Restore from archive" : "Archive note"} onClick={() => setCur({ ...cur, archived: !cur.archived })}>{cur.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}</button>}
            {cur.id && <button className="icon-btn" aria-label="Delete note" onClick={async () => { if (await confirm({ title: `Delete “${cur.title || "Untitled"}”?`, body: "This cannot be undone. Archive it instead to keep it out of the way.", confirmLabel: "Delete", danger: true })) api.deleteNote(cur.id!).then(() => { setCur(null); void load(); }).catch(e => onError(errorMessage(e))); }}><Trash2 size={15} /></button>}
            <button className="icon-btn" aria-label="Close note" onClick={() => void close()}><X size={16} /></button>
          </div>
          <div className="toolbar-row">
            <label className="desk-catpick">Category<input value={cur.folder} onChange={e => setCur({ ...cur, folder: e.target.value })} list="desk-categories" aria-label="Category" placeholder="Ideas" /></label>
            <datalist id="desk-categories">{categories.map(c => <option key={c} value={c} />)}</datalist>
            <input className="filter-input" style={{ maxWidth: 240 }} value={cur.tags} onChange={e => setCur({ ...cur, tags: e.target.value })} placeholder="tags, comma separated" aria-label="Tags" />
          </div>
          {preview ? <div className="desk-read"><Markdown text={cur.body || "*Empty note*"} /></div>
            : <textarea value={cur.body} onChange={e => setCur({ ...cur, body: e.target.value })} placeholder={"Markdown supported: # heading, **bold**, *italic*, `code`, - lists, [links](https://…)"} aria-label="Note body" autoFocus={!!cur.id} />}
        </Sheet>
      </div>}
    </div>
  );
}
