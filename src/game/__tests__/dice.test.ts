import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { io, type Socket } from 'socket.io-client';
import { afterAll, describe, expect, it } from 'vitest';
import { rollFairDice, rollSmartServerDice } from '../../../server/dice.ts';
import type { AckResult, DiceRollPayload, GotiMovePayload, JoinRoomData } from '../../shared/protocol';
import {
  BASE_POSITION,
  HOME_POSITION,
  MAX_CONSECUTIVE_SIXES,
  START_POSITION,
  analyzeBoardContext,
  applyMove,
  computeSmartDiceWeights,
  createInitialGame,
  isValidDiceValue,
  rollDice,
  rollSmartDice,
  type DiceValue,
  type GameState,
  type PlayerColor,
  type PlayerTokens,
} from '../index';

const FACES: readonly DiceValue[] = [1, 2, 3, 4, 5, 6];
// Critical chi-square values for df = 5 (6 faces - 1)
const CHI_SQ_DF5_ALPHA_001 = 20.515;

function chiSquareGoodnessOfFit(counts: Record<DiceValue, number>, total: number): number {
  const expected = total / 6;
  let chiSq = 0;
  for (const face of FACES) {
    const diff = counts[face] - expected;
    chiSq += (diff * diff) / expected;
  }
  return chiSq;
}

function chiSquareTwoSampleHomogeneity(
  a: Record<DiceValue, number>,
  b: Record<DiceValue, number>,
  totalA: number,
  totalB: number,
): number {
  const grandTotal = totalA + totalB;
  let chiSq = 0;
  for (const face of FACES) {
    const colTotal = a[face] + b[face];
    const expA = (totalA * colTotal) / grandTotal;
    const expB = (totalB * colTotal) / grandTotal;
    chiSq += ((a[face] - expA) ** 2) / expA + ((b[face] - expB) ** 2) / expB;
  }
  return chiSq;
}

