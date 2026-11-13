// The gateway as a WebGL rotunda: one portal arch per destination in a full circle around you.
// The ring turns to the selected arch; entering flies the camera through it. Presentation only.
import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { MeshReflectorMaterial, Sparkles, Stars } from "@react-three/drei";
import * as THREE from "three";
import { Stage3D } from "../../scene/Stage3D";
import { Arch } from "../../scene/Arch";
import { FONT, fit, useCanvasTexture } from "../../scene/canvasTexture";
import type { ScenePalette } from "../../scene/palette";
import { damp } from "../../motion";

export interface GatewayDest { id: string; label: string; desc: string }
const R = 11, EYE_Y = 2.7;
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function Label({ d, pal, selected }: { d: GatewayDest; pal: ScenePalette; selected: boolean }) {
  const tex = useCanvasTexture(1024, 300, (ctx, w) => {
    ctx.textAlign = "center";
    ctx.fillStyle = selected ? "#ffffff" : "rgba(226,232,242,.82)"; ctx.font = `700 92px ${FONT}`; ctx.fillText(fit(ctx, d.label, w - 60), w / 2, 112);
    ctx.fillStyle = selected ? pal.accent : "rgba(170,180,198,.7)"; ctx.font = `500 40px ${FONT}`; ctx.fillText(fit(ctx, d.desc, w - 80), w / 2, 190);
  }, [d, pal, selected]);
  return <mesh position={[0, 7.1, 0]}><planeGeometry args={[4.6, 1.35]} /><meshBasicMaterial map={tex} transparent toneMapped={false} depthWrite={false} /></mesh>;
}

function Rig({ dests, sel, entering, onPick, onEntered, pal }: {
  dests: GatewayDest[]; sel: number; entering: boolean; onPick: (i: number) => void; onEntered: () => void; pal: ScenePalette;
}) {
  const { camera } = useThree();
  const n = dests.length, step = (Math.PI * 2) / n;
  const ring = useRef<THREE.Group>(null);
  const rot = useRef(sel * step), target = useRef(sel * step), arrive = useRef(0), fly = useRef(0), done = useRef(false);
  // shortest turn to the new selection (the ring has no ends)
  useEffect(() => { let t = sel * step; while (t - target.current > Math.PI) t -= Math.PI * 2; while (target.current - t > Math.PI) t += Math.PI * 2; target.current = t; }, [sel, step]);
  useFrame((_, dt) => {
    rot.current = damp(rot.current, target.current, 5, dt);
    if (ring.current) ring.current.rotation.y = rot.current;
    arrive.current = Math.min(1, arrive.current + dt / 1.3);
    const a = ease(arrive.current);
    if (entering) fly.current = Math.min(1, fly.current + dt / 0.6);
    const f = ease(fly.current);
    // arrive: descend from above and behind into the centre; enter: push forward through the arch ahead
    camera.position.set(0, THREE.MathUtils.lerp(9, EYE_Y, a) - f * 0.4, THREE.MathUtils.lerp(7, 0, a) - f * (R + 2));
    camera.lookAt(0, THREE.MathUtils.lerp(1, 3.1, a), -R);
    if (entering && fly.current >= 1 && !done.current) { done.current = true; onEntered(); }
  });
  return (
    <>
      <Stars radius={80} depth={30} count={pal.light ? 500 : 2200} factor={3} saturation={0} fade speed={0.3} />
      <Sparkles count={220} scale={[30, 12, 30]} position={[0, 4, 0]} size={2.4} speed={0.2} opacity={pal.light ? 0.3 : 0.55} color={pal.rim} />
      <pointLight color={pal.key} intensity={pal.light ? 6 : 16} distance={16} decay={1.5} position={[0, 6, -4]} />
      <directionalLight color={pal.rim} intensity={pal.light ? 0.6 : 1.1} position={[0, 10, 6]} />
      <group ref={ring}>
        {dests.map((d, i) => {
          const a = i * step; // ring rotation sel*step brings arch `sel` to the front; the next one sits to the right
          return (
            <group key={d.id} position={[Math.sin(a) * R, 0, -Math.cos(a) * R]} rotation={[0, -a, 0]}
              onClick={e => { e.stopPropagation(); onPick(i); }}
              onPointerOver={e => { e.stopPropagation(); document.body.style.cursor = "pointer"; }} onPointerOut={() => { document.body.style.cursor = ""; }}>
              <Arch color={i === sel ? pal.key : pal.rim} level={i === sel ? 1.4 : 0.15} pal={pal} seed={i} />
              <Label d={d} pal={pal} selected={i === sel} />
            </group>
          );
        })}
      </group>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0, 0]}>
        <circleGeometry args={[40, 96]} />
        <MeshReflectorMaterial blur={[260, 80]} resolution={768} mixBlur={0.85} mixStrength={pal.light ? 1.2 : 4} roughness={0.75} depthScale={1.1}
          minDepthThreshold={0.3} maxDepthThreshold={1.6} color={pal.floor} metalness={0.7} mirror={0.85} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.01, 0]}><ringGeometry args={[2.6, 2.66, 96]} /><meshBasicMaterial toneMapped={false} color={new THREE.Color(pal.key).multiplyScalar(2.2)} /></mesh>
    </>
  );
}

export default function GatewayScene({ dests, sel, entering, onPick, onEntered }: {
  dests: GatewayDest[]; sel: number; entering: boolean; onPick: (i: number) => void; onEntered: () => void;
}) {
  useEffect(() => () => { document.body.style.cursor = ""; }, []);
  return (
    <div className="scene-fill">
      <Stage3D camera={{ position: [0, 9, 7], fov: 62 }} fog={[14, 70]} bloom={1.2}>
        {pal => <Rig dests={dests} sel={sel} entering={entering} onPick={onPick} onEntered={onEntered} pal={pal} />}
      </Stage3D>
    </div>
  );
}
