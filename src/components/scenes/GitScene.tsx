// Git Tracker as a WebGL hall of repository gates on a forward path. Portal colour = local state.
// Presentation only: the page passes gate data and receives focus/open callbacks.
import { useEffect, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { MeshReflectorMaterial, Sparkles } from "@react-three/drei";
import * as THREE from "three";
import { Stage3D } from "../../scene/Stage3D";
import { FONT, MONO, fit, roundRect, useCanvasTexture } from "../../scene/canvasTexture";
import { Arch } from "../../scene/Arch";
import type { ScenePalette } from "../../scene/palette";
import { clamp, damp } from "../../motion";

export interface SceneGate { id: string; name: string; branch: string; local: string; state: "ok" | "warn" | "bad" | ""; sync: string; last: string }
export interface GateController { goTo: (i: number) => void; step: (d: number) => void; open: (i: number) => void }

const STEP = 11, VIEW = 14.5;
const gateX = (i: number, rel: number) => (i % 2 === 0 ? -1 : 1) * 1.7 * Math.min(1, Math.abs(rel) / STEP); // path straightens near focus
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const STATE_COLOR = (pal: ScenePalette, s: SceneGate["state"]) => s === "bad" ? "#ff4d4d" : s === "warn" ? pal.key : s === "ok" ? pal.rim : "#8a93a6";

function Label({ g, pal }: { g: SceneGate; pal: ScenePalette }) {
  const tex = useCanvasTexture(1024, 400, (ctx, w, h) => {
    roundRect(ctx, 8, 8, w - 16, h - 16, 36); ctx.fillStyle = "rgba(8,11,17,.78)"; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = "rgba(255,255,255,.10)"; ctx.stroke();
    ctx.textAlign = "center";
    ctx.fillStyle = "#f4f6fa"; ctx.font = `700 64px ${FONT}`; ctx.fillText(fit(ctx, g.name, w - 120), w / 2, 100);
    ctx.fillStyle = pal.accent; ctx.font = `600 34px ${MONO}`; ctx.fillText(fit(ctx, g.branch, w - 160), w / 2, 156);
    const chips = [g.local, g.sync].filter(Boolean);
    ctx.font = `600 30px ${FONT}`;
    const widths = chips.map(c => ctx.measureText(c).width + 44), total = widths.reduce((a, b) => a + b, 0) + (chips.length - 1) * 14;
    let x = (w - total) / 2;
    chips.forEach((c, i) => {
      roundRect(ctx, x, 190, widths[i], 50, 25); ctx.fillStyle = i === 0 ? "rgba(255,255,255,.08)" : "rgba(255,255,255,.05)"; ctx.fill();
      if (i === 0) { ctx.fillStyle = STATE_COLOR(pal, g.state); ctx.beginPath(); ctx.arc(x + 22, 215, 7, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = "#e8ecf3"; ctx.textAlign = "left"; ctx.fillText(c, x + (i === 0 ? 36 : 22), 226); x += widths[i] + 14;
    });
    ctx.textAlign = "center"; ctx.fillStyle = "rgba(200,208,222,.7)"; ctx.font = `400 28px ${FONT}`; ctx.fillText(fit(ctx, g.last || "No commits yet", w - 120), w / 2, 300);
    ctx.textAlign = "left";
  }, [g, pal]);
  return <mesh position={[0, 7.05, 0]}><planeGeometry args={[3.9, 1.52]} /><meshBasicMaterial map={tex} transparent toneMapped={false} color="#e6e6e6" depthWrite={false} /></mesh>;
}

function Gate({ g, i, pal, hovered, focused, onHover, onClick }: {
  g: SceneGate; i: number; pal: ScenePalette; hovered: boolean; focused: boolean; onHover: (h: boolean) => void; onClick: () => void;
}) {
  const group = useRef<THREE.Group>(null);
  const label = useRef<THREE.Group>(null);
  useFrame(({ camera, clock }, dt) => {
    const gr = group.current; if (!gr) return;
    const rel = camera.position.z - VIEW - -i * STEP;
    gr.position.x = damp(gr.position.x, gateX(i, rel), 4, dt);
    if (label.current) label.current.position.y = Math.sin(clock.elapsedTime * 0.8 + i) * 0.08 + (hovered ? 0.15 : 0);
    gr.visible = (camera.position.z - -i * STEP - 1.2) / 3 > 0.01; // gates the camera passes through disappear
  });
  return (
    <group ref={group} position={[0, 0, -i * STEP]}
      onPointerOver={e => { e.stopPropagation(); onHover(true); document.body.style.cursor = "pointer"; }}
      onPointerOut={() => { onHover(false); document.body.style.cursor = ""; }}
      onClick={e => { e.stopPropagation(); onClick(); }}>
      <Arch color={STATE_COLOR(pal, g.state)} level={(focused ? 1 : 0) + (hovered ? 0.6 : 0)} pal={pal} seed={i} />
      <group ref={label}><Label g={g} pal={pal} /></group>
    </group>
  );
}

function Rig({ gates, control, onFocus, onOpen, onLeave, pal, container }: {
  gates: SceneGate[]; control: React.RefObject<GateController | null>; onFocus: (i: number) => void; onOpen: (id: string) => void; onLeave: () => void;
  pal: ScenePalette; container: React.RefObject<HTMLDivElement | null>;
}) {
  const { camera } = useThree();
  const [hover, setHover] = useState(-1);
  const target = useRef(0), cam = useRef(0), focus = useRef(-1), mouse = useRef({ x: 0, y: 0, tx: 0, ty: 0 });
  const fly = useRef<{ i: number; t: number; from: THREE.Vector3 } | null>(null);
  const key = useRef<THREE.PointLight>(null);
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
    const wheel = (e: WheelEvent) => { e.preventDefault(); if (!fly.current) target.current = clamp(target.current + e.deltaY * 0.016, 0, max); };
    const move = (e: PointerEvent) => { const r = el.getBoundingClientRect(); mouse.current.tx = ((e.clientX - r.left) / r.width) * 2 - 1; mouse.current.ty = ((e.clientY - r.top) / r.height) * 2 - 1; };
    el.addEventListener("wheel", wheel, { passive: false }); el.addEventListener("pointermove", move);
    return () => { el.removeEventListener("wheel", wheel); el.removeEventListener("pointermove", move); document.body.style.cursor = ""; };
  }, [container, max]);
  useFrame((_, dt) => {
    const m = mouse.current;
    m.x = damp(m.x, m.tx, 3, dt); m.y = damp(m.y, m.ty, 3, dt);
    if (fly.current) {
      // Through the portal: push forward past the gate, then open the repository.
      const f = fly.current; f.t = Math.min(1, f.t + dt / 0.75);
      const k = ease(f.t), z = -f.i * STEP;
      camera.position.set(THREE.MathUtils.lerp(f.from.x, 0, k), THREE.MathUtils.lerp(f.from.y, 2.6, k), THREE.MathUtils.lerp(f.from.z, z - 1.5, k));
      camera.lookAt(0, 2.7, z - 12);
      if (f.t >= 1) { fly.current = null; onOpen(gates[f.i].id); }
      return;
    }
    cam.current = damp(cam.current, target.current, 3.6, dt);
    camera.position.set(m.x * 1.2, 3.1 - m.y * 0.5, VIEW - cam.current);
    camera.lookAt(m.x * 0.4, 4.1, -cam.current - 4);
    const nearest = clamp(Math.round(cam.current / STEP), 0, gates.length - 1);
    if (nearest !== focus.current) { focus.current = nearest; onFocus(nearest); }
    key.current?.position.set(4, 6, VIEW - cam.current - 4);
  });
  const len = Math.max(1, gates.length) * STEP + 30;
  return (
    <>
      <directionalLight color={pal.rim} intensity={pal.light ? 0.8 : 1.4} position={[-6, 8, 6]} />
      <pointLight ref={key} color={pal.key} intensity={pal.light ? 6 : 14} distance={18} decay={1.5} position={[4, 6, VIEW - 4]} />
      {gates.map((g, i) => <Gate key={g.id} g={g} i={i} pal={pal} hovered={hover === i} focused={focus.current === i}
        onHover={h => setHover(h ? i : -1)} onClick={() => control.current?.open(i)} />)}
      <Sparkles count={260} scale={[20, 10, len]} position={[0, 4, -len / 2 + 10]} size={2.4} speed={0.2} opacity={pal.light ? 0.3 : 0.6} color={pal.rim} />
      <Sparkles count={120} scale={[14, 6, len]} position={[0, 2, -len / 2 + 10]} size={3} speed={0.3} opacity={pal.light ? 0.3 : 0.55} color={pal.key} />
      <mesh rotation-x={-Math.PI / 2} position={[0, 0, -len / 2 + 14]}>
        <planeGeometry args={[70, len + 40]} />
        <MeshReflectorMaterial blur={[260, 80]} resolution={768} mixBlur={0.85} mixStrength={pal.light ? 1.2 : 4} roughness={0.75} depthScale={1.1}
          minDepthThreshold={0.3} maxDepthThreshold={1.6} color={pal.floor} metalness={0.7} mirror={0.85} />
      </mesh>
    </>
  );
}

export default function GitScene({ gates, control, onFocus, onOpen, onLeave }: {
  gates: SceneGate[]; control: React.RefObject<GateController | null>; onFocus: (i: number) => void; onOpen: (id: string) => void; onLeave: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  return (
    <div ref={container} className="scene-fill">
      <Stage3D camera={{ position: [0, 3.1, VIEW], fov: 46 }} fog={[15, 60]} bloom={1.15}>
        {pal => <Rig gates={gates} control={control} onFocus={onFocus} onOpen={onOpen} onLeave={onLeave} pal={pal} container={container} />}
      </Stage3D>
    </div>
  );
}
