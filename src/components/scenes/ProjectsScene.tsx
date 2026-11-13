// Projects as a WebGL corridor: preview-textured cards alternate left/right along -Z; the camera dollies forward.
// Presentation only: the page passes ready-made card data and receives focus/open callbacks.
import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { MeshReflectorMaterial, RoundedBox, Sparkles } from "@react-three/drei";
import * as THREE from "three";
import { Stage3D } from "../../scene/Stage3D";
import { FONT, MONO, drawCover, fit, loadImage, roundRect, useCanvasTexture } from "../../scene/canvasTexture";
import type { ScenePalette } from "../../scene/palette";
import { clamp, damp } from "../../motion";

export interface SceneCard {
  id: string; name: string; description: string; image: string | null; initials: string; fallbackNote: string;
  status: string; statusKind: "ok" | "bad" | ""; when: string; claudeActive: boolean;
  details: [string, string][]; progress: number | null;
}
export interface SceneController { goTo: (i: number) => void; step: (d: number) => void; open: (i: number) => void }

const STEP = 7.5, SPREAD = 3.15, W = 4.6, H = 2.88, AHEAD = 8.8;
const cardPos = (i: number) => new THREE.Vector3((i % 2 === 0 ? -1 : 1) * SPREAD, 0.15, -i * STEP);
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const STATUS: Record<string, string> = { ok: "#4fd18b", bad: "#ff6b6b", "": "#9aa3b2" };

function drawFace(ctx: CanvasRenderingContext2D, w: number, h: number, c: SceneCard, img: HTMLImageElement | null, pal: ScenePalette) {
  if (img) drawCover(ctx, img, w, h);
  else {
    const g = ctx.createRadialGradient(w * 0.7, h * 0.2, 20, w * 0.5, h * 0.6, w * 0.8);
    g.addColorStop(0, "#2a1a10"); g.addColorStop(0.55, "#121722"); g.addColorStop(1, "#0a0d13");
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "rgba(238,241,246,.16)"; ctx.font = `800 150px ${FONT}`; ctx.textAlign = "center"; ctx.fillText(c.initials, w / 2, h / 2 + 60);
    ctx.fillStyle = "rgba(238,241,246,.45)"; ctx.font = `500 26px ${FONT}`; ctx.fillText(c.fallbackNote, w / 2, h / 2 + 120); ctx.textAlign = "left";
  }
  const top = ctx.createLinearGradient(0, 0, 0, h * 0.42); top.addColorStop(0, "rgba(4,6,10,.88)"); top.addColorStop(1, "rgba(4,6,10,0)");
  ctx.fillStyle = top; ctx.fillRect(0, 0, w, h * 0.42);
  const bot = ctx.createLinearGradient(0, h * 0.7, 0, h); bot.addColorStop(0, "rgba(4,6,10,0)"); bot.addColorStop(1, "rgba(4,6,10,.85)");
  ctx.fillStyle = bot; ctx.fillRect(0, h * 0.7, w, h * 0.3);
  ctx.fillStyle = "#f4f6fa"; ctx.font = `700 56px ${FONT}`; ctx.fillText(fit(ctx, c.name, w - 96), 48, 92);
  ctx.fillStyle = "rgba(220,226,236,.78)"; ctx.font = `400 28px ${FONT}`; ctx.fillText(fit(ctx, c.description, w - 96), 48, 138);
  // status chip + Claude + time
  let x = 48; const y = h - 54;
  const chip = (label: string, color: string) => {
    ctx.font = `600 24px ${FONT}`; const tw = ctx.measureText(label).width;
    roundRect(ctx, x, y - 30, tw + 40, 42, 21); ctx.fillStyle = "rgba(10,13,19,.72)"; ctx.fill();
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x + 18, y - 9, 6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#e9edf4"; ctx.fillText(label, x + 30, y); x += tw + 52;
  };
  chip(c.status, STATUS[c.statusKind]);
  if (c.claudeActive) chip("Claude active", "#4fd18b");
  ctx.fillStyle = "rgba(230,235,243,.8)"; ctx.font = `500 24px ${MONO}`; ctx.textAlign = "right"; ctx.fillText(c.when, w - 48, y); ctx.textAlign = "left";
  void pal;
}

