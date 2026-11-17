/** How long after the last input or camera movement the scene keeps rendering at the full display rate. */
export const BUSY_MS = 600;
/** Frame interval while idle: the ambient motion (bobbing, portal swirl, grain) is slow enough for 30 fps. */
export const IDLE_INTERVAL_MS = 1000 / 30;

/** Whether the camera matrix changed visibly. Exponential damping creeps by tiny amounts long after motion looks finished. */
export const cameraMoved = (a: ArrayLike<number>, b: ArrayLike<number>, eps = 1e-4) => {
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > eps) return true;
  return false;
};

/** Whether to render a frame now. The 2 ms slack keeps a 60 Hz display at every second frame despite rAF jitter. */
export const frameDue = (now: number, lastFrame: number, busyUntil: number, interval = IDLE_INTERVAL_MS) =>
  now < busyUntil || now - lastFrame >= interval - 2;
