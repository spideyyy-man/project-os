// Shared camera for the depth scenes (Projects, Git Tracker). Lives outside React state: refs are updated per frame and
// only the focused index is published. The scene settles when nothing moves, so an idle page does no work.
import { useCallback, useEffect, useRef, useState } from "react";
import { clamp, damp, useFrameLoop } from "./motion";

export interface DepthLayout { cam: number; mx: number; my: number; width: number }

export function useDepthScene({ stage, count, step, active, itemSelector, layout }: {
  stage: React.RefObject<HTMLDivElement | null>; count: number; step: number; active: boolean;
  /** Pointer movement over these elements does not move the scene (so a target holds still while aimed at). */
  itemSelector: string;
  layout: (l: DepthLayout) => void;
}) {
  const cam = useRef(0), target = useRef(0), velocity = useRef(0), width = useRef(1200), dirty = useRef(true);
  const mouse = useRef({ x: 0, y: 0, tx: 0, ty: 0 });
  const focusRef = useRef(0);
  const [focus, setFocus] = useState(0);
  const maxZ = Math.max(0, (count - 1) * step);
  useEffect(() => { dirty.current = true; target.current = clamp(target.current, 0, maxZ); }, [count, maxZ]);
  const goTo = useCallback((i: number) => { target.current = clamp(i, 0, Math.max(0, count - 1)) * step; }, [count, step]);
  /** Moves the camera by a raw amount (e.g. a portal fly-through past the last item); not clamped. */
  const push = useCallback((dz: number) => { target.current += dz; }, []);

  useEffect(() => {
    const el = stage.current; if (!el || !active) return;
    const wheel = (e: WheelEvent) => { e.preventDefault(); target.current = clamp(target.current + e.deltaY * 1.1, 0, maxZ); };
    const move = (e: PointerEvent) => {
      if ((e.target as Element | null)?.closest?.(itemSelector)) return;
      const r = el.getBoundingClientRect();
      mouse.current.tx = ((e.clientX - r.left) / r.width) * 2 - 1; mouse.current.ty = ((e.clientY - r.top) / r.height) * 2 - 1;
    };
    const ro = new ResizeObserver(() => { width.current = el.clientWidth; dirty.current = true; });
    el.addEventListener("wheel", wheel, { passive: false }); el.addEventListener("pointermove", move); ro.observe(el);
    return () => { el.removeEventListener("wheel", wheel); el.removeEventListener("pointermove", move); ro.disconnect(); };
  }, [stage, active, maxZ, itemSelector]);

  useFrameLoop(dt => {
    const m = mouse.current;
    const moving = Math.abs(target.current - cam.current) > 0.3 || Math.abs(m.tx - m.x) > 0.002 || Math.abs(m.ty - m.y) > 0.002 || dirty.current;
    if (!moving) { velocity.current = 0; return; }
    dirty.current = false;
    const prev = cam.current;
    cam.current = damp(cam.current, target.current, 6, dt);
    if (Math.abs(target.current - cam.current) <= 0.3) cam.current = target.current;
    velocity.current = (cam.current - prev) / Math.max(dt, 1e-3);
    m.x = damp(m.x, m.tx, 4, dt); m.y = damp(m.y, m.ty, 4, dt);
    layout({ cam: cam.current, mx: m.x, my: m.y, width: width.current });
    const nearest = clamp(Math.round(cam.current / step), 0, Math.max(0, count - 1));
    if (nearest !== focusRef.current) { focusRef.current = nearest; setFocus(nearest); }
  }, active && count > 0);

  return { focus, focusRef, goTo, push, velocity, relayout: () => { dirty.current = true; } };
}
