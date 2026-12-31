import { getOpponent } from './board';
import { detectCaptureOpportunities } from './capture';
import { BASE_POSITION, HOME_POSITION } from './constants';
import type { DiceValue, GameState, PlayerColor, PlayerTokens } from './types';

export interface PlayerRollContext {
  readonly color: PlayerColor;
  readonly tokens: PlayerTokens;
  readonly turnsWithoutSix: number;
}

export interface SmartDiceWeights {
  readonly weights: Record<DiceValue, number>;
  readonly pityActive: boolean;
  readonly rubberBandActive: boolean;
  readonly captureNumbers: readonly DiceValue[];
}

const FACES: readonly DiceValue[] = [1, 2, 3, 4, 5, 6];

/** Progress score for a player: base = 0, track = pos + 1, home = 57. */
export function calculatePlayerProgressScore(tokens: PlayerTokens): number {
  let score = 0;
  for (const token of tokens) {
    if (token.position === BASE_POSITION) continue;
    if (token.position === HOME_POSITION) {
      score += HOME_POSITION + 1;
    } else {
      score += token.position + 1;
    }
  }
  return score;
}

function defaultUnitRandom(): number {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return arr[0]! / 0x100000000;
  }
  return Math.random();
}

/**
 * Computes dynamic weighted probabilities for the next roll while keeping
 * core Ludo rules intact (including 3-consecutive-6 cancellation).
 *
 * - Pity Timer: 4+ turns without a 6 OR all unfinished tokens trapped in base -> 6 boosted to 40%–60%
 * - Rubber-Banding: lagging player receives a gentle boost on 5 and 6 to keep matches close
 * - Action / Capture Boost: exact rolls (1–6) that capture an opponent token get boosted weight
 */
export function computeSmartDiceWeights(
  playerState: PlayerRollContext,
  gameState: GameState,
): SmartDiceWeights {
  const weights: Record<DiceValue, number> = {
    1: 10,
    2: 10,
    3: 10,
    4: 10,
    5: 10,
    6: 10,
  };

  const { color, tokens, turnsWithoutSix } = playerState;
  const opponentColor = getOpponent(color);

  const hasActiveOnTrack = tokens.some(
    (t) => t.position !== BASE_POSITION && t.position !== HOME_POSITION,
  );
  const allRemainingInBase = !hasActiveOnTrack && tokens.some((t) => t.position === BASE_POSITION);

  // 1. Pity Timer: if 4+ turns passed without a 6 OR all tokens are stuck in base
  let pityActive = false;
  let targetSixShare = 0;

  if (turnsWithoutSix >= 4 || allRemainingInBase) {
    pityActive = true;
    if (allRemainingInBase && turnsWithoutSix >= 6) {
      targetSixShare = 0.60;
    } else if (allRemainingInBase && turnsWithoutSix >= 4) {
      targetSixShare = 0.52;
    } else if (allRemainingInBase) {
      targetSixShare = 0.42;
    } else if (turnsWithoutSix >= 7) {
      targetSixShare = 0.58;
    } else if (turnsWithoutSix >= 5) {
      targetSixShare = 0.48;
    } else {
      targetSixShare = 0.40;
    }
  }

  // 2. Rubber-Banding: slight boost on 5 & 6 for the lagging player
  const myProgress = calculatePlayerProgressScore(tokens);
  const oppProgress = calculatePlayerProgressScore(gameState.tokens[opponentColor]);
  const deficit = oppProgress - myProgress;
  let rubberBandActive = false;

  if (deficit >= 12) {
    rubberBandActive = true;
    const boost = Math.min(7, Math.floor(deficit / 10) * 1.5 + 1.5);
    weights[5] += boost;
    weights[6] += boost * 1.35;
  }

  // 3. Action / Capture Boost: boost exact dice values (1–6) that capture an opponent
  const captureNumbers: DiceValue[] = [];
  if (hasActiveOnTrack) {
    for (const face of FACES) {
      const report = detectCaptureOpportunities(gameState, color, face, gameState.config);
      if (report.hasCapture) {
        captureNumbers.push(face);
        weights[face] += face === 6 ? 6 : 8;
      }
    }
  }

  // Normalize pity timer so P(6) genuinely lands in the configured 40%–60% window
  if (pityActive) {
    const nonSixSum = weights[1] + weights[2] + weights[3] + weights[4] + weights[5];
    const desiredSixWeight = (targetSixShare / (1 - targetSixShare)) * nonSixSum;
    weights[6] = Math.max(weights[6], desiredSixWeight);
  }

  // Never artificially feed a 3rd consecutive 6 — keep classic triple-six drama authentic
  if (gameState.consecutiveSixes >= 2 && gameState.currentTurn === color) {
    weights[6] = Math.min(weights[6], 8);
  }

  return { weights, pityActive, rubberBandActive, captureNumbers };
}

/**
 * Dynamic weighted dice roller ("Ludo King" style anti-frustration & drama engine).
 * Accepts an optional uniform `[0, 1)` RNG provider (server passes Node `crypto.randomInt`).
 */
export function getSmartDiceRoll(
  playerState: PlayerRollContext,
  gameState: GameState,
  unitRandom: () => number = defaultUnitRandom,
): DiceValue {
  const { weights } = computeSmartDiceWeights(playerState, gameState);
  let totalWeight = 0;
  for (const face of FACES) {
    totalWeight += weights[face];
  }

  let threshold = unitRandom() * totalWeight;
  for (const face of FACES) {
    threshold -= weights[face];
    if (threshold <= 0) {
      return face;
    }
  }

  return 6;
}
