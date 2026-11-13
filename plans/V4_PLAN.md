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
- [ ] 6. Verification: e2e on the real app, screenshots of every scene at desktop and small window sizes, a performance check (idle CPU, memory), and the reduced-motion and no-WebGL fallbacks.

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
