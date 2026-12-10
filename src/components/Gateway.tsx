import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { LayoutGrid, X } from "lucide-react";
import type { RingControl } from "./scenes/GatewayScene";
import { useDialog } from "./ui";

/** Signed steps from `sel` to `i` on a ring of `n`, in [-n/2, n/2): negative = left. */
export const ringOffset = (i: number, sel: number, n: number) => { const d = (i - sel + n) % n; return d >= n / 2 ? d - n : d; };

export interface WheelGesture { acc: number; last: number; spent: boolean }
/**
 * One wheel gesture turns one gate. A flick (and trackpad momentum after it) fires wheel events for a second or more,
 * so after a step the rest of the gesture is ignored until the wheel has been quiet for `quietMs`.
 * Returns the step: -1, 0 or 1.
 */
export function wheelStep(g: WheelGesture, delta: number, now: number, threshold = 40, quietMs = 180): number {
  if (now - g.last > quietMs) { g.acc = 0; g.spent = false; }
  g.last = now;
  if (g.spent) return 0;
  g.acc += delta;
  if (Math.abs(g.acc) < threshold) return 0;
  const step = Math.sign(g.acc);
  g.acc = 0; g.spent = true;
  return step;
}

export interface Portal { id: string; label: string; desc: string; icon: React.ReactNode; color: string }

const STEP = 30;   // degrees between neighbouring portals (CSS fallback ring)
const RADIUS = 600; // the viewer stands inside the arc; portals face inward
const GatewayScene = lazy(() => import("./scenes/GatewayScene"));

/**
 * Entrance environment: a WebGL rotunda of portal arches around you (`webgl`), a CSS ring when WebGL is missing,
 * or a 2D grid (`flat`, reduced motion). Arrow keys / wheel turn, Enter or click travels through the portal;
 * Escape closes it and stays on the current page.
 */
