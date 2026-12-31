import crypto from 'node:crypto';
import {
  GameRuleError,
  isValidDiceValue,
  rollSmartDice,
  type DiceValue,
  type GameState,
  type PlayerColor,
} from '../src/game/index.ts';

export interface ServerPlayerDiceTracking {
  readonly rollsWithoutSix: number;
  readonly consecutiveSixes: number;
}

/**
 * Generates a single cryptographically secure, uniformly distributed dice value (1..6).
 * Uses Node.js `crypto.randomInt(1, 7)`.
 */
export function rollFairDice(): DiceValue {
  const value = crypto.randomInt(1, 7);
  if (!isValidDiceValue(value)) {
    throw new GameRuleError(
      'INVALID_DICE_VALUE',
      `Server RNG produced out-of-range dice value: ${String(value)}`,
    );
  }
  return value;
}

/** CSPRNG integer in `[0, maxExclusive)` backed by Node `crypto.randomInt`. */
function cryptoRandomInt(maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 1) {
    return 0;
  }
  return crypto.randomInt(0, maxExclusive);
}

/**
 * Generates a server-authoritative Context-Aware Weighted Dice roll ("Ludo King" style):
 * - Gradual jailbreak ramp when all 4 tokens are in yard (safety-net 6 at 7+)
 * - Mid-game drought relief at 4+ rolls without a 6 (safety-net 6 at 9+)
 * - Anti-burn reduction on 3rd consecutive 6 (~11% chance)
 * - Tactical boosts for captures, safe stars, home stretch finishes, danger escape & comeback
 * - Final selection uses Node `crypto.randomInt` against cumulative integer weights
 */
export function rollSmartServerDice(
  color: PlayerColor,
  gameState: GameState,
  tracking?: ServerPlayerDiceTracking,
): DiceValue {
  const rollsWithoutSix =
    tracking?.rollsWithoutSix ??
    gameState.rollsWithoutSix?.[color] ??
    gameState.turnsWithoutSix?.[color] ??
    0;
  const consecutiveSixes =
    tracking?.consecutiveSixes ??
    gameState.consecutiveSixesByPlayer?.[color] ??
    (gameState.currentTurn === color ? gameState.consecutiveSixes : 0);

  const value = rollSmartDice(
    {
      color,
      tokens: gameState.tokens[color],
      rollsWithoutSix,
      consecutiveSixes,
    },
    gameState,
    cryptoRandomInt,
  );
  if (!isValidDiceValue(value)) {
    throw new GameRuleError(
      'INVALID_DICE_VALUE',
      `Server smart dice produced out-of-range value: ${String(value)}`,
    );
  }
  return value;
}
