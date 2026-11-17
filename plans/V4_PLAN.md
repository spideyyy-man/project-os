# v4: real 3D (started 2026-11-13)

User verdict on v3: "every effect is very mid and cheap … no feeling of entering a 3D website". The causes:
- The 3D scenes sat in small boxed frames inside ordinary admin pages.
- They were CSS transforms (no light, depth or atmosphere).
- The colours were a flat brown-grey.

Decision (my call, the user said "start"):
- Real WebGL with `three` + `@react-three/fiber` + `@react-three/drei` + `@react-three/postprocessing` (bloom, vignette, depth of field).
- Scenes are lazy-loaded and full-bleed: the scene fills the whole content area and the controls float over it as a HUD.
- The v3 flat layouts remain the fallback for Subtle/Reduced motion and for machines without WebGL.
- No network assets (CSP): lighting comes from local Lightformers, text is drawn into canvas textures, and nothing loads from a CDN.
- Data and backend are unchanged: each scene renders the same real records the v3 pages used.

## Phases
- [x] 1. Foundation + colour.
  - `src/scene/`: `Stage3D` (Canvas, DPR cap, render loop paused when hidden or not immersive, WebGL check → fallback), atmosphere (fog, local environment light, GPU particles), post effects.
  - Full-bleed immersive page layout with a HUD header.
  - New palette, Midnight Ember: blue-black base, luminous ember accent, cool rim light used only in 3D lighting.
- [x] 2. Projects.
  - A WebGL corridor of preview-textured cards alternating left and right, with a reflective floor, fog and light shafts.
  - Wheel/keyboard dolly with inertia and pointer parallax.
  - Hover lifts the card and blurs its preview, with a details HUD.
  - Opening a card flies the camera into it, then the workspace opens.
- [x] 3. Git Tracker: modelled arches with an animated portal shader, labels as canvas textures, forward-depth travel and a fly-through into the repository.
- [x] 4. Analytics: you stand on a platform at the centre with drag-to-look (bounded) and four holographic nodes showing live numbers; selecting one flies to it.
- [x] 5. Gateway (Ctrl+G) as a WebGL portal hall. Calendar warp gets a WebGL hyperspace tunnel. Shell glass over scenes.
- [x] 6. Verification: e2e on the real app, screenshots of every scene at desktop and small window sizes, a performance check (idle CPU, memory), and the reduced-motion and no-WebGL fallbacks.

## Status (2026-11-14)
- Phases 1–5 are built.
  - Shared `src/scene/` (Stage3D, palette, canvas textures, Arch).
  - Scenes: `ProjectsScene`, `GitScene`, `AnalyticsScene`, `GatewayScene`, `WarpScene`, each lazy-loaded.
  - The CSS camera (`depthScene.ts`) was deleted.
- Verified:
  - typecheck clean, `npm test` 34 passed, build clean;
  - real-app e2e 24/24 (updated for canvas scenes: HUD buttons replace DOM cards);
  - screenshots of every scene on seeded scratch data, in dark and light themes.
- Still open (phase 6): measured idle CPU/GPU cost, a small-window pass, and a forced no-WebGL run (the code path exists: `hasWebGL()` → flat layouts and the CSS gateway).

## Phase 6 results (2026-11-15)
Measured on the debug build, 8-core PC, seeded data (7 projects), app + WebView2 processes:

| State | CPU (one core = 100%) | Working set |
|---|---|---|
| Projects / Git / Analytics scene, idle | ~100–140% | 650–800 MB |
| A flat page (Settings) | <1% | ~500 MB |
| Minimized or closed to tray, before fix | ~180–200% | — |
| Minimized or closed to tray, after fix | <1% | — |

- **Fixed: scenes rendered while minimized or in the tray.** WebView2 keeps reporting the page as visible, so Stage3D's
  `document.hidden` check never fired. The backend now emits `window-shown` (0×0 resize = minimized, hide, show) and Stage3D stops its render loop on it.
