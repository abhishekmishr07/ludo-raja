import { useEffect, useRef } from 'react';
import type { DiceValue, PlayerColor } from '../game';

const FACE_PIPS: Record<DiceValue, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

/**
 * Standard right-handed physical die layout (opposite faces always sum to 7):
 *   1 = Front  (+Z), 6 = Back   (-Z)
 *   2 = Right  (+X), 5 = Left   (-X)
 *   3 = Top    (-Y), 4 = Bottom (+Y)
 *
 * Angles rotate the rolled face to the front (+Z) before applying the fixed isometric tilt.
 */
const FACE_ANGLES: Record<DiceValue, { x: number; y: number }> = {
  1: { x: 0, y: 0 },
  2: { x: 0, y: -90 },
  3: { x: -90, y: 0 },
  4: { x: 90, y: 0 },
  5: { x: 0, y: 90 },
  6: { x: 0, y: 180 },
};

/** Resting isometric viewing angle so top, front, and side faces stay visibly dimensional */
const ISO_TILT_X = -20;
const ISO_TILT_Y = 26;

/** Canonical outward normals for each face in local cube space (CSS screen axes: +x right, +y down, +z viewer) */
const FACE_NORMALS: Record<DiceValue, [number, number, number]> = {
  1: [0, 0, 1],
  6: [0, 0, -1],
  2: [1, 0, 0],
  5: [-1, 0, 0],
  3: [0, -1, 0],
  4: [0, 1, 0],
};

function rotateVecX([x, y, z]: [number, number, number], deg: number): [number, number, number] {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [x, y * c - z * s, y * s + z * c];
}

function rotateVecY([x, y, z]: [number, number, number], deg: number): [number, number, number] {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [x * c + z * s, y, -x * s + z * c];
}

/** Compute subtle directional shadow tint (0 = bright lit face, up to 0.24 = shadowed side face) */
function getFaceShade(face: DiceValue, settledValue: DiceValue): number {
  const ang = FACE_ANGLES[settledValue];
  let n = FACE_NORMALS[face];
  // Match CSS right-to-left transform order: rotateX(ISO_TILT_X) rotateY(ISO_TILT_Y) rotateX(ang.x) rotateY(ang.y)
  n = rotateVecY(n, ang.y);
  n = rotateVecX(n, ang.x);
  n = rotateVecY(n, ISO_TILT_Y);
  n = rotateVecX(n, ISO_TILT_X);
  // Overhead slightly front-left studio key light
  const lx = -0.26;
  const ly = -0.74;
  const lz = 0.62;
  const dot = n[0] * lx + n[1] * ly + n[2] * lz;
  // Map lit top face (~0.9+) -> 0 shade, front face (~0.4-0.7) -> gentle 0.06, side face (~0.0-0.25) -> 0.16-0.22
  return Math.max(0, Math.min(0.24, (0.92 - dot) * 0.22));
}

