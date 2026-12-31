import { getOpponent, toGlobalTrackIndex } from './board';
import {
  detectCaptureOpportunities,
  isBlockedByOpponentWall,
  isTokenProtected,
} from './capture';
import {
  BASE_POSITION,
  HOME_POSITION,
  HOME_STRETCH_END,
  HOME_STRETCH_START,
  LAST_TRACK_POSITION,
  STAR_TRACK_INDEX_SET,
  START_POSITION,
  TRACK_LENGTH,
} from './constants';
import type { DiceValue, GameState, PlayerColor, PlayerTokens } from './types';

export interface PlayerRollContext {
  readonly color: PlayerColor;
  readonly tokens: PlayerTokens;
  readonly rollsWithoutSix?: number;
  /** @deprecated Prefer `rollsWithoutSix`. Kept for backward compatibility. */
  readonly turnsWithoutSix?: number;
  readonly consecutiveSixes?: number;
}

export interface BoardContext {
  readonly gotisInYard: number;
  readonly gotisFinished: number;
  readonly opponentFinished: number;
  readonly captureDistances: readonly DiceValue[];
  readonly safeStarDistances: readonly DiceValue[];
  readonly homeEntryDistances: readonly DiceValue[];
  readonly isInDanger: boolean;
}

export interface SmartDiceWeights {
  readonly weights: Record<DiceValue, number>;
  readonly context: BoardContext;
  readonly safetyNetActive: boolean;
  readonly jailbreakActive: boolean;
  readonly droughtReliefActive: boolean;
  readonly antiBurnActive: boolean;
  readonly comebackActive: boolean;
  readonly pityActive: boolean;
  readonly rubberBandActive: boolean;
  readonly captureNumbers: readonly DiceValue[];
}

export type DiceRandomIntFn = (maxExclusive: number) => number;

export const BASE_DICE_WEIGHT = 100;
export const JAILBREAK_SIX_BASE_WEIGHT = 150;
export const JAILBREAK_SIX_PER_ROLL_WEIGHT = 95;
export const JAILBREAK_SAFETY_NET_ROLLS = 7;
export const MIDGAME_DROUGHT_THRESHOLD = 4;
export const MIDGAME_DROUGHT_PER_ROLL_WEIGHT = 50;
export const MIDGAME_SAFETY_NET_ROLLS = 9;
export const ANTI_BURN_THIRD_SIX_WEIGHT = 65;
export const CAPTURE_BOOST_WEIGHT = 85;
export const SAFE_STAR_BOOST_WEIGHT = 65;
export const HOME_ENTRY_BOOST_WEIGHT = 40;
export const DANGER_ESCAPE_BOOST_WEIGHT = 25;
export const COMEBACK_FIVE_BOOST_WEIGHT = 30;
export const COMEBACK_SIX_BOOST_WEIGHT = 40;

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

/**
 * Unbiased CSPRNG integer in `[0, maxExclusive)` using Web Crypto `crypto.getRandomValues`
 * with rejection sampling to avoid modulo bias.
 */
function defaultCryptoRandomInt(maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 1) {
    return 0;
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const uint32Range = 0x100000000;
    const limit = uint32Range - (uint32Range % maxExclusive);
    const arr = new Uint32Array(1);
    let sample: number;
    do {
      crypto.getRandomValues(arr);
      sample = arr[0]!;
    } while (sample >= limit);
    return sample % maxExclusive;
  }
  return Math.floor(Math.random() * maxExclusive);
}

/**
 * Inspects the active player's current board state to compute tactical context
 * for weighted dice calculation.
 */