function drawDetails(ctx: CanvasRenderingContext2D, w: number, h: number, c: SceneCard, img: HTMLImageElement | null, pal: ScenePalette) {
  if (img) { ctx.filter = "blur(22px) saturate(1.2)"; drawCover(ctx, img, w, h); ctx.filter = "none"; }
  else { ctx.fillStyle = "#0d1119"; ctx.fillRect(0, 0, w, h); }
  ctx.fillStyle = "rgba(5,7,11,.74)"; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#f4f6fa"; ctx.font = `700 52px ${FONT}`; ctx.fillText(fit(ctx, c.name, w - 96), 48, 86);
  ctx.fillStyle = "rgba(220,226,236,.75)"; ctx.font = `400 26px ${FONT}`; ctx.fillText(fit(ctx, c.description, w - 96), 48, 128);
  c.details.slice(0, 6).forEach(([k, v], i) => {
    const col = i % 2, row = Math.floor(i / 2), x = 48 + col * (w / 2 - 24), y = 210 + row * 104;
    ctx.fillStyle = "rgba(170,180,196,.75)"; ctx.font = `700 19px ${FONT}`; ctx.fillText(k.toUpperCase(), x, y);
    ctx.fillStyle = "#eef1f6"; ctx.font = `600 29px ${k === "Branch" ? MONO : FONT}`; ctx.fillText(fit(ctx, v, w / 2 - 80), x, y + 40);
  });
  const py = h - 70;
  ctx.fillStyle = "rgba(170,180,196,.75)"; ctx.font = `700 19px ${FONT}`; ctx.fillText("PROGRESS", 48, py);
  roundRect(ctx, 200, py - 14, w - 360, 10, 5); ctx.fillStyle = "rgba(255,255,255,.12)"; ctx.fill();
  if (c.progress != null) { roundRect(ctx, 200, py - 14, (w - 360) * clamp(c.progress / 100, 0, 1), 10, 5); ctx.fillStyle = pal.accent; ctx.fill(); }
  ctx.fillStyle = "#eef1f6"; ctx.font = `600 26px ${MONO}`; ctx.textAlign = "right"; ctx.fillText(c.progress == null ? "No data" : `${Math.round(c.progress)}%`, w - 48, py); ctx.textAlign = "left";
}

function Card({ c, i, pal, hovered, focused, flying, onHover, onClick }: {
  c: SceneCard; i: number; pal: ScenePalette; hovered: boolean; focused: boolean;
  /** Index of the card the camera is flying into (it never fades), or -1. */ flying: React.RefObject<number>;
  onHover: (h: boolean) => void; onClick: () => void;
}) {
  const face = useCanvasTexture(1024, 640, async (ctx, w, h) => drawFace(ctx, w, h, c, c.image ? await loadImage(c.image).catch(() => null) : null, pal), [c, pal]);
  const back = useCanvasTexture(1024, 640, async (ctx, w, h) => drawDetails(ctx, w, h, c, c.image ? await loadImage(c.image).catch(() => null) : null, pal), [c, pal]);
  const group = useRef<THREE.Group>(null);
  const detailMat = useRef<THREE.MeshBasicMaterial>(null);
  const strip = useRef<THREE.MeshBasicMaterial>(null);
  const frameMat = useRef<THREE.MeshStandardMaterial>(null), faceMat = useRef<THREE.MeshBasicMaterial>(null);
  const base = useMemo(() => cardPos(i), [i]);
  const side = i % 2 === 0 ? -1 : 1;
  useFrame(({ camera, clock }, dt) => {
    const g = group.current; if (!g) return;
    const rel = camera.position.z - AHEAD - base.z;               // 0 when the card is in focus distance
    const pop = Math.sin(clamp(1 - Math.abs(rel) / (STEP * 1.7), 0, 1) * Math.PI * 0.5);
    const lift = hovered ? 1 : 0;
    g.position.x = damp(g.position.x, base.x - side * pop * 1.05, 6, dt);
    g.position.y = damp(g.position.y, base.y + Math.sin(clock.elapsedTime * 0.6 + i * 1.7) * 0.07 + lift * 0.14, 6, dt);
    g.position.z = damp(g.position.z, base.z + lift * 0.22, 6, dt);
    g.rotation.y = damp(g.rotation.y, -side * (0.42 - pop * 0.22) * (1 - lift * 0.35), 6, dt);
    const s = damp(g.scale.x, 1 + lift * 0.025, 8, dt); g.scale.setScalar(s);
    // Cards the camera is passing fade out instead of filling the screen edge.
    const near = flying.current === i ? 1 : clamp((camera.position.z - g.position.z - 2.6) / 3, 0, 1);
    g.visible = near > 0.01;
    if (frameMat.current) frameMat.current.opacity = near;
    if (faceMat.current) faceMat.current.opacity = near;
    if (detailMat.current) detailMat.current.opacity = damp(detailMat.current.opacity, lift, 7, dt) * near;
    if (strip.current) { const k = focused || hovered ? 3.2 : 0.35; strip.current.color.lerp(new THREE.Color(pal.key).multiplyScalar(k), 1 - Math.exp(-6 * dt)); }
  });
  return (
    <group ref={group} position={base}
      onPointerOver={e => { e.stopPropagation(); onHover(true); document.body.style.cursor = "pointer"; }}
      onPointerOut={() => { onHover(false); document.body.style.cursor = ""; }}
      onClick={e => { e.stopPropagation(); onClick(); }}>
      <RoundedBox args={[W + 0.16, H + 0.16, 0.12]} radius={0.07} smoothness={4}>
        <meshStandardMaterial ref={frameMat} transparent color={pal.light ? "#cfd5df" : "#0c1017"} metalness={0.85} roughness={0.28} envMapIntensity={1.4} />
      </RoundedBox>
      <mesh position={[0, 0, 0.065]}>
        <planeGeometry args={[W, H]} />
        <meshBasicMaterial ref={faceMat} map={face} transparent toneMapped={false} color="#d6d6d6" />
      </mesh>
      <mesh position={[0, 0, 0.07]}>
        <planeGeometry args={[W, H]} />
        <meshBasicMaterial ref={detailMat} map={back} transparent opacity={0} toneMapped={false} color="#e0e0e0" depthWrite={false} />
      </mesh>
      {/* light strip under the card: blooms when focused or hovered */}
      <mesh position={[0, -H / 2 - 0.16, 0.02]}>
        <boxGeometry args={[W * 0.8, 0.025, 0.025]} />
        <meshBasicMaterial ref={strip} toneMapped={false} color={pal.key} />
      </mesh>
    </group>
  );
}

