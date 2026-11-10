import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { monthGrid, todayISO } from "../lib";

export interface CalItem { id: string; day: string; label: string; kind: string; detail?: string; onClick?: () => void }
interface Props { items: CalItem[]; kinds?: { value: string; label: string }[] }

/** Month grid; items are grouped per day and colour-coded by `kind`, with optional kind filters. */
export function CalendarView({ items, kinds }: Props) {
  const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [hidden, setHidden] = useState<string[]>([]);
  const days = monthGrid(ym.y, ym.m);
  const today = todayISO();
  const shift = (d: number) => setYm(({ y, m }) => ({ y: m + d < 0 ? y - 1 : m + d > 11 ? y + 1 : y, m: (m + d + 12) % 12 }));
  const visible = items.filter(i => !hidden.includes(i.kind));
  const byDay = new Map<string, CalItem[]>();
  for (const i of visible) byDay.set(i.day, [...(byDay.get(i.day) ?? []), i]);
  const monthLabel = new Date(ym.y, ym.m, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });

  return (
    <div className="calendar">
      <div className="cal-head">
        <button className="icon-btn" onClick={() => shift(-1)} aria-label="Previous month"><ChevronLeft size={16} /></button>
        <strong>{monthLabel}</strong>
        <button className="icon-btn" onClick={() => shift(1)} aria-label="Next month"><ChevronRight size={16} /></button>
        <button className="text-btn" onClick={() => setYm({ y: now.getFullYear(), m: now.getMonth() })}>Today</button>
        {kinds && <div className="cal-filters">{kinds.map(k => (
          <label key={k.value} className={`cal-kind k-${k.value}`}>
            <input type="checkbox" checked={!hidden.includes(k.value)} onChange={e => setHidden(h => e.target.checked ? h.filter(x => x !== k.value) : [...h, k.value])} /> {k.label}
          </label>))}</div>}
      </div>
      <div className="cal-grid" role="grid">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(d => <div key={d} className="cal-dow">{d}</div>)}
        {days.map(d => {
          const inMonth = Number(d.slice(5, 7)) - 1 === ym.m;
          const list = byDay.get(d) ?? [];
          return (
            <div key={d} role="gridcell" className={`cal-day${inMonth ? "" : " out"}${d === today ? " today" : ""}`}>
              <span className="cal-num">{Number(d.slice(8))}</span>
              {list.slice(0, 4).map(i => i.onClick
                ? <button key={i.id} className={`cal-item k-${i.kind}`} title={i.detail ?? i.label} onClick={i.onClick}>{i.label}</button>
                : <span key={i.id} className={`cal-item k-${i.kind}`} title={i.detail ?? i.label}>{i.label}</span>)}
              {list.length > 4 && <small className="cal-more">+{list.length - 4} more</small>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
