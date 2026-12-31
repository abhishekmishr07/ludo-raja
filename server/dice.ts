import crypto from 'node:crypto';
import { GameRuleError, isValidDiceValue, type DiceValue } from '../src/game/index.ts';

/**
 * Generates a single cryptographically secure, uniformly distributed dice value (1..6).
 *
 * Uses Node.js `crypto.randomInt(1, 7)` (inclusive lower bound 1, exclusive upper bound 7),
 * which internally uses rejection sampling to avoid modulo bias.
 *
 * - Equal 1/6 probability for every face (1, 2, 3, 4, 5, 6)
 * - Strictly independent on every call (no pity timers, streaks, boosts, or player state)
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