- **Fixed: 16 px horizontal scroll at the minimum window size.** `body{min-width:860px}` is wider than the 844 px client area of an 860 px window.
- **Fixed: a new note could be saved twice** when Close and the autosave timer overlapped (`noteSaver` queues saves; tested).
- No WebGL (`--disable-webgl --disable-3d-apis`): every page, the gateway and the calendar warp use their flat/CSS layouts, with no console errors.
- OS reduced motion (emulated through DevTools; WebView2 ignores `--force-prefers-reduced-motion`): motion resolves to `reduced`, no canvases.
- **Fixed: an idle visible scene cost about one core** (60 fps with bloom). Render-on-demand alone would freeze the ambient
  motion (bobbing cards, portal swirl, grain), so Stage3D now uses the `demand` frameloop with an idle cap (`scene/idleCap.ts`):
  full display rate for 600 ms after any pointer/wheel/key input or visible camera movement (inertia, fly-ins), 30 fps otherwise.
  Camera movement uses a 1e-4 tolerance because exponential damping keeps creeping long after it looks settled.
  Measured on the Analytics scene (debug build, empty data): idle ~32 fps at ~35% of one core vs ~62 fps at ~70% while the pointer moves.
  e2e 24/24 after the change.

## Gateway rework (2026-11-16)
User verdict: the gateway looked artificial (orange vs electric-blue neon, muddy portals), and one scroll turned 10–12 gates.
- **Scroll:** `wheelStep` in `Gateway.tsx` turns one gate per wheel gesture. After a step the rest of the gesture,
  including trackpad momentum, is ignored until the wheel has been quiet for 180 ms (tested in `v2.test.ts`).
- **Tone mapping (all scenes):** `EffectComposer` switches the renderer's tone mapping off, so every v4 scene rendered
  without it (flat, washed out, grey floors). `Stage3D` now adds an ACES Filmic `ToneMapping` pass after bloom.
- **Portal (`Arch.tsx`, also Git Tracker):** the additive atan swirl showed a seam and let the floor's horizon through.
  It is now a nearly opaque doorway with a low warm core and slow domain-warped haze, and its colour eases instead of snapping.
- **Gateway palette:** one warm light for every doorway (bright in front, banked ember elsewhere), no blue neon;
  fewer stars and dust, less bloom; only the front arch is labelled (side labels were huge and cut off).
- **Floor:** `MeshReflectorMaterial` ignores scene fog, so the floor fades out by an alpha mask instead of ending in a hard grey horizon.
- Hint moved below the actions (it overlapped the arch base).
- Verified: typecheck, 41 unit tests, real-app e2e 24/24; screenshots in dark, light and at 860×600.

## Gateway round 2 (2026-11-16)
User verdict on round 1: one colour for every gate, static light, no smooth transitions, a too-fast entry, and
one-gate-per-gesture scrolling felt tedious. Self-rating before this round: 5/10.
- **Colour per gate** (`GATE_COLORS` in `App.tsx`): amber, jade, violet, coral, sky, gold, steel, all at the same softness.
  The portal haze mixes in a neighbouring hue and the light breathes slowly (`Arch.tsx`, `uColor2`). The room's light,
  the active chip and the entry flash take the colour of the gate in front.
- **Ring motion** (`scene/ringMotion.ts`, tested): the wheel spins the ring with momentum (cap 2.4 gates/s, so a long flick
  turns about four gates). When the wheel goes quiet, a critically damped spring settles the ring on the gate it was heading for.
  Keys add up (→→→ = three gates). Brightness, the forward step and the label follow the ring's continuous position,
  so turning is a smooth crossfade instead of a switch.
- **Entry** (1.5 s): a short pull back, then an accelerating glide into the doorway with the view widening.
  It ends at the doorway's surface so its light fills the screen. The HUD and label fade out, and the flash arrives in the
  last 20% in the gate's colour. Enter uses the gate the ring is heading for (→ then Enter mid-turn enters the new gate).
- No idle camera bob: it would keep the camera moving and defeat the 30 fps idle cap.

## No sidebar; Git Tracker readability (2026-11-17)
- **Sidebar removed** ("we have gates"). Navigation: the **Gates** button at the top left (Ctrl+G) and the command
  palette's "Go to" entries (Ctrl+K). The gateway's "Use the sidebar" became **Close** (Esc stays on the current page).
  Settings › Start in: "3D gateway" or "Projects page" (stored values unchanged). The `ui.sidebar` pref and the
  sidebar/collapsed-rail CSS were deleted. The e2e `nav()` helper now goes through the palette; step 1 checks the gate chips.
- **Git Tracker:** the user could not read repository names (a small boxed card above each arch, partly behind the search box;
  an unlabelled dot rail). Now there is a repository list down the left (state dot, name, branch, state; it follows travel,
  and a click travels there), a large floating name, branch and state above the gate in front (names of the gates further back
  fade out, since they ghosted through its portal), and a repo count in the heading. State colours match the gateway
  palette: jade clean, amber changes, coral conflicts, steel unknown (`STATE_COLOR` in `GitGates.tsx`).