function makeEmptyCounts(): Record<DiceValue, number> {
  return { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to get free port')));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForHealth(url: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Server at ${url} did not become healthy within ${timeoutMs}ms`);
}

function emitWithAck<T>(socket: Socket, event: string, payload?: unknown): Promise<AckResult<T>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for ack on ${event}`)), 5000);
    const cb = (res: AckResult<T>) => {
      clearTimeout(timer);
      resolve(res);
    };
    if (payload === undefined) {
      socket.emit(event, cb);
    } else {
      socket.emit(event, payload, cb);
    }
  });
}

function waitForEvent<T>(socket: Socket, event: string, timeoutMs = 5000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`Timeout waiting for event ${event}`));
    }, timeoutMs);
    const onEvent = (data: T) => {
      clearTimeout(timer);
      resolve(data);
    };
    socket.once(event, onEvent);
  });
}

describe('Server CSPRNG dice fairness (120,000 rolls)', () => {
  const TOTAL_ROLLS = 120_000;

  it('produces uniform 1/6 distribution across 120,000 rolls (chi-square df=5, α=0.001)', () => {
    const counts = makeEmptyCounts();
    const rolls: DiceValue[] = new Array(TOTAL_ROLLS);

    for (let i = 0; i < TOTAL_ROLLS; i += 1) {
      const value = rollFairDice();
      expect(isValidDiceValue(value)).toBe(true);
      rolls[i] = value;
      counts[value] += 1;
    }

    const chiSq = chiSquareGoodnessOfFit(counts, TOTAL_ROLLS);
    const expected = TOTAL_ROLLS / 6;
    const summary = FACES.map((face) => {
      const pct = ((counts[face] / TOTAL_ROLLS) * 100).toFixed(3);
      const diffPct = (((counts[face] - expected) / expected) * 100).toFixed(2);
      return `${face}: ${counts[face]} (${pct}%, Δ=${diffPct}%)`;
    }).join(' | ');
    console.log(`[120k Dice Fairness] ${summary} | χ²=${chiSq.toFixed(3)} (crit α=0.001: ${CHI_SQ_DF5_ALPHA_001})`);

    expect(chiSq).toBeLessThan(CHI_SQ_DF5_ALPHA_001);

    // Every face must be tightly within expected binomial bounds (4.6σ margin)
    for (const face of FACES) {
      const ratio = counts[face] / TOTAL_ROLLS;
      expect(ratio).toBeGreaterThan(1 / 6 - 0.005);
      expect(ratio).toBeLessThan(1 / 6 + 0.005);
    }

    // Independence check: P(6 | prev=6) vs P(6 | prev!=6)
    let afterSix = 0;
    let sixAfterSix = 0;
    let afterNonSix = 0;
    let sixAfterNonSix = 0;
    for (let i = 1; i < TOTAL_ROLLS; i += 1) {
      if (rolls[i - 1] === 6) {
        afterSix += 1;
        if (rolls[i] === 6) sixAfterSix += 1;
      } else {
        afterNonSix += 1;
        if (rolls[i] === 6) sixAfterNonSix += 1;
      }
    }
    const pSixAfterSix = sixAfterSix / afterSix;
    const pSixAfterNonSix = sixAfterNonSix / afterNonSix;
    expect(Math.abs(pSixAfterSix - 1 / 6)).toBeLessThan(0.015);
    expect(Math.abs(pSixAfterNonSix - 1 / 6)).toBeLessThan(0.008);
    expect(Math.abs(pSixAfterSix - pSixAfterNonSix)).toBeLessThan(0.018);

    // Geometric waiting time to roll a 6: E[wait] = 6.0
    let gapSum = 0;
    let gapCount = 0;
    let currentGap = 0;
    for (const v of rolls) {
      currentGap += 1;
      if (v === 6) {
        gapSum += currentGap;
        gapCount += 1;
        currentGap = 0;
      }
    }
    const meanGap = gapSum / gapCount;
    console.log(
      `[Independence] P(6|6)=${(pSixAfterSix * 100).toFixed(2)}% | P(6|≠6)=${(pSixAfterNonSix * 100).toFixed(2)}% | Mean rolls to 6=${meanGap.toFixed(3)} (ideal: 6.000)`,
    );
    expect(meanGap).toBeGreaterThan(5.8);
    expect(meanGap).toBeLessThan(6.2);
  });

  it('gives neither blue nor yellow biased dice results (60,000 rolls each)', () => {
    const PER_PLAYER = 60_000;
    const blueCounts = makeEmptyCounts();
    const yellowCounts = makeEmptyCounts();

    for (let i = 0; i < PER_PLAYER; i += 1) {
      blueCounts[rollFairDice()] += 1;
      yellowCounts[rollFairDice()] += 1;
    }

    const blueChiSq = chiSquareGoodnessOfFit(blueCounts, PER_PLAYER);
    const yellowChiSq = chiSquareGoodnessOfFit(yellowCounts, PER_PLAYER);
    const homogeneityChiSq = chiSquareTwoSampleHomogeneity(
      blueCounts,
      yellowCounts,
      PER_PLAYER,
      PER_PLAYER,
    );

    console.log(
      `[Player Symmetry] Blue 6s=${blueCounts[6]} (χ²=${blueChiSq.toFixed(3)}) | Yellow 6s=${yellowCounts[6]} (χ²=${yellowChiSq.toFixed(3)}) | Homogeneity χ²=${homogeneityChiSq.toFixed(3)}`,
    );

    expect(blueChiSq).toBeLessThan(CHI_SQ_DF5_ALPHA_001);
    expect(yellowChiSq).toBeLessThan(CHI_SQ_DF5_ALPHA_001);
    expect(homogeneityChiSq).toBeLessThan(CHI_SQ_DF5_ALPHA_001);
  });
});

describe('Consecutive rolls and extra-turn symmetry', () => {
  it('handles 6 extra turn, triple-six cancellation, and non-6 reset identically for both players', () => {
    for (const player of ['blue', 'yellow'] as const satisfies readonly PlayerColor[]) {
      const opponent: PlayerColor = player === 'blue' ? 'yellow' : 'blue';
      let state = createInitialGame({ startingPlayer: player, now: 0 });

      // Non-6 from base passes immediately to opponent
      const miss = rollDice(state, 5, { now: 10, autoPlaySingleMove: true });
      expect(miss.turnPassed).toBe(true);
      expect(miss.state.currentTurn).toBe(opponent);
      expect(miss.state.consecutiveSixes).toBe(0);

      // 1st 6: leaves base and grants extra turn
      const r1 = rollDice(state, 6, { now: 20, autoPlaySingleMove: true });
      expect(r1.diceValue).toBe(6);
      expect(r1.tripleSixCancelled).toBe(false);
      expect(r1.turnPassed).toBe(false);
      expect(r1.state.tokens[player][0].position).toBe(START_POSITION);
      expect(r1.state.currentTurn).toBe(player);
      expect(r1.state.consecutiveSixes).toBe(1);

      // 2nd 6: choose token 0 and keep extra turn
      const r2 = rollDice(r1.state, 6, { now: 30 });
      expect(r2.tripleSixCancelled).toBe(false);
      expect(r2.state.consecutiveSixes).toBe(2);
      const m2 = applyMove(r2.state, 0, { now: 40 });
      expect(m2.nextPlayer).toBe(player);
      expect(m2.state.consecutiveSixes).toBe(2);

      // 3rd consecutive 6: cancelled, prior move preserved, turn passes to opponent
      expect(MAX_CONSECUTIVE_SIXES).toBe(3);
      const r3 = rollDice(m2.state, 6, { now: 50, autoPlaySingleMove: true });
      expect(r3.tripleSixCancelled).toBe(true);
      expect(r3.turnPassed).toBe(true);
      expect(r3.state.diceValue).toBe(6);
      expect(r3.state.consecutiveSixes).toBe(0);
      expect(r3.state.currentTurn).toBe(opponent);
      expect(r3.state.tokens[player][0].position).toBe(START_POSITION + 6);
      expect(r3.state.tokens[player][1].position).toBe(BASE_POSITION);
    }
  });
});

describe('Multiplayer server-client dice synchronization', () => {
  let serverProc: ChildProcess | null = null;
  const activeSockets: Socket[] = [];

  afterAll(() => {
    for (const sock of activeSockets) {
      sock.disconnect();
    }
    if (serverProc && !serverProc.killed) {
      serverProc.kill();
    }
  });

  it('synchronizes server-authoritative rolls, blocks duplicate/out-of-turn/out-of-phase rolls', async () => {
    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const serverEntry = path.resolve(process.cwd(), 'server/index.ts');
    const tsxCli = path.resolve(process.cwd(), 'node_modules/tsx/dist/cli.mjs');

    serverProc = spawn(process.execPath, [tsxCli, serverEntry], {
      env: { ...process.env, PORT: String(port) },
      stdio: 'ignore',
    });

    await waitForHealth(baseUrl);

    const blueSocket = io(baseUrl, { transports: ['websocket'] });
    const yellowSocket = io(baseUrl, { transports: ['websocket'] });
    activeSockets.push(blueSocket, yellowSocket);

    await Promise.all([
      waitForEvent(blueSocket, 'connect'),
      waitForEvent(yellowSocket, 'connect'),
    ]);

    const createRes = await emitWithAck<JoinRoomData>(blueSocket, 'createRoom', {
      name: 'Alice',
      sessionId: 'sess_blue_test_01',
    });
    expect(createRes.ok).toBe(true);
    const code = createRes.data!.code;

    const joinRes = await emitWithAck<JoinRoomData>(yellowSocket, 'joinRoom', {
      code,
      name: 'Bob',
      sessionId: 'sess_yellow_test_02',
    });
    expect(joinRes.ok).toBe(true);
    expect(joinRes.data!.snapshot.game.currentTurn).toBe('blue');

    // Out-of-turn roll rejected
    const outOfTurn = await emitWithAck<DiceRollPayload>(yellowSocket, 'diceRoll', {
      eventId: 'evt_wrong_turn',
    });
    expect(outOfTurn.ok).toBe(false);
    expect(outOfTurn.error).toContain('Not your turn');

    // Track rolls across both players until both have rolled at least once
    let currentTurn: PlayerColor = 'blue';
    let currentPhase: 'rolling' | 'moving' | 'finished' = 'rolling';
    let blueRolls = 0;
    let yellowRolls = 0;
    let blueSixes = 0;
    let yellowSixes = 0;
    let testedDuplicate = false;
    let testedOutOfPhase = false;
    let rollCounter = 0;

    while ((blueRolls < 5 || yellowRolls < 5) && rollCounter < 40) {
      const activeSocket: Socket = currentTurn === 'blue' ? blueSocket : yellowSocket;
      const eventId = `evt_sync_${rollCounter++}`;

      const blueEventPromise = waitForEvent<DiceRollPayload>(blueSocket, 'diceRoll');
      const yellowEventPromise = waitForEvent<DiceRollPayload>(yellowSocket, 'diceRoll');
      const ackRes = await emitWithAck<DiceRollPayload>(activeSocket, 'diceRoll', { eventId });

      expect(ackRes.ok).toBe(true);
      const [blueEvt, yellowEvt] = await Promise.all([blueEventPromise, yellowEventPromise]);

      // Both players receive the exact same server-generated result
      expect(blueEvt.eventId).toBe(eventId);
      expect(yellowEvt.eventId).toBe(eventId);
      expect(isValidDiceValue(blueEvt.diceValue)).toBe(true);
      expect(blueEvt.diceValue).toBe(yellowEvt.diceValue);
      expect(ackRes.data!.diceValue).toBe(blueEvt.diceValue);
      expect(blueEvt.nextState.diceValue).toBe(blueEvt.diceValue);
      expect(yellowEvt.nextState.diceValue).toBe(blueEvt.diceValue);
      expect(blueEvt.nextState.currentTurn).toBe(yellowEvt.nextState.currentTurn);

      if (currentTurn === 'blue') {
        blueRolls += 1;
        if (blueEvt.diceValue === 6) blueSixes += 1;
      } else {
        yellowRolls += 1;
        if (yellowEvt.diceValue === 6) yellowSixes += 1;
      }

      expect(blueEvt.stats.blue.rolls).toBe(blueRolls);
      expect(blueEvt.stats.blue.sixes).toBe(blueSixes);
      expect(blueEvt.stats.yellow.rolls).toBe(yellowRolls);
      expect(blueEvt.stats.yellow.sixes).toBe(yellowSixes);
      expect(blueEvt.nextState.rollsWithoutSix).toBeDefined();
      expect(blueEvt.nextState.consecutiveSixesByPlayer).toBeDefined();
      if (blueEvt.diceValue === 6) {
        expect(blueEvt.nextState.rollsWithoutSix![currentTurn]).toBe(0);
      } else {
        expect(blueEvt.nextState.rollsWithoutSix![currentTurn]).toBeGreaterThanOrEqual(1);
        expect(blueEvt.nextState.consecutiveSixesByPlayer![currentTurn]).toBe(0);
      }

      // Verify duplicate eventId is rejected without changing state
      if (!testedDuplicate && blueEvt.nextState.phase === 'rolling') {
        const dupRes = await emitWithAck<DiceRollPayload>(
          blueEvt.nextState.currentTurn === 'blue' ? blueSocket : yellowSocket,
          'diceRoll',
          { eventId },
        );
        expect(dupRes.ok).toBe(false);
        expect(dupRes.error).toContain('Duplicate');
        testedDuplicate = true;
      }

      currentTurn = blueEvt.nextState.currentTurn;
      currentPhase = blueEvt.nextState.phase;

      // If player has a choice to move, test out-of-phase roll rejection, then complete the move
      if (currentPhase === 'moving') {
        if (!testedOutOfPhase) {
          const outOfPhaseRes = await emitWithAck<DiceRollPayload>(activeSocket, 'diceRoll', {
            eventId: 'evt_out_of_phase_should_not_burn',
          });
          expect(outOfPhaseRes.ok).toBe(false);
          expect(outOfPhaseRes.error).toContain('phase');
          testedOutOfPhase = true;
        }

        const chosenToken = blueEvt.validMoves[0]!;
        const moveAck: AckResult<GotiMovePayload> = await emitWithAck<GotiMovePayload>(activeSocket, 'gotiMove', {
          tokenId: chosenToken,
          eventId: `evt_move_${rollCounter}`,
        });
        expect(moveAck.ok).toBe(true);
        currentTurn = moveAck.data!.nextState.currentTurn;
        currentPhase = moveAck.data!.nextState.phase;
      }
    }

    expect(blueRolls).toBeGreaterThanOrEqual(5);
    expect(yellowRolls).toBeGreaterThanOrEqual(5);
  }, 15_000);
});

function withTokenPositions(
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

describe('Context-Aware Weighted Dice Algorithm (10,000-roll simulations)', () => {
  const SAMPLE_SIZE = 10_000;

  it('analyzes yard, finished, capture, safe star, home entry, and danger board context accurately', () => {
    // Blue token 0 at 5 (can reach star 8 on 3; Yellow at global 2 is 3 behind -> danger!)
    // Blue token 1 at 54 (home stretch -> reaches 56 on 2)
    // Blue token 2 at 10 (Yellow at global 14 is 4 ahead -> capture on 4)
    // Blue token 3 at -1 (in yard)
    // Yellow token 0 at 28 (global 2), token 1 at 40 (global 14), tokens 2 & 3 at 56 (finished)
    const state = withTokenPositions(
      createInitialGame({ now: 0 }),
      [5, 54, 10, BASE_POSITION],
      [28, 40, HOME_POSITION, HOME_POSITION],
    );

    const ctx = analyzeBoardContext('blue', state);
    expect(ctx.gotisInYard).toBe(1);
    expect(ctx.gotisFinished).toBe(0);
    expect(ctx.opponentFinished).toBe(2);
    expect(ctx.captureDistances).toEqual([4]);
    expect(ctx.safeStarDistances).toEqual([3]);
    expect(ctx.homeEntryDistances).toEqual([2]);
    expect(ctx.isInDanger).toBe(true);

    const res = computeSmartDiceWeights(
      { color: 'blue', tokens: state.tokens.blue, rollsWithoutSix: 0, consecutiveSixes: 0 },
      state,
    );
    expect(res.weights).toEqual({
      1: 100,
      2: 140, // +40 home entry
      3: 165, // +65 safe star
      4: 210, // +85 capture +25 danger escape
      5: 155, // +25 danger escape +30 comeback
      6: 165, // +25 danger escape +40 comeback
    });

    // Protected same-color block cannot be counted as capture target or danger threat
    const blockState = withTokenPositions(
      createInitialGame({ now: 0, config: { protectSameColorBlock: true } }),
      [10, 10, BASE_POSITION, BASE_POSITION],
      [30, 40, 40, BASE_POSITION], // Yellow 30 = global 4 (6 behind blue), Yellow 40+40 = protected block at global 14
    );
    const blockCtx = analyzeBoardContext('blue', blockState);
    expect(blockCtx.captureDistances).toEqual([]);
    expect(blockCtx.isInDanger).toBe(false);
  });

  it('ramps jailbreak P(6) gradually over 10,000 rolls per step with zero invalid outputs', () => {
    const start = createInitialGame({ now: 0 });
    const expectedRates: Array<{ rollsWithoutSix: number; expected: number }> = [
      { rollsWithoutSix: 0, expected: 150 / 650 },
      { rollsWithoutSix: 1, expected: 245 / 745 },
      { rollsWithoutSix: 2, expected: 340 / 840 },
      { rollsWithoutSix: 3, expected: 435 / 935 },
    ];

    const observedRates: number[] = [];
    for (const { rollsWithoutSix, expected } of expectedRates) {
      let sixes = 0;
      for (let i = 0; i < SAMPLE_SIZE; i += 1) {
        const value = rollSmartServerDice('blue', start, { rollsWithoutSix, consecutiveSixes: 0 });
        expect(isValidDiceValue(value)).toBe(true);
        if (value === 6) sixes += 1;
      }
      const rate = sixes / SAMPLE_SIZE;
      observedRates.push(rate);
      expect(Math.abs(rate - expected)).toBeLessThan(0.03);
    }

    // Confirm monotonic upward ramp
    expect(observedRates[0]!).toBeLessThan(observedRates[1]!);
    expect(observedRates[1]!).toBeLessThan(observedRates[2]!);
    expect(observedRates[2]!).toBeLessThan(observedRates[3]!);
    console.log(
      `[Jailbreak Ramp 10k] ${observedRates.map((r, idx) => `r=${idx}: ${(r * 100).toFixed(2)}%`).join(' -> ')}`,
    );
  });

  it('enforces exact safety-net bounds (7+ in yard, 9+ mid-game) without guaranteeing early rolls', () => {
    const yardState = createInitialGame({ now: 0 });
    const midState = withTokenPositions(yardState, [10, -1, -1, -1], [20, -1, -1, -1]);

    // Yard safety-net at 7+ returns 6 every time
    for (let i = 0; i < 200; i += 1) {
      expect(rollSmartServerDice('blue', yardState, { rollsWithoutSix: 7, consecutiveSixes: 0 })).toBe(6);
      expect(rollSmartDice({ color: 'blue', tokens: yardState.tokens.blue, rollsWithoutSix: 7 }, yardState)).toBe(6);
    }

    // Yard at 6 is NOT 100% guaranteed
    let yard6NonSix = 0;
    for (let i = 0; i < 200; i += 1) {
      if (rollSmartServerDice('blue', yardState, { rollsWithoutSix: 6, consecutiveSixes: 0 }) !== 6) {
        yard6NonSix += 1;
      }
    }
    expect(yard6NonSix).toBeGreaterThan(0);

    // Mid-game safety-net at 9+ returns 6 every time
    for (let i = 0; i < 200; i += 1) {
      expect(rollSmartServerDice('blue', midState, { rollsWithoutSix: 9, consecutiveSixes: 0 })).toBe(6);
    }

    // Mid-game at 8 is NOT 100% guaranteed
    let mid8NonSix = 0;
    for (let i = 0; i < 200; i += 1) {
      if (rollSmartServerDice('blue', midState, { rollsWithoutSix: 8, consecutiveSixes: 0 }) !== 6) {
        mid8NonSix += 1;
      }
    }
    expect(mid8NonSix).toBeGreaterThan(0);
  });

  it('biases capture roll (+85) across 10,000 server rolls and keeps client Web Crypto fallback valid', () => {
    // Blue at 10 (global 10), Yellow at 40 (global 14) -> exact capture on 4, no star/danger/comeback
    const captureState = withTokenPositions(
      createInitialGame({ now: 0 }),
      [10, -1, -1, -1],
      [40, -1, -1, -1],
    );

    const serverCounts = makeEmptyCounts();
    const clientCounts = makeEmptyCounts();
    for (let i = 0; i < SAMPLE_SIZE; i += 1) {
      const sv = rollSmartServerDice('blue', captureState, { rollsWithoutSix: 0, consecutiveSixes: 0 });
      const cv = rollSmartDice(
        { color: 'blue', tokens: captureState.tokens.blue, rollsWithoutSix: 0, consecutiveSixes: 0 },
        captureState,
      );
      expect(isValidDiceValue(sv)).toBe(true);
      expect(isValidDiceValue(cv)).toBe(true);
      serverCounts[sv] += 1;
      clientCounts[cv] += 1;
    }

    const expectedCaptureRate = 185 / 685;
    const expectedOtherRate = 100 / 685;
    const serverCapRate = serverCounts[4] / SAMPLE_SIZE;
    const clientCapRate = clientCounts[4] / SAMPLE_SIZE;
    const serverOtherAvg = (SAMPLE_SIZE - serverCounts[4]) / (5 * SAMPLE_SIZE);

    console.log(
      `[Capture Bias 10k] server P(4)=${(serverCapRate * 100).toFixed(2)}% | client P(4)=${(clientCapRate * 100).toFixed(2)}% | other avg=${(serverOtherAvg * 100).toFixed(2)}% (expected ${(expectedCaptureRate * 100).toFixed(2)}% vs ${(expectedOtherRate * 100).toFixed(2)}%)`,
    );

    expect(Math.abs(serverCapRate - expectedCaptureRate)).toBeLessThan(0.025);
    expect(Math.abs(clientCapRate - expectedCaptureRate)).toBeLessThan(0.025);
    expect(serverCapRate).toBeGreaterThan(serverOtherAvg + 0.09);
  });

  it('keeps 3rd consecutive 6 rare (~11.5%) across 10,000 rolls', () => {
    const state = withTokenPositions(
      createInitialGame({ now: 0 }),
      [10, -1, -1, -1],
      [20, -1, -1, -1],
      { consecutiveSixes: 2, consecutiveSixesByPlayer: { blue: 2, yellow: 0 } },
    );

    let sixes = 0;
    for (let i = 0; i < SAMPLE_SIZE; i += 1) {
      const value = rollSmartServerDice('blue', state, { rollsWithoutSix: 0, consecutiveSixes: 2 });
      expect(isValidDiceValue(value)).toBe(true);
      if (value === 6) sixes += 1;
    }

    const rate = sixes / SAMPLE_SIZE;
    const expected = 65 / 565;
    console.log(`[Anti-Burn 3rd Six 10k] P(6)=${(rate * 100).toFixed(2)}% (expected ${(expected * 100).toFixed(2)}%)`);
    expect(Math.abs(rate - expected)).toBeLessThan(0.025);
    expect(sixes).toBeGreaterThan(0);
  });
});
