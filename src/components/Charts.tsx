import { useState } from "react";

export interface Series { name: string; color: string; values: number[] }
const W = 640, H = 180, PAD = { l: 34, r: 10, t: 10, b: 22 };

const tick = (t: number) => (Number.isInteger(t) ? String(t) : t.toFixed(1));
function niceMax(v: number) { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)); return Math.ceil(v / p) * p; }

/** Line / area chart over day labels. Hovering shows the exact values for that day. */
export function LineChart({ labels, series, area, label }: { labels: string[]; series: Series[]; area?: boolean; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = niceMax(Math.max(0, ...series.flatMap(s => s.values)));
  const x = (i: number) => PAD.l + (labels.length <= 1 ? 0 : (i / (labels.length - 1)) * (W - PAD.l - PAD.r));
  const y = (v: number) => H - PAD.b - (v / max) * (H - PAD.t - PAD.b);
  const ticks = [0, max / 2, max];
  const every = Math.max(1, Math.ceil(labels.length / 7));
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} onMouseLeave={() => setHover(null)}
        onMouseMove={e => { const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W; setHover(Math.max(0, Math.min(labels.length - 1, Math.round(((px - PAD.l) / (W - PAD.l - PAD.r)) * (labels.length - 1))))); }}>
        {ticks.map(t => <g key={t}><line className="gridline" x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} /><text x={PAD.l - 6} y={y(t) + 3} textAnchor="end">{tick(t)}</text></g>)}
        {labels.map((l, i) => i % every === 0 && <text key={l} x={x(i)} y={H - 6} textAnchor="middle">{l.slice(5)}</text>)}
        {series.map(s => {
          const pts = s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ");
          return <g key={s.name}>
            {area && <polygon points={`${x(0)},${y(0)} ${pts} ${x(s.values.length - 1)},${y(0)}`} fill={s.color} opacity={0.14} />}
            <polyline points={pts} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          </g>;
        })}
        {hover !== null && <g className="tip">
          <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={H - PAD.b} stroke="var(--border-strong)" />
          {series.map(s => <circle key={s.name} cx={x(hover)} cy={y(s.values[hover] ?? 0)} r={3.5} fill={s.color} />)}
          <rect x={Math.min(x(hover) + 8, W - 150)} y={PAD.t} width={140} height={16 + series.length * 13} rx={6} fill="var(--surface-2)" stroke="var(--border-strong)" />
          <text x={Math.min(x(hover) + 16, W - 142)} y={PAD.t + 13} style={{ fill: "var(--text-2)" }}>{labels[hover]}</text>
          {series.map((s, n) => <text key={s.name} x={Math.min(x(hover) + 16, W - 142)} y={PAD.t + 27 + n * 13} style={{ fill: s.color }}>{s.name}: {s.values[hover]}</text>)}
        </g>}
      </svg>
      <div className="legend">{series.map(s => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}</div>
    </div>
  );
}

/** Stacked bars per day. */
export function BarChart({ labels, series, label }: { labels: string[]; series: Series[]; label: string }) {
  const totals = labels.map((_, i) => series.reduce((a, s) => a + (s.values[i] ?? 0), 0));
  const max = niceMax(Math.max(0, ...totals));
  const bw = (W - PAD.l - PAD.r) / Math.max(1, labels.length);
  const y = (v: number) => (v / max) * (H - PAD.t - PAD.b);
  const every = Math.max(1, Math.ceil(labels.length / 7));
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        {[0, max / 2, max].map(t => <g key={t}><line className="gridline" x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b - y(t)} y2={H - PAD.b - y(t)} /><text x={PAD.l - 6} y={H - PAD.b - y(t) + 3} textAnchor="end">{tick(t)}</text></g>)}
        {labels.map((l, i) => {
          let acc = 0;
          return <g key={l}>
            <title>{`${l}: ${series.map(s => `${s.name} ${s.values[i]}`).join(", ")}`}</title>
            {series.map(s => { const h = y(s.values[i] ?? 0); acc += h; return h > 0 && <rect key={s.name} x={PAD.l + i * bw + bw * 0.15} width={bw * 0.7} y={H - PAD.b - acc} height={h} rx={2} fill={s.color} />; })}
            {i % every === 0 && <text x={PAD.l + i * bw + bw / 2} y={H - 6} textAnchor="middle">{l.slice(5)}</text>}
          </g>;
        })}
      </svg>
      <div className="legend">{series.map(s => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}</div>
    </div>
  );
}

export function Donut({ parts, label }: { parts: { name: string; value: number; color: string }[]; label: string }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  const R = 52, C = 2 * Math.PI * R;
  let off = 0;
  return (
    <div className="chart" style={{ display: "flex", gap: 18, alignItems: "center" }}>
      <svg viewBox="0 0 140 140" width={140} role="img" aria-label={label} style={{ width: 140 }}>
        <circle cx={70} cy={70} r={R} fill="none" stroke="var(--surface-3)" strokeWidth={16} />
        {total > 0 && parts.map(p => { const len = (p.value / total) * C; const el = <circle key={p.name} cx={70} cy={70} r={R} fill="none" stroke={p.color} strokeWidth={16} strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-off} transform="rotate(-90 70 70)"><title>{`${p.name}: ${p.value}`}</title></circle>; off += len; return el; })}
        <text x={70} y={68} textAnchor="middle" style={{ fontSize: 22, fill: "var(--text-1)", fontWeight: 700 }}>{total}</text>
        <text x={70} y={86} textAnchor="middle">total</text>
      </svg>
      <div className="legend" style={{ flexDirection: "column", gap: 6 }}>{parts.map(p => <span key={p.name}><i style={{ background: p.color }} />{p.name} · {p.value}</span>)}</div>
    </div>
  );
}

/** Calendar heatmap: one cell per day, columns are weeks. */
export function Heatmap({ days, label }: { days: { day: string; value: number }[]; label: string }) {
  const max = Math.max(1, ...days.map(d => d.value));
  const pad = days.length ? (new Date(`${days[0].day}T00:00:00`).getDay() + 6) % 7 : 0;
  return (
    <div className="heat" role="img" aria-label={label}>
      {Array.from({ length: pad }, (_, i) => <i key={`p${i}`} style={{ visibility: "hidden" }} />)}
      {days.map(d => <i key={d.day} title={`${d.day}: ${d.value}`} style={d.value ? { background: `color-mix(in srgb, var(--accent-strong) ${20 + (d.value / max) * 80}%, var(--surface-3))` } : undefined} />)}
    </div>
  );
}
