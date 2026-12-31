import { getOpponent, isSafePosition, toGlobalTrackIndex } from './board';
import { HOME_POSITION, LAST_TRACK_POSITION, START_POSITION, TRACK_LENGTH } from './constants';
import { GameRuleError, type GameState, type MoveOption, type PlayerColor } from './types';

export const BOT_SCORE_CAPTURE = 100;
export const BOT_SCORE_HOME = 80;
export const BOT_SCORE_ENTER_SAFE = 50;
export const BOT_SCORE_LEAVE_SAFE = -30;
export const BOT_SCORE_ESCAPE_THREAT = 40;

/**
 * Returns true if any opponent token sits 1–6 steps behind `position` on the shared
 * outer track (meaning that opponent could capture this token on their next roll).
 */
export function isUnderOpponentThreat(
  state: GameState,
  color: PlayerColor,
  position: number,
): boolean {
  if (position < START_POSITION || position > LAST_TRACK_POSITION) {
    return false;
  }
  if (isSafePosition(color, position)) {
    return false;
  }

  const myGlobal = toGlobalTrackIndex(color, position);
  if (myGlobal === null) return false;

  const opponent = getOpponent(color);
  for (const oppToken of state.tokens[opponent]) {
    if (oppToken.position < START_POSITION || oppToken.position > LAST_TRACK_POSITION) {
      continue;
    }
    const oppGlobal = toGlobalTrackIndex(opponent, oppToken.position);
    if (oppGlobal === null) continue;

    // Distance clockwise from opponent to my token
    const distance = (myGlobal - oppGlobal + TRACK_LENGTH) % TRACK_LENGTH;
    if (distance >= 1 && distance <= 6) {
      return true;
    }
  }

  return false;
}

/**
 * Heuristic scoring matrix for intelligent Bot AI:
 * - Capture opponent goti:         +100
 * - Reach Home triangle (56):       +80
 * - Land on Star / Safe Zone:       +50
 * - Leave Safe Zone:                -30
 * - Escape opponent threat (1–6):   +40
 */
export function scoreBotMove(state: GameState, option: MoveOption, color: PlayerColor = state.currentTurn): number {
  let score = 0;

  if (option.captures.length > 0) {
    score += BOT_SCORE_CAPTURE * option.captures.length;
  }

  if (option.reachesHome) {
    score += BOT_SCORE_HOME;
  }

  const wasInBase = option.from === -1;
  const wasSafeOnBoard = !wasInBase && option.from >= START_POSITION && isSafePosition(color, option.from);
  const landsOnSafeTrack =
    !option.reachesHome &&
    option.to >= START_POSITION &&
    option.to <= LAST_TRACK_POSITION &&
    isSafePosition(color, option.to);

  if (landsOnSafeTrack) {
    score += BOT_SCORE_ENTER_SAFE;
  }

  if (wasSafeOnBoard && !option.reachesHome && !isSafePosition(color, option.to)) {
    score += BOT_SCORE_LEAVE_SAFE;
  }

  if (!wasInBase && isUnderOpponentThreat(state, color, option.from)) {
    const escapedThreat =
      option.reachesHome ||
      option.to > LAST_TRACK_POSITION ||
      isSafePosition(color, option.to) ||
      !isUnderOpponentThreat(state, color, option.to);
    if (escapedThreat) {
      score += BOT_SCORE_ESCAPE_THREAT;
    }
  }

  // Slight deterministic tie-breakers so equal-score options prefer active progress
  if (option.entersBoard) {
    score += 8;
  } else if (option.to === HOME_POSITION) {
    score += 2;
  } else {
    score += option.to * 0.1;
  }

  return score;
}

/** Picks the highest-scoring legal move for the Bot AI. */
export function pickBestBotMove(
  state: GameState,
  options: readonly MoveOption[],
  color: PlayerColor = state.currentTurn,
): MoveOption {
  if (options.length === 0) {
    throw new GameRuleError('MOVE_NOT_ALLOWED', 'No valid moves available for Bot AI.');
  }

  let best = options[0]!;
  let bestScore = scoreBotMove(state, best, color);

  for (let i = 1; i < options.length; i += 1) {
    const candidate = options[i]!;
    const candidateScore = scoreBotMove(state, candidate, color);
    if (
      candidateScore > bestScore ||
      (candidateScore === bestScore && candidate.tokenId < best.tokenId)
    ) {
      best = candidate;
      bestScore = candidateScore;
    }
  }

  return best;
}
