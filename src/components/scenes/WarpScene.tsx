// Hyperspace streaks for the calendar's time-travel warp: lives only for the ~1 s jump into a day.
import { useMemo, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import * as THREE from "three";
import { useScenePalette } from "../../scene/palette";

const COUNT = 700;

function Streaks({ key1, key2 }: { key1: string; key2: string }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const t = useRef(0);
  const stars = useMemo(() => Array.from({ length: COUNT }, () => {
    const a = Math.random() * Math.PI * 2, r = 1.2 + Math.random() * 9;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r, z: -Math.random() * 90, warm: Math.random() < 0.55 };
  }), []);
  const colors = useMemo(() => { const w = new THREE.Color(key1).multiplyScalar(2.4), c = new THREE.Color(key2).multiplyScalar(2); return stars.map(s => (s.warm ? w : c)); }, [stars, key1, key2]);
  const o = useMemo(() => new THREE.Object3D(), []);
  useFrame((_, dt) => {
    const m = mesh.current; if (!m) return;
    t.current += dt;
    const speed = 20 + Math.pow(Math.min(1, t.current / 0.9), 2) * 260;   // accelerates through the jump
    const stretch = 0.4 + Math.min(1, t.current / 0.7) * 9;
    stars.forEach((s, i) => {
      s.z += speed * dt; if (s.z > 2) s.z -= 92;
      o.position.set(s.x, s.y, s.z); o.scale.set(1, 1, stretch); o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      if (t.current < dt * 2) m.setColorAt(i, colors[i]);
    });
    m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true;
  });
  return <instancedMesh ref={mesh} args={[undefined, undefined, COUNT]}><boxGeometry args={[0.03, 0.03, 1]} /><meshBasicMaterial toneMapped={false} /></instancedMesh>;
}

export default function WarpScene() {
  const pal = useScenePalette();
  return (
    <div className="scene-fill" aria-hidden="true">
      <Canvas dpr={[1, 1.5]} camera={{ position: [0, 0, 4], fov: 70 }} gl={{ antialias: false, alpha: true }}>
        <Streaks key1={pal.key} key2={pal.rim} />
        <EffectComposer multisampling={0}><Bloom mipmapBlur intensity={1.4} luminanceThreshold={0.4} /></EffectComposer>
      </Canvas>
    </div>
  );
}
