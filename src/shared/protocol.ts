import type {
  CaptureOpportunity,
  CapturedTokenInfo,
  DiceValue,
  GameConfig,
  GameState,
  MatchStats,
  PlayerColor,
  TokenId,
} from '../game';

export interface PlayerInfo {
  readonly color: PlayerColor;
  readonly name: string;
  readonly connected: boolean;
  readonly sessionId: string;
}

export interface ChatMessage {
  readonly id: string;
  readonly senderColor: PlayerColor;
  readonly senderName: string;
  readonly text: string;
  readonly timestamp: number;
}

export interface EmojiReactionEvent {
  readonly id: string;
  readonly senderColor: PlayerColor;
  readonly emoji: string;
  readonly timestamp: number;
}

export interface RoomSnapshot {
  readonly code: string;
  readonly status: 'waiting' | 'playing' | 'finished';
  readonly players: {
    readonly blue: Omit<PlayerInfo, 'sessionId'> | null;
    readonly yellow: Omit<PlayerInfo, 'sessionId'> | null;
  };
  readonly game: GameState;
  readonly stats: MatchStats;
  readonly config: GameConfig;
  readonly messages: readonly ChatMessage[];
}

export interface GotiMovePayload {
  readonly eventId: string;
  readonly player: PlayerColor;
  readonly tokenId: TokenId;
  readonly from: number;
  readonly to: number;
  readonly pathPositions: readonly number[];
  readonly captured: readonly CapturedTokenInfo[];
  readonly reachesHome: boolean;
  readonly grantsExtraTurn: boolean;
  readonly gameWon: boolean;
  readonly autoPlayed?: boolean;
  readonly nextState: GameState;
  readonly stats: MatchStats;
}

export interface DiceRollPayload {
  readonly eventId: string;
  readonly player: PlayerColor;
  readonly diceValue: DiceValue;
  readonly validMoves: readonly TokenId[];
  readonly captureOpportunities: readonly CaptureOpportunity[];
  readonly tripleSixCancelled: boolean;
  readonly turnPassed: boolean;
  readonly shouldAutoPlayTokenId: TokenId | null;
  readonly autoMove: GotiMovePayload | null;
  readonly nextState: GameState;
  readonly stats: MatchStats;
}

export interface AckResult<T = undefined> {
  readonly ok: boolean;
  readonly error?: string;
  readonly data?: T;
}

export interface JoinRoomData {
  readonly code: string;
  readonly color: PlayerColor;
  readonly sessionId: string;
  readonly snapshot: RoomSnapshot;
  readonly rejoined?: boolean;
}

export const QUICK_EMOJIS = ['😂', '❤️', '🔥', '😭', '😮', '👏', '😎', '🙏'] as const;
export type QuickEmoji = (typeof QUICK_EMOJIS)[number];
