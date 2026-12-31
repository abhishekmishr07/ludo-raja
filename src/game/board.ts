import {
  BASE_POSITION,
  HOME_POSITION,
  HOME_STRETCH_END,
  HOME_STRETCH_START,
  LAST_TRACK_POSITION,
  SAFE_TRACK_INDEX_SET,
  START_TRACK_INDEX,
  TRACK_LENGTH,
} from './constants';
import type { GridCoord, PlayerColor, TokenId } from './types';

/**
 * Clockwise 52-square outer track on a 15x15 Ludo board.
 * Index 0  = Blue start (6, 1) — top-left arm
 * Index 13 = Inactive top-right start (1, 8)
 * Index 26 = Yellow start (8, 13) — bottom-right arm (opposite corner)
 * Index 39 = Inactive bottom-left start (13, 6)
 */
export const MAIN_TRACK_COORDS: readonly GridCoord[] = [
  // 0..4: Left arm top row, moving right toward center
  { row: 6, col: 1 },
  { row: 6, col: 2 },
  { row: 6, col: 3 },
  { row: 6, col: 4 },
  { row: 6, col: 5 },
  // 5..10: Top arm left col, moving up
  { row: 5, col: 6 },
  { row: 4, col: 6 },
  { row: 3, col: 6 },
  { row: 2, col: 6 }, // 8: star
  { row: 1, col: 6 },
  { row: 0, col: 6 },
  // 11..12: Top arm turn right
  { row: 0, col: 7 },
  { row: 0, col: 8 },
  // 13..17: Top arm right col, moving down
  { row: 1, col: 8 }, // 13: start (safe)
  { row: 2, col: 8 },
  { row: 3, col: 8 },
  { row: 4, col: 8 },
  { row: 5, col: 8 },
  // 18..23: Right arm top row, moving right
  { row: 6, col: 9 },
  { row: 6, col: 10 },
  { row: 6, col: 11 },
  { row: 6, col: 12 }, // 21: star
  { row: 6, col: 13 },
  { row: 6, col: 14 },
  // 24..25: Right arm turn down (24 is Yellow home stretch entry)
  { row: 7, col: 14 },
  { row: 8, col: 14 },
  // 26..30: Right arm bottom row, moving left toward center
  { row: 8, col: 13 }, // 26: Yellow start (safe)
  { row: 8, col: 12 },
  { row: 8, col: 11 },
  { row: 8, col: 10 },
  { row: 8, col: 9 },
  // 31..36: Bottom arm right col, moving down
  { row: 9, col: 8 },
  { row: 10, col: 8 },
  { row: 11, col: 8 },
  { row: 12, col: 8 }, // 34: star
  { row: 13, col: 8 },
  { row: 14, col: 8 },
  // 37..38: Bottom arm turn left
  { row: 14, col: 7 },
  { row: 14, col: 6 },
  // 39..43: Bottom arm left col, moving up
  { row: 13, col: 6 }, // 39: start (safe)
  { row: 12, col: 6 },
  { row: 11, col: 6 },
  { row: 10, col: 6 },
  { row: 9, col: 6 },
  // 44..49: Left arm bottom row, moving left
  { row: 8, col: 5 },
  { row: 8, col: 4 },
  { row: 8, col: 3 },
  { row: 8, col: 2 }, // 47: star
  { row: 8, col: 1 },
  { row: 8, col: 0 },
  // 50..51: Left arm turn up (50 is Blue home stretch entry)
  { row: 7, col: 0 },
  { row: 6, col: 0 },
] as const;

/** Private 5-square home stretches (positions 51..55) */
export const HOME_STRETCH_COORDS: Readonly<Record<PlayerColor, readonly GridCoord[]>> = {
  blue: [
    { row: 7, col: 1 },
    { row: 7, col: 2 },
    { row: 7, col: 3 },
    { row: 7, col: 4 },
    { row: 7, col: 5 },
  ],
  yellow: [
    { row: 7, col: 13 },
    { row: 7, col: 12 },
    { row: 7, col: 11 },
    { row: 7, col: 10 },
    { row: 7, col: 9 },
  ],
};

