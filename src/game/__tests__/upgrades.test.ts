import { describe, expect, it } from 'vitest';
import {
  BASE_POSITION,
  BOT_SCORE_CAPTURE,
  BOT_SCORE_ENTER_SAFE,
  BOT_SCORE_ESCAPE_THREAT,
  BOT_SCORE_HOME,
  BOT_SCORE_LEAVE_SAFE,
  BOT_THINK_DELAY_MS,
  START_POSITION,
  TURN_DURATION_MS,
  applyMove,
  calculatePlayerProgressScore,
  computeSmartDiceWeights,
  computeValidMoveOptions,
  createInitialGame,
  getRequiredHomeCount,
  getSmartDiceRoll,
  isUnderOpponentThreat,
  pickBestBotMove,
  rollDice,
  scoreBotMove,
  type GameState,
  type PlayerColor,
  type PlayerTokens,
} from '../index';

function withPositions(
  base: GameState,
  blue: [number, number, number, number],
  yellow: [number, number, number, number],
  overrides?: Partial<GameState>,
): GameState {
  const mk = (color: PlayerColor, positions: [number, number, number, number]): PlayerTokens => [
    { id: 0, color, position: positions[0] },
    { id: 1, color, position: positions[1] },
    { id: 2, color, position: positions[2] },
    { id: 3, color, position: positions[3] },
  ];
  return {
    ...base,
    tokens: {
      blue: mk('blue', blue),
      yellow: mk('yellow', yellow),
    },
    ...overrides,
  };
}

describe('Context-Aware Weighted Dice Algorithm (getSmartDiceRoll)', () => {
  it('applies gradual jailbreak boost when all 4 tokens are in yard and mid-game drought relief at 4+', () => {
    const start = createInitialGame({ now: 0 });
    const jailbreak0 = computeSmartDiceWeights(
      { color: 'blue', tokens: start.tokens.blue, rollsWithoutSix: 0 },
      start,
    );
    expect(jailbreak0.jailbreakActive).toBe(true);
    expect(jailbreak0.safetyNetActive).toBe(false);
    expect(jailbreak0.weights[6]).toBe(150);

    const jailbreak2 = computeSmartDiceWeights(
      { color: 'blue', tokens: start.tokens.blue, rollsWithoutSix: 2 },
      start,
    );
    expect(jailbreak2.weights[6]).toBe(340);

    // Mid-game with Yellow safely far away (global 46) and 5 rolls without a 6
    const midGame = withPositions(start, [10, -1, -1, -1], [20, -1, -1, -1]);
    const droughtWeights = computeSmartDiceWeights(
      { color: 'blue', tokens: midGame.tokens.blue, rollsWithoutSix: 5 },
      midGame,
    );
    expect(droughtWeights.droughtReliefActive).toBe(true);
    expect(droughtWeights.pityActive).toBe(true);
    expect(droughtWeights.weights[6]).toBe(200);
    const totalDroughtW = Object.values(droughtWeights.weights).reduce((a, b) => a + b, 0);
    const droughtSixProb = droughtWeights.weights[6] / totalDroughtW;
    expect(droughtSixProb).toBeCloseTo(200 / 700, 4);

    // Empirical check across 10,000 mid-game drought rolls
    let sixCount = 0;
    const N = 10_000;
    for (let i = 0; i < N; i += 1) {
      const r = getSmartDiceRoll(
        { color: 'blue', tokens: midGame.tokens.blue, rollsWithoutSix: 5 },
        midGame,
      );
      if (r === 6) sixCount += 1;
    }
    const empirical = sixCount / N;
    expect(empirical).toBeGreaterThan(0.25);
    expect(empirical).toBeLessThan(0.32);
  });

  it('applies subtle comeback boost on 5 (+30) and 6 (+40) when trailing by 2+ finished tokens', () => {
    const state = withPositions(
      createInitialGame({ now: 0 }),
      [10, -1, -1, -1],
      [20, 56, 56, -1],
    );
    expect(calculatePlayerProgressScore(state.tokens.yellow)).toBeGreaterThan(
      calculatePlayerProgressScore(state.tokens.blue),
    );
    const weights = computeSmartDiceWeights(
      { color: 'blue', tokens: state.tokens.blue, rollsWithoutSix: 0 },
      state,
    );
    expect(weights.comebackActive).toBe(true);
    expect(weights.rubberBandActive).toBe(true);
    expect(weights.weights[5]).toBe(130);
    expect(weights.weights[6]).toBe(140);
  });

  it('boosts exact capture roll weight (+85) when 1–6 steps behind an unprotected opponent', () => {
    // Blue at 10 (global 10), Yellow at 40 (global (26+40)%52 = 14) -> Blue needs 4 to capture
    const state = withPositions(
      createInitialGame({ now: 0 }),
      [10, -1, -1, -1],
      [40, -1, -1, -1],
    );
    const res = computeSmartDiceWeights(
      { color: 'blue', tokens: state.tokens.blue, rollsWithoutSix: 0 },
      state,
    );
    expect(res.captureNumbers).toEqual([4]);
    expect(res.weights[4]).toBe(185);
    expect(res.weights[2]).toBe(100);
  });

  it('tracks rollsWithoutSix, turnsWithoutSix, and consecutiveSixesByPlayer across rolls and resets on 6', () => {
    const state = withPositions(createInitialGame({ now: 0 }), [5, -1, -1, -1], [5, -1, -1, -1]);
    const r1 = rollDice(state, 2, { now: 10, autoPlaySingleMove: true });
    expect(r1.state.rollsWithoutSix?.blue).toBe(1);
    expect(r1.state.turnsWithoutSix?.blue).toBe(1);
    expect(r1.state.consecutiveSixesByPlayer?.blue).toBe(0);
    const r2 = rollDice(r1.state, 3, { now: 20, autoPlaySingleMove: true });
    expect(r2.state.rollsWithoutSix?.yellow).toBe(1);
    expect(r2.state.turnsWithoutSix?.yellow).toBe(1);
    const r3 = rollDice(r2.state, 6, { now: 30 });
    expect(r3.state.rollsWithoutSix?.blue).toBe(0);
    expect(r3.state.turnsWithoutSix?.blue).toBe(0);
    expect(r3.state.consecutiveSixesByPlayer?.blue).toBe(1);
  });

  it('reduces 3rd consecutive 6 weight to 65 (~11% chance) to avoid frequent triple-six burns', () => {
    const state = withPositions(
      createInitialGame({ now: 0 }),
      [10, -1, -1, -1],
      [20, -1, -1, -1],
      { consecutiveSixes: 2, consecutiveSixesByPlayer: { blue: 2, yellow: 0 } },
    );
    const res = computeSmartDiceWeights(
      { color: 'blue', tokens: state.tokens.blue, rollsWithoutSix: 5, consecutiveSixes: 2 },
      state,
    );
    expect(res.antiBurnActive).toBe(true);
    expect(res.weights[6]).toBe(65);
  });
});

