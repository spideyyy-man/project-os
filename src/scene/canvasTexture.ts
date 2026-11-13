// Text and images for 3D surfaces are drawn into canvas textures: crisp, theme-aware, and no font/CDN loading.
import { useEffect, useMemo } from "react";
import * as THREE from "three";

export const FONT = '"Segoe UI Variable Display","Segoe UI",system-ui,sans-serif';
export const MONO = '"Cascadia Code","Cascadia Mono",Consolas,monospace';

const images = new Map<string, Promise<HTMLImageElement>>();
export function loadImage(src: string): Promise<HTMLImageElement> {
  let p = images.get(src);
  if (!p) {
    p = new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = src; });
    p.catch(() => images.delete(src));
    images.set(src, p);
  }
  return p;
}

/** Draws `img` covering the w×h box (like CSS object-fit: cover). */
export function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, w: number, h: number) {
  const s = Math.max(w / img.width, h / img.height), dw = img.width * s, dh = img.height * s;
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

/** Truncates text to fit `max` px with an ellipsis. */
export function fit(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r);
}

/**
 * A canvas texture redrawn whenever `deps` change; `draw` may be async (e.g. waits for an image) and the texture
 * updates when it resolves. Disposed on unmount.
 */
export function useCanvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void | Promise<void>, deps: unknown[]) {
  const tex = useMemo(() => {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return t;
  }, [w, h]);
  useEffect(() => {
    let live = true;
    const c = tex.image as HTMLCanvasElement, ctx = c.getContext("2d");
    if (!ctx) return;
    const run = async () => { ctx.clearRect(0, 0, w, h); await draw(ctx, w, h); if (live) tex.needsUpdate = true; };
    void run().catch(() => { if (live) tex.needsUpdate = true; });
    return () => { live = false; };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}
