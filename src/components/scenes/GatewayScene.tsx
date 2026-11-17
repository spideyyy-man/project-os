// The gateway as a WebGL rotunda: one portal arch per destination in a full circle around you, each with its own colour.
// The wheel spins the ring with momentum and it settles on a gate; light, labels and the room's colour follow the ring
// continuously. Entering pulls back, then rushes through the arch. Presentation only.
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { MeshReflectorMaterial, Sparkles, Stars } from "@react-three/drei";
import * as THREE from "three";
import { Stage3D } from "../../scene/Stage3D";
import { Arch } from "../../scene/Arch";
import { FONT, fit, useCanvasTexture } from "../../scene/canvasTexture";
import type { ScenePalette } from "../../scene/palette";
import { newRing, ringGoTo, ringIndex, ringStep, ringTick, ringWheel } from "../../scene/ringMotion";
import { damp } from "../../motion";

export interface GatewayDest { id: string; label: string; desc: string; color: string }
/** How the page drives the ring: wheel deltas, arrow-key steps, and jumps to a gate (chips, clicks). */
export interface RingControl { wheel: (delta: number) => void; step: (dir: number) => void; goTo: (i: number) => void; aimed: () => number }

const R = 11, EYE_Y = 2.7, FOV = 62, ENTER_S = 1.5;
const inOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const outCubic = (t: number) => 1 - Math.pow(1 - t, 3);
/** 1 for the arch in front, falling to 0 one gate away, from the ring's continuous position. */
const frontness = (i: number, pos: number, n: number) => { let d = (((i - pos) % n) + n) % n; if (d > n / 2) d -= n; return Math.max(0, 1 - Math.abs(d)); };

function Label({ d, pal, show }: { d: GatewayDest; pal: ScenePalette; show: () => number }) {
  const tex = useCanvasTexture(1024, 300, (ctx, w) => {
    ctx.textAlign = "center";
    ctx.fillStyle = pal.light ? "#1a1d24" : "#f4efe9"; ctx.font = `700 92px ${FONT}`; ctx.fillText(fit(ctx, d.label, w - 60), w / 2, 112);
    ctx.fillStyle = pal.light ? "rgba(40,44,54,.75)" : d.color; ctx.globalAlpha = pal.light ? 1 : 0.85;
    ctx.font = `500 40px ${FONT}`; ctx.fillText(fit(ctx, d.desc, w - 80), w / 2, 190);
  }, [d, pal]);
  const mat = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(() => { if (mat.current) mat.current.opacity = THREE.MathUtils.smoothstep(show(), 0.55, 1); });
  return <mesh position={[0, 6.75, 0]}><planeGeometry args={[4.2, 1.23]} /><meshBasicMaterial ref={mat} map={tex} transparent opacity={0} toneMapped={false} depthWrite={false} /></mesh>;
}

