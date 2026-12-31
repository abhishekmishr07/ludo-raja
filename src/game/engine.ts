import { getCoordKey, getOpponent, getStepPathPositions, getTokenCoord } from './board';
import {
  detectCaptureOpportunities,
  findCapturableTargetsAt,
  isBlockedByOpponentWall,
} from './capture';
import {
  BASE_POSITION,
  HOME_POSITION,
  MAX_CONSECUTIVE_SIXES,
  PLAYER_COLORS,
  QUICK_MODE_TOKENS_TO_WIN,
  START_POSITION,
  TOKENS_PER_PLAYER,
  TURN_DURATION_MS,
} from './constants';
import {
  GameRuleError,
  type DiceValue,
  type GameConfig,
  type GameMode,
  type GameState,
  type MoveOption,
  type MoveResult,
  type PlayerColor,
  type PlayerTokens,
  type RollResult,
  type TimeoutResult,
  type TokenId,
  type TokenState,
  type WinReason,
} from './types';

function createPlayerTokens(color: PlayerColor, gameMode: GameMode = 'classic'): PlayerTokens {
  const firstPos = gameMode === 'quick' ? START_POSITION : BASE_POSITION;
  return [
    { id: 0, color, position: firstPos },
    { id: 1, color, position: BASE_POSITION },
    { id: 2, color, position: BASE_POSITION },
    { id: 3, color, position: BASE_POSITION },
  ];
}

export function getRequiredHomeCount(state: Pick<GameState, 'config'>): number {
  return state.config?.gameMode === 'quick' ? QUICK_MODE_TOKENS_TO_WIN : TOKENS_PER_PLAYER;
}

export function isValidDiceValue(value: number): value is DiceValue {
  return Number.isInteger(value) && value >= 1 && value <= 6;
}

export function isValidTokenId(value: number): value is TokenId {
  return Number.isInteger(value) && value >= 0 && value < TOKENS_PER_PLAYER;
}

export function createInitialGame(options?: {
  startingPlayer?: PlayerColor;
  now?: number;
  status?: 'waiting' | 'playing';
  config?: GameConfig;
}): GameState {
  const startingPlayer = options?.startingPlayer ?? 'blue';
  const now = options?.now ?? 0;
  const status = options?.status ?? 'playing';
  const config: GameConfig = {
    gameMode: options?.config?.gameMode ?? 'classic',
    protectSameColorBlock: options?.config?.protectSameColorBlock ?? false,
  };
  const mode = config.gameMode ?? 'classic';

  return {
    status,
    phase: 'rolling',
    currentTurn: startingPlayer,
    diceValue: null,
    consecutiveSixes: 0,
    consecutiveSixesByPlayer: { blue: 0, yellow: 0 },
    rollsWithoutSix: { blue: 0, yellow: 0 },
    turnsWithoutSix: { blue: 0, yellow: 0 },
    validMoves: [],
    tokens: {
      blue: createPlayerTokens('blue', mode),
      yellow: createPlayerTokens('yellow', mode),
    },
    winner: null,
    winReason: null,
    turnNumber: 1,
    turnExpiresAt: now + TURN_DURATION_MS,
    lastEvent: null,
    moveCount: 0,
    config,
  };
}

export function resetForRematch(
  previousWinner: PlayerColor | null,
  options?: { now?: number; config?: GameConfig },
): GameState {
  const startingPlayer = previousWinner ? getOpponent(previousWinner) : 'blue';
  return createInitialGame({
    startingPlayer,
    now: options?.now ?? 0,
    status: 'playing',
    config: options?.config,
  });
}

export function getFinishedCount(state: GameState, color: PlayerColor): number {
  return state.tokens[color].filter((token) => token.position === HOME_POSITION).length;
}

export function hasPlayerWon(state: GameState, color: PlayerColor): boolean {
  return getFinishedCount(state, color) >= getRequiredHomeCount(state);
}