export function analyzeBoardContext(
  color: PlayerColor,
  gameState: GameState,
  tokensOverride?: PlayerTokens,
): BoardContext {
  const tokens = tokensOverride ?? gameState.tokens[color];
  const opponentColor = getOpponent(color);
  const opponentTokens = gameState.tokens[opponentColor];

  let gotisInYard = 0;
  let gotisFinished = 0;
  for (const token of tokens) {
    if (token.position === BASE_POSITION) gotisInYard += 1;
    else if (token.position === HOME_POSITION) gotisFinished += 1;
  }

  let opponentFinished = 0;
  for (const token of opponentTokens) {
    if (token.position === HOME_POSITION) opponentFinished += 1;
  }

  const effectiveState: GameState = tokensOverride
    ? {
        ...gameState,
        tokens: {
          ...gameState.tokens,
          [color]: tokensOverride,
        },
      }
    : gameState;

  const captureDistances: DiceValue[] = [];
  const safeStarSet = new Set<DiceValue>();
  const homeEntrySet = new Set<DiceValue>();

  for (const face of FACES) {
    const captureReport = detectCaptureOpportunities(effectiveState, color, face, effectiveState.config);
    if (captureReport.hasCapture) {
      captureDistances.push(face);
    }

    for (const token of tokens) {
      const pos = token.position;
      if (pos >= START_POSITION && pos <= LAST_TRACK_POSITION) {
        const dest = pos + face;
        if (dest <= LAST_TRACK_POSITION) {
          const destGlobal = toGlobalTrackIndex(color, dest);
          if (
            destGlobal !== null &&
            STAR_TRACK_INDEX_SET.has(destGlobal) &&
            !isBlockedByOpponentWall(effectiveState, color, pos, dest, effectiveState.config)
          ) {
            safeStarSet.add(face);
          }
        }
      } else if (pos >= HOME_STRETCH_START && pos <= HOME_STRETCH_END) {
        if (pos + face === HOME_POSITION) {
          homeEntrySet.add(face);
        }
      }
    }
  }

  const safeStarDistances = FACES.filter((face) => safeStarSet.has(face));
  const homeEntryDistances = FACES.filter((face) => homeEntrySet.has(face));

  let isInDanger = false;
  for (const token of tokens) {
    const pos = token.position;
    if (pos < START_POSITION || pos > LAST_TRACK_POSITION) continue;
    if (isTokenProtected(effectiveState, color, token.id, effectiveState.config).protected) continue;

    const myGlobal = toGlobalTrackIndex(color, pos);
    if (myGlobal === null) continue;

    for (const oppToken of opponentTokens) {
      if (oppToken.position < START_POSITION || oppToken.position > LAST_TRACK_POSITION) continue;
      const oppGlobal = toGlobalTrackIndex(opponentColor, oppToken.position);
      if (oppGlobal === null) continue;

      const distance = (myGlobal - oppGlobal + TRACK_LENGTH) % TRACK_LENGTH;
      if (distance >= 1 && distance <= 6) {
        isInDanger = true;
        break;
      }
    }
    if (isInDanger) break;
  }

  return {
    gotisInYard,
    gotisFinished,
    opponentFinished,
    captureDistances,
    safeStarDistances,
    homeEntryDistances,
    isInDanger,
  };
}

/**
 * Computes Context-Aware Weighted Dice probabilities inspired by Ludo King:
 * - Base weight: 100 for faces 1–6
 * - Gradual Jailbreak Boost (`gotisInYard === 4`): `weights[6] = 150 + rollsWithoutSix * 95`
 *   with hard safety-net return 6 at `rollsWithoutSix >= 7`
 * - Mid-Game Drought Relief (`gotisInYard < 4 && rollsWithoutSix >= 4`):
 *   `weights[6] += (rollsWithoutSix - 3) * 50`, safety-net at `rollsWithoutSix >= 9`
 * - Tactical boosts: capture (+85), safe star (+65), home entry (+40)
 * - Subtle danger escape (+25 on 4, 5, 6) & comeback (+30 on 5, +40 on 6 if behind by 2+ finished)
 * - Anti-Burn Drama (3rd six, `consecutiveSixes === 2`): `weights[6] = 65` (~11% chance)
 */
