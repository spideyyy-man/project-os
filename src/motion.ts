// Motion primitives shared by the immersive pages. 3D scenes read these; business state never lives here.
import { useEffect, useRef, useState } from "react";

/** full = immersive 3D camera transitions; subtle = quick fades, no 3D travel; reduced = no animation. */
export type MotionLevel = "full" | "subtle" | "reduced";
export const MOTION_LEVELS: MotionLevel[] = ["full", "subtle", "reduced"];

export const resolveMotion = (pref: string | undefined, osReduced: boolean): MotionLevel =>
  osReduced ? "reduced" : (MOTION_LEVELS as string[]).includes(pref ?? "") ? (pref as MotionLevel) : "full";

export const motionLevel = (): MotionLevel => (document.documentElement.dataset.motion as MotionLevel) || "full";

/** Re-renders when the app's motion level changes (Settings or the OS reduced-motion switch). */
export function useMotionLevel(): MotionLevel {
  const [level, setLevel] = useState<MotionLevel>(motionLevel);
  useEffect(() => {
    const obs = new MutationObserver(() => setLevel(motionLevel()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-motion"] });
    return () => obs.disconnect();
  }, []);
  return level;
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Frame-rate independent easing toward a target (lambda ≈ 5 feels like 8% per 60 fps frame). */
export const damp = (current: number, target: number, lambda: number, dtSeconds: number) =>
  current + (target - current) * (1 - Math.exp(-lambda * dtSeconds));

/**
 * Runs `tick(dt, t)` every animation frame while `active`; pauses automatically while the window is hidden
 * and always cancels on unmount. dt is capped so a resumed tab doesn't jump.
 */
export function useFrameLoop(tick: (dt: number, t: number) => void, active: boolean) {
  const ref = useRef(tick);
  ref.current = tick;
  useEffect(() => {
    if (!active) return;
    let raf = 0, last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      ref.current(dt, now / 1000);
      raf = requestAnimationFrame(loop);
    };
    const start = () => { if (!raf && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(loop); } };
    const stop = () => { cancelAnimationFrame(raf); raf = 0; };
    const vis = () => (document.hidden ? stop() : start());
    start();
    document.addEventListener("visibilitychange", vis);
    return () => { stop(); document.removeEventListener("visibilitychange", vis); };
  }, [active]);
}