export function computeValidMoveOptions(
  state: GameState,
  color: PlayerColor,
  diceValue: DiceValue,
  configOverride?: GameConfig,
): MoveOption[] {
  if (!isValidDiceValue(diceValue)) {
    throw new GameRuleError('INVALID_DICE_VALUE', `Invalid dice value: ${String(diceValue)}`);
  }

  const config = configOverride ?? state.config;
  const options: MoveOption[] = [];

  for (const token of state.tokens[color]) {
    if (token.position === HOME_POSITION) {
      continue;
    }

    if (token.position === BASE_POSITION) {
      if (diceValue !== 6) {
        continue;
      }
      const captures = findCapturableTargetsAt(state, color, START_POSITION, config);
      options.push({
        tokenId: token.id,
        from: BASE_POSITION,
        to: START_POSITION,
        entersBoard: true,
        reachesHome: false,
        captures,
        grantsExtraTurn: true,
      });
      continue;
    }

    const target = token.position + diceValue;
    if (target > HOME_POSITION) {
      continue;
    }

    if (isBlockedByOpponentWall(state, color, token.position, target, config)) {
      continue;
    }

    const reachesHome = target === HOME_POSITION;
    const captures = reachesHome ? [] : findCapturableTargetsAt(state, color, target, config);
    const grantsExtraTurn = diceValue === 6 || reachesHome || captures.length > 0;

    options.push({
      tokenId: token.id,
      from: token.position,
      to: target,
      entersBoard: false,
      reachesHome,
      captures,
      grantsExtraTurn,
    });
  }

  return options;
}

export function getValidMoves(
  state: GameState,
  color: PlayerColor = state.currentTurn,
  diceValue: DiceValue | null = state.diceValue,
): TokenId[] {
  if (diceValue === null) {
    return [];
  }
  return computeValidMoveOptions(state, color, diceValue).map((opt) => opt.tokenId);
}

export function getMoveOption(state: GameState, tokenId: TokenId): MoveOption | null {
  if (state.phase !== 'moving' || state.diceValue === null) {
    return null;
  }
  const options = computeValidMoveOptions(state, state.currentTurn, state.diceValue);
  return options.find((opt) => opt.tokenId === tokenId) ?? null;
}

/**
 * Smart auto-move selector:
 * - If exactly 1 valid move exists -> auto-move that token.
 * - If ALL valid moves start from the exact same spot (e.g. all in base on 6)
 *   -> auto-move the 1st token automatically.
 * (No capture-leak: never gives away whether a roll contains a capture before moving.)
 */
export function getAutoPlayTokenId(validOptions: readonly MoveOption[]): TokenId | null {
  if (validOptions.length === 0) return null;
  if (validOptions.length === 1) return validOptions[0]!.tokenId;
  const firstFrom = validOptions[0]!.from;
  const allSameSpot = validOptions.every((opt) => opt.from === firstFrom);
  if (allSameSpot) {
    return validOptions[0]!.tokenId;
  }
  return null;
}

/**
 * Processes a dice roll for the current player.
 * Does NOT mutate `state`.
 *
 * Handles:
 * - Three consecutive 6s: third 6 is cancelled, turn passes immediately
 * - Zero valid moves: turn passes automatically
 * - Single valid move: reports `shouldAutoPlayTokenId`, and optionally plays it immediately
 *   when `options.autoPlaySingleMove` is true
 */
