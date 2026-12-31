import { describe, expect, it } from 'vitest';
import {
  BASE_POSITION,
  BASE_YARD_COORDS,
  BOARD_SIZE,
  GameRuleError,
  HOME_CENTER_COORD,
  HOME_POSITION,
  HOME_STRETCH_COORDS,
  HOME_STRETCH_START,
  LAST_TRACK_POSITION,
  MAIN_TRACK_COORDS,
  SAFE_TRACK_INDICES,
  START_POSITION,
  START_TRACK_INDEX,
  TRACK_LENGTH,
  TURN_DURATION_MS,
  applyMove,
  autoPlayIfSingleMove,
  computeValidMoveOptions,
  createInitialGame,
  declareWinner,
  getCoordKey,
  getFinishedCount,
  getStackedTokens,
  getStepPathCoords,
  getStepPathPositions,
  getTokenCoord,
  getValidMoves,
  handleTimeout,
  hasPlayerWon,
  isSafePosition,
  isSafeTrackIndex,
  pickBestTimeoutMove,
  resetForRematch,
  rollDice,
  toGlobalTrackIndex,
  type DiceValue,
  type GameState,
  type PlayerColor,
  type PlayerTokens,
} from '../index';

function withPositions(
  baseState: GameState,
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
    ...baseState,
    tokens: {
      blue: mk('blue', blue),
      yellow: mk('yellow', yellow),
    },
    ...overrides,
  };
}

