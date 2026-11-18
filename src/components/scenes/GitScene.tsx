// Git Tracker as a WebGL row of repository gates spread left to right on a shallow curve. Portal colour = local state.
// Presentation only: the page passes gate data and receives focus/open callbacks.
import { useEffect, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { MeshReflectorMaterial, Sparkles } from "@react-three/drei";
import * as THREE from "three";
import { Stage3D } from "../../scene/Stage3D";
import { FONT, MONO, fit, useCanvasTexture } from "../../scene/canvasTexture";
import { Arch } from "../../scene/Arch";
import type { ScenePalette } from "../../scene/palette";
import { clamp, damp } from "../../motion";
import { framing, type SceneInsets } from "../../scene/framing";
export type { SceneInsets };

/** `color` is the portal light for the repository's state, chosen by the page (it also colours the repository list). */
export interface SceneGate { id: string; name: string; branch: string; local: string; color: string; sync: string; last: string }
export interface GateController { goTo: (i: number) => void; step: (d: number) => void; open: (i: number) => void }

const STEP = 7.5, VIEW = 14.5; // gate spacing along x; camera distance in front of the row
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** The repository's name, readable from the path: large floating text above the arch, like the gateway's labels. */
function Label({ g, pal, mat }: { g: SceneGate; pal: ScenePalette; mat: React.Ref<THREE.MeshBasicMaterial> }) {
  const tex = useCanvasTexture(1400, 420, (ctx, w) => {
    ctx.textAlign = "center"; ctx.shadowColor = pal.light ? "rgba(255,255,255,.7)" : "rgba(0,0,0,.7)"; ctx.shadowBlur = 18;
    ctx.fillStyle = pal.light ? "#14171d" : "#f6f3ee"; ctx.font = `700 118px ${FONT}`; ctx.fillText(fit(ctx, g.name, w - 80), w / 2, 132);
    ctx.fillStyle = g.color; ctx.font = `600 46px ${MONO}`; ctx.fillText(fit(ctx, g.branch, w - 220), w / 2, 212);
    ctx.fillStyle = pal.light ? "rgba(30,34,44,.85)" : "rgba(236,240,246,.88)"; ctx.font = `600 40px ${FONT}`;
    ctx.fillText(fit(ctx, [g.local, g.sync].filter(Boolean).join("  ·  "), w - 160), w / 2, 280);
    ctx.fillStyle = pal.light ? "rgba(40,44,54,.65)" : "rgba(200,208,222,.68)"; ctx.font = `400 34px ${FONT}`;
    ctx.fillText(fit(ctx, g.last || "No commits yet", w - 160), w / 2, 345);
  }, [g, pal]);
  return <mesh position={[0, 7.2, 0]}><planeGeometry args={[5.6, 1.68]} /><meshBasicMaterial ref={mat} map={tex} transparent opacity={0} toneMapped={false} depthWrite={false} /></mesh>;
}

function Gate({ g, i, pal, hovered, focused, onHover, onClick }: {
  g: SceneGate; i: number; pal: ScenePalette; hovered: boolean; focused: boolean; onHover: (h: boolean) => void; onClick: () => void;
}) {
  const group = useRef<THREE.Group>(null);
  const label = useRef<THREE.Group>(null), labelMat = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(({ camera, clock }, dt) => {
    const gr = group.current; if (!gr) return;
    const rel = i * STEP - camera.position.x;
    // the centred gate is fully named, its neighbours at about half strength, the rest of the row unlabelled
    if (labelMat.current) labelMat.current.opacity = 1 - THREE.MathUtils.smoothstep(Math.abs(rel) / STEP, 0.35, 1.6);
    // side gates curve back and turn toward the viewer so their faces and names stay readable
    gr.position.z = damp(gr.position.z, -Math.min(6, 0.035 * rel * rel), 4, dt);
    gr.rotation.y = damp(gr.rotation.y, Math.atan2(-rel, VIEW) * 0.7, 4, dt);
    if (label.current) label.current.position.y = Math.sin(clock.elapsedTime * 0.8 + i) * 0.08 + (hovered ? 0.15 : 0);
  });
  return (
    <group ref={group} position-x={i * STEP} // x only: z and yaw are animated per frame and must survive re-renders
      onPointerOver={e => { e.stopPropagation(); onHover(true); document.body.style.cursor = "pointer"; }}
      onPointerOut={() => { onHover(false); document.body.style.cursor = ""; }}
      onClick={e => { e.stopPropagation(); onClick(); }}>
      <Arch color={g.color} level={(focused ? 1 : 0) + (hovered ? 0.6 : 0)} pal={pal} seed={i} />
      <group ref={label}><Label g={g} pal={pal} mat={labelMat} /></group>
    </group>
  );
}

function Rig({ gates, control, onFocus, onOpen, onLeave, pal, container, insets }: {
  gates: SceneGate[]; control: React.RefObject<GateController | null>; onFocus: (i: number) => void; onOpen: (id: string) => void; onLeave: () => void;
  pal: ScenePalette; container: React.RefObject<HTMLDivElement | null>; insets?: React.RefObject<SceneInsets | null>;
}) {
  const { camera } = useThree();
  const [hover, setHover] = useState(-1);
  const target = useRef(0), cam = useRef(0), focus = useRef(-1), mouse = useRef({ x: 0, y: 0, tx: 0, ty: 0 });
  const fly = useRef<{ i: number; t: number; from: THREE.Vector3 } | null>(null);
  const key = useRef<THREE.PointLight>(null), framed = useRef("");
  const max = Math.max(0, (gates.length - 1) * STEP);
  useEffect(() => {
    control.current = {
      goTo: i => { target.current = clamp(i, 0, gates.length - 1) * STEP; },
      step: d => { target.current = clamp(Math.round(target.current / STEP + d), 0, gates.length - 1) * STEP; },
      open: i => { if (!fly.current && gates[i]) { target.current = i * STEP; fly.current = { i, t: 0, from: camera.position.clone() }; onLeave(); } },
    };
  }, [gates, camera, control, onLeave]);
  useEffect(() => {
    const el = container.current; if (!el) return;
    const wheel = (e: WheelEvent) => { e.preventDefault(); if (!fly.current) target.current = clamp(target.current + (e.deltaY + e.deltaX) * 0.012, 0, max); };
    const move = (e: PointerEvent) => { const r = el.getBoundingClientRect(); mouse.current.tx = ((e.clientX - r.left) / r.width) * 2 - 1; mouse.current.ty = ((e.clientY - r.top) / r.height) * 2 - 1; };
    el.addEventListener("wheel", wheel, { passive: false }); el.addEventListener("pointermove", move);
    return () => { el.removeEventListener("wheel", wheel); el.removeEventListener("pointermove", move); document.body.style.cursor = ""; };
  }, [container, max]);
  useFrame(({ size }, dt) => {
    const ins = insets?.current ?? { left: 0, top: 0, bottom: 0 }, sig = `${size.width}x${size.height}:${ins.left},${ins.top},${ins.bottom}`;
    if (sig !== framed.current && camera instanceof THREE.PerspectiveCamera) {
      framed.current = sig; const f = framing(size.width, size.height, ins);
      camera.aspect = f.aspect; camera.zoom = f.zoom; camera.setViewOffset(f.fullW, f.fullH, f.x, f.y, size.width, size.height); camera.updateProjectionMatrix();
    }
    const m = mouse.current;
    m.x = damp(m.x, m.tx, 3, dt); m.y = damp(m.y, m.ty, 3, dt);
    if (fly.current) {
      // Through the portal: push forward past the gate, then open the repository.
      const f = fly.current; f.t = Math.min(1, f.t + dt / 0.75);
      const k = ease(f.t), x = f.i * STEP;
      camera.position.set(THREE.MathUtils.lerp(f.from.x, x, k), THREE.MathUtils.lerp(f.from.y, 2.6, k), THREE.MathUtils.lerp(f.from.z, -1.5, k));
      camera.lookAt(x, 2.7, -12);
      if (f.t >= 1) { fly.current = null; onOpen(gates[f.i].id); }
      return;
    }
    cam.current = damp(cam.current, target.current, 3.6, dt);
    camera.position.set(cam.current + m.x * 1.2, 3.1 - m.y * 0.5, VIEW);
    camera.lookAt(cam.current + m.x * 0.4, 4.1, -4);
    const nearest = clamp(Math.round(cam.current / STEP), 0, gates.length - 1);
    if (nearest !== focus.current) { focus.current = nearest; onFocus(nearest); }
    key.current?.position.set(cam.current + 4, 6, VIEW - 4);
  });
  const row = Math.max(0, gates.length - 1) * STEP; // width of the row, gate 0 at x = 0
  return (
    <>
      <directionalLight color={pal.rim} intensity={pal.light ? 0.8 : 1.4} position={[-6, 8, 6]} />
      <pointLight ref={key} color={pal.key} intensity={pal.light ? 6 : 14} distance={18} decay={1.5} position={[4, 6, VIEW - 4]} />
      {gates.map((g, i) => <Gate key={g.id} g={g} i={i} pal={pal} hovered={hover === i} focused={focus.current === i}
        onHover={h => setHover(h ? i : -1)} onClick={() => control.current?.open(i)} />)}
      <Sparkles count={160} scale={[row + 30, 10, 24]} position={[row / 2, 4, -6]} size={1.6} speed={0.15} opacity={pal.light ? 0.2 : 0.4} color="#e9eef6" />
      <mesh rotation-x={-Math.PI / 2} position={[row / 2, 0, -10]}>
        <planeGeometry args={[row + 90, 70]} />
        <MeshReflectorMaterial blur={[260, 80]} resolution={768} mixBlur={0.85} mixStrength={pal.light ? 1.2 : 4} roughness={0.75} depthScale={1.1}
          minDepthThreshold={0.3} maxDepthThreshold={1.6} color={pal.floor} metalness={0.7} mirror={0.85} />
      </mesh>
    </>
  );
}

export default function GitScene({ gates, control, onFocus, onOpen, onLeave, insets }: {
  gates: SceneGate[]; control: React.RefObject<GateController | null>; onFocus: (i: number) => void; onOpen: (id: string) => void; onLeave: () => void;
  insets?: React.RefObject<SceneInsets | null>;
}) {
  const container = useRef<HTMLDivElement>(null);
  return (
    <div ref={container} className="scene-fill">
      <Stage3D camera={{ position: [0, 3.1, VIEW], fov: 46 }} fog={[15, 60]} bloom={1.15}>
        {pal => <Rig gates={gates} control={control} onFocus={onFocus} onOpen={onOpen} onLeave={onLeave} pal={pal} container={container} insets={insets} />}
      </Stage3D>
    </div>
  );
}
