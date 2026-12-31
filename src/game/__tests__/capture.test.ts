import { describe, expect, it } from 'vitest';
import {
  SAFE_TRACK_INDICES,
  START_TRACK_INDEX,
  TRACK_LENGTH,
  createInitialGame,
  detectCaptureOpportunities,
  isTokenProtected,
  rollDice,
  type DiceValue,
  type GameConfig,
  type GameState,
  type PlayerColor,
  type PlayerTokens,
} from '../index';

function withTokens(
  blue: [number, number, number, number],
  yellow: [number, number, number, number],
  config?: GameConfig,
): GameState {
  const mk = (color: PlayerColor, positions: [number, number, number, number]): PlayerTokens => [
    { id: 0, color, position: positions[0] },
    { id: 1, color, position: positions[1] },
    { id: 2, color, position: positions[2] },
    { id: 3, color, position: positions[3] },
  ];
  return {
    ...createInitialGame({ now: 0, config }),
    tokens: {
      blue: mk('blue', blue),
      yellow: mk('yellow', yellow),
    },
  };
}

describe('Universal Automatic Capture Detection (Dice 1, 2, 3, 4, 5, 6)', () => {
  it.each([1, 2, 3, 4, 5, 6] as DiceValue[])(
    'detects capture opportunity accurately when dice rolls %i',
    (dice) => {
      // Pick target global track square 10 (guaranteed non-safe!)
      const targetGlobal = 10;
      const blueFrom = targetGlobal - dice; // Blue starts at global 0
      const yellowPos = (targetGlobal - START_TRACK_INDEX.yellow + TRACK_LENGTH) % TRACK_LENGTH;

      const state = withTokens([blueFrom, -1, -1, -1], [yellowPos, -1, -1, -1]);
      const report = detectCaptureOpportunities(state, 'blue', dice);

      expect(report.hasCapture).toBe(true);
      expect(report.hasMultipleCaptures).toBe(false);
      expect(report.opportunities).toHaveLength(1);
      expect(report.opportunities[0]).toMatchObject({
        tokenId: 0,
        attackerColor: 'blue',
        from: blueFrom,
        to: targetGlobal,
        targetTrackIndex: targetGlobal,
        diceValue: dice,
      });
      expect(report.opportunities[0]!.targets).toHaveLength(1);

      // Must NOT auto-play when a capture opportunity exists (let player see popup & strike!)
      const rollRes = rollDice(state, dice, { now: 100, autoPlaySingleMove: true });
      expect(rollRes.captureOpportunities).toHaveLength(1);
      expect(rollRes.shouldAutoPlayTokenId).toBeNull();
      expect(rollRes.autoMoveResult).toBeNull();
      expect(rollRes.state.phase).toBe('moving');
    },
  );

  it('detects 3 simultaneous capture opportunities on a single roll of 4', () => {
    // Blue targets: global 5, 11, 18 (all non-safe!)
    // Yellow positions corresponding to global 5, 11, 18:
    const toYellow = (g: number) => (g - START_TRACK_INDEX.yellow + TRACK_LENGTH) % TRACK_LENGTH;
    const state = withTokens(
      [1, 7, 14, 25], // tokens 0,1,2 can capture on +4; token 3 cannot
      [toYellow(5), toYellow(11), toYellow(18), -1],
    );

    const report = detectCaptureOpportunities(state, 'blue', 4);
    expect(report.hasCapture).toBe(true);
    expect(report.hasMultipleCaptures).toBe(true);
    expect(report.opportunities.map((o) => o.tokenId)).toEqual([0, 1, 2]);
    expect(report.totalCapturableTargets).toBe(3);

    const rollRes = rollDice(state, 4, { now: 100, autoPlaySingleMove: true });
    expect(rollRes.captureOpportunities).toHaveLength(3);
    expect(rollRes.shouldAutoPlayTokenId).toBeNull();
  });

  it('does NOT trigger capture popup merely because dice shows 6', () => {
    const state = withTokens([-1, -1, -1, -1], [5, 10, 15, 20]);
    const report = detectCaptureOpportunities(state, 'blue', 6);
    expect(report.hasCapture).toBe(false);
    expect(report.opportunities).toEqual([]);

    const rollRes = rollDice(state, 6, { now: 100, autoPlaySingleMove: true });
    expect(rollRes.captureOpportunities).toEqual([]);
    // With no captures and all gotis in base, auto-moves 1st goti out seamlessly!
    expect(rollRes.shouldAutoPlayTokenId).toBe(0);
  });

  it('never reports a capture on ANY safe cell (start or star square)', () => {
    for (const safeGlobal of SAFE_TRACK_INDICES) {
      const blueFrom = safeGlobal - 2;
      if (blueFrom < 0) continue;
      const yellowPos = (safeGlobal - START_TRACK_INDEX.yellow + TRACK_LENGTH) % TRACK_LENGTH;
      const state = withTokens([blueFrom, -1, -1, -1], [yellowPos, -1, -1, -1]);

      const report = detectCaptureOpportunities(state, 'blue', 2);
      expect(report.hasCapture).toBe(false);
      expect(isTokenProtected(state, 'yellow', 0)).toEqual({ protected: true, reason: 'safe_cell' });
    }
  });

  it('respects configurable same-colour block protection rule', () => {
    const toYellow = (g: number) => (g - START_TRACK_INDEX.yellow + TRACK_LENGTH) % TRACK_LENGTH;
    // Two stacked yellow tokens on non-safe global 10
    const protectedState = withTokens(
      [6, -1, -1, -1],
      [toYellow(10), toYellow(10), -1, -1],
      { protectSameColorBlock: true },
    );

    expect(detectCaptureOpportunities(protectedState, 'blue', 4, { protectSameColorBlock: true }).hasCapture).toBe(false);
    expect(isTokenProtected(protectedState, 'yellow', 0, { protectSameColorBlock: true })).toEqual({
      protected: true,
      reason: 'block',
    });
    // Cannot pass through opponent wall with dice 5 either
    const rollRes = rollDice(protectedState, 5, { now: 100 });
    expect(rollRes.validMoves).toEqual([]);
    expect(rollRes.turnPassed).toBe(true);

    // Classic mode (default false): both stacked tokens are capturable!
    const classicState = withTokens([6, -1, -1, -1], [toYellow(10), toYellow(10), -1, -1], {
      protectSameColorBlock: false,
    });
    const classicReport = detectCaptureOpportunities(classicState, 'blue', 4, {
      protectSameColorBlock: false,
    });
    expect(classicReport.hasCapture).toBe(true);
    expect(classicReport.opportunities[0]!.targets).toHaveLength(2);
  });

  it('marks home-stretch and finished tokens as protected', () => {
    const state = withTokens([52, 56, -1, 10], [-1, -1, -1, -1]);
    expect(isTokenProtected(state, 'blue', 0)).toEqual({ protected: true, reason: 'home_path' });
    expect(isTokenProtected(state, 'blue', 1)).toEqual({ protected: true, reason: 'home' });
    expect(isTokenProtected(state, 'blue', 2)).toEqual({ protected: true, reason: 'base' });
    expect(isTokenProtected(state, 'blue', 3)).toEqual({ protected: false, reason: null });
  });
});