export function computeSmartDiceWeights(
  playerState: PlayerRollContext,
  gameState: GameState,
): SmartDiceWeights {
  const weights: Record<DiceValue, number> = {
    1: BASE_DICE_WEIGHT,
    2: BASE_DICE_WEIGHT,
    3: BASE_DICE_WEIGHT,
    4: BASE_DICE_WEIGHT,
    5: BASE_DICE_WEIGHT,
    6: BASE_DICE_WEIGHT,
  };

  const { color, tokens } = playerState;
  const rollsWithoutSix = Math.max(
    0,
    playerState.rollsWithoutSix ?? playerState.turnsWithoutSix ?? 0,
  );
  const consecutiveSixes = Math.max(
    0,
    playerState.consecutiveSixes ??
      gameState.consecutiveSixesByPlayer?.[color] ??
      (gameState.currentTurn === color ? gameState.consecutiveSixes : 0),
  );

  const context = analyzeBoardContext(color, gameState, tokens);
  const antiBurnActive = consecutiveSixes === 2;
  const safetyNetActive =
    !antiBurnActive &&
    ((context.gotisInYard === 4 && rollsWithoutSix >= JAILBREAK_SAFETY_NET_ROLLS) ||
      rollsWithoutSix >= MIDGAME_SAFETY_NET_ROLLS);

  let jailbreakActive = false;
  let droughtReliefActive = false;

  // 1. Gradual Jailbreak Boost / Mid-Game Drought Relief
  if (context.gotisInYard === 4) {
    jailbreakActive = true;
    weights[6] = JAILBREAK_SIX_BASE_WEIGHT + rollsWithoutSix * JAILBREAK_SIX_PER_ROLL_WEIGHT;
  } else if (rollsWithoutSix >= MIDGAME_DROUGHT_THRESHOLD) {
    droughtReliefActive = true;
    weights[6] += (rollsWithoutSix - (MIDGAME_DROUGHT_THRESHOLD - 1)) * MIDGAME_DROUGHT_PER_ROLL_WEIGHT;
  }

  // 2. Tactical Capture, Safe Star & Home Entry Boosts (each unique distance applied once)
  for (const dist of context.captureDistances) {
    weights[dist] += CAPTURE_BOOST_WEIGHT;
  }
  for (const dist of context.safeStarDistances) {
    weights[dist] += SAFE_STAR_BOOST_WEIGHT;
  }
  for (const dist of context.homeEntryDistances) {
    weights[dist] += HOME_ENTRY_BOOST_WEIGHT;
  }

  // 3. Subtle Danger Escape & Comeback
  if (context.isInDanger) {
    weights[4] += DANGER_ESCAPE_BOOST_WEIGHT;
    weights[5] += DANGER_ESCAPE_BOOST_WEIGHT;
    weights[6] += DANGER_ESCAPE_BOOST_WEIGHT;
  }

  const comebackActive = context.opponentFinished - context.gotisFinished >= 2;
  if (comebackActive) {
    weights[5] += COMEBACK_FIVE_BOOST_WEIGHT;
    weights[6] += COMEBACK_SIX_BOOST_WEIGHT;
  }

  // 4. Anti-Burn Drama (3rd consecutive 6): keep triple-six possible (~11%) but rare
  if (antiBurnActive) {
    weights[6] = ANTI_BURN_THIRD_SIX_WEIGHT;
  }

  return {
    weights,
    context,
    safetyNetActive,
    jailbreakActive,
    droughtReliefActive,
    antiBurnActive,
    comebackActive,
    pityActive: jailbreakActive || droughtReliefActive,
    rubberBandActive: comebackActive,
    captureNumbers: context.captureDistances,
  };
}

/**
 * Selects a dice face (1..6) using cumulative integer weights and the supplied RNG.
 */
export function selectWeightedDice(
  weights: Readonly<Record<DiceValue, number>>,
  randomInt: DiceRandomIntFn = defaultCryptoRandomInt,
): DiceValue {
  const cumulative: number[] = [];
  let totalWeight = 0;

  for (const face of FACES) {
    const w = Math.max(0, Math.round(weights[face]));
    totalWeight += w;
    cumulative.push(totalWeight);
  }

  if (totalWeight <= 0) {
    return (randomInt(FACES.length) + 1) as DiceValue;
  }

  const pick = randomInt(totalWeight);
  for (let i = 0; i < FACES.length; i += 1) {
    if (pick < cumulative[i]!) {
      return FACES[i]!;
    }
  }

  return 6;
}

/**
 * Primary Context-Aware Weighted Dice roller.
 * Uses `randomInt(maxExclusive)` mapped against cumulative weights:
 * - Server passes Node `crypto.randomInt(0, maxExclusive)`.
 * - Client defaults to Web Crypto `crypto.getRandomValues` with rejection sampling.
 */
export function rollSmartDice(
  playerState: PlayerRollContext,
  gameState: GameState,
  randomInt: DiceRandomIntFn = defaultCryptoRandomInt,
): DiceValue {
  const result = computeSmartDiceWeights(playerState, gameState);
  if (result.safetyNetActive) {
    return 6;
  }
  return selectWeightedDice(result.weights, randomInt);
}

/**
 * Backward-compatible wrapper around `rollSmartDice`.
 * Accepts an optional uniform `[0, 1)` RNG provider for deterministic testing.
 */
export function getSmartDiceRoll(
  playerState: PlayerRollContext,
  gameState: GameState,
  unitRandom?: () => number,
): DiceValue {
  if (!unitRandom) {
    return rollSmartDice(playerState, gameState, defaultCryptoRandomInt);
  }
  return rollSmartDice(playerState, gameState, (maxExclusive) => {
    const clamped = Math.min(0.999999999999, Math.max(0, unitRandom()));
    return Math.floor(clamped * maxExclusive);
  });
}
