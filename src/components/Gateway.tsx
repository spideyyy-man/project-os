import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { LayoutGrid, PanelLeft } from "lucide-react";

/** Signed steps from `sel` to `i` on a ring of `n`, in [-n/2, n/2): negative = left. */
export const ringOffset = (i: number, sel: number, n: number) => { const d = (i - sel + n) % n; return d >= n / 2 ? d - n : d; };

export interface Portal { id: string; label: string; desc: string; icon: React.ReactNode; color: string }

const STEP = 30;   // degrees between neighbouring portals (CSS fallback ring)
const RADIUS = 600; // the viewer stands inside the arc; portals face inward
const GatewayScene = lazy(() => import("./scenes/GatewayScene"));

/**
 * Entrance environment: a WebGL rotunda of portal arches around you (`webgl`), a CSS ring when WebGL is missing,
 * or a 2D grid (`flat`, reduced motion). Arrow keys / wheel turn, Enter or click travels through the portal;
 * Escape switches to the sidebar.
 */
export function Gateway({ portals, initial, flat, webgl, onEnter, onSidebar }: { portals: Portal[]; initial: string; flat: boolean; webgl: boolean; onEnter: (id: string) => void; onSidebar: () => void }) {
  const [sel, setSel] = useState(Math.max(0, portals.findIndex(p => p.id === initial)));
  const [phase, setPhase] = useState<"arriving" | "idle" | "entering">(flat ? "idle" : "arriving");
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const wheelLock = useRef(0);

  useEffect(() => { if (phase === "arriving") { const r = requestAnimationFrame(() => requestAnimationFrame(() => setPhase("idle"))); return () => cancelAnimationFrame(r); } }, [phase]);
  useEffect(() => { refs.current[sel]?.focus({ preventScroll: true }); }, [sel]);

  const enter = (i: number) => {
    if (phase === "entering") return;
    if (flat) { onEnter(portals[i].id); return; }
    setSel(i); setPhase("entering");
    if (!webgl) setTimeout(() => onEnter(portals[i].id), 480); // the WebGL scene calls back when its flight ends
  };
  const key = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); setSel(s => (s + 1) % portals.length); }
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); setSel(s => (s - 1 + portals.length) % portals.length); }
    else if (e.key === "Enter") { e.preventDefault(); enter(sel); }
    else if (e.key === "Escape") onSidebar();
  };
  const wheel = (e: React.WheelEvent) => {
    if (flat || Date.now() - wheelLock.current < 180) return;
    wheelLock.current = Date.now();
    setSel(s => (s + (e.deltaY > 0 || e.deltaX > 0 ? 1 : -1) + portals.length) % portals.length);
  };

  if (webgl && !flat) return (
    <div className="gateway gateway-3d" role="dialog" aria-modal="true" aria-label="Project OS gateway" onKeyDown={key} onWheel={wheel}>
      <Suspense fallback={<div className="scene-fill scene-loading" />}>
        <GatewayScene dests={portals} sel={sel} entering={phase === "entering"} onPick={i => (i === sel ? enter(i) : setSel(i))} onEntered={() => onEnter(portals[sel].id)} />
      </Suspense>
      {phase === "entering" && <div className="scene-flash" aria-hidden="true" />}
      <div className="gateway-head"><div className="eyebrow">DEVELOPER COMMAND CENTER</div><h1>Where are we going?</h1></div>
      <p className="gw-hint">← → to turn · Enter to go through · Esc for the sidebar</p>
      <div className="gw-chips" role="listbox" aria-label="Sections">{portals.map((p, i) =>
        <button key={p.id} ref={el => { refs.current[i] = el; }} className={`gw-chip${i === sel ? " active" : ""}`} role="option" aria-selected={i === sel} tabIndex={i === sel ? 0 : -1}
          aria-label={`${p.label}: ${p.desc}`} onClick={() => (i === sel ? enter(i) : setSel(i))} onFocus={() => setSel(i)}>{p.icon}<span>{p.label}</span></button>)}</div>
      <div className="gateway-foot">
        <button className="secondary-btn" onClick={onSidebar}><PanelLeft size={14} /> Use the sidebar</button>
        <button className="primary-btn" onClick={() => enter(sel)}>Enter {portals[sel]?.label}</button>
      </div>
    </div>
  );

  return (
    <div className={`gateway ${phase === "idle" ? "" : "entering"}`} role="dialog" aria-modal="true" aria-label="Project OS gateway" onKeyDown={key} onWheel={wheel}>
      {!flat && <div className="gateway-floor" aria-hidden="true" />}
      <div className="gateway-head"><div className="eyebrow">DEVELOPER COMMAND CENTER</div><h1>Where are we going?</h1><p>Choose a gateway. ← → to browse, Enter to go, Esc for the sidebar.</p></div>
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
        <button className="secondary-btn" onClick={onSidebar}><PanelLeft size={14} /> Use the sidebar</button>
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
