import { useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  BOARD_SIZE,
  HOME_POSITION,
  HOME_STRETCH_COORDS,
  MAIN_TRACK_COORDS,
  STAR_TRACK_INDEX_SET,
  START_TRACK_INDEX,
  getCoordKey,
  getTokenCoord,
  isSafePosition,
  type GridCoord,
  type PlayerColor,
  type TokenId,
  type TokenState,
} from '../game';
import { soundFx } from '../utils/sounds';

export interface BoardEffect {
  id: number;
  row: number;
  col: number;
  kind: 'ripple' | 'capture' | 'home';
  color: string;
}

interface Board2DProps {
  tokens: Readonly<Record<PlayerColor, readonly TokenState[]>>;
  displayOverrides: Record<string, number>;
  validMoves: readonly TokenId[];
  /** Tokens that can legally execute a capture on the current roll (highlighted in gold-attack ring!) */
  captureTokenIds?: readonly TokenId[];
  currentTurn: PlayerColor;
  /** Whose perspective to render — this player's yard is ALWAYS rotated to bottom-left! */
  viewerColor: PlayerColor;
  canMove: boolean;
  hoppingKey: string | null;
  /** Increments on every single tile step so the parabolic hop animation restarts cleanly each box! */
  hopSeq?: number;
  /** Zero-based step index (0..6) of the active hop for ascending pentatonic step foley. */
  hopStepIndex?: number;
  slidingBackKeys: ReadonlySet<string>;
  shake: boolean;
  effects: readonly BoardEffect[];
  onTokenClick: (tokenId: TokenId) => void;
}

export const TOKEN_STEP_DURATION_MS = 150;
const CELL_PCT = 100 / BOARD_SIZE;

/**
 * Pure perspective rotation so `viewerColor` ALWAYS sits in the bottom-left corner
 * and their opponent sits in the top-right corner, keeping track movement strictly clockwise.
 *
 * Canonical board: Blue = top-left (0), Yellow = bottom-right (26).
 * - viewer = 'blue'   -> 90° CCW: (r, c) => (14 - c, r)   [Blue -> bottom-left, Yellow -> top-right]
 * - viewer = 'yellow' -> 90° CW:  (r, c) => (c, 14 - r)   [Yellow -> bottom-left, Blue -> top-right]
 */
function toViewCoord(coord: GridCoord, viewerColor: PlayerColor): GridCoord {
  if (viewerColor === 'blue') {
    return { row: BOARD_SIZE - 1 - coord.col, col: coord.row };
  }
  return { row: coord.col, col: BOARD_SIZE - 1 - coord.row };
}

/** Inverse mapping from a displayed grid cell (vr, vc) back to canonical (r, c) */
function fromViewCoord(viewRow: number, viewCol: number, viewerColor: PlayerColor): GridCoord {
  if (viewerColor === 'blue') {
    return { row: viewCol, col: BOARD_SIZE - 1 - viewRow };
  }
  return { row: BOARD_SIZE - 1 - viewCol, col: viewRow };
}

const TRACK_INDEX_BY_KEY = new Map<string, number>();
MAIN_TRACK_COORDS.forEach((c, idx) => TRACK_INDEX_BY_KEY.set(getCoordKey(c), idx));

const BLUE_HOME_SET = new Set(HOME_STRETCH_COORDS.blue.map(getCoordKey));
const YELLOW_HOME_SET = new Set(HOME_STRETCH_COORDS.yellow.map(getCoordKey));

// Classic decorative home columns for inactive corners (canonical coords)
const GREEN_DECO_HOME_SET = new Set(['1,7', '2,7', '3,7', '4,7', '5,7']);
const RED_DECO_HOME_SET = new Set(['9,7', '10,7', '11,7', '12,7', '13,7']);

