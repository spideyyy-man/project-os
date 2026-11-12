import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { monthGrid, todayISO, weekStart } from "../lib";

export interface CalItem { id: string; day: string; label: string; kind: string; detail?: string; time?: string | null; minutes?: number; onClick?: () => void }
type View = "month" | "week" | "day" | "agenda";
interface Props { items: CalItem[]; kinds?: { value: string; label: string }[]; onCreate?: (day: string, time: string | null) => void }

const HOUR = 26;
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fmtDay = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, o);

/** Month, week, day and agenda views over the same items, with kind filters and search. */
export function CalendarView({ items, kinds, onCreate }: Props) {
  const today = todayISO();
  const [view, setView] = useState<View>(() => { try { return (localStorage.getItem("cal.view") as View) || "month"; } catch { return "month"; } });
  const [cursor, setCursor] = useState(today);
  const [hidden, setHidden] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { try { localStorage.setItem("cal.view", view); } catch { /* unavailable */ } if ((view === "week" || view === "day") && scroller.current) scroller.current.scrollTop = 8 * HOUR; }, [view]);
  const visible = items.filter(i => !hidden.includes(i.kind) && (!q || `${i.label} ${i.detail ?? ""}`.toLowerCase().includes(q.toLowerCase())));
  const byDay = new Map<string, CalItem[]>();
  for (const i of visible) byDay.set(i.day, [...(byDay.get(i.day) ?? []), i]);
  const cur = new Date(`${cursor}T00:00:00`);
  const step = (d: number) => setCursor(c => view === "month" ? (() => { const x = new Date(`${c}T00:00:00`); x.setMonth(x.getMonth() + d, 1); return addDays(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-01`, 0); })()
    : addDays(c, d * (view === "week" ? 7 : view === "day" ? 1 : 30)));
  const days = view === "week" ? Array.from({ length: 7 }, (_, i) => addDays(weekStart(cursor), i)) : [cursor];
  const title = view === "month" ? cur.toLocaleDateString(undefined, { month: "long", year: "numeric" })
    : view === "week" ? `${fmtDay(days[0], { month: "short", day: "numeric" })} – ${fmtDay(days[6], { month: "short", day: "numeric", year: "numeric" })}`
    : view === "day" ? fmtDay(cursor, { weekday: "long", month: "long", day: "numeric" }) : `From ${fmtDay(cursor, { month: "short", day: "numeric" })}`;
  const item = (i: CalItem, style?: React.CSSProperties, cls = "cal-item") => i.onClick
    ? <button key={i.id} className={`${cls} k-${i.kind}`} style={style} title={i.detail ?? i.label} onClick={i.onClick}>{i.label}</button>
    : <span key={i.id} className={`${cls} k-${i.kind}`} style={style} title={i.detail ?? i.label}>{i.label}</span>;

  return (
    <div className="calendar">
      <div className="cal-head">
        <button className="icon-btn" onClick={() => step(-1)} aria-label="Previous"><ChevronLeft size={16} /></button>
        <strong>{title}</strong>
        <button className="icon-btn" onClick={() => step(1)} aria-label="Next"><ChevronRight size={16} /></button>
        <button className="text-btn" onClick={() => setCursor(today)}>Today</button>
        <div className="segmented" role="radiogroup" aria-label="Calendar view" style={{ marginLeft: 8 }}>{(["day", "week", "month", "agenda"] as View[]).map(v => <button key={v} role="radio" aria-checked={view === v} onClick={() => setView(v)}>{v[0].toUpperCase() + v.slice(1)}</button>)}</div>
        <input className="filter-input" style={{ maxWidth: 160, marginLeft: "auto" }} value={q} onChange={e => setQ(e.target.value)} placeholder="Search calendar" aria-label="Search calendar" />
      </div>
      {kinds && <div className="cal-filters" style={{ margin: "0 0 10px" }}>{kinds.map(k => (
        <label key={k.value} className={`cal-kind k-${k.value}`}><input type="checkbox" checked={!hidden.includes(k.value)} onChange={e => setHidden(h => e.target.checked ? h.filter(x => x !== k.value) : [...h, k.value])} /> {k.label}</label>))}</div>}

      {view === "month" && <div className="cal-grid" role="grid">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(d => <div key={d} className="cal-dow">{d}</div>)}
        {monthGrid(cur.getFullYear(), cur.getMonth()).map(d => {
          const list = byDay.get(d) ?? [];
          return (
            <div key={d} role="gridcell" className={`cal-day${Number(d.slice(5, 7)) - 1 === cur.getMonth() ? "" : " out"}${d === today ? " today" : ""}`} onDoubleClick={() => onCreate?.(d, null)}>
              <button className="cal-num text-btn" style={{ padding: 0 }} onClick={() => { setCursor(d); setView("day"); }} aria-label={`Open ${d}`}>{Number(d.slice(8))}</button>
              {list.slice(0, 4).map(i => item(i))}
              {list.length > 4 && <small className="cal-more">+{list.length - 4} more</small>}
            </div>);
        })}
      </div>}

      {(view === "week" || view === "day") && <div className={`week${view === "day" ? " day" : ""}`}>
        <div className="week-head" />{days.map(d => <div key={d} className={`week-head${d === today ? " today" : ""}`}>{fmtDay(d, { weekday: "short", day: "numeric" })}</div>)}
        <div className="allday" style={{ borderLeft: 0, fontSize: 9, color: "var(--text-4)" }}>all day</div>
        {days.map(d => <div key={d} className="allday">{(byDay.get(d) ?? []).filter(i => !i.time).map(i => item(i, { width: "auto" }))}</div>)}
        <div ref={scroller} style={{ gridColumn: "1/-1", maxHeight: "calc(100vh - 330px)", overflow: "auto", display: "grid", gridTemplateColumns: "inherit" }}>
          <div className="week-hours">{Array.from({ length: 24 }, (_, h) => <span key={h} style={{ top: h * HOUR }}>{h ? `${h}:00` : ""}</span>)}</div>
          {days.map(d => (
            <div key={d} className="week-col" onDoubleClick={e => { const r = e.currentTarget.getBoundingClientRect(); const h = Math.floor((e.clientY - r.top) / HOUR); onCreate?.(d, `${String(h).padStart(2, "0")}:00`); }}>
              {Array.from({ length: 24 }, (_, h) => <div key={h} className="hr" style={{ top: h * HOUR }} />)}
              {d === today && <div className="hr" style={{ top: ((new Date().getHours() * 60 + new Date().getMinutes()) / 60) * HOUR, borderTop: "2px solid var(--bad-strong)" }} />}
              {(byDay.get(d) ?? []).filter(i => i.time).map(i => item(i, { top: (mins(i.time!) / 60) * HOUR, height: Math.max(16, ((i.minutes ?? 30) / 60) * HOUR - 2) }, `ev k-${i.kind}`))}
            </div>))}
        </div>
      </div>}

      {view === "agenda" && <div>
        {Array.from({ length: 30 }, (_, n) => addDays(cursor, n)).filter(d => byDay.has(d)).map(d => (
          <div key={d} className="agenda-day"><h4>{fmtDay(d, { weekday: "long", month: "short", day: "numeric" })}{d === today ? " · today" : ""}</h4>
            {(byDay.get(d) ?? []).sort((a, b) => (a.time ?? "").localeCompare(b.time ?? "")).map(i => <div key={i.id} className="attn-row"><span><span className="mono hint" style={{ width: 44, display: "inline-block" }}>{i.time ?? "—"}</span>{item(i, { display: "inline", width: "auto" })}</span><small>{i.detail}</small></div>)}
          </div>))}
        {!Array.from({ length: 30 }, (_, n) => addDays(cursor, n)).some(d => byDay.has(d)) && <div className="panel-empty">Nothing in the next 30 days.</div>}
      </div>}
      {onCreate && <p className="hint" style={{ marginTop: 8 }}>Double-click a day or an hour to add an event.</p>}
    </div>
  );
}