describe('Board geometry and coordinates', () => {
  it('has 52 unique outer track squares inside the 15x15 grid', () => {
    expect(MAIN_TRACK_COORDS).toHaveLength(TRACK_LENGTH);
    const seen = new Set<string>();
    for (const coord of MAIN_TRACK_COORDS) {
      expect(coord.row).toBeGreaterThanOrEqual(0);
      expect(coord.row).toBeLessThan(BOARD_SIZE);
      expect(coord.col).toBeGreaterThanOrEqual(0);
      expect(coord.col).toBeLessThan(BOARD_SIZE);
      const key = getCoordKey(coord);
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
  });

  it('connects consecutive outer track squares without invalid jumps', () => {
    for (let i = 0; i < TRACK_LENGTH; i += 1) {
      const a = MAIN_TRACK_COORDS[i]!;
      const b = MAIN_TRACK_COORDS[(i + 1) % TRACK_LENGTH]!;
      const dr = Math.abs(a.row - b.row);
      const dc = Math.abs(a.col - b.col);
      const isOrthogonal = dr + dc === 1;
      const isDiagonalCorner = dr === 1 && dc === 1;
      expect(isOrthogonal || isDiagonalCorner).toBe(true);
    }
  });

  it('places blue and yellow on exact opposite corners (180° rotational symmetry)', () => {
    expect(START_TRACK_INDEX.yellow - START_TRACK_INDEX.blue).toBe(TRACK_LENGTH / 2);

    const blueStart = MAIN_TRACK_COORDS[START_TRACK_INDEX.blue]!;
    const yellowStart = MAIN_TRACK_COORDS[START_TRACK_INDEX.yellow]!;
    expect(blueStart.row + yellowStart.row).toBe(BOARD_SIZE - 1);
    expect(blueStart.col + yellowStart.col).toBe(BOARD_SIZE - 1);

    for (let i = 0; i < 5; i += 1) {
      const b = HOME_STRETCH_COORDS.blue[i]!;
      const y = HOME_STRETCH_COORDS.yellow[i]!;
      expect(b.row + y.row).toBe(BOARD_SIZE - 1);
      expect(b.col + y.col).toBe(BOARD_SIZE - 1);
    }
  });

  it('does not overlap main track, home stretches, center, or base yards', () => {
    const used = new Set<string>();
    for (const c of MAIN_TRACK_COORDS) used.add(getCoordKey(c));
    expect(used.size).toBe(52);

    for (const color of ['blue', 'yellow'] as const) {
      for (const c of HOME_STRETCH_COORDS[color]) {
        const key = getCoordKey(c);
        expect(used.has(key)).toBe(false);
        used.add(key);
      }
      for (const c of BASE_YARD_COORDS[color]) {
        const key = getCoordKey(c);
        expect(used.has(key)).toBe(false);
        used.add(key);
      }
    }

    expect(used.has(getCoordKey(HOME_CENTER_COORD))).toBe(false);
  });

  it('maps relative positions to global track indices accurately and wraps around', () => {
    expect(toGlobalTrackIndex('blue', BASE_POSITION)).toBeNull();
    expect(toGlobalTrackIndex('blue', 0)).toBe(0);
    expect(toGlobalTrackIndex('blue', 50)).toBe(50);
    expect(toGlobalTrackIndex('blue', HOME_STRETCH_START)).toBeNull();
    expect(toGlobalTrackIndex('blue', HOME_POSITION)).toBeNull();

    expect(toGlobalTrackIndex('yellow', 0)).toBe(26);
    expect(toGlobalTrackIndex('yellow', 25)).toBe(51);
    expect(toGlobalTrackIndex('yellow', 26)).toBe(0);
    expect(toGlobalTrackIndex('yellow', 50)).toBe(24);
  });

  it('marks all start squares and star squares as safe', () => {
    expect(SAFE_TRACK_INDICES).toEqual([0, 8, 13, 21, 26, 34, 39, 47]);
    for (const idx of SAFE_TRACK_INDICES) {
      expect(isSafeTrackIndex(idx)).toBe(true);
    }
    expect(isSafeTrackIndex(1)).toBe(false);
    expect(isSafeTrackIndex(12)).toBe(false);
    expect(isSafePosition('blue', BASE_POSITION)).toBe(true);
    expect(isSafePosition('blue', START_POSITION)).toBe(true);
    expect(isSafePosition('blue', 8)).toBe(true);
    expect(isSafePosition('blue', 9)).toBe(false);
    expect(isSafePosition('blue', 52)).toBe(true);
    expect(isSafePosition('blue', HOME_POSITION)).toBe(true);
  });

  it('generates hop-by-hop paths for leaving base, moving, and entering home', () => {
    expect(getStepPathPositions(BASE_POSITION, START_POSITION)).toEqual([0]);
    expect(getStepPathPositions(48, 53)).toEqual([49, 50, 51, 52, 53]);
    expect(getStepPathCoords('blue', 0, BASE_POSITION, START_POSITION)).toEqual([
      MAIN_TRACK_COORDS[0],
    ]);
    expect(getStepPathCoords('blue', 0, 50, 52)).toEqual([
      HOME_STRETCH_COORDS.blue[0],
      HOME_STRETCH_COORDS.blue[1],
    ]);
  });
});

describe('Initial game state and smart auto-move at base', () => {
  it('starts with 4 tokens in base for each player and blue rolling first', () => {
    const state = createInitialGame({ now: 1000 });
    expect(state.status).toBe('playing');
    expect(state.phase).toBe('rolling');
    expect(state.currentTurn).toBe('blue');
    expect(state.consecutiveSixes).toBe(0);
    expect(state.turnExpiresAt).toBe(1000 + TURN_DURATION_MS);
    expect(state.tokens.blue.every((t) => t.position === BASE_POSITION)).toBe(true);
    expect(state.tokens.yellow.every((t) => t.position === BASE_POSITION)).toBe(true);
  });

  it('requires a 6 to bring a token out of base; otherwise passes turn automatically', () => {
    const start = createInitialGame({ now: 1000 });
    for (const roll of [1, 2, 3, 4, 5] as DiceValue[]) {
      const res = rollDice(start, roll, { now: 2000 });
      expect(res.validMoves).toEqual([]);
      expect(res.turnPassed).toBe(true);
      expect(res.state.currentTurn).toBe('yellow');
      expect(res.state.phase).toBe('rolling');
      expect(res.state.lastEvent?.type).toBe('no_valid_moves');
    }
  });

  it('auto-selects the 1st base token when all valid tokens are in base on a 6', () => {
    const start = createInitialGame({ now: 1000 });
    const rolled = rollDice(start, 6, { now: 2000 });
    expect(rolled.validMoves).toEqual([0, 1, 2, 3]);
    expect(rolled.turnPassed).toBe(false);
    expect(rolled.shouldAutoPlayTokenId).toBe(0);
    expect(rolled.state.phase).toBe('moving');
    expect(rolled.state.consecutiveSixes).toBe(1);

    const moved = applyMove(rolled.state, 0, { now: 3000 });
    expect(moved.state.tokens.blue[0].position).toBe(START_POSITION);
    expect(moved.nextPlayer).toBe('blue');
    expect(moved.state.currentTurn).toBe('blue');
    expect(moved.state.phase).toBe('rolling');
    expect(moved.move.entersBoard).toBe(true);
    expect(moved.move.grantsExtraTurn).toBe(true);
  });

  it('auto-selects the 1st token when 2 tokens are stacked on the same square', () => {
    const state = withPositions(
      createInitialGame({ now: 0 }),
      [10, 10, -1, -1],
      [-1, -1, -1, -1],
    );
    const rolled = rollDice(state, 4, { now: 100 });
    expect(rolled.validMoves).toEqual([0, 1]);
    expect(rolled.shouldAutoPlayTokenId).toBe(0);
  });

  it('gives player choice when rolling a 6 with tokens on different positions', () => {
    const state = withPositions(
      createInitialGame({ now: 0 }),
      [4, -1, -1, -1],
      [-1, -1, -1, -1],
    );
    const rolled = rollDice(state, 6, { now: 100 });
    expect(rolled.validMoves).toEqual([0, 1, 2, 3]);
    expect(rolled.shouldAutoPlayTokenId).toBeNull();
  });
});

describe('Three 6s in a row rule', () => {
  it('cancels the third consecutive 6 and passes the turn without undoing prior moves', () => {
    let state = createInitialGame({ now: 0 });

    const r1 = rollDice(state, 6, { now: 100 });
    const m1 = applyMove(r1.state, 0, { now: 200 });
    state = m1.state;
    expect(state.currentTurn).toBe('blue');
    expect(state.consecutiveSixes).toBe(1);
    expect(state.tokens.blue[0].position).toBe(0);

    const r2 = rollDice(state, 6, { now: 300 });
    const m2 = applyMove(r2.state, 0, { now: 400 });
    state = m2.state;
    expect(state.currentTurn).toBe('blue');
    expect(state.consecutiveSixes).toBe(2);
    expect(state.tokens.blue[0].position).toBe(6);

    const r3 = rollDice(state, 6, { now: 500 });
    expect(r3.tripleSixCancelled).toBe(true);
    expect(r3.turnPassed).toBe(true);
    expect(r3.validMoves).toEqual([]);
    expect(r3.state.currentTurn).toBe('yellow');
    expect(r3.state.consecutiveSixes).toBe(0);
    expect(r3.state.diceValue).toBe(6);
    expect(r3.state.tokens.blue[0].position).toBe(6);
    expect(r3.state.lastEvent?.type).toBe('triple_six_cancelled');
  });

  it('resets consecutive 6 counter when a non-6 is rolled, even if that roll captures', () => {
    const state = withPositions(
      createInitialGame({ now: 0 }),
      [1, -1, -1, -1],
      [30, -1, -1, -1],
      { consecutiveSixes: 2 },
    );

    const rolled = rollDice(state, 3, { now: 100 });
    expect(rolled.state.consecutiveSixes).toBe(0);
    const moved = applyMove(rolled.state, 0, { now: 200 });
    expect(moved.move.captures).toHaveLength(1);
    expect(moved.nextPlayer).toBe('blue');
    expect(moved.state.consecutiveSixes).toBe(0);

    const nextSix = rollDice(moved.state, 6, { now: 300 });
    expect(nextSix.tripleSixCancelled).toBe(false);
    expect(nextSix.state.consecutiveSixes).toBe(1);
  });

  it('passes turn and resets streak if rolling a 6 produces no valid moves', () => {
    const state = withPositions(
      createInitialGame({ now: 0 }),
      [52, 56, 56, 56],
      [-1, -1, -1, -1],
      { consecutiveSixes: 1 },
    );

    const rolled = rollDice(state, 6, { now: 100 });
    expect(rolled.tripleSixCancelled).toBe(false);
    expect(rolled.turnPassed).toBe(true);
    expect(rolled.validMoves).toEqual([]);
    expect(rolled.state.currentTurn).toBe('yellow');
    expect(rolled.state.consecutiveSixes).toBe(0);
    expect(rolled.state.lastEvent?.type).toBe('no_valid_moves');
  });
});

describe('Captures and safe squares', () => {
  it('captures opponent token on a non-safe square, sends it to base, and grants extra turn', () => {
    const state = withPositions(
      createInitialGame({ now: 0 }),
      [6, -1, -1, -1],
      [36, -1, -1, -1],
    );

    const rolled = rollDice(state, 4, { now: 100 });
    const moved = applyMove(rolled.state, 0, { now: 200 });

    expect(moved.state.tokens.blue[0].position).toBe(10);
    expect(moved.state.tokens.yellow[0].position).toBe(BASE_POSITION);
    expect(moved.move.captures).toEqual([
      { color: 'yellow', tokenId: 0, fromTrackIndex: 10 },
    ]);
    expect(moved.move.grantsExtraTurn).toBe(true);
    expect(moved.nextPlayer).toBe('blue');
    expect(moved.state.currentTurn).toBe('blue');
  });

  it('captures multiple stacked opponent tokens on a non-safe square', () => {
    const state = withPositions(
      createInitialGame({ now: 0 }),
      [6, -1, -1, -1],
      [36, 36, -1, -1],
    );

    const rolled = rollDice(state, 4, { now: 100 });
    const moved = applyMove(rolled.state, 0, { now: 200 });

    expect(moved.move.captures).toHaveLength(2);
    expect(moved.state.tokens.yellow[0].position).toBe(BASE_POSITION);
    expect(moved.state.tokens.yellow[1].position).toBe(BASE_POSITION);
    expect(moved.nextPlayer).toBe('blue');
  });

  it('does NOT capture on star squares or start squares', () => {
    for (const safeGlobalIdx of SAFE_TRACK_INDICES) {
      const blueTarget = (safeGlobalIdx - START_TRACK_INDEX.blue + TRACK_LENGTH) % TRACK_LENGTH;
      const yellowRelative = (safeGlobalIdx - START_TRACK_INDEX.yellow + TRACK_LENGTH) % TRACK_LENGTH;
      const blueFrom = blueTarget - 2;
      if (blueFrom < 0 || blueTarget > LAST_TRACK_POSITION) continue;

      const state = withPositions(
        createInitialGame({ now: 0 }),
        [blueFrom, -1, -1, -1],
        [yellowRelative, -1, -1, -1],
      );

      const rolled = rollDice(state, 2, { now: 100 });
      const moved = applyMove(rolled.state, 0, { now: 200 });

      expect(moved.move.captures).toEqual([]);
      expect(moved.state.tokens.yellow[0].position).toBe(yellowRelative);
      expect(moved.nextPlayer).toBe('yellow');
    }
  });

  it('does NOT capture when bringing a token onto own start square occupied by opponent', () => {
    const state = withPositions(
      createInitialGame({ now: 0 }),
      [-1, -1, -1, -1],
      [26, -1, -1, -1],
    );

    const rolled = rollDice(state, 6, { now: 100 });
    const moved = applyMove(rolled.state, 0, { now: 200 });
    expect(moved.move.captures).toEqual([]);
    expect(moved.state.tokens.blue[0].position).toBe(0);
    expect(moved.state.tokens.yellow[0].position).toBe(26);
    expect(moved.nextPlayer).toBe('blue');
  });

  it('groups stacked tokens on the same square for rendering/hit-testing', () => {
    const state = withPositions(
      createInitialGame({ now: 0 }),
      [0, 0, -1, -1],
      [26, -1, -1, -1],
    );

    const stacks = getStackedTokens(state);
    const startKey = getCoordKey(getTokenCoord('blue', 0, 0));
    expect(stacks.get(startKey)?.map((t) => `${t.color}:${t.id}`)).toEqual([
      'blue:0',
      'blue:1',
      'yellow:0',
    ]);
  });
});

describe('Home stretch, exact roll, and winning', () => {
  it('requires exact number to reach home (56)', () => {
    const state = withPositions(
      createInitialGame({ now: 0 }),
      [53, -1, -1, -1],
      [-1, -1, -1, -1],
    );

    expect(getValidMoves(state, 'blue', 4)).toEqual([]);
    expect(getValidMoves(state, 'blue', 5)).toEqual([]);
    expect(getValidMoves(state, 'blue', 6)).toEqual([1, 2, 3]);
    expect(getValidMoves(state, 'blue', 3)).toEqual([0]);
    expect(getValidMoves(state, 'blue', 2)).toEqual([0]);

    const onlyOneLeft = withPositions(
      createInitialGame({ now: 0 }),
      [53, 56, 56, 56],
      [-1, -1, -1, -1],
    );
    expect(getValidMoves(onlyOneLeft, 'blue', 6)).toEqual([]);
    expect(getValidMoves(onlyOneLeft, 'blue', 3)).toEqual([0]);
  });

  it('grants an extra turn when reaching home before winning', () => {
    const state = withPositions(
      createInitialGame({ now: 0 }),
      [54, 10, -1, -1],
      [-1, -1, -1, -1],
    );

    const rolled = rollDice(state, 2, { now: 100 });
    const moved = applyMove(rolled.state, 0, { now: 200 });

    expect(moved.state.tokens.blue[0].position).toBe(HOME_POSITION);
    expect(moved.move.reachesHome).toBe(true);
    expect(moved.move.grantsExtraTurn).toBe(true);
    expect(moved.gameWon).toBe(false);
    expect(moved.nextPlayer).toBe('blue');
    expect(getFinishedCount(moved.state, 'blue')).toBe(1);
  });

  it('declares winner immediately when 4th token reaches home', () => {
    const state = withPositions(
      createInitialGame({ now: 0 }),
      [55, 56, 56, 56],
      [10, 20, 30, 40],
    );

    const rolled = rollDice(state, 1, { now: 100 });
    expect(rolled.shouldAutoPlayTokenId).toBe(0);

    const moved = applyMove(rolled.state, 0, { now: 200 });
    expect(moved.gameWon).toBe(true);
    expect(moved.state.status).toBe('finished');
    expect(moved.state.phase).toBe('finished');
    expect(moved.state.winner).toBe('blue');
    expect(moved.state.winReason).toBe('completed');
    expect(hasPlayerWon(moved.state, 'blue')).toBe(true);
    expect(hasPlayerWon(moved.state, 'yellow')).toBe(false);
  });

  it('lets loser start a rematch with reset tokens', () => {
    const rematch = resetForRematch('blue', { now: 5000 });
    expect(rematch.status).toBe('playing');
    expect(rematch.currentTurn).toBe('yellow');
    expect(rematch.winner).toBeNull();
    expect(rematch.tokens.blue.every((t) => t.position === BASE_POSITION)).toBe(true);
    expect(rematch.tokens.yellow.every((t) => t.position === BASE_POSITION)).toBe(true);
  });
});

describe('Single-move auto-play and timeout handling', () => {
  it('flags and auto-plays when exactly one valid move exists', () => {
    const state = withPositions(
      createInitialGame({ now: 0 }),
      [12, -1, -1, -1],
      [-1, -1, -1, -1],
    );

    const rManual = rollDice(state, 4, { now: 100 });
    expect(rManual.shouldAutoPlayTokenId).toBe(0);
    expect(rManual.autoMoveResult).toBeNull();
    expect(rManual.state.phase).toBe('moving');

    const autoRes = autoPlayIfSingleMove(rManual.state, { now: 200 });
    expect(autoRes).not.toBeNull();
    expect(autoRes?.state.tokens.blue[0].position).toBe(16);
    expect(autoRes?.state.currentTurn).toBe('yellow');
    expect(autoRes?.state.lastEvent?.type).toBe('move');
    if (autoRes?.state.lastEvent?.type === 'move') {
      expect(autoRes.state.lastEvent.autoPlayed).toBe(true);
    }

    const rAuto = rollDice(state, 4, { now: 100, autoPlaySingleMove: true });
    expect(rAuto.autoMoveResult).not.toBeNull();
    expect(rAuto.state.tokens.blue[0].position).toBe(16);
    expect(rAuto.state.currentTurn).toBe('yellow');
  });

  it('prioritizes reach-home > capture > leave-base > furthest token on timeout', () => {
    const state = withPositions(
      createInitialGame({ now: 0 }),
      [53, 6, 20, -1],
      [35, -1, -1, -1],
    );

    const options = computeValidMoveOptions(state, 'blue', 3);
    const chosen = pickBestTimeoutMove(options);
    expect(chosen.tokenId).toBe(0);

    const state2 = withPositions(
      createInitialGame({ now: 0 }),
      [-1, 6, 20, -1],
      [35, -1, -1, -1],
    );
    const chosen2 = pickBestTimeoutMove(computeValidMoveOptions(state2, 'blue', 3));
    expect(chosen2.tokenId).toBe(1);
  });

  it('auto-moves during moving phase on timeout', () => {
    const state = withPositions(
      createInitialGame({ now: 0 }),
      [5, 25, -1, -1],
      [-1, -1, -1, -1],
    );
    const rolled = rollDice(state, 3, { now: 100 });
    const timedOut = handleTimeout(rolled.state, undefined, { now: 30_100 });

    expect(timedOut.action).toBe('moved');
    expect(timedOut.state.tokens.blue[1].position).toBe(28);
    expect(timedOut.state.currentTurn).toBe('yellow');
    if (timedOut.state.lastEvent?.type === 'move') {
      expect(timedOut.state.lastEvent.timedOut).toBe(true);
    }
  });

  it('auto-rolls and moves (or passes) during rolling phase on timeout', () => {
    const start = createInitialGame({ now: 0 });

    const tPass = handleTimeout(start, 4, { now: 30_000 });
    expect(tPass.action).toBe('rolled_and_passed');
    expect(tPass.state.currentTurn).toBe('yellow');

    const tMove = handleTimeout(start, 6, { now: 30_000 });
    expect(tMove.action).toBe('rolled_and_moved');
    expect(tMove.state.tokens.blue[0].position).toBe(START_POSITION);
    expect(tMove.state.currentTurn).toBe('blue');

    const twoSixes = withPositions(start, [10, -1, -1, -1], [-1, -1, -1, -1], {
      consecutiveSixes: 2,
    });
    const tCancel = handleTimeout(twoSixes, 6, { now: 30_000 });
    expect(tCancel.action).toBe('rolled_triple_six_cancelled');
    expect(tCancel.state.currentTurn).toBe('yellow');
    expect(tCancel.state.consecutiveSixes).toBe(0);
  });

  it('supports server-side disconnect win declaration', () => {
    const start = createInitialGame({ now: 0 });
    const ended = declareWinner(start, 'yellow', 'opponent_timeout', { now: 60_000 });
    expect(ended.status).toBe('finished');
    expect(ended.phase).toBe('finished');
    expect(ended.winner).toBe('yellow');
    expect(ended.winReason).toBe('opponent_timeout');
  });
});

describe('Error validation and immutability', () => {
  it('rejects invalid dice values, wrong phase, wrong player, and illegal token moves', () => {
    const start = createInitialGame({ now: 0 });

    expect(() => rollDice(start, 7 as DiceValue)).toThrow(GameRuleError);
    expect(() => rollDice(start, 0 as DiceValue)).toThrow(GameRuleError);
    expect(() => applyMove(start, 0)).toThrow(GameRuleError);

    const rolled = rollDice(start, 6, { now: 100 });
    expect(() => rollDice(rolled.state, 3)).toThrow(GameRuleError);
    expect(() => applyMove(rolled.state, 0, { player: 'yellow' })).toThrow(GameRuleError);

    const finished = declareWinner(start, 'blue', 'forfeit');
    expect(() => rollDice(finished, 2)).toThrow(GameRuleError);
  });

  it('rejects moving a token that would overshoot home', () => {
    const state = withPositions(
      createInitialGame({ now: 0 }),
      [54, 10, -1, -1],
      [-1, -1, -1, -1],
    );
    const rolled = rollDice(state, 4, { now: 100 });
    expect(() => applyMove(rolled.state, 0)).toThrow(GameRuleError);
  });

  it('never mutates input state objects', () => {
    const start = createInitialGame({ now: 0 });
    const snapshot = JSON.stringify(start);

    const r1 = rollDice(start, 6, { now: 100 });
    const m1 = applyMove(r1.state, 0, { now: 200 });
    expect(JSON.stringify(start)).toBe(snapshot);
    expect(r1.state.tokens.blue[0].position).toBe(BASE_POSITION);
    expect(m1.state.tokens.blue[0].position).toBe(START_POSITION);
  });
});
