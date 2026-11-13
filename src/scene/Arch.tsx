// A modelled portal arch (metal pillars, half-torus arch, plinth, glowing rim) with an animated portal shader.
// Shared by the Git Tracker hall and the gateway rotunda.
import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { useCanvasTexture } from "./canvasTexture";
import type { ScenePalette } from "./palette";
import { damp } from "../motion";

export const ARCH_INNER = 1.7, ARCH_PILLAR = 4.2;

const VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FS = `
uniform float uTime; uniform vec3 uColor; uniform float uPower; uniform vec2 uSize;
varying vec2 vUv;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y); }
float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
void main(){
  vec2 p = (vUv - 0.5) * uSize + vec2(0.0, uSize.y * 0.5);
  float d = p.y < ${ARCH_PILLAR.toFixed(2)} ? ${ARCH_INNER.toFixed(2)} - abs(p.x) : ${ARCH_INNER.toFixed(2)} - length(p - vec2(0.0, ${ARCH_PILLAR.toFixed(2)}));
  float mask = smoothstep(0.0, 0.06, d);
  if (mask <= 0.0) discard;
  vec2 c = p - vec2(0.0, 2.9);
  float r = length(c * vec2(1.0, 0.75));
  float ang = atan(c.y, c.x);
  float swirl = fbm(vec2(ang * 1.6 + uTime * 0.12, r * 2.2 - uTime * 0.55));
  float core = smoothstep(2.6, 0.0, r);
  float rim = smoothstep(0.35, 0.0, d);
  vec3 col = uColor * ((0.25 + swirl * 1.25) * (0.35 + core * 0.9) + rim * 1.6) * uPower;
  gl_FragColor = vec4(col, mask * (0.3 + swirl * 0.34 + rim * 0.4));
}`;

/** `level` 0 = idle, 1 = focused, 1.5 = hovered/selected; the portal and rim ease toward it. */
export function Arch({ color, level, pal, seed = 0 }: { color: string; level: number; pal: ScenePalette; seed?: number }) {
  const c = useMemo(() => new THREE.Color(color), [color]);
  const uniforms = useMemo(() => ({ uTime: { value: 0 }, uColor: { value: c.clone() }, uPower: { value: 0.5 }, uSize: { value: new THREE.Vector2(ARCH_INNER * 2, ARCH_PILLAR + ARCH_INNER) } }), [c]);
  const rim = useRef<THREE.MeshBasicMaterial>(null), side = useRef<THREE.MeshBasicMaterial>(null);
  const pool = useCanvasTexture(256, 256, (ctx, w, h) => {
    const r = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); r.addColorStop(0, "rgba(255,255,255,.9)"); r.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = r; ctx.fillRect(0, 0, w, h);
  }, []);
  useFrame(({ clock }, dt) => {
    uniforms.uTime.value = clock.elapsedTime + seed * 3.1;
    uniforms.uPower.value = damp(uniforms.uPower.value, 0.5 + level * 0.6, 5, dt);
    const k = 1.2 + level * 1.6;
    rim.current?.color.copy(c).multiplyScalar(k); side.current?.color.copy(c).multiplyScalar(k * 0.8);
  });
  const metal = <meshStandardMaterial color={pal.light ? "#c7cdd8" : "#0b0f16"} metalness={0.92} roughness={0.32} envMapIntensity={1.5} />;
  const I = ARCH_INNER, P = ARCH_PILLAR;
  return (
    <>
      <mesh position={[-(I + 0.25), P / 2, 0]}><boxGeometry args={[0.5, P, 0.6]} />{metal}</mesh>
      <mesh position={[I + 0.25, P / 2, 0]}><boxGeometry args={[0.5, P, 0.6]} />{metal}</mesh>
      <mesh position={[0, P, 0]}><torusGeometry args={[I + 0.25, 0.27, 20, 64, Math.PI]} />{metal}</mesh>
      <mesh position={[0, P, 0.31]}><torusGeometry args={[I + 0.02, 0.025, 8, 64, Math.PI]} /><meshBasicMaterial ref={rim} toneMapped={false} color={c} /></mesh>
      <mesh position={[-I - 0.02, P / 2, 0.31]}><boxGeometry args={[0.05, P, 0.05]} /><meshBasicMaterial ref={side} toneMapped={false} color={c} /></mesh>
      <mesh position={[I + 0.02, P / 2, 0.31]}><boxGeometry args={[0.05, P, 0.05]} /><meshBasicMaterial toneMapped={false} color={c} /></mesh>
      <mesh position={[0, 0.1, 0]}><boxGeometry args={[I * 2 + 1.6, 0.2, 1.6]} />{metal}</mesh>
      <mesh position={[0, (P + I) / 2, 0]}>
        <planeGeometry args={[I * 2, P + I]} />
        <shaderMaterial vertexShader={VS} fragmentShader={FS} uniforms={uniforms} transparent depthWrite={false} toneMapped={false} blending={THREE.AdditiveBlending} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.215, 1.4]}><planeGeometry args={[6, 4]} />
        <meshBasicMaterial map={pool} color={c} transparent opacity={pal.light ? 0.25 : 0.5} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} /></mesh>
    </>
  );
}