export function Gateway({ portals, initial, flat, webgl, onEnter, onClose }: { portals: Portal[]; initial: string; flat: boolean; webgl: boolean; onEnter: (id: string) => void; onClose: () => void }) {
  const [sel, setSel] = useState(Math.max(0, portals.findIndex(p => p.id === initial)));
  const [phase, setPhase] = useState<"arriving" | "idle" | "entering">(flat ? "idle" : "arriving");
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const dialog = useDialog<HTMLDivElement>();
  const flight = useRef(0);
  useEffect(() => () => clearTimeout(flight.current), []); // closing during the CSS flight must not navigate afterwards
  const gesture = useRef<WheelGesture>({ acc: 0, last: -Infinity, spent: false });
  // WebGL ring: the scene owns the motion (momentum, settling) and reports the gate in front through `setSel`
  const ring = useRef<RingControl | null>(null);
  const spin = webgl && !flat;
  const [goal, setGoal] = useState(-1); // the gate being entered, fixed for the whole flight
  const aimed = () => (spin && ring.current ? ring.current.aimed() : sel);

  useEffect(() => { if (phase === "arriving") { const r = requestAnimationFrame(() => requestAnimationFrame(() => setPhase("idle"))); return () => cancelAnimationFrame(r); } }, [phase]);
  useEffect(() => { refs.current[sel]?.focus({ preventScroll: true }); }, [sel]);

  const enter = (i: number) => {
    if (phase === "entering") return;
    if (flat) { onEnter(portals[i].id); return; }
    setSel(i); setGoal(i); setPhase("entering");
    if (!webgl) flight.current = window.setTimeout(() => onEnter(portals[i].id), 480); // the WebGL scene calls back when its flight ends
  };
  const turn = (dir: number) => { if (spin && ring.current) ring.current.step(dir); else setSel(s => (s + dir + portals.length) % portals.length); };
  const pick = (i: number) => { if (i === sel) enter(i); else if (spin && ring.current) ring.current.goTo(i); else setSel(i); };
  const key = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); turn(1); }
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); turn(-1); }
    else if (e.key === "Enter") { e.preventDefault(); enter(aimed()); }
    else if (e.key === "Escape") onClose();
  };
  const wheel = (e: React.WheelEvent) => {
    if (flat || phase === "entering") return;
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (spin) { ring.current?.wheel(delta); return; } // free spin with momentum, settling on a gate
    const step = wheelStep(gesture.current, delta, e.timeStamp);
    if (step) setSel(s => (s + step + portals.length) % portals.length);
  };

  if (webgl && !flat) return (
    <div ref={dialog} className={`gateway gateway-3d${phase === "entering" ? " gw-going" : ""}`} role="dialog" aria-modal="true" aria-label="Project OS gateway" onKeyDown={key} onWheel={wheel}>
      <Suspense fallback={<div className="scene-fill scene-loading" />}>
        <GatewayScene dests={portals} sel={sel} goal={goal} entering={phase === "entering"} control={ring} onSelect={i => { if (phase !== "entering") setSel(i); }} onPick={pick} onEntered={() => onEnter(portals[goal].id)} />
      </Suspense>
      {phase === "entering" && <div className="scene-flash gw-flash" style={{ ["--gate" as string]: portals[goal]?.color }} aria-hidden="true" />}
      <div className="gateway-head"><div className="eyebrow">DEVELOPER COMMAND CENTER</div><h1>Where are we going?</h1></div>
      <p className="gw-hint">← → to turn · Enter to go through · Esc to close</p>
      <div className="gw-chips" role="listbox" aria-label="Sections">{portals.map((p, i) =>
        <button key={p.id} ref={el => { refs.current[i] = el; }} className={`gw-chip${i === sel ? " active" : ""}`} role="option" aria-selected={i === sel} tabIndex={i === sel ? 0 : -1}
          style={{ ["--p" as string]: p.color }} aria-label={`${p.label}: ${p.desc}`} onClick={() => pick(i)} onFocus={() => { if (i !== sel) pick(i); }}>{p.icon}<span>{p.label}</span></button>)}</div>
      <div className="gateway-foot">
        <button className="secondary-btn" onClick={onClose}><X size={14} /> Close</button>
        <button className="primary-btn" onClick={() => enter(aimed())}>Enter {portals[sel]?.label}</button>
      </div>
    </div>
  );

  return (
    <div ref={dialog} className={`gateway ${phase === "idle" ? "" : "entering"}`} role="dialog" aria-modal="true" aria-label="Project OS gateway" onKeyDown={key} onWheel={wheel}>
      {!flat && <div className="gateway-floor" aria-hidden="true" />}
      <div className="gateway-head"><div className="eyebrow">DEVELOPER COMMAND CENTER</div><h1>Where are we going?</h1><p>Choose a gateway. ← → to browse, Enter to go, Esc to close.</p></div>
      <div className="gateway-stage">
        {flat
          ? <div className="gateway-2d" role="listbox" aria-label="Sections">{portals.map((p, i) => <PortalButton key={p.id} p={p} i={i} refs={refs} selected={i === sel} onClick={() => enter(i)} onFocus={() => setSel(i)} />)}</div>
          : <div className="gateway-ring" style={{ transform: "none" }} role="listbox" aria-label="Sections">
              {portals.map((p, i) => (
                <PortalButton key={p.id} p={p} i={i} refs={refs} selected={i === sel} onClick={() => (i === sel ? enter(i) : setSel(i))} onFocus={() => setSel(i)}
                  style={{ transform: `rotateY(${-ringOffset(i, sel, portals.length) * STEP}deg) translateZ(-${RADIUS}px)`, ...(Math.abs(ringOffset(i, sel, portals.length)) > 2 ? { opacity: 0, pointerEvents: "none" } : {}) }} />))}
            </div>}
      </div>
      <div className="gateway-hint" aria-live="polite">{portals[sel]?.label}: {portals[sel]?.desc}</div>
      <div className="gateway-foot">
        <button className="secondary-btn" onClick={onClose}><X size={14} /> Close</button>
        {!flat && <button className="primary-btn" onClick={() => enter(sel)}>Enter {portals[sel]?.label}</button>}
        {flat && <span className="hint" style={{ alignSelf: "center" }}><LayoutGrid size={12} /> 2D mode (reduced motion)</span>}
      </div>
    </div>
  );
}

function PortalButton({ p, i, refs, selected, onClick, onFocus, style }: { p: Portal; i: number; refs: React.RefObject<(HTMLButtonElement | null)[]>; selected: boolean; onClick: () => void; onFocus: () => void; style?: React.CSSProperties }) {
  return (
    <button ref={el => { refs.current[i] = el; }} className="portal" role="option" aria-selected={selected} aria-label={`${p.label}: ${p.desc}`} tabIndex={selected ? 0 : -1}
      style={{ ...style, ["--p" as string]: p.color }} onClick={onClick} onFocus={onFocus}>
      <span className="portal-frame" />
      <span className="portal-icon">{p.icon}</span>
      <span className="portal-label"><strong>{p.label}</strong><small>{p.desc}</small></span>
    </button>
  );
}
