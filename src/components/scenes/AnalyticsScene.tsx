// Analytics as a bounded WebGL space around you: a platform under a starfield, four holographic destinations
// (left, right, above, below) and an arc of your real per-day activity ahead. Presentation only.
import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Sparkles, Stars } from "@react-three/drei";
import * as THREE from "three";
import { Stage3D } from "../../scene/Stage3D";
import { FONT, fit, roundRect, useCanvasTexture } from "../../scene/canvasTexture";
import type { ScenePalette } from "../../scene/palette";
import { clamp, damp } from "../../motion";

export type SpaceNode = "projects" | "repos" | "sessions" | "insights";
export interface SceneNode { id: SpaceNode; label: string; value: string; caption: string }

const EYE = new THREE.Vector3(0, 1.6, 0);
const POS: Record<SpaceNode, THREE.Vector3> = {
  projects: new THREE.Vector3(-6.2, 1.9, -8.8), repos: new THREE.Vector3(6.2, 1.9, -8.8),
  insights: new THREE.Vector3(0, 6.2, -10.5), sessions: new THREE.Vector3(0, -2.1, -10.4),
};
/** Yaw/pitch that faces a point from the eye (yaw 0 looks down -Z). */
const angles = (p: THREE.Vector3) => { const d = p.clone().sub(EYE); return { yaw: Math.atan2(d.x, -d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)) }; };
const YAW = 1.05, PITCH = 0.62;

function Panel({ n, pal, focused, onPick }: { n: SceneNode; pal: ScenePalette; focused: boolean; onPick: () => void }) {
  const tex = useCanvasTexture(1024, 620, (ctx, w, h) => {
    roundRect(ctx, 10, 10, w - 20, h - 20, 40);
    const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, "rgba(16,22,34,.97)"); g.addColorStop(1, "rgba(7,10,16,.98)");
    ctx.fillStyle = g; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = "rgba(255,255,255,.12)"; ctx.stroke();
    ctx.fillStyle = "rgba(180,190,206,.8)"; ctx.font = `700 30px ${FONT}`; ctx.fillText(n.label.toUpperCase(), 64, 100);
    ctx.fillStyle = "#f6f8fb"; ctx.font = `800 190px ${FONT}`; ctx.fillText(fit(ctx, n.value, w - 128), 58, 320);
    ctx.fillStyle = "rgba(214,221,232,.82)"; ctx.font = `500 36px ${FONT}`; ctx.fillText(fit(ctx, n.caption, w - 128), 64, 400);
    ctx.fillStyle = pal.accent; ctx.font = `600 30px ${FONT}`; ctx.fillText("Enter ↵  to open", 64, h - 70);
  }, [n, pal]);
  const group = useRef<THREE.Group>(null), edge = useRef<THREE.MeshBasicMaterial>(null);
  const pos = POS[n.id];
  useEffect(() => { group.current?.lookAt(EYE); }, []);
  useFrame(({ clock }, dt) => {
    const g = group.current; if (!g) return;
    g.position.y = pos.y + Math.sin(clock.elapsedTime * 0.7 + pos.x) * 0.12;
    const s = damp(g.scale.x, focused ? 1.08 : 1, 6, dt); g.scale.setScalar(s);
    if (edge.current) edge.current.color.set(focused ? pal.key : pal.rim).multiplyScalar(focused ? 2.6 : 0.22);
  });
  return (
    <group ref={group} position={pos} onClick={e => { e.stopPropagation(); onPick(); }}
      onPointerOver={e => { e.stopPropagation(); document.body.style.cursor = "pointer"; }} onPointerOut={() => { document.body.style.cursor = ""; }}>
      <mesh position={[0, 0, -0.03]}><planeGeometry args={[4.37, 2.69]} /><meshBasicMaterial ref={edge} toneMapped={false} color={pal.rim} /></mesh>
      <mesh><planeGeometry args={[4.3, 2.62]} /><meshBasicMaterial map={tex} transparent toneMapped={false} color="#e8e8e8" /></mesh>
    </group>
  );
}