function getStackOffset(index: number, total: number): { dx: number; dy: number; scale: number } {
  if (total <= 1) return { dx: 0, dy: 0, scale: 1 };
  if (total === 2) {
    const offsets = [
      { dx: -1.7, dy: 0 },
      { dx: 1.7, dy: 0 },
    ];
    return { ...offsets[index]!, scale: 0.68 };
  }
  if (total === 3) {
    const offsets = [
      { dx: 0, dy: -1.55 },
      { dx: -1.7, dy: 0.85 },
      { dx: 1.7, dy: 0.85 },
    ];
    return { ...offsets[index]!, scale: 0.64 };
  }
  const col = index % 2 === 0 ? -1.6 : 1.6;
  const row = index < 2 ? -1.3 : 1.2;
  return { dx: col, dy: row, scale: 0.6 };
}

function getFinishedCoord(color: PlayerColor, tokenId: TokenId, viewerColor: PlayerColor): GridCoord {
  // Always tuck finished pins cleanly inside bottom triangle (viewer) and top triangle (opponent)
  const isViewer = color === viewerColor;
  const colOffsets = [-0.55, 0.55, -0.22, 0.22];
  const rowBase = isViewer ? 7.9 : 6.1;
  const rowStep = isViewer ? -0.28 : 0.28;
  return {
    row: rowBase + (tokenId < 2 ? 0 : rowStep),
    col: 7 + (colOffsets[tokenId] ?? 0) * (tokenId < 2 ? 0.96 : 0.72),
  };
}

/** Crisp classic 5-point star */
function ClassicStar({ color = '#64748B', size = '64%' }: { color?: string; size?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 2.4l2.82 5.72 6.32.92-4.57 4.46 1.08 6.29L12 16.82l-5.65 2.97 1.08-6.29L2.86 9.04l6.32-.92L12 2.4z"
        fill={color}
      />
    </svg>
  );
}

/** Classic rich primary board palette */
const BOARD_COLORS = {
  blue: '#1D5BBF',
  yellow: '#D99B16',
  green: '#1B7F4B',
  red: '#B92B2B',
  starSlate: '#475569',
} as const;

/** Real molded glossy resin Ludo piece: circular base ring, sculpted neck, collar ridge & rounded dome.
 *  Base center sits at (20, 38) inside viewBox="0 0 40 46" -> y anchor = 38 / 46 = 82.61%.
 */