/** Soft vertical light shafts between cards (additive gradient planes). */
function Beams({ count, pal }: { count: number; pal: ScenePalette }) {
  const tex = useCanvasTexture(64, 256, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, "rgba(255,255,255,0)"); g.addColorStop(0.25, "rgba(255,255,255,.9)"); g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const s = ctx.createLinearGradient(0, 0, w, 0); s.addColorStop(0, "rgba(0,0,0,1)"); s.addColorStop(0.5, "rgba(0,0,0,0)"); s.addColorStop(1, "rgba(0,0,0,1)");
    ctx.globalCompositeOperation = "destination-out"; ctx.fillStyle = s; ctx.fillRect(0, 0, w, h);
  }, []);
  const beams = useMemo(() => Array.from({ length: Math.max(3, count + 2) }, (_, i) => ({ x: (i % 2 ? 1 : -1) * (5.6 + (i % 3) * 0.9), z: -i * STEP + 3, r: (i % 2 ? -1 : 1) * 0.18, c: i % 3 === 0 ? pal.rim : pal.key })), [count, pal]);
  return <>{beams.map((b, i) => <mesh key={i} position={[b.x, 1.6, b.z]} rotation={[0, 0, b.r]}>
    <planeGeometry args={[1.1, 10]} />
    <meshBasicMaterial map={tex} color={b.c} transparent opacity={pal.light ? 0.06 : 0.12} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
  </mesh>)}</>;
}