export function rollDice(
  state: GameState,
  diceValue: DiceValue,
  options?: { now?: number; autoPlaySingleMove?: boolean },
): RollResult {
  if (state.status !== 'playing') {
    throw new GameRuleError('GAME_NOT_PLAYING', 'Cannot roll dice when game is not playing.');
  }
  if (state.phase !== 'rolling') {
    throw new GameRuleError('INVALID_PHASE', `Cannot roll dice during phase "${state.phase}".`);
  }
  if (!isValidDiceValue(diceValue)) {
    throw new GameRuleError('INVALID_DICE_VALUE', `Invalid dice value: ${String(diceValue)}`);
  }

  const now = options?.now ?? 0;
  const player = state.currentTurn;
  const nextPlayer = getOpponent(player);
  const newConsecutiveSixes = diceValue === 6 ? state.consecutiveSixes + 1 : 0;
  const prevNoSix = state.rollsWithoutSix ?? state.turnsWithoutSix ?? { blue: 0, yellow: 0 };
  const nextRollsWithoutSix: Record<PlayerColor, number> = {
    blue: prevNoSix.blue,
    yellow: prevNoSix.yellow,
    [player]: diceValue === 6 ? 0 : prevNoSix[player] + 1,
  };
  const resetConsecutiveByPlayer: Record<PlayerColor, number> = { blue: 0, yellow: 0 };
  const activeConsecutiveByPlayer: Record<PlayerColor, number> = {
    blue: 0,
    yellow: 0,
    [player]: newConsecutiveSixes,
  };

  // Rule: Three 6s in a row — third is cancelled and turn passes
  if (newConsecutiveSixes >= MAX_CONSECUTIVE_SIXES) {
    const cancelledState: GameState = {
      ...state,
      phase: 'rolling',
      currentTurn: nextPlayer,
      diceValue: 6,
      consecutiveSixes: 0,
      consecutiveSixesByPlayer: resetConsecutiveByPlayer,
      rollsWithoutSix: nextRollsWithoutSix,
      turnsWithoutSix: nextRollsWithoutSix,
      validMoves: [],
      turnNumber: state.turnNumber + 1,
      turnExpiresAt: now + TURN_DURATION_MS,
      lastEvent: {
        type: 'triple_six_cancelled',
        player,
        diceValue: 6,
        nextPlayer,
        timestamp: now,
      },
    };
    return {
      state: cancelledState,
      diceValue: 6,
      validMoves: [],
      tripleSixCancelled: true,
      turnPassed: true,
      shouldAutoPlayTokenId: null,
      autoMoveResult: null,
      captureOpportunities: [],
    };
  }

  const validOptions = computeValidMoveOptions(state, player, diceValue);
  const validTokenIds = validOptions.map((opt) => opt.tokenId);
  const captureReport = detectCaptureOpportunities(state, player, diceValue, state.config);

  // Rule: If no move is possible, pass automatically
  if (validTokenIds.length === 0) {
    const passedState: GameState = {
      ...state,
      phase: 'rolling',
      currentTurn: nextPlayer,
      diceValue,
      consecutiveSixes: 0,
      consecutiveSixesByPlayer: resetConsecutiveByPlayer,
      rollsWithoutSix: nextRollsWithoutSix,
      turnsWithoutSix: nextRollsWithoutSix,
      validMoves: [],
      turnNumber: state.turnNumber + 1,
      turnExpiresAt: now + TURN_DURATION_MS,
      lastEvent: {
        type: 'no_valid_moves',
        player,
        diceValue,
        nextPlayer,
        timestamp: now,
      },
    };
    return {
      state: passedState,
      diceValue,
      validMoves: [],
      tripleSixCancelled: false,
      turnPassed: true,
      shouldAutoPlayTokenId: null,
      autoMoveResult: null,
      captureOpportunities: [],
    };
  }

  const shouldAutoPlayTokenId = getAutoPlayTokenId(validOptions);

  const rolledState: GameState = {
    ...state,
    phase: 'moving',
    diceValue,
    consecutiveSixes: newConsecutiveSixes,
    consecutiveSixesByPlayer: activeConsecutiveByPlayer,
    rollsWithoutSix: nextRollsWithoutSix,
    turnsWithoutSix: nextRollsWithoutSix,
    validMoves: validTokenIds,
    turnExpiresAt: now + TURN_DURATION_MS,
    lastEvent: {
      type: 'roll',
      player,
      diceValue,
      validTokenIds,
      consecutiveSixes: newConsecutiveSixes,
      timestamp: now,
    },
  };

  if (options?.autoPlaySingleMove && shouldAutoPlayTokenId !== null) {
    const autoMoveResult = applyMove(rolledState, shouldAutoPlayTokenId, {
      now,
      autoPlayed: true,
    });
    return {
      state: autoMoveResult.state,
      diceValue,
      validMoves: validTokenIds,
      tripleSixCancelled: false,
      turnPassed: autoMoveResult.nextPlayer !== player && !autoMoveResult.gameWon,
      shouldAutoPlayTokenId,
      autoMoveResult,
      captureOpportunities: captureReport.opportunities,
    };
  }

  return {
    state: rolledState,
    diceValue,
    validMoves: validTokenIds,
    tripleSixCancelled: false,
    turnPassed: false,
    shouldAutoPlayTokenId,
    autoMoveResult: null,
    captureOpportunities: captureReport.opportunities,
  };
}

/**
 * Applies a validated move for the current player's token.
 * Does NOT mutate `state`.
 */