describe('Intelligent Bot AI (Heuristic Scoring Engine)', () => {
  it('scores capture (+100), home (+80), safe zone (+50), leave safe (-30), escape threat (+40)', () => {
    expect(BOT_SCORE_CAPTURE).toBe(100);
    expect(BOT_SCORE_HOME).toBe(80);
    expect(BOT_SCORE_ENTER_SAFE).toBe(50);
    expect(BOT_SCORE_LEAVE_SAFE).toBe(-30);
    expect(BOT_SCORE_ESCAPE_THREAT).toBe(40);
    expect(BOT_THINK_DELAY_MS).toBe(600);

    // Blue at 6 (global 6), Yellow at 36 (global 10 -> capture on 4)
    // Token 1 at 53 (reaches home on 3? No, roll is 4, so use roll 3 for home/capture comparison)
    const captureVsHome = withPositions(
      createInitialGame({ now: 0 }),
      [7, 53, 5, -1],
      [36, -1, -1, -1],
    );
    const options = computeValidMoveOptions(captureVsHome, 'blue', 3);
    const capOpt = options.find((o) => o.tokenId === 0)!; // 7 -> 10 (capture yellow at global 10)
    const homeOpt = options.find((o) => o.tokenId === 1)!; // 53 -> 56 (reach home)
    const safeOpt = options.find((o) => o.tokenId === 2)!; // 5 -> 8 (star safe square)

    expect(scoreBotMove(captureVsHome, capOpt, 'blue')).toBeGreaterThan(
      scoreBotMove(captureVsHome, homeOpt, 'blue'),
    );
    expect(scoreBotMove(captureVsHome, homeOpt, 'blue')).toBeGreaterThan(
      scoreBotMove(captureVsHome, safeOpt, 'blue'),
    );
    expect(pickBestBotMove(captureVsHome, options, 'blue').tokenId).toBe(0);
  });

  it('penalizes leaving safe zone (-30) and rewards escaping threat (+40)', () => {
    // Blue token 0 at safe star 8; token 1 at unsafe 15 with Yellow at global 10 (Yellow rel = 36)
    const state = withPositions(
      createInitialGame({ now: 0 }),
      [8, 15, -1, -1],
      [36, -1, -1, -1],
    );
    expect(isUnderOpponentThreat(state, 'blue', 15)).toBe(true);
    expect(isUnderOpponentThreat(state, 'blue', 8)).toBe(false);

    const options = computeValidMoveOptions(state, 'blue', 3);
    const leaveSafe = options.find((o) => o.tokenId === 0)!; // 8 -> 11 (leaves safe, -30)
    const escapeThreat = options.find((o) => o.tokenId === 1)!; // 15 -> 18 (escapes global 10, +40)

    expect(scoreBotMove(state, leaveSafe, 'blue')).toBeLessThan(0);
    expect(scoreBotMove(state, escapeThreat, 'blue')).toBeGreaterThan(
      scoreBotMove(state, leaveSafe, 'blue'),
    );
    expect(pickBestBotMove(state, options, 'blue').tokenId).toBe(1);
  });
});

describe('Quick Mode & 15s Turn Timer', () => {
  it('uses a 15-second turn duration', () => {
    expect(TURN_DURATION_MS).toBe(15_000);
  });

  it('starts each player with 1 token out and wins when 2 tokens reach home', () => {
    const quick = createInitialGame({
      startingPlayer: 'blue',
      now: 1000,
      config: { gameMode: 'quick' },
    });
    expect(getRequiredHomeCount(quick)).toBe(2);
    expect(quick.tokens.blue[0].position).toBe(START_POSITION);
    expect(quick.tokens.blue[1].position).toBe(BASE_POSITION);
    expect(quick.tokens.yellow[0].position).toBe(START_POSITION);
    expect(quick.tokens.yellow[1].position).toBe(BASE_POSITION);

    const nearWin = withPositions(quick, [55, 56, -1, -1], [0, -1, -1, -1]);
    const rolled = rollDice(nearWin, 1, { now: 2000 });
    const moved = applyMove(rolled.state, 0, { now: 3000 });
    expect(moved.gameWon).toBe(true);
    expect(moved.state.status).toBe('finished');
    expect(moved.state.winner).toBe('blue');
  });
});
