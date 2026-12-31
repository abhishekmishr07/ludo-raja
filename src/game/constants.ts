import type { PlayerColor } from './types';

export const BOARD_SIZE = 15;
export const TRACK_LENGTH = 52;
export const HOME_STRETCH_LENGTH = 5;

/** Token position values (relative to each player's journey) */
export const BASE_POSITION = -1;
export const START_POSITION = 0;
export const LAST_TRACK_POSITION = 50; // Step before entering home stretch
export const HOME_STRETCH_START = 51;
export const HOME_STRETCH_END = 55;
export const HOME_POSITION = 56; // Center home (exact roll required)

export const TOKENS_PER_PLAYER = 4;
export const QUICK_MODE_TOKENS_TO_WIN = 2;
export const MAX_CONSECUTIVE_SIXES = 3;

export const TURN_DURATION_MS = 15_000;
export const BOT_THINK_DELAY_MS = 600;
export const DISCONNECT_TIMEOUT_MS = 60_000;

export const PLAYER_COLORS: readonly PlayerColor[] = ['blue', 'yellow'] as const;

/** Starting index on the shared 52-square outer track (opposite corners) */
export const START_TRACK_INDEX: Record<PlayerColor, number> = {
  blue: 0,
  yellow: 26,
};

/**
 * All 4 quadrant start squares on the classic 15x15 Ludo board.
 * Active player starts are 0 (blue) and 26 (yellow).
 * 13 and 39 are the inactive corner start squares, also marked safe.
 */
export const ALL_START_TRACK_INDICES: readonly number[] = [0, 13, 26, 39] as const;

/** Classic star squares (8 steps clockwise after each quadrant start) */
export const STAR_TRACK_INDICES: readonly number[] = [8, 21, 34, 47] as const;

/** Union of all safe squares (start squares + star squares) */
export const SAFE_TRACK_INDICES: readonly number[] = [0, 8, 13, 21, 26, 34, 39, 47] as const;

export const SAFE_TRACK_INDEX_SET: ReadonlySet<number> = new Set(SAFE_TRACK_INDICES);
export const STAR_TRACK_INDEX_SET: ReadonlySet<number> = new Set(STAR_TRACK_INDICES);
export const ACTIVE_START_INDEX_SET: ReadonlySet<number> = new Set([
  START_TRACK_INDEX.blue,
  START_TRACK_INDEX.yellow,
]);