function DiceFace({ value, shade }: { value: DiceValue; shade: number }) {
  const pips = new Set(FACE_PIPS[value]);
  const isRed = value === 1 || value === 6;
  return (
    <div
      className={`dice3d-face face-${value}`}
      style={{ '--face-shade': shade.toFixed(3) } as React.CSSProperties}
    >
      {Array.from({ length: 9 }).map((_, idx) => (
        <span key={idx} className="dice3d-cell">
          {pips.has(idx) && (
            <span className={`dice3d-pip ${value === 1 ? 'pip-one' : ''} ${isRed ? 'pip-red' : 'pip-black'}`} />
          )}
        </span>
      ))}
    </div>
  );
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/** Smooth two-bounce vertical arc matching a physical ivory die hitting the pedestal */
function getBounceOffsetY(t: number): number {
  if (t < 0.62) {
    const p = t / 0.62;
    return -26 * Math.sin(p * Math.PI);
  }
  if (t < 0.88) {
    const p = (t - 0.62) / 0.26;
    return -9 * Math.sin(p * Math.PI);
  }
  const p = (t - 0.88) / 0.12;
  return -2.5 * Math.sin(p * Math.PI);
}

function composeIsoTransform(liftY: number, scale: number, rx: number, ry: number, rz: number): string {
  const lift = liftY !== 0 ? `translate3d(0, ${liftY.toFixed(1)}px, 0) ` : '';
  const sc = scale !== 1 ? `scale(${scale.toFixed(3)}) ` : '';
  return `${lift}${sc}rotateX(${ISO_TILT_X}deg) rotateY(${ISO_TILT_Y}deg) rotateX(${rx.toFixed(1)}deg) rotateY(${ry.toFixed(1)}deg) rotateZ(${rz.toFixed(1)}deg)`;
}

/** Shared dice roll animation duration (0.8s — smooth, fast, within 0.8–1.2s target). */
export const DICE_ROLL_DURATION_MS = 800;

interface Dice3DProps {
  value: DiceValue;
  rollTrigger: number;
  rolling: boolean;
  canRoll: boolean;
  /** Highlights pedestal with subtle warm golden rim pulse on local player's turn ("Aapki baari") */
  isMyTurn?: boolean;
  currentTurn: PlayerColor;
  sixGlow?: boolean;
  onRoll: () => void;
}

export function Dice3D({
  value,
  rollTrigger,
  rolling,
  canRoll,
  isMyTurn,
  currentTurn,
  sixGlow = false,
  onRoll,
}: Dice3DProps) {
  const cubeRef = useRef<HTMLDivElement | null>(null);
  const shadowRef = useRef<HTMLSpanElement | null>(null);
  const rotRef = useRef<{ x: number; y: number; z: number }>({
    x: FACE_ANGLES[value].x,
    y: FACE_ANGLES[value].y,
    z: 0,
  });
  const prevTriggerRef = useRef<number>(rollTrigger);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const cube = cubeRef.current;
    const shadow = shadowRef.current;
    if (!cube) return;

    const target = FACE_ANGLES[value];
    const isNewRoll = rollTrigger > 0 && rollTrigger !== prevTriggerRef.current;
    prevTriggerRef.current = rollTrigger;

    const applyRestShadow = () => {
      if (!shadow) return;
      shadow.style.transform = 'translateX(-50%) scale(1)';
      shadow.style.opacity = '0.58';
    };

    // Initial mount or static state sync (e.g. roomState / reconnect / rematch):
    // settle directly in isometric 3D view on the exact authoritative face with no phantom re-spin.
    if (!isNewRoll) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      rotRef.current = { x: target.x, y: target.y, z: 0 };
      cube.style.transform = composeIsoTransform(0, 1, target.x, target.y, 0);
      applyRestShadow();
      return;
    }

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    const startX = rotRef.current.x;
    const startY = rotRef.current.y;
    const startZ = rotRef.current.z;

    // Spin 2 full 360° revolutions and settle cleanly into the isometric view on the exact server face
    const baseNextX = Math.ceil(startX / 360) * 360 + 720;
    const baseNextY = Math.ceil(startY / 360) * 360 + 720;
    const endX = baseNextX + target.x;
    const endY = baseNextY + target.y;
    const endZ = Math.ceil(startZ / 360) * 360 + 360;

    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / DICE_ROLL_DURATION_MS);
      const e = easeOutCubic(t);

      const cx = startX + (endX - startX) * e;
      const cy = startY + (endY - startY) * e;
      const cz = startZ + (endZ - startZ) * e;
      const liftY = getBounceOffsetY(t);
      const scale = 1 + Math.sin(t * Math.PI) * 0.13;

      rotRef.current = { x: cx, y: cy, z: cz };
      cube.style.transform = composeIsoTransform(liftY, scale, cx, cy, cz);

      if (shadow) {
        const air = Math.min(1, Math.max(0, -liftY / 26));
        shadow.style.transform = `translateX(-50%) scale(${(1 + air * 0.28).toFixed(3)})`;
        shadow.style.opacity = (0.58 - air * 0.28).toFixed(3);
      }

      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rotRef.current = { x: target.x, y: target.y, z: 0 };
        cube.style.transform = composeIsoTransform(0, 1, target.x, target.y, 0);
        applyRestShadow();
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(tick);

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [value, rollTrigger]);

  const isReady = canRoll && !rolling;
  const showTurnRim = Boolean((isMyTurn ?? isReady) && !rolling);

  return (
    <div
      className={`dice-pedestal ${isReady ? 'active-turn' : showTurnRim ? 'my-turn-idle' : ''} ${sixGlow ? 'six-glow' : ''}`}
    >
      {isReady && <span className="dice-gold-halo" aria-hidden="true" />}
      {isReady && <span className="dice-gold-ring" aria-hidden="true" />}
      <button
        type="button"
        onClick={onRoll}
        disabled={!canRoll || rolling}
        className={`dice-well well-${currentTurn} ${isReady ? `ready ready-${currentTurn}` : ''} ${sixGlow ? 'six-glow' : ''}`}
        aria-label={canRoll ? `Roll dice for ${currentTurn}` : `Dice shows ${value}`}
      >
        <span ref={shadowRef} className="dice3d-ground-shadow" aria-hidden="true" />
        <div className="dice3d-scene">
          <div ref={cubeRef} className="dice3d-cube-js">
            {/* Internal ivory core planes seal rounded corner bevel gaps from every 3D angle */}
            <div className="dice3d-core core-xy" aria-hidden="true" />
            <div className="dice3d-core core-xz" aria-hidden="true" />
            <div className="dice3d-core core-yz" aria-hidden="true" />
            <DiceFace value={1} shade={getFaceShade(1, value)} />
            <DiceFace value={2} shade={getFaceShade(2, value)} />
            <DiceFace value={3} shade={getFaceShade(3, value)} />
            <DiceFace value={4} shade={getFaceShade(4, value)} />
            <DiceFace value={5} shade={getFaceShade(5, value)} />
            <DiceFace value={6} shade={getFaceShade(6, value)} />
          </div>
        </div>
      </button>
    </div>
  );
}
