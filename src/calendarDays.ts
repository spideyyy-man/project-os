// Pure date helpers for the calendar (tested). Days are in this computer's local time zone; storage stays unix seconds.
export const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const dayOfTs = (unix: number) => isoOf(new Date(unix * 1000));

/** [start, end) of a local day as unix seconds; correct across DST changes because it uses local midnights. */
export function localDayRange(iso: string): [number, number] {
  const [y, m, d] = iso.split("-").map(Number);
  return [Math.floor(new Date(y, m - 1, d).getTime() / 1000), Math.floor(new Date(y, m - 1, d + 1).getTime() / 1000)];
}

/** [start, end) of the local month containing `iso`, as unix seconds. */
export function localMonthRange(iso: string): [number, number] {
  const [y, m] = iso.split("-").map(Number);
  return [Math.floor(new Date(y, m - 1, 1).getTime() / 1000), Math.floor(new Date(y, m, 1).getTime() / 1000)];
}

export type DayKind = "past" | "today" | "future";
export const dayKind = (iso: string, today: string): DayKind => (iso < today ? "past" : iso === today ? "today" : "future");

/** "09:15 AM" for a unix time, local zone, no zone suffix. */
export const clock12 = (unix: number) => new Date(unix * 1000).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });
/** "09:15 AM" for an "HH:MM" wall-clock string. */
export const hhmm12 = (t: string) => { const [h, m] = t.split(":").map(Number); return `${String(((h + 11) % 12) + 1).padStart(2, "0")}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };

/** Recorded items per local day and kind, for the month markers. A session spanning midnight counts on the day it started. */
export function bucketByDay<T extends { at: number; kind: string }>(items: T[]): Map<string, Record<string, number>> {
  const m = new Map<string, Record<string, number>>();
  for (const it of items) {
    const d = dayOfTs(it.at);
    const rec = m.get(d) ?? {};
    rec[it.kind] = (rec[it.kind] ?? 0) + 1;
    m.set(d, rec);
  }
  return m;
}

/** 6×7 grid of ISO days covering the month of `iso`, weeks starting Monday. */
export function monthCells(iso: string): string[] {
  const [y, m] = iso.split("-").map(Number);
  const first = new Date(y, m - 1, 1);
  const lead = (first.getDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => isoOf(new Date(y, m - 1, 1 - lead + i)));
}