export function applyMove(
  state: GameState,
  tokenId: TokenId,
  options?: { now?: number; autoPlayed?: boolean; timedOut?: boolean; player?: PlayerColor },
): MoveResult {
  if (state.status !== 'playing') {
    throw new GameRuleError('GAME_NOT_PLAYING', 'Cannot move token when game is not playing.');
  }
  if (options?.player !== undefined && options.player !== state.currentTurn) {
    throw new GameRuleError('WRONG_PLAYER', `It is ${state.currentTurn}'s turn, not ${options.player}'s.`);
  }
  if (state.phase !== 'moving' || state.diceValue === null) {
    throw new GameRuleError('INVALID_PHASE', `Cannot move token during phase "${state.phase}".`);
  }
  if (!isValidTokenId(tokenId)) {
    throw new GameRuleError('INVALID_TOKEN_ID', `Invalid token ID: ${String(tokenId)}`);
  }

  const player = state.currentTurn;
  const diceValue = state.diceValue;
  const validOptions = computeValidMoveOptions(state, player, diceValue);
  const move = validOptions.find((opt) => opt.tokenId === tokenId);

  if (!move) {
    throw new GameRuleError(
      'MOVE_NOT_ALLOWED',
      `Token ${tokenId} of ${player} cannot move with dice value ${diceValue}.`,
    );
  }

  const now = options?.now ?? 0;
  const autoPlayed = options?.autoPlayed ?? false;
  const timedOut = options?.timedOut ?? false;

  // Update moving player's token
  const updatedPlayerTokens = state.tokens[player].map((token) =>
    token.id === tokenId ? { ...token, position: move.to } : token,
  ) as unknown as PlayerTokens;

  // Send captured opponent tokens back to base
  const opponentColor = getOpponent(player);
  const capturedIds = new Set(move.captures.map((c) => c.tokenId));
  const updatedOpponentTokens =
    capturedIds.size > 0
      ? (state.tokens[opponentColor].map((token) =>
          capturedIds.has(token.id) ? { ...token, position: BASE_POSITION } : token,
        ) as unknown as PlayerTokens)
      : state.tokens[opponentColor];

  const updatedTokens: Record<PlayerColor, PlayerTokens> = {
    blue: player === 'blue' ? updatedPlayerTokens : updatedOpponentTokens,
    yellow: player === 'yellow' ? updatedPlayerTokens : updatedOpponentTokens,
  };

  const finishedCount = updatedPlayerTokens.filter((t) => t.position === HOME_POSITION).length;
  const gameWon = finishedCount >= getRequiredHomeCount(state);

  if (gameWon) {
    const wonState: GameState = {
      ...state,
      status: 'finished',
      phase: 'finished',
      tokens: updatedTokens,
      validMoves: [],
      winner: player,
      winReason: 'completed',
      consecutiveSixes: 0,
      consecutiveSixesByPlayer: { blue: 0, yellow: 0 },
      moveCount: state.moveCount + 1,
      lastEvent: {
        type: 'move',
        player,
        tokenId,
        diceValue,
        from: move.from,
        to: move.to,
        pathPositions: getStepPathPositions(move.from, move.to),
        captured: move.captures,
        reachesHome: move.reachesHome,
        extraTurn: false,
        nextPlayer: player,
        autoPlayed,
        timedOut,
        timestamp: now,
      },
    };
    return {
      state: wonState,
      move,
      nextPlayer: player,
      gameWon: true,
    };
  }

  const nextPlayer = move.grantsExtraTurn ? player : opponentColor;
  const nextConsecutiveSixes = move.grantsExtraTurn ? state.consecutiveSixes : 0;
  const nextConsecutiveByPlayer: Record<PlayerColor, number> = move.grantsExtraTurn
    ? {
        blue: 0,
        yellow: 0,
        [player]: nextConsecutiveSixes,
      }
    : { blue: 0, yellow: 0 };

  const nextState: GameState = {
    ...state,
    phase: 'rolling',
    currentTurn: nextPlayer,
    diceValue: diceValue,
    consecutiveSixes: nextConsecutiveSixes,
    consecutiveSixesByPlayer: nextConsecutiveByPlayer,
    validMoves: [],
    tokens: updatedTokens,
    turnNumber: state.turnNumber + 1,
    turnExpiresAt: now + TURN_DURATION_MS,
    moveCount: state.moveCount + 1,
    lastEvent: {
      type: 'move',
      player,
      tokenId,
      diceValue,
      from: move.from,
      to: move.to,
      pathPositions: getStepPathPositions(move.from, move.to),
      captured: move.captures,
      reachesHome: move.reachesHome,
      extraTurn: move.grantsExtraTurn,
      nextPlayer,
      autoPlayed,
      timedOut,
      timestamp: now,
    },
  };

  return {
    state: nextState,
    move,
    nextPlayer,
    gameWon: false,
  };
}

/**
 * If the current state is in 'moving' phase with exactly one legal move, applies it.
 * Otherwise returns null.
 */
export function autoPlayIfSingleMove(
  state: GameState,
  options?: { now?: number },
): MoveResult | null {
  if (state.status !== 'playing' || state.phase !== 'moving' || state.validMoves.length !== 1) {
    return null;
  }
  const onlyTokenId = state.validMoves[0];
  if (onlyTokenId === undefined) {
    return null;
  }
  return applyMove(state, onlyTokenId, { now: options?.now ?? 0, autoPlayed: true });
}

/**
 * Deterministic priority chooser used on turn timeout:
 * 1. Reach home (56) — permanent progress + extra turn
 * 2. Capture opponent token(s) (more captures preferred)
 * 3. Bring token out of base (-1 -> 0)
 * 4. Advance furthest token (closest to home)
 * 5. Lowest token ID as tie-breaker
 */
