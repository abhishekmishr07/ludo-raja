import { getOpponent, isSafeTrackIndex, toGlobalTrackIndex } from './board';
import {
  BASE_POSITION,
  HOME_POSITION,
  LAST_TRACK_POSITION,
  START_POSITION,
} from './constants';
import type {
  CapturedTokenInfo,
  DiceValue,
  GameConfig,
  GameState,
  PlayerColor,
  TokenId,
} from './types';

export interface CaptureOpportunity {
  readonly tokenId: TokenId;
  readonly attackerColor: PlayerColor;
  readonly from: number;
  readonly to: number;
  readonly targetTrackIndex: number;
  readonly diceValue: DiceValue;
  readonly targets: readonly CapturedTokenInfo[];
}

export interface CaptureDetectionResult {
  readonly diceValue: DiceValue;
  readonly player: PlayerColor;
  readonly opportunities: readonly CaptureOpportunity[];
  readonly hasCapture: boolean;
  readonly hasMultipleCaptures: boolean;
  readonly totalCapturableTargets: number;
}

/**
 * Finds all legally capturable opponent tokens at `targetPosition` for `moverColor`.
 * Checks:
 * - Destination must be on the shared outer track (0..50 relative)
 * - Destination must NOT be a safe cell (start squares & star squares)
 * - Optional same-colour block rule: if `config.protectSameColorBlock` is true,
 *   2 or more opponent tokens stacked on the same square form a protected block
 *   and CANNOT be captured.
 */
export function findCapturableTargetsAt(
  state: GameState,
  moverColor: PlayerColor,
  targetPosition: number,
  config?: GameConfig,
): CapturedTokenInfo[] {
  if (targetPosition < START_POSITION || targetPosition > LAST_TRACK_POSITION) {
    return [];
  }

  const targetTrackIndex = toGlobalTrackIndex(moverColor, targetPosition);
  if (targetTrackIndex === null || isSafeTrackIndex(targetTrackIndex)) {
    return [];
  }

  const opponentColor = getOpponent(moverColor);
  const matching: CapturedTokenInfo[] = [];

  for (const oppToken of state.tokens[opponentColor]) {
    const oppTrackIndex = toGlobalTrackIndex(opponentColor, oppToken.position);
    if (oppTrackIndex !== null && oppTrackIndex === targetTrackIndex) {
      matching.push({
        color: opponentColor,
        tokenId: oppToken.id,
        fromTrackIndex: oppTrackIndex,
      });
    }
  }

  if (config?.protectSameColorBlock && matching.length >= 2) {
    return [];
  }

  return matching;
}

/**
 * Returns true if the opponent has a protected same-colour block (2+ stacked tokens)
 * anywhere strictly along the path between `from` and `to` (inclusive of `to`).
 */
export function isBlockedByOpponentWall(
  state: GameState,
  moverColor: PlayerColor,
  from: number,
  to: number,
  config?: GameConfig,
): boolean {
  if (!config?.protectSameColorBlock || from === BASE_POSITION) {
    return false;
  }

  const opponentColor = getOpponent(moverColor);
  const startStep = from + 1;
  for (let pos = startStep; pos <= to; pos += 1) {
    const trackIdx = toGlobalTrackIndex(moverColor, pos);
    if (trackIdx === null || isSafeTrackIndex(trackIdx)) continue;
    let oppCount = 0;
    for (const oppToken of state.tokens[opponentColor]) {
      if (toGlobalTrackIndex(opponentColor, oppToken.position) === trackIdx) {
        oppCount += 1;
      }
    }
    if (oppCount >= 2) return true;
  }
  return false;
}

/**
 * UNIVERSAL AUTOMATIC CAPTURE DETECTION
 * Inspects ALL FOUR gotis of `player` for ANY dice number (1, 2, 3, 4, 5, or 6)
 * and returns every legally executable capture opportunity.
 *
 * Never triggers merely because dice === 6; returns `hasCapture: true` ONLY
 * when at least one actual legal capture exists on the board.
 */
export function detectCaptureOpportunities(
  state: GameState,
  player: PlayerColor,
  diceValue: DiceValue,
  config?: GameConfig,
): CaptureDetectionResult {
  const opportunities: CaptureOpportunity[] = [];
  let totalTargets = 0;

  for (const token of state.tokens[player]) {
    // 1. Skip finished tokens
    if (token.position === HOME_POSITION) continue;

    // 2. Calculate destination & eligibility
    let destination: number;
    if (token.position === BASE_POSITION) {
      if (diceValue !== 6) continue;
      destination = START_POSITION; // Safe start square; still checked cleanly below
    } else {
      destination = token.position + diceValue;
      if (destination > HOME_POSITION) continue;
    }

    // 3. Path validation (block protection when enabled)
    if (isBlockedByOpponentWall(state, player, token.position, destination, config)) {
      continue;
    }

    // 4-6. Check safe zone + opponent occupancy + legal capturability
    const targets = findCapturableTargetsAt(state, player, destination, config);
    if (targets.length === 0) continue;

    const targetTrackIndex = toGlobalTrackIndex(player, destination);
    if (targetTrackIndex === null) continue;

    opportunities.push({
      tokenId: token.id,
      attackerColor: player,
      from: token.position,
      to: destination,
      targetTrackIndex,
      diceValue,
      targets,
    });
    totalTargets += targets.length;
  }

  return {
    diceValue,
    player,
    opportunities,
    hasCapture: opportunities.length > 0,
    hasMultipleCaptures: opportunities.length > 1,
    totalCapturableTargets: totalTargets,
  };
}

/**
 * Checks whether a specific token is currently protected (safe cell, home stretch,
 * finished, or part of a protected same-colour block when enabled).
 */
export function isTokenProtected(
  state: GameState,
  color: PlayerColor,
  tokenId: TokenId,
  config?: GameConfig,
): { protected: boolean; reason: 'base' | 'safe_cell' | 'home_path' | 'home' | 'block' | null } {
  const token = state.tokens[color][tokenId];
  if (token.position === BASE_POSITION) return { protected: true, reason: 'base' };
  if (token.position === HOME_POSITION) return { protected: true, reason: 'home' };
  if (token.position > LAST_TRACK_POSITION) return { protected: true, reason: 'home_path' };

  const trackIdx = toGlobalTrackIndex(color, token.position);
  if (trackIdx !== null && isSafeTrackIndex(trackIdx)) {
    return { protected: true, reason: 'safe_cell' };
  }

  if (config?.protectSameColorBlock && trackIdx !== null) {
    let stackCount = 0;
    for (const t of state.tokens[color]) {
      if (toGlobalTrackIndex(color, t.position) === trackIdx) {
        stackCount += 1;
      }
    }
    if (stackCount >= 2) return { protected: true, reason: 'block' };
  }

  return { protected: false, reason: null };
}
