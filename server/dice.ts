import crypto from 'node:crypto';
import {
  GameRuleError,
  getSmartDiceRoll,
  isValidDiceValue,
  type DiceValue,
  type GameState,
  type PlayerColor,
} from '../src/game/index.ts';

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

/** High-resolution CSPRNG uniform random float in `[0, 1)`. */
function cryptoUnitRandom(): number {
  return crypto.randomInt(0, 0x10000000) / 0x10000000;
}

/**
 * Generates a server-authoritative dynamic weighted dice roll ("Ludo King" style):
 * - Pity timer (4+ turns without a 6, or all remaining tokens in base)
 * - Rubber-banding for lagging players
 * - Action / capture boost when 1–6 steps behind an opponent
 */
export function rollSmartServerDice(color: PlayerColor, gameState: GameState): DiceValue {
  const value = getSmartDiceRoll(
    {
      color,
      tokens: gameState.tokens[color],
      turnsWithoutSix: gameState.turnsWithoutSix?.[color] ?? 0,
    },
    gameState,
    cryptoUnitRandom,
  );
  if (!isValidDiceValue(value)) {
    throw new GameRuleError(
      'INVALID_DICE_VALUE',
      `Server smart dice produced out-of-range value: ${String(value)}`,
    );
  }
  return value;
}