function Rig({ cards, control, onFocus, onOpen, onLeave, pal, hover, setHover, container }: {
  cards: SceneCard[]; control: React.RefObject<SceneController | null>; onFocus: (i: number) => void; onOpen: (id: string) => void; onLeave: () => void;
  pal: ScenePalette; hover: number; setHover: (i: number) => void; container: React.RefObject<HTMLDivElement | null>;
}) {
  const { camera } = useThree();
  const target = useRef(0), cam = useRef(0), focus = useRef(-1), mouse = useRef({ x: 0, y: 0, tx: 0, ty: 0 });
  const fly = useRef<{ i: number; t: number; from: THREE.Vector3; look: THREE.Vector3 } | null>(null);
  const flying = useRef(-1);
  const look = useRef(new THREE.Vector3(0, 0, -10));
  const key = useRef<THREE.PointLight>(null);
  const max = Math.max(0, (cards.length - 1) * STEP);

  useEffect(() => {
    control.current = {
      goTo: i => { target.current = clamp(i, 0, cards.length - 1) * STEP; },
      step: d => { target.current = clamp(Math.round(target.current / STEP + d), 0, cards.length - 1) * STEP; },
      open: i => { if (!fly.current && cards[i]) { fly.current = { i, t: 0, from: camera.position.clone(), look: look.current.clone() }; flying.current = i; onLeave(); } },
    };
  }, [cards, camera, control, onLeave]);

  useEffect(() => {
    const el = container.current; if (!el) return;
    const wheel = (e: WheelEvent) => { e.preventDefault(); if (!fly.current) target.current = clamp(target.current + e.deltaY * 0.012, 0, max); };
    const move = (e: PointerEvent) => { const r = el.getBoundingClientRect(); mouse.current.tx = ((e.clientX - r.left) / r.width) * 2 - 1; mouse.current.ty = ((e.clientY - r.top) / r.height) * 2 - 1; };
    el.addEventListener("wheel", wheel, { passive: false }); el.addEventListener("pointermove", move);
    return () => { el.removeEventListener("wheel", wheel); el.removeEventListener("pointermove", move); };
  }, [container, max]);

  useFrame((_, dt) => {
    const m = mouse.current;
    m.x = damp(m.x, m.tx, 3, dt); m.y = damp(m.y, m.ty, 3, dt);
    if (fly.current) {
      // Fly into the chosen card, then hand over to the workspace.
      const f = fly.current; f.t = Math.min(1, f.t + dt / 0.8);
      const p = cardPos(f.i), side = f.i % 2 === 0 ? -1 : 1, k = ease(f.t);
      const end = new THREE.Vector3(p.x - side * 1.05, p.y, p.z + 2.6);
      camera.position.lerpVectors(f.from, end, k);
      look.current.lerpVectors(f.look, new THREE.Vector3(p.x - side * 1.05, p.y, p.z), k);
      camera.lookAt(look.current);
      if (f.t >= 1) { fly.current = null; onOpen(cards[f.i].id); }
      return;
    }
    cam.current = damp(cam.current, target.current, 4.2, dt);
    camera.position.set(m.x * 0.9, 0.55 - m.y * 0.35, AHEAD - cam.current);
    look.current.set(m.x * 0.35, 0.1, -cam.current - 6);
    camera.lookAt(look.current);
    const nearest = clamp(Math.round(cam.current / STEP), 0, cards.length - 1);
    if (nearest !== focus.current) { focus.current = nearest; onFocus(nearest); }
    if (key.current) { const p = cardPos(nearest); key.current.position.set(damp(key.current.position.x, p.x * 0.6, 4, dt), 2.4, damp(key.current.position.z, p.z + 2.2, 4, dt)); }
  });

  const len = Math.max(1, cards.length) * STEP + 30;
  return (
    <>
      <pointLight ref={key} color={pal.key} intensity={pal.light ? 8 : 22} distance={14} decay={1.6} position={[0, 2.4, 2]} />
      <directionalLight color={pal.rim} intensity={pal.light ? 0.6 : 1.1} position={[6, 5, 4]} />
      {cards.map((c, i) => <Card key={c.id} c={c} i={i} pal={pal} hovered={hover === i} focused={focus.current === i} flying={flying}
        onHover={h => setHover(h ? i : -1)} onClick={() => control.current?.open(i)} />)}
      <Beams count={cards.length} pal={pal} />
      <Sparkles count={240} scale={[18, 7, len]} position={[0, 1.2, -len / 2 + 10]} size={2.6} speed={0.25} opacity={pal.light ? 0.35 : 0.65} color={pal.key} />
      <Sparkles count={140} scale={[22, 9, len]} position={[0, 2, -len / 2 + 10]} size={1.8} speed={0.18} opacity={pal.light ? 0.3 : 0.5} color={pal.rim} />
      <mesh rotation-x={-Math.PI / 2} position={[0, -1.85, -len / 2 + 14]}>
        <planeGeometry args={[60, len + 40]} />
        <MeshReflectorMaterial blur={[260, 80]} resolution={768} mixBlur={0.85} mixStrength={pal.light ? 1.2 : 4} roughness={0.75} depthScale={1.1}
          minDepthThreshold={0.3} maxDepthThreshold={1.6} color={pal.floor} metalness={0.7} mirror={0.85} />
      </mesh>
    </>
  );
}

export default function ProjectsScene({ cards, control, onFocus, onOpen, onLeave }: {
  cards: SceneCard[]; control: React.RefObject<SceneController | null>; onFocus: (i: number) => void; onOpen: (id: string) => void;
  /** Called when the fly-in starts (the page fades the scene out over it). */ onLeave: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState(-1);
  useEffect(() => () => { document.body.style.cursor = ""; }, []);
  return (
    <div ref={container} className="scene-fill">
      <Stage3D camera={{ position: [0, 0.55, AHEAD], fov: 42 }} fog={[11, 46]}>
        {pal => <Rig cards={cards} control={control} onFocus={onFocus} onOpen={onOpen} onLeave={onLeave} pal={pal} hover={hover} setHover={setHover} container={container} />}
      </Stage3D>
    </div>
  );
}
