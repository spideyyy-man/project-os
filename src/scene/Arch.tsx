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
uniform float uTime; uniform vec3 uColor; uniform vec3 uColor2; uniform float uPower; uniform vec2 uSize;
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
  // Light seen through a doorway, like a low sun beyond it: a soft core near the bottom of the opening, darkening toward
  // the top and the frame, with slow domain-warped haze drifting up. Nearly opaque, so nothing behind the arch shows through.
  vec2 c = (p - vec2(0.0, 1.1)) * vec2(1.15, 0.5);
  float glow = exp(-dot(c, c) * 1.1);
  float sky = 1.0 - smoothstep(1.0, ${(ARCH_PILLAR + ARCH_INNER).toFixed(2)}, p.y) * 0.75;
  vec2 q = p * 0.8 + vec2(0.0, -uTime * 0.07);
  float mist = fbm(q + vec2(fbm(q * 1.6 + uTime * 0.025), fbm(q * 1.6 - uTime * 0.02)) * 1.3);
  float rim = smoothstep(0.2, 0.0, d);
  float light = clamp(glow * (0.45 + mist * 0.8) + sky * mist * 0.22 + rim * 0.3, 0.0, 1.3);
  // the haze carries a second, neighbouring hue and the light breathes slowly, so the doorway is never one flat colour
  vec3 tint = mix(uColor, uColor2, smoothstep(0.35, 0.75, mist));
  vec3 col = mix(tint * 0.015, tint, light) * uPower * (0.93 + 0.07 * sin(uTime * 0.9))
    + vec3(1.0, 0.95, 0.88) * pow(glow, 5.0) * 0.55 * uPower;
  gl_FragColor = vec4(col, mask * 0.97);
}`;

/**
 * `level` 0 = idle, 1 = focused, 1.5 = hovered/selected; the portal and rim ease toward it.
 * A function is read every frame, for levels that follow continuous motion (the gateway ring).
 */
export function Arch({ color, level, pal, seed = 0 }: { color: string; level: number | (() => number); pal: ScenePalette; seed?: number }) {
  const c = useMemo(() => new THREE.Color(color), [color]);
  const c2 = useMemo(() => new THREE.Color(color).offsetHSL(0.07, 0.05, 0.08), [color]);
  // created once: colour and power ease toward their targets, so a selection change fades instead of snapping
  const uniforms = useMemo(() => ({ uTime: { value: 0 }, uColor: { value: c.clone() }, uColor2: { value: c2.clone() }, uPower: { value: 0.5 }, uSize: { value: new THREE.Vector2(ARCH_INNER * 2, ARCH_PILLAR + ARCH_INNER) } }), []); // eslint-disable-line react-hooks/exhaustive-deps
  const rim = useRef<THREE.MeshBasicMaterial>(null), side = useRef<THREE.MeshBasicMaterial>(null), side2 = useRef<THREE.MeshBasicMaterial>(null), poolMat = useRef<THREE.MeshBasicMaterial>(null);
  const pool = useCanvasTexture(256, 256, (ctx, w, h) => {
    const r = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); r.addColorStop(0, "rgba(255,255,255,.9)"); r.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = r; ctx.fillRect(0, 0, w, h);
  }, []);
  useFrame(({ clock }, dt) => {
    uniforms.uTime.value = clock.elapsedTime + seed * 3.1;
    const lv = typeof level === "function" ? level() : level;
    uniforms.uPower.value = damp(uniforms.uPower.value, 0.5 + lv * 0.6, 5, dt);
    const now = uniforms.uColor.value.lerp(c, 1 - Math.exp(-5 * dt));
    uniforms.uColor2.value.lerp(c2, 1 - Math.exp(-5 * dt));
    const k = 0.7 + lv * 1.0;
    rim.current?.color.copy(now).multiplyScalar(k); side.current?.color.copy(now).multiplyScalar(k * 0.8); side2.current?.color.copy(now).multiplyScalar(k * 0.8);
    if (poolMat.current) { poolMat.current.color.copy(now); poolMat.current.opacity = (pal.light ? 0.25 : 0.5) * Math.min(1, 0.25 + lv * 0.6); }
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
      <mesh position={[I + 0.02, P / 2, 0.31]}><boxGeometry args={[0.05, P, 0.05]} /><meshBasicMaterial ref={side2} toneMapped={false} color={c} /></mesh>
      <mesh position={[0, 0.1, 0]}><boxGeometry args={[I * 2 + 1.6, 0.2, 1.6]} />{metal}</mesh>
      <mesh position={[0, (P + I) / 2, 0]}>
        <planeGeometry args={[I * 2, P + I]} />
        <shaderMaterial vertexShader={VS} fragmentShader={FS} uniforms={uniforms} transparent depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.02, 1.4]}><planeGeometry args={[6, 4]} />
        <meshBasicMaterial ref={poolMat} map={pool} color={c} transparent opacity={pal.light ? 0.25 : 0.5} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} /></mesh>
    </>
  );
}