export function pickBestTimeoutMove(options: readonly MoveOption[]): MoveOption {
  if (options.length === 0) {
    throw new GameRuleError('MOVE_NOT_ALLOWED', 'No valid moves available to pick.');
  }

  const score = (opt: MoveOption): number => {
    if (opt.reachesHome) return 3_000;
    if (opt.captures.length > 0) return 2_000 + opt.captures.length * 100;
    if (opt.entersBoard) return 500;
    return opt.to;
  };

  const sorted = [...options].sort((a, b) => {
    const diff = score(b) - score(a);
    if (diff !== 0) return diff;
    return a.tokenId - b.tokenId;
  });

  return sorted[0]!;
}

/**
 * Handles the 30-second turn timeout by automatically making a valid action:
 * - In 'rolling' phase: rolls `diceRollValue` (required if called from deterministic server/test),
 *   and if any valid moves exist, plays the best one automatically.
 * - In 'moving' phase: picks and applies the best valid move automatically.
 */
export function handleTimeout(
  state: GameState,
  diceRollValue?: DiceValue,
  options?: { now?: number },
): TimeoutResult {
  if (state.status !== 'playing') {
    throw new GameRuleError('GAME_NOT_PLAYING', 'Cannot handle timeout when game is not playing.');
  }

  const now = options?.now ?? 0;

  if (state.phase === 'moving') {
    if (state.diceValue === null) {
      throw new GameRuleError('INVALID_PHASE', 'Missing dice value during moving phase.');
    }
    const validOptions = computeValidMoveOptions(state, state.currentTurn, state.diceValue);
    const chosen = pickBestTimeoutMove(validOptions);
    const moveResult = applyMove(state, chosen.tokenId, {
      now,
      autoPlayed: true,
      timedOut: true,
    });
    return {
      state: moveResult.state,
      rollResult: null,
      moveResult,
      action: 'moved',
    };
  }

  if (state.phase === 'rolling') {
    if (diceRollValue === undefined || !isValidDiceValue(diceRollValue)) {
      throw new GameRuleError(
        'INVALID_DICE_VALUE',
        'A valid diceRollValue (1..6) is required when handling timeout in rolling phase.',
      );
    }

    const rollResult = rollDice(state, diceRollValue, { now, autoPlaySingleMove: false });

    if (rollResult.tripleSixCancelled) {
      return {
        state: rollResult.state,
        rollResult,
        moveResult: null,
        action: 'rolled_triple_six_cancelled',
      };
    }

    if (rollResult.turnPassed) {
      return {
        state: rollResult.state,
        rollResult,
        moveResult: null,
        action: 'rolled_and_passed',
      };
    }

    const validOptions = computeValidMoveOptions(
      rollResult.state,
      rollResult.state.currentTurn,
      diceRollValue,
    );
    const chosen = pickBestTimeoutMove(validOptions);
    const moveResult = applyMove(rollResult.state, chosen.tokenId, {
      now,
      autoPlayed: true,
      timedOut: true,
    });

    return {
      state: moveResult.state,
      rollResult,
      moveResult,
      action: 'rolled_and_moved',
    };
  }

  throw new GameRuleError('INVALID_PHASE', `Cannot handle timeout during phase "${state.phase}".`);
}

/**
 * Ends the game immediately due to opponent disconnect (60s) or forfeit.
 */
export function declareWinner(
  state: GameState,
  winner: PlayerColor,
  reason: Extract<WinReason, 'opponent_timeout' | 'forfeit'>,
  options?: { now?: number },
): GameState {
  if (state.status === 'finished') {
    return state;
  }

  const now = options?.now ?? 0;

  return {
    ...state,
    status: 'finished',
    phase: 'finished',
    validMoves: [],
    winner,
    winReason: reason,
    lastEvent: {
      type: 'win',
      winner,
      reason,
      timestamp: now,
    },
  };
}

/**
 * Groups all tokens currently occupying the same board grid coordinate.
 * Helpful for rendering and hit-testing stacked tokens on 2D and 3D boards.
 */
export function getStackedTokens(state: GameState): Map<string, TokenState[]> {
  const groups = new Map<string, TokenState[]>();

  for (const color of PLAYER_COLORS) {
    for (const token of state.tokens[color]) {
      const coord = getTokenCoord(color, token.id, token.position);
      const key = getCoordKey(coord);
      const existing = groups.get(key);
      if (existing) {
        existing.push(token);
      } else {
        groups.set(key, [token]);
      }
    }
  }

  return groups;
}
