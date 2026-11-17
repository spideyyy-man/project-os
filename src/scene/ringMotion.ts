// Gateway ring motion, in gate units (pos 2.5 = halfway between gates 2 and 3; it does not wrap, callers take it mod n).
// The wheel spins the ring freely with friction. Once the wheel is quiet it settles on the gate its momentum was heading
// for, with a critically damped spring: no overshoot, and from rest it starts and stops smoothly (keys, chips, clicks).
export interface Ring { pos: number; vel: number; target: number; lastWheel: number }

const PER_PX = 0.035;   // a 100 px mouse notch ≈ one gate
const MAX_VEL = 2.4;    // gates per second: a long flick turns about four gates, never the whole ring
const FRICTION = 4;     // per second; free travel = vel / FRICTION
const QUIET_MS = 140;   // wheel silence that ends a free spin
const OMEGA = 7;        // spring speed: settles in about 0.7 s

export const newRing = (at: number): Ring => ({ pos: at, vel: 0, target: at, lastWheel: -Infinity });

export function ringWheel(r: Ring, delta: number, now: number) {
  r.vel = Math.max(-MAX_VEL, Math.min(MAX_VEL, r.vel + delta * PER_PX));
  r.lastWheel = now;
}

/** Moves the target `dir` gates on from where the ring is already heading, so repeated key presses add up. */
export function ringStep(r: Ring, dir: number) { r.target = Math.round(r.target) + dir; r.lastWheel = -Infinity; }

/** Heads for gate `i` of `n` by the shortest way round. */
export function ringGoTo(r: Ring, i: number, n: number) {
  const base = Math.round(r.target);
  const d = ((((i - base) % n) + n) % n);
  r.target = base + (d > n / 2 ? d - n : d);
  r.lastWheel = -Infinity;
}

export function ringTick(r: Ring, dt: number, now: number) {
  dt = Math.min(dt, 1 / 30); // a stalled frame must not fling the ring
  if (now - r.lastWheel < QUIET_MS) {
    r.pos += r.vel * dt;
    r.vel *= Math.exp(-FRICTION * dt);
    r.target = Math.round(r.pos + r.vel / FRICTION); // where it will come to rest
    return;
  }
  r.vel += (OMEGA * OMEGA * (r.target - r.pos) - 2 * OMEGA * r.vel) * dt;
  r.pos += r.vel * dt;
}

/** The gate the ring is showing, 0..n-1. */
export const ringIndex = (r: Ring, n: number) => ((Math.round(r.pos) % n) + n) % n;
