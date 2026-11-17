// The one WebGL stage every immersive page renders into: camera, fog, local studio lighting, post effects.
// Rendering stops while the window is hidden; unmounting the page disposes the renderer.
import { useEffect, useState, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import { Canvas, useThree } from "@react-three/fiber";
import { Environment, Lightformer } from "@react-three/drei";
import { Bloom, EffectComposer, Noise, ToneMapping, Vignette } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import { useScenePalette, type ScenePalette } from "./palette";
import { BUSY_MS, cameraMoved, frameDue } from "./idleCap";

/** Drives the "demand" frameloop: full rate while the user interacts or the camera moves (inertia, fly-ins), 30 fps otherwise. */
function IdleCap() {
  const { invalidate, camera } = useThree();
  useEffect(() => {
    const seen = camera.matrixWorld.clone();
    let busyUntil = 0, lastFrame = -Infinity, raf = 0;
    const poke = () => { busyUntil = performance.now() + BUSY_MS; };
    const events = ["pointermove", "pointerdown", "wheel", "keydown"] as const;
    events.forEach(e => window.addEventListener(e, poke, { passive: true }));
    const tick = (now: number) => {
      if (cameraMoved(camera.matrixWorld.elements, seen.elements)) { seen.copy(camera.matrixWorld); busyUntil = now + BUSY_MS; }
      if (frameDue(now, lastFrame, busyUntil)) { lastFrame = now; invalidate(); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); events.forEach(e => window.removeEventListener(e, poke)); };
  }, [camera, invalidate]);
  return null;
}

function usePageVisible() {
  const [v, setV] = useState(!document.hidden);
  const [shown, setShown] = useState(true);
  useEffect(() => { const f = () => setV(!document.hidden); document.addEventListener("visibilitychange", f); return () => document.removeEventListener("visibilitychange", f); }, []);
  // WebView2 reports the page as visible even when the window is minimized or hidden to the tray; the backend says so instead.
  useEffect(() => { const un = listen<boolean>("window-shown", ({ payload }) => setShown(payload)); return () => { void un.then(f => f()); }; }, []);
  return v && shown;
}

export function Stage3D({ children, camera, fog = [8, 60], bloom = 1, className = "" }: {
  children: (p: ScenePalette) => ReactNode;
  camera: { position: [number, number, number]; fov: number };
  /** Fog near/far in world units. */
  fog?: [number, number];
  /** Bloom multiplier on top of the theme's glow. */
  bloom?: number;
  className?: string;
}) {
  const pal = useScenePalette();
  const visible = usePageVisible();
  return (
    <div className={`scene3d ${className}`} aria-hidden="true">
      <Canvas dpr={[1, 1.75]} camera={{ ...camera, near: 0.1, far: 220 }} frameloop={visible ? "demand" : "never"}
        gl={{ antialias: false, powerPreference: "high-performance", stencil: false }}>
        {visible && <IdleCap />}
        <color attach="background" args={[pal.bg]} />
        <fog attach="fog" args={[pal.fog, fog[0], fog[1]]} />
        <ambientLight intensity={pal.light ? 0.9 : 0.25} />
        {/* Local studio lighting (no HDR download): warm key, cool rim, soft top. Rendered once. */}
        <Environment resolution={128} frames={1}>
          <Lightformer form="rect" intensity={pal.light ? 1.2 : 2.2} color={pal.key} position={[-8, 3, -2]} rotation-y={Math.PI / 2} scale={[10, 3, 1]} />
          <Lightformer form="rect" intensity={pal.light ? 1 : 1.6} color={pal.rim} position={[8, 2, 2]} rotation-y={-Math.PI / 2} scale={[10, 4, 1]} />
          <Lightformer form="rect" intensity={pal.light ? 2 : 0.7} color="#ffffff" position={[0, 9, 0]} rotation-x={Math.PI / 2} scale={[14, 14, 1]} />
        </Environment>
        {children(pal)}
        <EffectComposer multisampling={4} enableNormalPass={false}>
          <Bloom mipmapBlur intensity={pal.glow * bloom} luminanceThreshold={pal.light ? 0.9 : 0.5} luminanceSmoothing={0.25} />
          {/* The composer switches the renderer's tone mapping off; without this pass scenes render flat and washed out. */}
          <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
          <Vignette offset={0.22} darkness={pal.light ? 0.28 : 0.72} />
          <Noise opacity={pal.light ? 0.015 : 0.035} premultiply />
        </EffectComposer>
      </Canvas>
    </div>
  );
}
