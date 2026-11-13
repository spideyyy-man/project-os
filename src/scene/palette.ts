// Scene colours come from the same CSS tokens as the UI (`--scene-*`), so 3D follows the light/dark theme.
import { useEffect, useState } from "react";
import { useMotionLevel } from "../motion";

export interface ScenePalette { bg: string; fog: string; key: string; rim: string; floor: string; glow: number; text: string; muted: string; accent: string; light: boolean }

export function readPalette(): ScenePalette {
  const s = getComputedStyle(document.documentElement);
  const v = (n: string, d: string) => s.getPropertyValue(n).trim() || d;
  return {
    bg: v("--scene-bg", "#04060a"), fog: v("--scene-fog", "#060912"), key: v("--scene-key", "#ff8a3d"), rim: v("--scene-rim", "#5c7cff"),
    floor: v("--scene-floor", "#090c13"), glow: Number(v("--scene-glow", ".9")) || 0.9, text: v("--text-1", "#eef1f6"), muted: v("--text-3", "#8790a0"),
    accent: v("--accent", "#ff8a3d"), light: document.documentElement.dataset.theme === "light",
  };
}

/** Re-reads the palette when the theme changes. */
export function useScenePalette(): ScenePalette {
  const [p, setP] = useState(readPalette);
  useEffect(() => {
    const obs = new MutationObserver(() => setP(readPalette()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);
  return p;
}

let webgl: boolean | null = null;
/** True when this machine can create a WebGL context (checked once). */
export function hasWebGL(): boolean {
  if (webgl === null) {
    try { const c = document.createElement("canvas"); webgl = !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { webgl = false; }
  }
  return webgl;
}

/** Real 3D only when motion is Immersive and WebGL exists; otherwise pages use their flat layout. */
export function useImmersive3D(): boolean {
  return useMotionLevel() === "full" && hasWebGL();
}