/** An arc of per-day bars ahead of you: total recorded events per day (commits + sessions + prompt runs). */
function ActivityArc({ totals, pal, caption }: { totals: number[]; pal: ScenePalette; caption: string }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const max = Math.max(1, ...totals), n = Math.max(1, totals.length);
  useEffect(() => {
    const m = mesh.current; if (!m) return;
    const o = new THREE.Object3D(), c = new THREE.Color();
    totals.forEach((v, i) => {
      const a = -0.34 + (0.68 * (i + 0.5)) / n, r = 15, h = 0.12 + (v / max) * 3.6;
      o.position.set(Math.sin(a) * r, 0.2 + h / 2, -Math.cos(a) * r); o.rotation.set(0, -a, 0); o.scale.set(1, h, 1); o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      m.setColorAt(i, c.set(v ? pal.key : pal.rim).multiplyScalar(v ? 1 + (v / max) * 2.2 : 0.35));
    });
    m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [totals, max, n, pal]);
  const label = useCanvasTexture(1024, 96, (ctx, w) => { ctx.fillStyle = "rgba(200,208,222,.7)"; ctx.font = `600 40px ${FONT}`; ctx.textAlign = "center"; ctx.fillText(caption, w / 2, 62); }, [caption]);
  return (
    <>
      <instancedMesh key={n} ref={mesh} args={[undefined, undefined, n]}>
        <boxGeometry args={[(0.68 * 15) / n * 0.62, 1, 0.12]} />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
      <mesh position={[0, -0.35, -14.6]}><planeGeometry args={[9, 0.85]} /><meshBasicMaterial map={label} transparent toneMapped={false} /></mesh>
    </>
  );
}

function Platform({ pal }: { pal: ScenePalette }) {
  const glow = useCanvasTexture(256, 256, (ctx, w, h) => {
    const r = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); r.addColorStop(0, "rgba(255,255,255,.75)"); r.addColorStop(0.55, "rgba(255,255,255,.18)"); r.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = r; ctx.fillRect(0, 0, w, h);
  }, []);
  const ring = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => { if (ring.current) ring.current.rotation.z = clock.elapsedTime * 0.08; });
  return (
    <group position={[0, 0, 0]}>
      <mesh rotation-x={-Math.PI / 2}><circleGeometry args={[2.8, 64]} /><meshStandardMaterial color={pal.light ? "#d9dee8" : "#0b1018"} metalness={0.9} roughness={0.25} envMapIntensity={1.4} /></mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.01, 0]}><ringGeometry args={[2.72, 2.8, 96]} /><meshBasicMaterial toneMapped={false} color={new THREE.Color(pal.key).multiplyScalar(2.5)} /></mesh>
      <mesh ref={ring} rotation-x={-Math.PI / 2} position={[0, 0.012, 0]}><ringGeometry args={[1.9, 1.94, 96, 1, 0, Math.PI * 1.4]} /><meshBasicMaterial toneMapped={false} color={new THREE.Color(pal.rim).multiplyScalar(2)} /></mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.02, 0]}><planeGeometry args={[9, 9]} /><meshBasicMaterial map={glow} color={pal.key} transparent opacity={pal.light ? 0.2 : 0.35} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} /></mesh>
    </group>
  );
}

function Rig({ nodes, focus, entering, totals, caption, onPick, pal, container }: {
  nodes: SceneNode[]; focus: SpaceNode | null; entering: boolean; totals: number[]; caption: string; onPick: (n: SpaceNode) => void;
  pal: ScenePalette; container: React.RefObject<HTMLDivElement | null>;
}) {
  const { camera } = useThree();
  const look = useRef({ yaw: 0, pitch: 0.05 }), drag = useRef({ yaw: 0, pitch: 0, on: false, x: 0, y: 0 }), dolly = useRef(0);
  useEffect(() => { drag.current.yaw = 0; drag.current.pitch = 0; }, [focus]); // choosing a destination recentres the look
  useEffect(() => {
    const el = container.current; if (!el) return;
    const down = (e: PointerEvent) => { drag.current.on = true; drag.current.x = e.clientX; drag.current.y = e.clientY; };
    const move = (e: PointerEvent) => {
      const d = drag.current; if (!d.on) return;
      d.yaw += (e.clientX - d.x) * 0.0035; d.pitch -= (e.clientY - d.y) * 0.003; d.x = e.clientX; d.y = e.clientY;
    };
    const up = () => { drag.current.on = false; };
    el.addEventListener("pointerdown", down); window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
    return () => { el.removeEventListener("pointerdown", down); window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); document.body.style.cursor = ""; };
  }, [container]);
  useFrame((_, dt) => {
    const a = focus ? angles(POS[focus]) : { yaw: 0, pitch: 0.12 };
    const base = entering ? a : { yaw: a.yaw * 0.6, pitch: a.pitch * 0.6 + 0.05 };
    const ty = clamp(base.yaw + drag.current.yaw, -YAW, YAW), tp = clamp(base.pitch + drag.current.pitch, -PITCH, PITCH);
    look.current.yaw = damp(look.current.yaw, ty, 4.5, dt); look.current.pitch = damp(look.current.pitch, tp, 4.5, dt);
    dolly.current = damp(dolly.current, entering && focus ? 1 : 0, entering ? 3.2 : 6, dt);
    const { yaw, pitch } = look.current;
    const dir = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
    const pos = focus ? EYE.clone().lerp(POS[focus], dolly.current * 0.7) : EYE.clone();
    camera.position.copy(pos);
    camera.lookAt(pos.clone().add(dir));
  });
  return (
    <>
      <Stars radius={70} depth={40} count={pal.light ? 600 : 2600} factor={3.2} saturation={0} fade speed={0.4} />
      <Sparkles count={160} scale={[26, 14, 26]} position={[0, 2, -4]} size={2.2} speed={0.2} opacity={pal.light ? 0.3 : 0.55} color={pal.rim} />
      <pointLight color={pal.key} intensity={pal.light ? 5 : 12} distance={12} decay={1.6} position={[0, 4, 0]} />
      <Platform pal={pal} />
      <ActivityArc totals={totals} pal={pal} caption={caption} />
      {nodes.map(n => <Panel key={n.id} n={n} pal={pal} focused={focus === n.id} onPick={() => onPick(n.id)} />)}
    </>
  );
}

export default function AnalyticsScene(props: {
  nodes: SceneNode[]; focus: SpaceNode | null; entering: boolean; totals: number[]; caption: string; onPick: (n: SpaceNode) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  return (
    <div ref={container} className="scene-fill scene-grab">
      <Stage3D camera={{ position: [0, 1.6, 0], fov: 68 }} fog={[18, 90]} bloom={1.1}>
        {pal => <Rig {...props} pal={pal} container={container} />}
      </Stage3D>
    </div>
  );
}
