export type PlayerColor = 'blue' | 'yellow';
export type DiceValue = 1 | 2 | 3 | 4 | 5 | 6;
export type TokenId = 0 | 1 | 2 | 3;

export type GameMode = 'classic' | 'quick';
export type GameStatus = 'waiting' | 'playing' | 'finished';
export type TurnPhase = 'rolling' | 'moving' | 'finished';
export type WinReason = 'completed' | 'opponent_timeout' | 'forfeit';

export interface GameConfig {
  /** 'classic' = all 4 tokens start in base & 4 home wins. 'quick' = 1 token starts out & 2 home wins. */
  readonly gameMode?: GameMode;
  /** When true, 2+ stacked same-colour tokens on a non-safe cell form a protected block */
  readonly protectSameColorBlock?: boolean;
}

export interface GridCoord {
  readonly row: number;
  readonly col: number;
}

export interface TokenState {
  readonly id: TokenId;
  readonly color: PlayerColor;
  /**
   * Relative journey position:
   * -1 = in base (yard)
   * 0..50 = shared outer track
   * 51..55 = player's private home stretch
   * 56 = finished (home)
   */
  readonly position: number;
}

export interface CapturedTokenInfo {
  readonly color: PlayerColor;
  readonly tokenId: TokenId;
  readonly fromTrackIndex: number;
}

export interface MoveOption {
  readonly tokenId: TokenId;
  readonly from: number;
  readonly to: number;
  readonly entersBoard: boolean;
  readonly reachesHome: boolean;
  readonly captures: readonly CapturedTokenInfo[];
  readonly grantsExtraTurn: boolean;
}

export type GameEvent =
  | {
      readonly type: 'roll';
      readonly player: PlayerColor;
      readonly diceValue: DiceValue;
      readonly validTokenIds: readonly TokenId[];
      readonly consecutiveSixes: number;
      readonly timestamp: number;
    }
  | {
      readonly type: 'triple_six_cancelled';
      readonly player: PlayerColor;
      readonly diceValue: 6;
      readonly nextPlayer: PlayerColor;
      readonly timestamp: number;
    }
  | {
      readonly type: 'no_valid_moves';
      readonly player: PlayerColor;
      readonly diceValue: DiceValue;
      readonly nextPlayer: PlayerColor;
      readonly timestamp: number;
    }
  | {
      readonly type: 'move';
      readonly player: PlayerColor;
      readonly tokenId: TokenId;
      readonly diceValue: DiceValue;
      readonly from: number;
      readonly to: number;
      readonly pathPositions: readonly number[];
      readonly captured: readonly CapturedTokenInfo[];
      readonly reachesHome: boolean;
      readonly extraTurn: boolean;
      readonly nextPlayer: PlayerColor;
      readonly autoPlayed: boolean;
      readonly timedOut: boolean;
      readonly timestamp: number;
    }
  | {
      readonly type: 'win';
      readonly winner: PlayerColor;
      readonly reason: WinReason;
      readonly timestamp: number;
    };

export type PlayerTokens = readonly [TokenState, TokenState, TokenState, TokenState];

export interface PlayerMatchStats {
  readonly rolls: number;
  readonly sixes: number;
  readonly captures: number;
  readonly completed: number;
}

export interface MatchStats {
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly blue: PlayerMatchStats;
  readonly yellow: PlayerMatchStats;
}

export interface GameState {
  readonly status: GameStatus;
  readonly phase: TurnPhase;
  readonly currentTurn: PlayerColor;
  readonly diceValue: DiceValue | null;
  readonly consecutiveSixes: number;
  readonly consecutiveSixesByPlayer?: Readonly<Record<PlayerColor, number>>;
  readonly rollsWithoutSix?: Readonly<Record<PlayerColor, number>>;
  readonly turnsWithoutSix?: Readonly<Record<PlayerColor, number>>;
  readonly validMoves: readonly TokenId[];
  readonly tokens: Readonly<Record<PlayerColor, PlayerTokens>>;
  readonly winner: PlayerColor | null;
  readonly winReason: WinReason | null;
  readonly turnNumber: number;
  readonly turnExpiresAt: number;
  readonly lastEvent: GameEvent | null;
  readonly moveCount: number;
  readonly config?: GameConfig;
}

export interface RollResult {
  readonly state: GameState;
  readonly diceValue: DiceValue;
  readonly validMoves: readonly TokenId[];
  readonly tripleSixCancelled: boolean;
  readonly turnPassed: boolean;
  readonly shouldAutoPlayTokenId: TokenId | null;
  readonly autoMoveResult: MoveResult | null;
  readonly captureOpportunities: readonly import('./capture').CaptureOpportunity[];
}

export interface MoveResult {
  readonly state: GameState;
  readonly move: MoveOption;
  readonly nextPlayer: PlayerColor;
  readonly gameWon: boolean;
}

export interface TimeoutResult {
  readonly state: GameState;
  readonly rollResult: RollResult | null;
  readonly moveResult: MoveResult | null;
  readonly action: 'rolled_and_passed' | 'rolled_triple_six_cancelled' | 'rolled_and_moved' | 'moved';
}

export type GameRuleErrorCode =
  | 'GAME_NOT_PLAYING'
  | 'INVALID_PHASE'
  | 'INVALID_DICE_VALUE'
  | 'INVALID_TOKEN_ID'
  | 'MOVE_NOT_ALLOWED'
  | 'WRONG_PLAYER';

export class GameRuleError extends Error {
  readonly code: GameRuleErrorCode;

  constructor(code: GameRuleErrorCode, message: string) {
    super(message);
    this.name = 'GameRuleError';
    this.code = code;
  }
}
