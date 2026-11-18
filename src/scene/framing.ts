import { clamp } from "../motion";

/** Pixels of the scene covered by the page's panels (list on the left, header on top, focus bar at the bottom). */
export interface SceneInsets { left: number; top: number; bottom: number }

/** Off-centre framing: the gates centre in the free area instead of behind the panels, without distorting perspective. */
export function framing(w: number, h: number, i: SceneInsets) {
  const dx = clamp(i.left, 0, w * 0.45), dy = clamp(i.top - i.bottom, -h * 0.4, h * 0.4);
  const fullW = w + dx, fullH = h + Math.abs(dy);
  // a gate with its name needs about 70% of the height; when the free band is shorter, pull back so it still fits
  const zoom = clamp((h - i.top - i.bottom) / (0.7 * h), 0.5, 1);
  return { fullW, fullH, x: 0, y: dy < 0 ? -dy : 0, aspect: fullW / fullH, zoom };
}