export const HOME_CENTER_COORD: GridCoord = { row: 7, col: 7 };

/** Home resting triangle coordinates (position 56) */
export const HOME_FINAL_COORDS: Readonly<Record<PlayerColor, GridCoord>> = {
  blue: { row: 7, col: 6 },
  yellow: { row: 7, col: 8 },
};

/** Four resting slots inside each player's 6x6 corner yard (position -1) */
export const BASE_YARD_COORDS: Readonly<
  Record<PlayerColor, readonly [GridCoord, GridCoord, GridCoord, GridCoord]>
> = {
  blue: [
    { row: 1.5, col: 1.5 },
    { row: 1.5, col: 3.5 },
    { row: 3.5, col: 1.5 },
    { row: 3.5, col: 3.5 },
  ],
  yellow: [
    { row: 10.5, col: 10.5 },
    { row: 10.5, col: 12.5 },
    { row: 12.5, col: 10.5 },
    { row: 12.5, col: 12.5 },
  ],
};

export function getOpponent(color: PlayerColor): PlayerColor {
  return color === 'blue' ? 'yellow' : 'blue';
}

/**
 * Converts a player's relative position (0..50) to the shared 0..51 outer track index.
 * Returns null if the token is in base (-1), home stretch (51..55), or home (56).
 */
export function toGlobalTrackIndex(color: PlayerColor, position: number): number | null {
  if (position < 0 || position > LAST_TRACK_POSITION) {
    return null;
  }
  return (START_TRACK_INDEX[color] + position) % TRACK_LENGTH;
}

export function isSafeTrackIndex(trackIndex: number): boolean {
  return SAFE_TRACK_INDEX_SET.has(trackIndex);
}

export function isSafePosition(color: PlayerColor, position: number): boolean {
  if (position === BASE_POSITION || position >= HOME_STRETCH_START) {
    return true;
  }
  const trackIndex = toGlobalTrackIndex(color, position);
  return trackIndex !== null ? isSafeTrackIndex(trackIndex) : false;
}

export function getTokenCoord(color: PlayerColor, tokenId: TokenId, position: number): GridCoord {
  if (position === BASE_POSITION) {
    return BASE_YARD_COORDS[color][tokenId];
  }
  if (position >= 0 && position <= LAST_TRACK_POSITION) {
    const trackIndex = toGlobalTrackIndex(color, position);
    if (trackIndex === null) {
      throw new RangeError(`Unexpected track index for ${color} at position ${position}`);
    }
    const coord = MAIN_TRACK_COORDS[trackIndex];
    if (!coord) {
      throw new RangeError(`Missing main track coordinate at index ${trackIndex}`);
    }
    return coord;
  }
  if (position >= HOME_STRETCH_START && position <= HOME_STRETCH_END) {
    const coord = HOME_STRETCH_COORDS[color][position - HOME_STRETCH_START];
    if (!coord) {
      throw new RangeError(`Missing home stretch coordinate for ${color} at position ${position}`);
    }
    return coord;
  }
  if (position === HOME_POSITION) {
    return HOME_FINAL_COORDS[color];
  }
  throw new RangeError(`Invalid token position: ${position}`);
}

/**
 * Returns every intermediate relative position a token hops through (excluding `from`, including `to`).
 * For leaving base (-1 -> 0), returns [0].
 */
export function getStepPathPositions(from: number, to: number): number[] {
  if (from === BASE_POSITION && to === 0) {
    return [0];
  }
  const steps: number[] = [];
  for (let pos = from + 1; pos <= to; pos += 1) {
    steps.push(pos);
  }
  return steps;
}

export function getStepPathCoords(
  color: PlayerColor,
  tokenId: TokenId,
  from: number,
  to: number,
): GridCoord[] {
  return getStepPathPositions(from, to).map((pos) => getTokenCoord(color, tokenId, pos));
}

export function getCoordKey(coord: GridCoord): string {
  return `${coord.row},${coord.col}`;
}