function TeardropPinGoti({ color }: { color: PlayerColor }) {
  const baseGradId = `resinBase_${color}`;
  const skirtGradId = `resinSkirt_${color}`;
  const bodyGradId = `resinBody_${color}`;
  const headGradId = `resinHead_${color}`;
  const shineGradId = `resinShine_${color}`;

  const isBlue = color === 'blue';
  const cSpec = isBlue ? '#93C5FD' : '#FDE68A';
  const cLight = isBlue ? '#3B82F6' : '#F59E0B';
  const cMid = isBlue ? '#1D5BBF' : '#D99B16';
  const cDeep = isBlue ? '#133E87' : '#9E6B08';
  const cShadow = isBlue ? '#0B2452' : '#5E3D03';
  const cRim = isBlue ? '#091E45' : '#4E3102';
  const cBounce = isBlue ? 'rgba(147, 197, 253, 0.5)' : 'rgba(253, 230, 138, 0.58)';

  return (
    <svg viewBox="0 0 40 46" className="pin-svg" aria-hidden="true">
      <defs>
        {/* Outer base skirt with side-to-side cylindrical resin falloff */}
        <linearGradient id={skirtGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={cDeep} />
          <stop offset="28%" stopColor={cLight} />
          <stop offset="56%" stopColor={cMid} />
          <stop offset="86%" stopColor={cDeep} />
          <stop offset="100%" stopColor={cShadow} />
        </linearGradient>
        {/* Top ledge of circular base ring */}
        <radialGradient id={baseGradId} cx="36%" cy="32%" r="72%">
          <stop offset="0%" stopColor={cSpec} />
          <stop offset="35%" stopColor={cLight} />
          <stop offset="72%" stopColor={cMid} />
          <stop offset="100%" stopColor={cDeep} />
        </radialGradient>
        {/* Sculpted concave resin neck / waist */}
        <linearGradient id={bodyGradId} x1="12%" y1="0%" x2="90%" y2="100%">
          <stop offset="0%" stopColor={cLight} />
          <stop offset="32%" stopColor={cMid} />
          <stop offset="72%" stopColor={cDeep} />
          <stop offset="100%" stopColor={cShadow} />
        </linearGradient>
        {/* Molded glossy dome head lit from upper-left */}
        <radialGradient id={headGradId} cx="33%" cy="26%" r="74%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.88" />
          <stop offset="16%" stopColor={cSpec} />
          <stop offset="46%" stopColor={cLight} />
          <stop offset="76%" stopColor={cMid} />
          <stop offset="93%" stopColor={cDeep} />
          <stop offset="100%" stopColor={cShadow} />
        </radialGradient>
        <linearGradient id={shineGradId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.92" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.08" />
        </linearGradient>
      </defs>

      {/* Defined circular base ring (flared lower rim) */}
      <path
        d="M7.6 38.0 L7.6 39.8 C7.6 42.3 13.1 44.1 20 44.1 C26.9 44.1 32.4 42.3 32.4 39.8 L32.4 38.0 Z"
        fill={`url(#${skirtGradId})`}
        stroke={cRim}
        strokeWidth="0.95"
        strokeLinejoin="round"
      />
      {/* Upper bevel face of circular base ring */}
      <ellipse cx="20" cy="37.8" rx="12.4" ry="4.5" fill={`url(#${baseGradId})`} stroke={cRim} strokeWidth="0.9" />
      {/* Inner recessed step groove on the base ring */}
      <ellipse cx="20" cy="37.3" rx="9.3" ry="3.0" fill={cDeep} opacity="0.34" />
      <ellipse cx="20" cy="36.9" rx="8.6" ry="2.6" fill={`url(#${baseGradId})`} stroke={cDeep} strokeWidth="0.55" opacity="0.9" />

      {/* Sculpted hourglass resin neck rising seamlessly from base */}
      <path
        d="M11.7 36.8 C12.4 30.8 14.3 25.8 15.2 21.8 L24.8 21.8 C25.7 25.8 27.6 30.8 28.3 36.8 C25.7 38.6 14.3 38.6 11.7 36.8 Z"
        fill={`url(#${bodyGradId})`}
        stroke={cRim}
        strokeWidth="0.95"
        strokeLinejoin="round"
      />
      {/* Subtle vertical glossy highlight streak down left side of waist */}
      <path
        d="M15.8 24.0 C15.1 28.1 14.0 32.4 13.7 35.8"
        stroke={`url(#${shineGradId})`}
        strokeWidth="1.9"
        strokeLinecap="round"
        fill="none"
        opacity="0.65"
      />
      {/* Subtle ambient bounce on right curve of waist */}
      <path
        d="M25.3 29.8 C26.0 32.2 26.5 34.4 26.6 36.0"
        stroke={cBounce}
        strokeWidth="1.15"
        strokeLinecap="round"
        fill="none"
      />
      {/* Soft cast shadow directly beneath the collar/head onto the neck */}
      <path
        d="M15.1 22.1 C17.2 23.6 22.8 23.6 24.9 22.1 L24.8 21.2 L15.2 21.2 Z"
        fill={cShadow}
        opacity="0.45"
      />

      {/* Molded collar lip separating neck and top dome */}
      <ellipse cx="20" cy="21.4" rx="7.2" ry="2.2" fill={`url(#${baseGradId})`} stroke={cRim} strokeWidth="0.8" />

      {/* Rounded glossy molded resin top dome */}
      <circle cx="20" cy="13.4" r="9.7" fill={`url(#${headGradId})`} stroke={cRim} strokeWidth="1.0" />

      {/* Natural overhead curved specular reflection on dome */}
      <path
        d="M12.9 12.8 C13.1 8.5 16.3 5.9 20.1 6.1"
        stroke="rgba(255,255,255,0.88)"
        strokeWidth="1.8"
        strokeLinecap="round"
        fill="none"
      />
      {/* Soft window-reflection oval gleam */}
      <ellipse
        cx="16.2"
        cy="9.5"
        rx="2.9"
        ry="1.55"
        fill="rgba(255,255,255,0.86)"
        transform="rotate(-29 16.2 9.5)"
      />
      {/* Subtle pinpoint secondary sheen */}
      <circle cx="22.4" cy="9.1" r="0.95" fill="rgba(255,255,255,0.62)" />
      {/* Gentle bottom-right internal resin bounce light */}
      <path
        d="M16.6 19.6 C19.2 21.0 22.9 20.6 25.2 18.6"
        stroke={cBounce}
        strokeWidth="1.35"
        strokeLinecap="round"
        fill="none"
      />
      {/* Faint top sheen across front rim of circular base ring */}
      <path
        d="M11.6 39.7 C15.2 41.0 21.0 41.1 24.4 40.3"
        stroke="rgba(255,255,255,0.34)"
        strokeWidth="1.1"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

export function Board2D({
  tokens,
  displayOverrides,
  validMoves,
  captureTokenIds = [],
  currentTurn,
  viewerColor,
  canMove,
  hoppingKey,
  hopSeq = 0,
  hopStepIndex = 0,
  slidingBackKeys,
  shake,
  effects,
  onTokenClick,
}: Board2DProps) {
  const lastStepKeyRef = useRef<string | null>(null);
  const stepTimersRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    const timers = stepTimersRef.current;
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (!hoppingKey) {
      lastStepKeyRef.current = null;
      return;
    }
    const stepKey = `${hoppingKey}:${hopSeq}`;
    if (lastStepKeyRef.current === stepKey) return;
    lastStepKeyRef.current = stepKey;

    const clampedIdx = Math.max(0, Math.min(6, hopStepIndex));
    const timerId = window.setTimeout(() => {
      stepTimersRef.current.delete(timerId);
      soundFx.playMove(clampedIdx);
    }, Math.max(0, TOKEN_STEP_DURATION_MS - 10));
    stepTimersRef.current.add(timerId);
  }, [hoppingKey, hopSeq, hopStepIndex]);

  const validSet = new Set(validMoves);
  const captureSet = new Set(captureTokenIds);
  const opponentColor: PlayerColor = viewerColor === 'blue' ? 'yellow' : 'blue';

  const allTokens: Array<TokenState & { displayPos: number; key: string }> = [];
  for (const color of ['blue', 'yellow'] as const) {
    for (const token of tokens[color]) {
      const key = `${color}:${token.id}`;
      const displayPos = displayOverrides[key] ?? token.position;
      allTokens.push({ ...token, displayPos, key });
    }
  }

  // Compute view coords & stack layout in a Map, while ALWAYS rendering buttons
  // in a STRICT FIXED ORDER so React NEVER reorders DOM nodes (which aborts CSS transitions!).
  const stackLookup = new Map<string, { dx: number; dy: number; scale: number; idx: number }>();
  const groups = new Map<string, Array<{ key: string }>>();

  const renderedTokens = allTokens.map((t) => {
    const viewCoord =
      t.displayPos === HOME_POSITION
        ? getFinishedCoord(t.color, t.id, viewerColor)
        : toViewCoord(getTokenCoord(t.color, t.id, t.displayPos), viewerColor);
    const groupKey = t.displayPos === HOME_POSITION ? `home:${t.color}:${t.id}` : getCoordKey(viewCoord);
    const list = groups.get(groupKey);
    if (list) list.push({ key: t.key });
    else groups.set(groupKey, [{ key: t.key }]);
    return { ...t, viewCoord, groupKey };
  });

  for (const list of groups.values()) {
    list.forEach((entry, idx) => {
      const off = getStackOffset(idx, list.length);
      stackLookup.set(entry.key, { ...off, idx });
    });
  }

  // Colors mapped to the 4 fixed visual corners:
  // Bottom-Left = viewerColor, Top-Right = opponentColor
  // Top-Left & Bottom-Right = inactive classic Green / Red
  const topLeftInactive = viewerColor === 'blue' ? 'green' : 'red';
  const bottomRightInactive = viewerColor === 'blue' ? 'red' : 'green';
  const topLeftArrowColor = topLeftInactive === 'green' ? BOARD_COLORS.green : BOARD_COLORS.red;
  const bottomRightArrowColor = bottomRightInactive === 'green' ? BOARD_COLORS.green : BOARD_COLORS.red;

  return (
    <motion.div
      className="classic-board-frame"
      animate={
        shake
          ? { x: [0, -7, 7, -5, 4, -2, 0], y: [0, 3, -3, 2, -1, 0], scale: [1, 1.015, 0.99, 1] }
          : { x: 0, y: 0, scale: 1 }
      }
      transition={{ duration: 0.34, ease: 'easeOut' }}
    >
      <div className="classic-board-inner">
        {/* Crisp 15x15 Grid — each visual cell queries canonical coordinates via fromViewCoord */}
        <div className="classic-grid" role="grid" aria-label="Ludo board">
          {Array.from({ length: BOARD_SIZE * BOARD_SIZE }).map((_, i) => {
            const viewRow = Math.floor(i / BOARD_SIZE);
            const viewCol = i % BOARD_SIZE;
            const canon = fromViewCoord(viewRow, viewCol, viewerColor);
            const key = getCoordKey(canon);
            const trackIdx = TRACK_INDEX_BY_KEY.get(key);

            const isBlueHome = BLUE_HOME_SET.has(key);
            const isYellowHome = YELLOW_HOME_SET.has(key);
            const isGreenDeco = GREEN_DECO_HOME_SET.has(key);
            const isRedDeco = RED_DECO_HOME_SET.has(key);
            const isBlueStart = trackIdx === START_TRACK_INDEX.blue;
            const isYellowStart = trackIdx === START_TRACK_INDEX.yellow;
            const isGreenStart = trackIdx === 13;
            const isRedStart = trackIdx === 39;
            const isSlateStar = trackIdx !== undefined && STAR_TRACK_INDEX_SET.has(trackIdx);

            let cls = 'c-sq';
            if (isBlueHome || isBlueStart) cls += ' c-blue';
            else if (isYellowHome || isYellowStart) cls += ' c-yellow';
            else if (isGreenDeco || isGreenStart) cls += ' c-green-deco';
            else if (isRedDeco || isRedStart) cls += ' c-red-deco';
            else if (isSlateStar) cls += ' c-star-tile';

            return (
              <div key={`${viewRow},${viewCol}`} className={cls}>
                {(isBlueStart || isYellowStart || isGreenStart || isRedStart) && (
                  <ClassicStar color="#F9FAFB" size="68%" />
                )}
                {isSlateStar && <ClassicStar color={BOARD_COLORS.starSlate} size="64%" />}

                {/* Viewer home-entry arrow (bottom center pointing UP) */}
                {viewRow === 14 && viewCol === 7 && (
                  <svg width="46%" height="46%" viewBox="0 0 12 12" aria-hidden="true">
                    <polygon points="1.5,9.5 10.5,9.5 6,1.5" fill={BOARD_COLORS[viewerColor]} />
                  </svg>
                )}
                {/* Opponent home-entry arrow (top center pointing DOWN) */}
                {viewRow === 0 && viewCol === 7 && (
                  <svg width="46%" height="46%" viewBox="0 0 12 12" aria-hidden="true">
                    <polygon points="1.5,2.5 10.5,2.5 6,10.5" fill={BOARD_COLORS[opponentColor]} />
                  </svg>
                )}
                {/* Left inactive entry arrow pointing RIGHT */}
                {viewRow === 7 && viewCol === 0 && (
                  <svg width="46%" height="46%" viewBox="0 0 12 12" aria-hidden="true">
                    <polygon points="2.5,1.5 10.5,6 2.5,10.5" fill={topLeftArrowColor} />
                  </svg>
                )}
                {/* Right inactive entry arrow pointing LEFT */}
                {viewRow === 7 && viewCol === 14 && (
                  <svg width="46%" height="46%" viewBox="0 0 12 12" aria-hidden="true">
                    <polygon points="9.5,1.5 1.5,6 9.5,10.5" fill={bottomRightArrowColor} />
                  </svg>
                )}
              </div>
            );
          })}
        </div>

        {/* BOTTOM-LEFT CORNER: ALWAYS VIEWER'S OWN HOME YARD!
            White tray uses inset: 12.5% (spans [0.75, 5.25] inside 6×6 cells),
            so exact pawn base centers (2.0, 4.0) map to 27.7778% and 72.2222%. */}
        <div className={`c-yard c-yard-pos-bl c-yard-${viewerColor}`}>
          <div className="c-yard-white">
            <div className={`c-pad c-pad-${viewerColor}`} style={{ left: '27.7778%', top: '27.7778%' }} />
            <div className={`c-pad c-pad-${viewerColor}`} style={{ left: '72.2222%', top: '27.7778%' }} />
            <div className={`c-pad c-pad-${viewerColor}`} style={{ left: '27.7778%', top: '72.2222%' }} />
            <div className={`c-pad c-pad-${viewerColor}`} style={{ left: '72.2222%', top: '72.2222%' }} />
          </div>
        </div>

        {/* TOP-RIGHT CORNER: ALWAYS OPPONENT'S HOME YARD! */}
        <div className={`c-yard c-yard-pos-tr c-yard-${opponentColor}`}>
          <div className="c-yard-white">
            <div className={`c-pad c-pad-${opponentColor}`} style={{ left: '27.7778%', top: '27.7778%' }} />
            <div className={`c-pad c-pad-${opponentColor}`} style={{ left: '72.2222%', top: '27.7778%' }} />
            <div className={`c-pad c-pad-${opponentColor}`} style={{ left: '27.7778%', top: '72.2222%' }} />
            <div className={`c-pad c-pad-${opponentColor}`} style={{ left: '72.2222%', top: '72.2222%' }} />
          </div>
        </div>

        {/* TOP-LEFT & BOTTOM-RIGHT: Rich Classic Emerald Green & Crimson Red Yards */}
        <div className={`c-yard c-yard-pos-tl c-yard-${topLeftInactive}-deco`}>
          <div className="c-yard-white">
            <div className={`c-pad c-pad-${topLeftInactive}-deco`} style={{ left: '27.7778%', top: '27.7778%' }} />
            <div className={`c-pad c-pad-${topLeftInactive}-deco`} style={{ left: '72.2222%', top: '27.7778%' }} />
            <div className={`c-pad c-pad-${topLeftInactive}-deco`} style={{ left: '27.7778%', top: '72.2222%' }} />
            <div className={`c-pad c-pad-${topLeftInactive}-deco`} style={{ left: '72.2222%', top: '72.2222%' }} />
          </div>
        </div>

        <div className={`c-yard c-yard-pos-br c-yard-${bottomRightInactive}-deco`}>
          <div className="c-yard-white">
            <div className={`c-pad c-pad-${bottomRightInactive}-deco`} style={{ left: '27.7778%', top: '27.7778%' }} />
            <div className={`c-pad c-pad-${bottomRightInactive}-deco`} style={{ left: '72.2222%', top: '27.7778%' }} />
            <div className={`c-pad c-pad-${bottomRightInactive}-deco`} style={{ left: '27.7778%', top: '72.2222%' }} />
            <div className={`c-pad c-pad-${bottomRightInactive}-deco`} style={{ left: '72.2222%', top: '72.2222%' }} />
          </div>
        </div>

        {/* Center Home Triangles (rich classic primary enamel colors, bottom = viewer, top = opponent) */}
        <div className="c-home-center">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" width="100%" height="100%" aria-hidden="true">
            {/* Left & Right inactive triangles */}
            <polygon
              points="0,0 50,50 0,100"
              fill={topLeftInactive === 'green' ? BOARD_COLORS.green : BOARD_COLORS.red}
              stroke="#2c1e16"
              strokeWidth="1.4"
            />
            <polygon
              points="100,0 100,100 50,50"
              fill={bottomRightInactive === 'green' ? BOARD_COLORS.green : BOARD_COLORS.red}
              stroke="#2c1e16"
              strokeWidth="1.4"
            />
            {/* Top = opponent, Bottom = viewer */}
            <polygon
              points="0,0 100,0 50,50"
              fill={BOARD_COLORS[opponentColor]}
              stroke="#2c1e16"
              strokeWidth="1.5"
            />
            <polygon
              points="0,100 100,100 50,50"
              fill={BOARD_COLORS[viewerColor]}
              stroke="#2c1e16"
              strokeWidth="1.5"
            />
            {/* Subtle handcrafted center brass medallion */}
            <circle cx="50" cy="50" r="6.5" fill="#f9fafb" stroke="#2c1e16" strokeWidth="1.5" />
            <circle cx="50" cy="50" r="3.4" fill="#c9a24b" />
          </svg>
        </div>

        {/* Physics Ripples & Capture Shockwaves (rotated to viewer perspective!) */}
        <div className="fx-layer" aria-hidden="true">
          <AnimatePresence>
            {effects.map((fx) => {
              const vc = toViewCoord({ row: fx.row, col: fx.col }, viewerColor);
              const leftPct = (vc.col + 0.5) * CELL_PCT;
              const topPct = (vc.row + 0.5) * CELL_PCT;
              if (fx.kind === 'capture') {
                const sparkAngles = [0, 45, 90, 135, 180, 225, 270, 315];
                return (
                  <div key={fx.id} className="fx-capture-group" style={{ left: `${leftPct}%`, top: `${topPct}%` }}>
                    <motion.span
                      className="fx-capture-ring"
                      style={{ left: '50%', top: '50%', borderColor: fx.color }}
                      initial={{ scale: 0.2, opacity: 1 }}
                      animate={{ scale: 2.5, opacity: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.48, ease: 'easeOut' }}
                    />
                    {sparkAngles.map((deg, idx) => {
                      const rad = (deg * Math.PI) / 180;
                      const dist = idx % 2 === 0 ? 34 : 26;
                      return (
                        <motion.span
                          key={deg}
                          className="fx-spark"
                          style={{
                            left: '50%',
                            top: '50%',
                            background: idx % 2 === 0 ? '#FFE169' : fx.color,
                          }}
                          initial={{ x: -3, y: -3, scale: 1.1, opacity: 1 }}
                          animate={{
                            x: Math.cos(rad) * dist - 3,
                            y: Math.sin(rad) * dist - 3,
                            scale: 0.15,
                            opacity: 0,
                          }}
                          transition={{ duration: 0.46, ease: 'easeOut' }}
                        />
                      );
                    })}
                  </div>
                );
              }
              if (fx.kind === 'home') {
                return (
                  <motion.span
                    key={fx.id}
                    className="fx-home-burst"
                    style={{ left: `${leftPct}%`, top: `${topPct}%`, background: fx.color }}
                    initial={{ scale: 0.3, opacity: 1 }}
                    animate={{ scale: 2.8, opacity: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.55, ease: 'easeOut' }}
                  />
                );
              }
              return (
                <motion.span
                  key={fx.id}
                  className="fx-ripple"
                  style={{ left: `${leftPct}%`, top: `${topPct}%`, borderColor: fx.color }}
                  initial={{ scale: 0.3, opacity: 0.8 }}
                  animate={{ scale: 1.55, opacity: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.3, ease: 'easeOut' }}
                />
              );
            })}
          </AnimatePresence>
        </div>

        {/* Teardrop Map-Pin Gotis Layer (STRICT STABLE DOM ORDER for buttery smooth step-by-step walk!) */}
        <div className="pin-layer">
          {renderedTokens.map((token) => {
            const isMovable =
              canMove &&
              token.color === currentTurn &&
              validSet.has(token.id) &&
              token.displayPos !== HOME_POSITION;
            const isAttacker = isMovable && captureSet.has(token.id);
            const isProtectedOnTrack =
              token.displayPos >= 0 &&
              token.displayPos < HOME_POSITION &&
              isSafePosition(token.color, token.displayPos);
            const isHopping = hoppingKey === token.key;
            const isSlidingBack = slidingBackKeys.has(token.key);
            const isDimmed = canMove && !isMovable && !isHopping && !isSlidingBack;
            const slot = stackLookup.get(token.key) ?? { dx: 0, dy: 0, scale: 1, idx: 0 };
            const { dx, dy, scale } =
              token.displayPos === HOME_POSITION
                ? { dx: 0, dy: 0, scale: 0.74 }
                : slot;

            const leftPct = (token.viewCoord.col + 0.5) * CELL_PCT + dx;
            const topPct = (token.viewCoord.row + 0.5) * CELL_PCT + dy;
            const zIndex = isHopping || isSlidingBack
              ? 60
              : isAttacker
                ? 52 + slot.idx
                : isMovable
                  ? 44 + slot.idx
                  : 14 + Math.min(14, Math.max(0, Math.round(token.viewCoord.row))) + slot.idx;
            const stepDurationSec = TOKEN_STEP_DURATION_MS / 1000;

            return (
              <button
                key={token.key}
                type="button"
                disabled={!isMovable}
                onClick={() => isMovable && onTokenClick(token.id)}
                className={`pin-btn ${isMovable ? 'movable' : ''} ${isAttacker ? 'attacker' : ''} ${isDimmed ? 'dimmed' : ''} ${isHopping ? 'hopping' : ''} ${isSlidingBack ? 'sliding-back' : ''}`}
                style={{
                  left: `${leftPct}%`,
                  top: `${topPct}%`,
                  width: `${7.4 * scale}%`,
                  height: `${8.51 * scale}%`,
                  zIndex,
                }}
                aria-label={`${token.color} goti ${token.id + 1}${isAttacker ? ' (can capture!)' : isMovable ? ' (tap to move)' : ''}`}
              >
                {isMovable && (
                  <span
                    className={`pin-orbit-ring ${isAttacker ? 'attacker' : `orbit-${token.color}`}`}
                    aria-hidden="true"
                  />
                )}
                <span
                  className={`pin-anchor-ring ${
                    isAttacker ? 'attacker-ring' : isMovable ? `movable-${token.color}` : ''
                  }`}
                />
                {isHopping ? (
                  <motion.span
                    key={`${token.key}-shadow-${hopSeq}`}
                    className="pin-shadow"
                    initial={{ scale: 1, opacity: 0.3 }}
                    animate={{ scale: [1, 1.38, 1], opacity: [0.3, 0.16, 0.38] }}
                    transition={{ duration: stepDurationSec, ease: 'easeInOut', times: [0, 0.5, 1] }}
                    aria-hidden="true"
                  />
                ) : (
                  <span className="pin-shadow" aria-hidden="true" />
                )}
                {isProtectedOnTrack && !isAttacker && (
                  <span className="pin-shield-dot" title="Safe cell — protected" aria-hidden="true" />
                )}
                {isHopping ? (
                  <motion.span
                    key={`${token.key}-hop-${hopSeq}`}
                    className="pin-body-wrap"
                    initial={{ y: 0, scale: 1 }}
                    animate={{ y: [0, -14, 0], scale: [1, 1.25, 1] }}
                    transition={{ duration: stepDurationSec, ease: 'easeInOut', times: [0, 0.5, 1] }}
                  >
                    <TeardropPinGoti color={token.color} />
                  </motion.span>
                ) : (
                  <span key={token.key} className="pin-body-wrap">
                    <TeardropPinGoti color={token.color} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </motion.div>
  );
}
