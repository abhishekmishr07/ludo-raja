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

const FACE_ANGLES: Record<DiceValue, { x: number; y: number }> = {
  1: { x: 0, y: 0 },
  2: { x: 0, y: 180 },
  3: { x: 0, y: -90 },
  4: { x: 0, y: 90 },
  5: { x: -90, y: 0 },
  6: { x: 90, y: 0 },
};

function DiceFace({ value }: { value: DiceValue }) {
  const pips = new Set(FACE_PIPS[value]);
  return (
    <div className={`dice3d-face face-${value}`}>
      {Array.from({ length: 9 }).map((_, idx) => (
        <span key={idx} className="dice3d-cell">
          {pips.has(idx) && <span className={`dice3d-pip ${value === 1 ? 'pip-one' : ''}`} />}
        </span>
      ))}
    </div>
  );
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/** Smooth two-bounce vertical arc matching a physical ivory die hitting the table */
function getBounceOffsetY(t: number): number {
  if (t < 0.62) {
    const p = t / 0.62;
    return -30 * Math.sin(p * Math.PI);
  }
  if (t < 0.88) {
    const p = (t - 0.62) / 0.26;
    return -10 * Math.sin(p * Math.PI);
  }
  const p = (t - 0.88) / 0.12;
  return -3 * Math.sin(p * Math.PI);
}

/** Shared dice roll animation duration (0.8s — smooth, fast, within 0.8–1.2s target). */
export const DICE_ROLL_DURATION_MS = 800;

interface Dice3DProps {
  value: DiceValue;
  rollTrigger: number;
  rolling: boolean;
  canRoll: boolean;
  currentTurn: PlayerColor;
  sixGlow?: boolean;
  onRoll: () => void;
}

export function Dice3D({ value, rollTrigger, rolling, canRoll, currentTurn, sixGlow = false, onRoll }: Dice3DProps) {
  const cubeRef = useRef<HTMLDivElement | null>(null);
  const rotRef = useRef<{ x: number; y: number; z: number }>({
    x: FACE_ANGLES[value].x,
    y: FACE_ANGLES[value].y,
    z: 0,
  });
  const prevTriggerRef = useRef<number>(rollTrigger);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const cube = cubeRef.current;
    if (!cube) return;

    const target = FACE_ANGLES[value];
    const isNewRoll = rollTrigger > 0 && rollTrigger !== prevTriggerRef.current;
    prevTriggerRef.current = rollTrigger;

    // Initial mount or static state sync (e.g. roomState / reconnect / rematch):
    // snap directly to the exact authoritative server face with no phantom re-spin.
    if (!isNewRoll) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      rotRef.current = { x: target.x, y: target.y, z: 0 };
      cube.style.transform = `translate3d(0, 0, -30px) rotateX(${target.x}deg) rotateY(${target.y}deg) rotateZ(0deg)`;
      return;
    }

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    const startX = rotRef.current.x;
    const startY = rotRef.current.y;
    const startZ = rotRef.current.z;

    // Spin 2 full 360° revolutions and land cleanly on the exact server dice face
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
      const scale = 1 + Math.sin(t * Math.PI) * 0.14;

      rotRef.current = { x: cx, y: cy, z: cz };
      cube.style.transform = `translate3d(0, ${liftY.toFixed(1)}px, -30px) scale(${scale.toFixed(3)}) rotateX(${cx.toFixed(1)}deg) rotateY(${cy.toFixed(1)}deg) rotateZ(${cz.toFixed(1)}deg)`;

      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rotRef.current = { x: target.x, y: target.y, z: 0 };
        cube.style.transform = `translate3d(0, 0, -30px) rotateX(${target.x}deg) rotateY(${target.y}deg) rotateZ(0deg)`;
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

  return (
    <div className={`dice-pedestal ${isReady ? 'active-turn' : ''} ${sixGlow ? 'six-glow' : ''}`}>
      {isReady && <span className="dice-gold-halo" aria-hidden="true" />}
      {isReady && <span className="dice-gold-ring" aria-hidden="true" />}
      <button
        type="button"
        onClick={onRoll}
        disabled={!canRoll || rolling}
        className={`dice-well well-${currentTurn} ${isReady ? `ready ready-${currentTurn}` : ''} ${sixGlow ? 'six-glow' : ''}`}
        aria-label={canRoll ? `Roll dice for ${currentTurn}` : `Dice shows ${value}`}
      >
        <div className="dice3d-scene">
          <div
            ref={cubeRef}
            className="dice3d-cube-js"
          >
            <DiceFace value={1} />
            <DiceFace value={2} />
            <DiceFace value={3} />
            <DiceFace value={4} />
            <DiceFace value={5} />
            <DiceFace value={6} />
          </div>
        </div>
      </button>
    </div>
  );
}