function Rig({ dests, sel, goal, entering, control, onSelect, onPick, onEntered, pal }: {
  dests: GatewayDest[]; sel: number; goal: number; entering: boolean; control: RefObject<RingControl | null>;
  onSelect: (i: number) => void; onPick: (i: number) => void; onEntered: () => void; pal: ScenePalette;
}) {
  const { camera } = useThree();
  const cam = camera as THREE.PerspectiveCamera;
  const n = dests.length, step = (Math.PI * 2) / n;
  const ringGroup = useRef<THREE.Group>(null), arches = useRef<(THREE.Group | null)[]>([]), light = useRef<THREE.PointLight>(null);
  const ring = useRef(newRing(sel)), shown = useRef(sel);
  const arrive = useRef(0), fly = useRef(0), done = useRef(false), look = useRef(new THREE.Vector2());
  const colors = useMemo(() => dests.map(d => new THREE.Color(d.color)), [dests]);
  // floor opacity: solid around the ring of arches (radius 11 of 40), gone well before the rim
  const fade = useCanvasTexture(256, 256, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, "#fff"); g.addColorStop(0.35, "#fff"); g.addColorStop(0.8, "#000");
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  }, []);

  useEffect(() => {
    control.current = {
      wheel: d => ringWheel(ring.current, d, performance.now()),
      step: dir => ringStep(ring.current, dir),
      goTo: i => ringGoTo(ring.current, i, n),
      aimed: () => ((Math.round(ring.current.target) % n) + n) % n, // where the ring is heading, not where it is
    };
    return () => { control.current = null; };
  }, [control, n]);
  // entering always lands on the chosen gate, even mid-spin
  useEffect(() => { if (entering) ringGoTo(ring.current, goal, n); }, [entering, goal, n]);

  useFrame((state, dt) => {
    const r = ring.current;
    ringTick(r, dt, performance.now());
    if (ringGroup.current) ringGroup.current.rotation.y = r.pos * step;
    const idx = ringIndex(r, n);
    if (idx !== shown.current) { shown.current = idx; onSelect(idx); }
    // the arch in front steps forward out of the ring
    arches.current.forEach((g, i) => { if (g) g.position.z = damp(g.position.z, frontness(i, r.pos, n) * 0.6, 6, dt); });
    // the room takes on the colour of the gate in front
    light.current?.color.lerp(colors[idx], 1 - Math.exp(-3 * dt));

    arrive.current = Math.min(1, arrive.current + dt / 1.8);
    const a = inOut(arrive.current);
    if (entering) fly.current = Math.min(1, fly.current + dt / ENTER_S);
    const e = fly.current;
    // entering: a short pull back (anticipation), then an accelerating rush through the arch with the view widening
    const back = e < 0.22 ? outCubic(e / 0.22) : 1 - inOut((e - 0.22) / 0.78);
    const push = e < 0.22 ? 0 : Math.pow((e - 0.22) / 0.78, 2.4);
    const speed = Math.min(1, Math.abs(r.vel) / 2.4); // the camera eases back a little while the ring spins
    look.current.x = damp(look.current.x, state.pointer.x, 2.5, dt); look.current.y = damp(look.current.y, state.pointer.y, 2.5, dt);
    cam.position.set(look.current.x * 0.45 * (1 - push), THREE.MathUtils.lerp(9, EYE_Y, a) + look.current.y * 0.2 + back * 0.25 - push * 0.5,
      THREE.MathUtils.lerp(7, 0, a) + back * 1.1 + speed * 0.6 - push * (R - 0.6 - 0.35)); // ends just short of the doorway, so its light fills the view
    cam.lookAt(look.current.x * 0.9 * (1 - push), THREE.MathUtils.lerp(1, 3.1, a), -R);
    const fov = FOV + speed * 3 + push * 30;
    if (Math.abs(cam.fov - fov) > 1e-3) { cam.fov = fov; cam.updateProjectionMatrix(); }
    if (entering && e >= 1 && !done.current) { done.current = true; onEntered(); }
  });

  const level = (i: number) => () => frontness(i, ring.current.pos, n) * 1.2 + (entering && i === goal ? Math.pow(fly.current, 1.5) * 1.6 : 0);
  return (
    <>
      {!pal.light && <Stars radius={90} depth={40} count={700} factor={2.2} saturation={0} fade speed={0.15} />}
      <Sparkles count={70} scale={[26, 9, 26]} position={[0, 3.5, 0]} size={1.2} speed={0.12} opacity={pal.light ? 0.2 : 0.35} color="#ffe9d6" />
      <pointLight ref={light} color={dests[sel]?.color} intensity={pal.light ? 5 : 12} distance={16} decay={1.6} position={[0, 4, -7]} />
      <directionalLight color={pal.rim} intensity={pal.light ? 0.5 : 0.35} position={[0, 10, 6]} />
      <group ref={ringGroup}>
        {dests.map((d, i) => {
          const a = i * step; // ring rotation pos*step brings arch `pos` to the front; the next one sits to the right
          return (
            <group key={d.id} position={[Math.sin(a) * R, 0, -Math.cos(a) * R]} rotation={[0, -a, 0]}
              onClick={e => { e.stopPropagation(); onPick(i); }}
              onPointerOver={e => { e.stopPropagation(); document.body.style.cursor = "pointer"; }} onPointerOut={() => { document.body.style.cursor = ""; }}>
              <group ref={g => { arches.current[i] = g; }}>
                <Arch color={d.color} level={level(i)} pal={pal} seed={i} />
                <Label d={d} pal={pal} show={() => frontness(i, ring.current.pos, n) * Math.max(0, 1 - fly.current * 4)} />
              </group>
            </group>
          );
        })}
      </group>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0, 0]}>
        <circleGeometry args={[40, 96]} />
        {/* Dark polished stone with soft reflections of the doorways. The reflector ignores scene fog, so the floor is faded
            out toward its rim instead; otherwise it ends in a hard grey horizon. */}
        <MeshReflectorMaterial blur={[200, 40]} resolution={768} mixBlur={0.6} mixStrength={pal.light ? 0.8 : 0.9} roughness={0.9} depthScale={1.2}
          minDepthThreshold={0.4} maxDepthThreshold={1.4} color={pal.light ? pal.floor : pal.bg} metalness={0.2} envMapIntensity={pal.light ? 0.6 : 0.02} mirror={0.5}
          transparent alphaMap={fade} />
      </mesh>
    </>
  );
}

export default function GatewayScene(props: {
  dests: GatewayDest[]; sel: number; goal: number; entering: boolean; control: RefObject<RingControl | null>;
  onSelect: (i: number) => void; onPick: (i: number) => void; onEntered: () => void;
}) {
  useEffect(() => () => { document.body.style.cursor = ""; }, []);
  return (
    <div className="scene-fill">
      <Stage3D camera={{ position: [0, 9, 7], fov: FOV }} fog={[12, 48]} bloom={0.7}>
        {pal => <Rig {...props} pal={pal} />}
      </Stage3D>
    </div>
  );
}
