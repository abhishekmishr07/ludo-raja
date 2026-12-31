import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { io, type Socket } from 'socket.io-client';
import {
  ArrowLeft,
  Check,
  Copy,
  MessageCircle,
  Share2,
  Smile,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  BASE_POSITION,
  BOT_THINK_DELAY_MS,
  LAST_TRACK_POSITION,
  TURN_DURATION_MS,
  applyMove,
  computeValidMoveOptions,
  createInitialGame,
  getFinishedCount,
  getRequiredHomeCount,
  rollSmartDice,
  getStepPathPositions,
  getTokenCoord,
  handleTimeout,
  isSafePosition,
  isValidDiceValue,
  pickBestBotMove,
  resetForRematch,
  rollDice,
  type DiceValue,
  type GameMode,
  type GameState,
  type MatchStats,
  type PlayerColor,
  type TokenId,
} from './game';
import {
  QUICK_BAR_EMOJIS,
  SOCIAL_COOLDOWN_MS,
  type AckResult,
  type ChatMessage,
  type DiceRollPayload,
  type EmojiReactionEvent,
  type GotiMovePayload,
  type JoinRoomData,
  type RoomSnapshot,
} from './shared/protocol';
import { Logo } from './components/Logo';
import { Board2D, TOKEN_STEP_DURATION_MS, type BoardEffect } from './components/Board2D';
import { CaptureCelebration, type CaptureCelebrationInfo } from './components/CaptureCelebration';
import { DICE_ROLL_DURATION_MS, Dice3D } from './components/Dice3D';
import { ChatDrawer } from './components/ChatDrawer';
import { CHAT_POPUP_DURATION_MS, ChatPopup } from './components/ChatPopup';
import { EMOJI_BUBBLE_DURATION_MS, EmojiOverlay, type FloatingEmojiItem } from './components/EmojiOverlay';
import { ResultModal } from './components/ResultModal';
import { soundFx } from './utils/sounds';

type ViewMode = 'home' | 'create_lobby' | 'join_form' | 'game';
type PlayMode = 'online' | 'demo' | 'bot';

const SESSION_KEY = 'ludo_raja_session_v2';
const LAST_ROOM_KEY = 'ludo_raja_last_room_v2';
const NAME_KEY = 'ludo_raja_name_v2';
const RING_RADIUS = 19;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function getOrCreateSessionId(): string {
  try {
    const existing = sessionStorage.getItem(SESSION_KEY);
    if (existing && existing.length >= 6) return existing;
    const created = `sess_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;
    sessionStorage.setItem(SESSION_KEY, created);
    return created;
  } catch {
    return `sess_${Math.random().toString(36).slice(2, 10)}`;
  }
}

/** Dynamic weighted dice roll used in offline Demo & Bot modes (online uses server rollSmartServerDice). */
function rollLocalSmartDice(color: PlayerColor, state: GameState): DiceValue {
  return rollSmartDice(
    {
      color,
      tokens: state.tokens[color],
      rollsWithoutSix: state.rollsWithoutSix?.[color] ?? state.turnsWithoutSix?.[color] ?? 0,
      consecutiveSixes:
        state.consecutiveSixesByPlayer?.[color] ??
        (state.currentTurn === color ? state.consecutiveSixes : 0),
    },
    state,
  );
}

const MAX_SEEN_EVENT_IDS = 200;
const SOCKET_ACK_TIMEOUT_MS = 5000;

function createInitialStats(now: number): MatchStats {
  return {
    startedAt: now,
    endedAt: null,
    blue: { rolls: 0, sixes: 0, captures: 0, completed: 0 },
    yellow: { rolls: 0, sixes: 0, captures: 0, completed: 0 },
  };
}

function makeEventId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function AvatarWithTimer({
  color,
  name,
  isActive,
  progress,
  urgent = false,
}: {
  color: PlayerColor;
  name: string;
  isActive: boolean;
  progress: number; // 0..1 remaining
  urgent?: boolean;
}) {
  const strokeColor = urgent ? '#ef4444' : color === 'blue' ? '#5886C6' : '#F0B94D';
  const offset = RING_CIRCUMFERENCE * (1 - Math.max(0, Math.min(1, progress)));

  return (
    <div className={`avatar-ring-wrap ${isActive && urgent ? 'timer-urgent' : ''}`}>
      <svg viewBox="0 0 44 44" className="timer-ring-svg" aria-hidden="true">
        <circle cx="22" cy="22" r={RING_RADIUS} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="3.2" />
        {isActive && (
          <circle
            cx="22"
            cy="22"
            r={RING_RADIUS}
            fill="none"
            stroke={strokeColor}
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeDasharray={RING_CIRCUMFERENCE}
            strokeDashoffset={offset}
            style={{ transition: 'stroke-dashoffset 0.25s linear, stroke 0.2s ease' }}
          />
        )}
      </svg>
      <div className={`p-avatar ${color}`}>{name.slice(0, 1).toUpperCase()}</div>
    </div>
  );
}

export function App() {
  const [view, setView] = useState<ViewMode>('home');
  const [playMode, setPlayMode] = useState<PlayMode>('online');
  const [myName, setMyName] = useState<string>(() => {
    try {
      return localStorage.getItem(NAME_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [joinCode, setJoinCode] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [myColor, setMyColor] = useState<PlayerColor>('blue');
  const [players, setPlayers] = useState<RoomSnapshot['players']>({
    blue: { color: 'blue', name: 'Player 1', connected: true },
    yellow: { color: 'yellow', name: 'Player 2', connected: true },
  });
  const [gameState, setGameState] = useState<GameState>(() => createInitialGame({ now: Date.now() }));
  const [matchStats, setMatchStats] = useState<MatchStats>(() => createInitialStats(Date.now()));
  const [gameMode, setGameMode] = useState<GameMode>('classic');
  const [protectBlocks, setProtectBlocks] = useState(false);
  const [sixGlowPlayer, setSixGlowPlayer] = useState<PlayerColor | null>(null);
  const [captureCeleb, setCaptureCeleb] = useState<CaptureCelebrationInfo | null>(null);
  const celebSeqRef = useRef(1);
  const [volume, setVolume] = useState(0.85);
  const [soundMenuOpen, setSoundMenuOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [unreadChat, setUnreadChat] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [popupMsgs, setPopupMsgs] = useState<ChatMessage[]>([]);
  const [emojiTrayOpen, setEmojiTrayOpen] = useState(false);
  const [floatingEmojis, setFloatingEmojis] = useState<FloatingEmojiItem[]>([]);
  const [socialCooldownProgress, setSocialCooldownProgress] = useState(0);
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState<number>(TURN_DURATION_MS / 1000);

  const [displayDice, setDisplayDice] = useState<DiceValue>(6);
  const [rollTrigger, setRollTrigger] = useState(0);
  const [isRolling, setIsRolling] = useState(false);
  const [isAnimating, setIsAnimating] = useState(false);
  const [displayOverrides, setDisplayOverrides] = useState<Record<string, number>>({});
  const [hoppingKey, setHoppingKey] = useState<string | null>(null);
  const [hopSeq, setHopSeq] = useState(0);
  const [hopStepIndex, setHopStepIndex] = useState(0);
  const [slidingBackKeys, setSlidingBackKeys] = useState<Set<string>>(new Set());
  const [boardShake, setBoardShake] = useState(false);
  const [boardEffects, setBoardEffects] = useState<BoardEffect[]>([]);
  const fxSeqRef = useRef(1);

  const [muted, setMuted] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; warn?: boolean } | null>(null);
  const [reconnecting, setReconnecting] = useState(false);

  const socketRef = useRef<Socket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const popupTimersRef = useRef<Map<string, number>>(new Map());
  const socialCooldownEndAtRef = useRef<number>(0);
  const socialCooldownRafRef = useRef<number | null>(null);
  const sessionIdRef = useRef<string>(getOrCreateSessionId());
  const viewRef = useRef(view);
  viewRef.current = view;
  const playModeRef = useRef(playMode);
  playModeRef.current = playMode;
  const chatOpenRef = useRef(chatOpen);
  chatOpenRef.current = chatOpen;
  const myColorRef = useRef(myColor);
  myColorRef.current = myColor;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const gameRef = useRef(gameState);
  gameRef.current = gameState;
  const isRollingRef = useRef(isRolling);
  isRollingRef.current = isRolling;
  const isAnimatingRef = useRef(isAnimating);
  isAnimatingRef.current = isAnimating;
  const lockRef = useRef(false);
  const matchEpochRef = useRef(0);
  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const pendingSnapshotRef = useRef<RoomSnapshot | null>(null);
  const playersRef = useRef(players);
  playersRef.current = players;
  const timersRef = useRef<number[]>([]);
  const toastTimerRef = useRef<number | null>(null);

  const markEventSeen = useCallback((eventId: string): boolean => {
    const seen = seenEventIdsRef.current;
    if (seen.has(eventId)) return false;
    seen.add(eventId);
    if (seen.size > MAX_SEEN_EVENT_IDS) {
      const oldest = seen.values().next().value;
      if (oldest !== undefined) seen.delete(oldest);
    }
    return true;
  }, []);

  const flushPendingSnapshot = useCallback(() => {
    const snap = pendingSnapshotRef.current;
    if (!snap) return;
    pendingSnapshotRef.current = null;
    setRoomCode(snap.code);
    setPlayers(snap.players);
    setGameState(snap.game);
    if (snap.stats) setMatchStats(snap.stats);
    setMessages([...snap.messages]);
    if (snap.game.diceValue) setDisplayDice(snap.game.diceValue);
  }, []);

  const schedule = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
    return id;
  }, []);

  const clearScheduled = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  const showToast = useCallback((text: string, duration = 1600, warn = false) => {
    setToast({ text, warn });
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), duration);
  }, []);

  const triggerBubbleFeedback = useCallback(() => {
    if (!mutedRef.current) soundFx.bubblePop();
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(20);
      }
    } catch {
      // Ignore vibration API restrictions
    }
  }, []);

  const startSocialCooldown = useCallback(() => {
    const endAt = Date.now() + SOCIAL_COOLDOWN_MS;
    socialCooldownEndAtRef.current = endAt;
    setSocialCooldownProgress(1);
    if (socialCooldownRafRef.current !== null) {
      window.cancelAnimationFrame(socialCooldownRafRef.current);
    }
    const tick = () => {
      const remaining = Math.max(0, endAt - Date.now());
      const progress = remaining / SOCIAL_COOLDOWN_MS;
      setSocialCooldownProgress(progress);
      if (remaining > 0) {
        socialCooldownRafRef.current = window.requestAnimationFrame(tick);
      } else {
        socialCooldownRafRef.current = null;
      }
    };
    socialCooldownRafRef.current = window.requestAnimationFrame(tick);
  }, []);

  const showChatPopup = useCallback(
    (msg: ChatMessage) => {
      setPopupMsgs((prev) => [...prev.filter((m) => m.id !== msg.id), msg].slice(-2));
      triggerBubbleFeedback();
      const prevTimer = popupTimersRef.current.get(msg.id);
      if (prevTimer !== undefined) window.clearTimeout(prevTimer);
      const timerId = window.setTimeout(() => {
        popupTimersRef.current.delete(msg.id);
        setPopupMsgs((prev) => prev.filter((item) => item.id !== msg.id));
      }, CHAT_POPUP_DURATION_MS);
      popupTimersRef.current.set(msg.id, timerId);
    },
    [triggerBubbleFeedback],
  );

  const spawnEmoji = useCallback(
    (id: string, emoji: string, senderColor: PlayerColor, senderName: string) => {
      const xShift = Math.round((Math.random() - 0.5) * 44);
      setFloatingEmojis((prev) => [
        ...prev.slice(-6),
        { id, emoji, senderColor, senderName, xShift },
      ]);
      triggerBubbleFeedback();
      schedule(() => {
        setFloatingEmojis((prev) => prev.filter((item) => item.id !== id));
      }, EMOJI_BUBBLE_DURATION_MS + 140);
    },
    [schedule, triggerBubbleFeedback],
  );

  const triggerSixGlow = useCallback(
    (color: PlayerColor) => {
      setSixGlowPlayer(color);
      schedule(() => {
        setSixGlowPlayer((prev) => (prev === color ? null : prev));
      }, 1350);
    },
    [schedule],
  );

  // Visual turn timer ring & countdown bar (auto-roll/auto-move runs on server for online, locally for demo/bot)
  useEffect(() => {
    if (view !== 'game' || gameState.status !== 'playing') return;
    const update = () => {
      const rem = Math.max(0, gameRef.current.turnExpiresAt - Date.now());
      setSecondsLeft(Math.ceil(rem / 1000));
    };
    update();
    const id = window.setInterval(update, 200);
    return () => window.clearInterval(id);
  }, [view, gameState.status, gameState.turnExpiresAt]);

  const spawnBoardFx = useCallback(
    (color: PlayerColor, tokenId: TokenId, position: number, kind: BoardEffect['kind']) => {
      const coord = getTokenCoord(color, tokenId, position);
      const id = fxSeqRef.current++;
      const fxColor = color === 'blue' ? '#1D5BBF' : '#D99B16';
      setBoardEffects((prev) => [...prev.slice(-6), { id, row: coord.row, col: coord.col, kind, color: fxColor }]);
      schedule(() => {
        setBoardEffects((prev) => prev.filter((item) => item.id !== id));
      }, kind === 'ripple' ? 340 : 580);
    },
    [schedule],
  );

  // Step-by-step pawn hop + ripple + smooth slide-back arc on capture
  const playMoveAnimation = useCallback(
    (
      color: PlayerColor,
      tokenId: TokenId,
      from: number,
      to: number,
      captured: readonly { color: PlayerColor; tokenId: TokenId }[],
      reachesHome: boolean,
      grantsExtraTurn: boolean,
      gameWon: boolean,
      nextState: GameState,
      autoPlayed = false,
    ) => {
      const tokenKey = `${color}:${tokenId}`;
      const steps = getStepPathPositions(from, to);
      isAnimatingRef.current = true;
      setIsAnimating(true);

      let idx = 0;
      const stepNext = () => {
        // Trigger safe-star ripple (and chime on final landing) right as the previous step lands
        if (idx > 0) {
          const landedIdx = idx - 1;
          const landedPos = steps[landedIdx]!;
          const isFinalLanding = idx === steps.length;
          if (
            landedPos >= 0 &&
            landedPos <= LAST_TRACK_POSITION &&
            isSafePosition(color, landedPos) &&
            !(isFinalLanding && captured.length > 0)
          ) {
            spawnBoardFx(color, tokenId, landedPos, 'ripple');
            if (isFinalLanding && !reachesHome && from !== BASE_POSITION) {
              soundFx.playSafe();
            }
          }
        }

        if (idx < steps.length) {
          const pos = steps[idx]!;
          setDisplayOverrides({ [tokenKey]: pos });
          setHoppingKey(tokenKey);
          setHopStepIndex(idx);
          setHopSeq((s) => s + 1);
          idx += 1;
          schedule(stepNext, TOKEN_STEP_DURATION_MS);
          return;
        }

        if (captured.length > 0) {
          soundFx.playCapture();
          setBoardShake(true);
          spawnBoardFx(color, tokenId, to, 'capture');
          const celebId = celebSeqRef.current++;
          const attackerName = playersRef.current[color]?.name ?? color;
          setCaptureCeleb({ id: celebId, attackerName, attackerColor: color, count: captured.length });
          schedule(() => {
            setCaptureCeleb((prev) => (prev?.id === celebId ? null : prev));
          }, 1550);
          const slideSet = new Set(captured.map((c) => `${c.color}:${c.tokenId}`));
          setSlidingBackKeys(slideSet);
          setDisplayOverrides((prev) => {
            const next: Record<string, number> = { ...prev };
            for (const c of captured) {
              next[`${c.color}:${c.tokenId}`] = BASE_POSITION;
            }
            return next;
          });
          showToast('Captured! Bonus turn', 1500);
          schedule(() => setBoardShake(false), 300);
          schedule(() => {
            setSlidingBackKeys(new Set());
            setDisplayOverrides({});
            setHoppingKey(null);
            setGameState(nextState);
            setIsAnimating(false);
            isAnimatingRef.current = false;
            lockRef.current = false;
            flushPendingSnapshot();
            if (gameWon) {
              if ((playModeRef.current === 'online' || playModeRef.current === 'bot') && nextState.winner !== myColorRef.current) {
                soundFx.defeatSting();
              } else {
                soundFx.playWin();
              }
            }
          }, 360);
          return;
        }

        if (reachesHome) {
          soundFx.playHome();
          spawnBoardFx(color, tokenId, to, 'home');
          if (!gameWon) showToast('Home! Bonus turn', 1400);
        } else if (grantsExtraTurn && nextState.lastEvent?.type === 'move' && nextState.lastEvent.diceValue === 6) {
          showToast(autoPlayed ? '6 — roll again' : 'Rolled 6 — roll again', 1100);
        } else if (autoPlayed) {
          showToast('Auto moved', 900);
        }

        schedule(() => {
          setDisplayOverrides({});
          setHoppingKey(null);
          setGameState(nextState);
          setIsAnimating(false);
          isAnimatingRef.current = false;
          lockRef.current = false;
          flushPendingSnapshot();
          if (gameWon) {
            if ((playModeRef.current === 'online' || playModeRef.current === 'bot') && nextState.winner !== myColorRef.current) {
              soundFx.defeatSting();
            } else {
              soundFx.playWin();
            }
          }
        }, 120);
      };

      stepNext();
    },
    [flushPendingSnapshot, schedule, showToast, spawnBoardFx],
  );

  useEffect(() => {
    soundFx.setMuted(muted);
  }, [muted]);

  useEffect(() => {
    soundFx.setVolume(volume);
  }, [volume]);

  // Gentle soft double-tap marimba nudge when the turn switches to the local player
  const prevTurnRef = useRef<PlayerColor | null>(null);
  useEffect(() => {
    if (view !== 'game' || gameState.status !== 'playing') {
      prevTurnRef.current = null;
      return;
    }
    const prevTurn = prevTurnRef.current;
    prevTurnRef.current = gameState.currentTurn;
    if (
      prevTurn !== null &&
      prevTurn !== gameState.currentTurn &&
      (playMode === 'online' || playMode === 'bot') &&
      gameState.currentTurn === myColor &&
      gameState.phase === 'rolling'
    ) {
      soundFx.playTurnAlert();
    }
  }, [view, gameState.status, gameState.currentTurn, gameState.phase, playMode, myColor]);

  // Subtle light haptic pulse on each of the final 4 seconds during the local player's turn
  useEffect(() => {
    if (view !== 'game' || gameState.status !== 'playing') return;
    const isLocalActive = playMode === 'demo' || gameState.currentTurn === myColor;
    if (!isLocalActive || secondsLeft > 4 || secondsLeft < 1) return;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(18);
      }
    } catch {
      // Ignore unsupported/restricted vibration
    }
  }, [view, gameState.status, gameState.currentTurn, playMode, myColor, secondsLeft]);

  useEffect(() => {
    try {
      localStorage.setItem(NAME_KEY, myName);
    } catch {
      // ignore
    }
  }, [myName]);

  const handleIncomingDiceRoll = useCallback(
    (payload: DiceRollPayload) => {
      if (playModeRef.current !== 'online') return;
      if (!isValidDiceValue(payload.diceValue) || payload.nextState.diceValue !== payload.diceValue) {
        lockRef.current = false;
        showToast('Invalid dice payload ignored.', 1400, true);
        return;
      }
      if (!markEventSeen(`roll:${payload.eventId}`)) return;

      lockRef.current = true;
      isRollingRef.current = true;
      setIsRolling(true);
      setDisplayDice(payload.diceValue);
      setRollTrigger((n) => n + 1);
      if (payload.stats) setMatchStats(payload.stats);
      soundFx.playDiceRoll(payload.eventId);

      schedule(() => {
        isRollingRef.current = false;
        setIsRolling(false);
        if (payload.tripleSixCancelled) {
          soundFx.playError();
          setGameState(payload.nextState);
          showToast('Three 6s — turn passed', 1700, true);
          lockRef.current = false;
          flushPendingSnapshot();
          return;
        }
        if (payload.turnPassed) {
          setGameState(payload.nextState);
          showToast('No move — turn passed', 1100);
          lockRef.current = false;
          flushPendingSnapshot();
          return;
        }
        if (payload.diceValue === 6) {
          soundFx.six();
          triggerSixGlow(payload.player);
        }
        // No pre-move capture spoiler! Players spot captures themselves; celebration triggers after cutting.
        if (payload.autoMove) {
          const mv = payload.autoMove;
          if (mv.stats) setMatchStats(mv.stats);
          isAnimatingRef.current = true;
          setIsAnimating(true);
          schedule(() => {
            playMoveAnimation(
              mv.player,
              mv.tokenId,
              mv.from,
              mv.to,
              mv.captured,
              mv.reachesHome,
              mv.grantsExtraTurn,
              mv.gameWon,
              mv.nextState,
              true,
            );
          }, 250);
          return;
        }
        setGameState(payload.nextState);
        lockRef.current = false;
        flushPendingSnapshot();
      }, DICE_ROLL_DURATION_MS);
    },
    [flushPendingSnapshot, markEventSeen, playMoveAnimation, schedule, showToast, triggerSixGlow],
  );

  const handleIncomingDiceRollRef = useRef(handleIncomingDiceRoll);
  handleIncomingDiceRollRef.current = handleIncomingDiceRoll;

  useEffect(() => {
    const serverUrl = (import.meta.env.VITE_SERVER_URL as string | undefined) || undefined;
    const socket = io(serverUrl, {
      transports: ['polling', 'websocket'],
      reconnection: true,
      reconnectionDelay: 600,
      reconnectionAttempts: Infinity,
    });
    socketRef.current = socket;

    const applySnapshot = (snapshot: RoomSnapshot, forceSync = false) => {
      setRoomCode(snapshot.code);
      setPlayers(snapshot.players);
      setMessages([...snapshot.messages]);

      if (snapshot.status === 'playing' || snapshot.status === 'finished') {
        if (viewRef.current === 'create_lobby' || viewRef.current === 'join_form') {
          setView('game');
          setPlayMode('online');
          soundFx.playerJoined();
          showToast('Game started', 1200);
        }
      }

      if (forceSync) {
        clearScheduled();
        pendingSnapshotRef.current = null;
        isRollingRef.current = false;
        isAnimatingRef.current = false;
        lockRef.current = false;
        setIsRolling(false);
        setIsAnimating(false);
        setDisplayOverrides({});
        setHoppingKey(null);
        setSlidingBackKeys(new Set());
        setGameState(snapshot.game);
        if (snapshot.stats) setMatchStats(snapshot.stats);
        if (snapshot.game.diceValue) setDisplayDice(snapshot.game.diceValue);
        return;
      }

      // Avoid interrupting an active dice roll or token hop animation with a passive roomState broadcast
      if (isRollingRef.current || isAnimatingRef.current) {
        pendingSnapshotRef.current = snapshot;
        return;
      }

      setGameState(snapshot.game);
      if (snapshot.stats) setMatchStats(snapshot.stats);
      if (snapshot.game.diceValue) setDisplayDice(snapshot.game.diceValue);
    };

    socket.on('connect', () => {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      setReconnecting(false);

      try {
        const lastRoom = sessionStorage.getItem(LAST_ROOM_KEY);
        if (
          lastRoom &&
          playModeRef.current === 'online' &&
          (viewRef.current === 'game' || viewRef.current === 'create_lobby')
        ) {
          socket.emit(
            'rejoinRoom',
            { code: lastRoom, sessionId: sessionIdRef.current },
            (res: AckResult<JoinRoomData>) => {
              if (res.ok && res.data) {
                setMyColor(res.data.color);
                applySnapshot(res.data.snapshot, true);
              }
            },
          );
        }
      } catch {
        // ignore
      }
    });

    socket.on('disconnect', () => {
      if (
        playModeRef.current === 'online' &&
        (viewRef.current === 'game' || viewRef.current === 'create_lobby')
      ) {
        soundFx.playError();
        reconnectTimerRef.current = window.setTimeout(() => setReconnecting(true), 1500);
      }
    });

    socket.on('roomState', (snapshot: RoomSnapshot) => {
      if (playModeRef.current !== 'online') return;
      applySnapshot(snapshot, false);
    });

    socket.on('diceRoll', (payload: DiceRollPayload) => {
      handleIncomingDiceRollRef.current(payload);
    });

    socket.on('gotiMove', (payload: GotiMovePayload) => {
      if (playModeRef.current !== 'online') return;
      if (!markEventSeen(`move:${payload.eventId}`)) return;
      lockRef.current = true;
      if (payload.stats) setMatchStats(payload.stats);
      playMoveAnimation(
        payload.player,
        payload.tokenId,
        payload.from,
        payload.to,
        payload.captured,
        payload.reachesHome,
        payload.grantsExtraTurn,
        payload.gameWon,
        payload.nextState,
        payload.autoPlayed ?? false,
      );
    });

    socket.on('chatMessage', (msg: ChatMessage) => {
      if (playModeRef.current !== 'online') return;
      setMessages((prev) => [...prev.slice(-59), msg]);
      showChatPopup(msg);
      if (!chatOpenRef.current && msg.senderColor !== myColorRef.current) {
        setUnreadChat(true);
      }
    });

    socket.on('emojiReaction', (evt: EmojiReactionEvent) => {
      if (playModeRef.current !== 'online') return;
      const fallbackName = playersRef.current[evt.senderColor]?.name ?? evt.senderColor;
      spawnEmoji(evt.id, evt.emoji, evt.senderColor, evt.senderName ?? fallbackName);
    });

    socket.on('rematch', (snapshot: RoomSnapshot) => {
      if (playModeRef.current !== 'online') return;
      matchEpochRef.current += 1;
      seenEventIdsRef.current.clear();
      pendingSnapshotRef.current = null;
      clearScheduled();
      lockRef.current = false;
      isRollingRef.current = false;
      isAnimatingRef.current = false;
      setIsRolling(false);
      setIsAnimating(false);
      setCaptureCeleb(null);
      setDisplayOverrides({});
      setHoppingKey(null);
      setSlidingBackKeys(new Set());
      setGameState(snapshot.game);
      if (snapshot.stats) setMatchStats(snapshot.stats);
      setPlayers(snapshot.players);
      soundFx.rematchChime();
      showToast('New game started', 1200);
    });

    return () => {
      if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
      popupTimersRef.current.forEach((id) => window.clearTimeout(id));
      popupTimersRef.current.clear();
      if (socialCooldownRafRef.current !== null) window.cancelAnimationFrame(socialCooldownRafRef.current);
      clearScheduled();
      socket.disconnect();
    };
  }, [clearScheduled, markEventSeen, playMoveAnimation, schedule, showChatPopup, showToast, spawnEmoji]);

  const effectiveName = myName.trim() || 'Player 1';

  const handleCreateRoom = () => {
    const serverUrl = (import.meta.env.VITE_SERVER_URL as string | undefined) || undefined;
    if (import.meta.env.PROD && !serverUrl && !socketRef.current?.connected) {
      setErrorMsg('Online backend not configured yet (set VITE_SERVER_URL). Use Quick Demo below to play now!');
      return;
    }
    const socket = socketRef.current;
    if (!socket || !socket.connected) {
      setErrorMsg('Connecting to server... please wait a second.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setPlayMode('online');

    socket.emit(
      'createRoom',
      { name: effectiveName, sessionId: sessionIdRef.current, protectSameColorBlock: protectBlocks, gameMode },
      (res: AckResult<JoinRoomData>) => {
        setBusy(false);
        if (!res.ok || !res.data) {
          setErrorMsg(res.error ?? 'Could not create room.');
          return;
        }
        setRoomCode(res.data.code);
        setMyColor(res.data.color);
        setPlayers(res.data.snapshot.players);
        setGameState(res.data.snapshot.game);
        if (res.data.snapshot.stats) setMatchStats(res.data.snapshot.stats);
        setMessages([]);
        setUnreadChat(false);
        setPopupMsgs([]);
        setCaptureCeleb(null);
        try {
          sessionStorage.setItem(LAST_ROOM_KEY, res.data.code);
        } catch {
          // ignore
        }
        setView('create_lobby');
      },
    );
  };

  const handleJoinRoom = () => {
    const clean = joinCode.replace(/\D/g, '').slice(0, 6);
    if (clean.length !== 6) {
      setErrorMsg('Enter a 6-digit room code.');
      return;
    }
    const serverUrl = (import.meta.env.VITE_SERVER_URL as string | undefined) || undefined;
    if (import.meta.env.PROD && !serverUrl && !socketRef.current?.connected) {
      setErrorMsg('Online backend not configured yet (set VITE_SERVER_URL). Use Quick Demo below to play now!');
      return;
    }
    const socket = socketRef.current;
    if (!socket || !socket.connected) {
      setErrorMsg('Connecting to server... please try again.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setPlayMode('online');

    socket.emit(
      'joinRoom',
      { code: clean, name: myName.trim(), sessionId: sessionIdRef.current },
      (res: AckResult<JoinRoomData>) => {
        setBusy(false);
        if (!res.ok || !res.data) {
          setErrorMsg(res.error ?? 'Unable to join room.');
          return;
        }
        matchEpochRef.current += 1;
        seenEventIdsRef.current.clear();
        pendingSnapshotRef.current = null;
        clearScheduled();
        lockRef.current = false;
        isRollingRef.current = false;
        isAnimatingRef.current = false;
        setIsRolling(false);
        setIsAnimating(false);
        setCaptureCeleb(null);
        setDisplayOverrides({});
        setHoppingKey(null);
        setSlidingBackKeys(new Set());
        setRoomCode(res.data.code);
        setMyColor(res.data.color);
        setPlayers(res.data.snapshot.players);
        setGameState(res.data.snapshot.game);
        if (res.data.snapshot.stats) setMatchStats(res.data.snapshot.stats);
        if (res.data.snapshot.game.diceValue) setDisplayDice(res.data.snapshot.game.diceValue);
        setMessages([...res.data.snapshot.messages]);
        setUnreadChat(false);
        setPopupMsgs([]);
        try {
          sessionStorage.setItem(LAST_ROOM_KEY, res.data.code);
        } catch {
          // ignore
        }
        viewRef.current = 'game';
        setView('game');
        if (res.data.rejoined) {
          soundFx.playerJoined();
          showToast('Rejoined match!', 1500);
        }
      },
    );
  };

  const startLocalGame = (mode: 'demo' | 'bot') => {
    matchEpochRef.current += 1;
    seenEventIdsRef.current.clear();
    pendingSnapshotRef.current = null;
    clearScheduled();
    lockRef.current = false;
    isRollingRef.current = false;
    isAnimatingRef.current = false;
    setIsRolling(false);
    setIsAnimating(false);
    setSixGlowPlayer(null);
    setPlayMode(mode);
    setErrorMsg(null);
    setMyColor('blue');
    setRoomCode(mode === 'bot' ? (gameMode === 'quick' ? 'BOT · Q' : 'VS BOT') : gameMode === 'quick' ? 'DEMO · Q' : 'DEMO2P');
    setPlayers({
      blue: { color: 'blue', name: myName.trim() || 'Player 1', connected: true },
      yellow: { color: 'yellow', name: mode === 'bot' ? 'Ludo Bot 🤖' : 'Player 2', connected: true },
    });
    const now = Date.now();
    setGameState(
      createInitialGame({
        startingPlayer: 'blue',
        now,
        config: { gameMode, protectSameColorBlock: protectBlocks },
      }),
    );
    setMatchStats(createInitialStats(now));
    setCaptureCeleb(null);
    setMessages([]);
    setUnreadChat(false);
    setPopupMsgs([]);
    setDisplayDice(6);
    setToast(null);
    setReconnecting(false);
    setConfirmLeaveOpen(false);
    setView('game');
  };

  const handleStartDemo = () => startLocalGame('demo');
  const handleStartBot = () => startLocalGame('bot');

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(roomCode);
      setCopied(true);
      schedule(() => setCopied(false), 1600);
    } catch {
      showToast(`Code: ${roomCode}`, 1600);
    }
  };

  const handleRollDice = () => {
    soundFx.unlock();
    if (lockRef.current || isRollingRef.current || isAnimatingRef.current) return;
    const current = gameRef.current;
    if (current.status !== 'playing' || current.phase !== 'rolling') return;

    if (playMode === 'online') {
      if (current.currentTurn !== myColor) return;
      const socket = socketRef.current;
      if (!socket || !socket.connected) {
        showToast('Reconnecting... please wait.', 1400, true);
        return;
      }
      lockRef.current = true;
      const epoch = matchEpochRef.current;
      const eventId = makeEventId('roll');
      socket
        .timeout(SOCKET_ACK_TIMEOUT_MS)
        .emit('diceRoll', { eventId }, (err: Error | null, res?: AckResult<DiceRollPayload>) => {
          if (epoch !== matchEpochRef.current) return;
          if (err) {
            lockRef.current = false;
            showToast('Roll request timed out. Try again.', 1400, true);
            return;
          }
          if (!res?.ok) {
            lockRef.current = false;
            if (res?.error) showToast(res.error, 1400, true);
            return;
          }
          // Deduplicated fallback: ensures the roller always displays the server result
          // even if the ack arrives before or without the room broadcast.
          if (res.data) {
            handleIncomingDiceRollRef.current(res.data);
          }
        });
      return;
    }

    lockRef.current = true;
    const rollColor = current.currentTurn;
    const rolled = rollLocalSmartDice(rollColor, current);
    setDisplayDice(rolled);
    setRollTrigger((n) => n + 1);
    isRollingRef.current = true;
    setIsRolling(true);
    soundFx.playDiceRoll();

    schedule(() => {
      isRollingRef.current = false;
      setIsRolling(false);
      const latest = gameRef.current;
      const res = rollDice(latest, rolled, { now: Date.now(), autoPlaySingleMove: true });

      setMatchStats((prev) => ({
        ...prev,
        [rollColor]: {
          ...prev[rollColor],
          rolls: prev[rollColor].rolls + 1,
          sixes: prev[rollColor].sixes + (rolled === 6 ? 1 : 0),
        },
      }));

      if (res.tripleSixCancelled) {
        soundFx.playError();
        setGameState(res.state);
        showToast('Three 6s — turn passed', 1700, true);
        lockRef.current = false;
        return;
      }
      if (res.turnPassed) {
        setGameState(res.state);
        showToast('No move — turn passed', 1100);
        lockRef.current = false;
        return;
      }
      if (rolled === 6) {
        soundFx.six();
        triggerSixGlow(rollColor);
      }

      if (res.autoMoveResult) {
        const mv = res.autoMoveResult;
        const fromPos = latest.tokens[rollColor][mv.move.tokenId].position;
        isAnimatingRef.current = true;
        setIsAnimating(true);
        setMatchStats((prev) => ({
          ...prev,
          endedAt: mv.gameWon ? Date.now() : prev.endedAt,
          [rollColor]: {
            ...prev[rollColor],
            captures: prev[rollColor].captures + mv.move.captures.length,
            completed: getFinishedCount(mv.state, rollColor),
          },
        }));
        schedule(() => {
          playMoveAnimation(
            rollColor,
            mv.move.tokenId,
            fromPos,
            mv.move.to,
            mv.move.captures,
            mv.move.reachesHome,
            mv.move.grantsExtraTurn,
            mv.gameWon,
            mv.state,
            true,
          );
        }, 250);
        return;
      }
      setGameState(res.state);
      lockRef.current = false;
    }, DICE_ROLL_DURATION_MS);
  };

  // Keep latest roll/move runners in refs for Bot AI and 15s auto-timeout effects
  const executeLocalRoll = useCallback(
    (timedOut = false) => {
      if (lockRef.current || isRollingRef.current || isAnimatingRef.current) return;
      const latest = gameRef.current;
      if (latest.status !== 'playing' || latest.phase !== 'rolling') return;
      lockRef.current = true;
      const rollColor = latest.currentTurn;
      const rolled = rollLocalSmartDice(rollColor, latest);
      setDisplayDice(rolled);
      setRollTrigger((n) => n + 1);
      isRollingRef.current = true;
      setIsRolling(true);
      soundFx.playDiceRoll();
      if (timedOut) showToast('Time up — auto rolled', 1200, true);

      schedule(() => {
        isRollingRef.current = false;
        setIsRolling(false);
        const curr = gameRef.current;
        const timeoutRes = timedOut
          ? handleTimeout(curr, rolled, { now: Date.now() })
          : { state: curr, rollResult: rollDice(curr, rolled, { now: Date.now(), autoPlaySingleMove: true }), moveResult: null };

        setMatchStats((prev) => ({
          ...prev,
          [rollColor]: {
            ...prev[rollColor],
            rolls: prev[rollColor].rolls + 1,
            sixes: prev[rollColor].sixes + (rolled === 6 ? 1 : 0),
          },
        }));

        const rRes = timeoutRes.rollResult;
        if (!rRes) {
          lockRef.current = false;
          return;
        }
        if (rRes.tripleSixCancelled) {
          soundFx.playError();
          setGameState(rRes.state);
          showToast('Three 6s — turn passed', 1700, true);
          lockRef.current = false;
          return;
        }
        if (rRes.turnPassed) {
          setGameState(rRes.state);
          showToast('No move — turn passed', 1100);
          lockRef.current = false;
          return;
        }
        if (rolled === 6) {
          soundFx.six();
          triggerSixGlow(rollColor);
        }

        const mv = timedOut ? timeoutRes.moveResult : rRes.autoMoveResult;
        if (mv) {
          const fromPos = curr.tokens[rollColor][mv.move.tokenId].position;
          isAnimatingRef.current = true;
          setIsAnimating(true);
          setMatchStats((prev) => ({
            ...prev,
            endedAt: mv.gameWon ? Date.now() : prev.endedAt,
            [rollColor]: {
              ...prev[rollColor],
              captures: prev[rollColor].captures + mv.move.captures.length,
              completed: getFinishedCount(mv.state, rollColor),
            },
          }));
          schedule(() => {
            playMoveAnimation(
              rollColor,
              mv.move.tokenId,
              fromPos,
              mv.move.to,
              mv.move.captures,
              mv.move.reachesHome,
              mv.move.grantsExtraTurn,
              mv.gameWon,
              mv.state,
              true,
            );
          }, 250);
          return;
        }
        setGameState(rRes.state);
        lockRef.current = false;
      }, DICE_ROLL_DURATION_MS);
    },
    [playMoveAnimation, schedule, showToast, triggerSixGlow],
  );

  const executeLocalTokenMove = useCallback(
    (tokenId: TokenId, autoPlayed = false) => {
      if (lockRef.current || isRollingRef.current || isAnimatingRef.current) return;
      const current = gameRef.current;
      if (current.status !== 'playing' || current.phase !== 'moving') return;
      if (!current.validMoves.includes(tokenId)) return;

      lockRef.current = true;
      const mover = current.currentTurn;
      const movedToken = current.tokens[mover][tokenId];
      const moveRes = applyMove(current, tokenId, { now: Date.now(), autoPlayed });
      setMatchStats((prev) => ({
        ...prev,
        endedAt: moveRes.gameWon ? Date.now() : prev.endedAt,
        [mover]: {
          ...prev[mover],
          captures: prev[mover].captures + moveRes.move.captures.length,
          completed: getFinishedCount(moveRes.state, mover),
        },
      }));
      playMoveAnimation(
        mover,
        tokenId,
        movedToken.position,
        moveRes.move.to,
        moveRes.move.captures,
        moveRes.move.reachesHome,
        moveRes.move.grantsExtraTurn,
        moveRes.gameWon,
        moveRes.state,
        autoPlayed,
      );
    },
    [playMoveAnimation],
  );

  // Intelligent Bot AI turn loop (600ms natural thinking delay + heuristic scoring engine)
  useEffect(() => {
    if (view !== 'game' || playMode !== 'bot' || gameState.status !== 'playing') return;
    if (gameState.currentTurn !== 'yellow') return;
    if (isRolling || isAnimating || lockRef.current) return;

    const timer = window.setTimeout(() => {
      const latest = gameRef.current;
      if (latest.status !== 'playing' || latest.currentTurn !== 'yellow') return;
      if (isRollingRef.current || isAnimatingRef.current || lockRef.current) return;

      if (latest.phase === 'rolling') {
        executeLocalRoll(false);
      } else if (latest.phase === 'moving' && latest.diceValue !== null) {
        const options = computeValidMoveOptions(latest, 'yellow', latest.diceValue);
        if (options.length > 0) {
          const bestMove = pickBestBotMove(latest, options, 'yellow');
          executeLocalTokenMove(bestMove.tokenId, false);
        }
      }
    }, BOT_THINK_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [view, playMode, gameState.status, gameState.currentTurn, gameState.phase, gameState.turnNumber, gameState.diceValue, isRolling, isAnimating, executeLocalRoll, executeLocalTokenMove]);

  // Local 15-second turn auto-timeout (auto-roll / auto-move) for Demo & Bot modes
  useEffect(() => {
    if (view !== 'game' || playMode === 'online' || gameState.status !== 'playing') return;
    const remaining = Math.max(0, gameState.turnExpiresAt - Date.now());
    const timer = window.setTimeout(() => {
      const latest = gameRef.current;
      if (latest.status !== 'playing' || Date.now() < latest.turnExpiresAt) return;
      if (isRollingRef.current || isAnimatingRef.current || lockRef.current) return;

      if (latest.phase === 'rolling') {
        executeLocalRoll(true);
      } else if (latest.phase === 'moving' && latest.diceValue !== null) {
        const options = computeValidMoveOptions(latest, latest.currentTurn, latest.diceValue);
        if (options.length > 0) {
          const best = pickBestBotMove(latest, options, latest.currentTurn);
          showToast('Time up — auto moved', 1100, true);
          executeLocalTokenMove(best.tokenId, true);
        }
      }
    }, remaining + 80);

    return () => window.clearTimeout(timer);
  }, [view, playMode, gameState.status, gameState.phase, gameState.turnExpiresAt, gameState.currentTurn, isRolling, isAnimating, executeLocalRoll, executeLocalTokenMove, showToast]);

  const handleTokenClick = (tokenId: TokenId) => {
    soundFx.unlock();
    if (lockRef.current || isRollingRef.current || isAnimatingRef.current) return;
    const current = gameRef.current;
    if (current.status !== 'playing' || current.phase !== 'moving') return;
    if (!current.validMoves.includes(tokenId)) return;

    if (playMode === 'online') {
      if (current.currentTurn !== myColor) return;
      const socket = socketRef.current;
      if (!socket || !socket.connected) {
        showToast('Reconnecting... please wait.', 1400, true);
        return;
      }
      lockRef.current = true;
      const epoch = matchEpochRef.current;
      socket
        .timeout(SOCKET_ACK_TIMEOUT_MS)
        .emit(
          'gotiMove',
          { tokenId, eventId: makeEventId('move') },
          (err: Error | null, res?: AckResult<GotiMovePayload>) => {
            if (epoch !== matchEpochRef.current) return;
            if (err) {
              lockRef.current = false;
              showToast('Move request timed out. Try again.', 1400, true);
              return;
            }
            if (!res?.ok) {
              lockRef.current = false;
              if (res?.error) showToast(res.error, 1400, true);
            }
          },
        );
      return;
    }

    lockRef.current = true;
    const mover = current.currentTurn;
    const movedToken = current.tokens[mover][tokenId];
    const moveRes = applyMove(current, tokenId, { now: Date.now() });
    setMatchStats((prev) => ({
      ...prev,
      endedAt: moveRes.gameWon ? Date.now() : prev.endedAt,
      [mover]: {
        ...prev[mover],
        captures: prev[mover].captures + moveRes.move.captures.length,
        completed: getFinishedCount(moveRes.state, mover),
      },
    }));
    playMoveAnimation(
      mover,
      tokenId,
      movedToken.position,
      moveRes.move.to,
      moveRes.move.captures,
      moveRes.move.reachesHome,
      moveRes.move.grantsExtraTurn,
      moveRes.gameWon,
      moveRes.state,
      false,
    );
  };

  const handleSendChat = (text: string, isQuickPhrase = false): boolean => {
    if (Date.now() < socialCooldownEndAtRef.current) {
      return false;
    }
    startSocialCooldown();
    if (playMode === 'online') {
      socketRef.current?.emit('chatMessage', { text }, (res: AckResult) => {
        if (!res?.ok && res?.error) {
          showToast(res.error, 1400, true);
        }
      });
      if (isQuickPhrase) setChatOpen(false);
      return true;
    }
    const senderColor: PlayerColor = playMode === 'demo' ? gameRef.current.currentTurn : myColor;
    const senderName = players[senderColor]?.name ?? senderColor;
    const msg: ChatMessage = {
      id: `demo_${Date.now()}_${Math.random()}`,
      senderColor,
      senderName,
      text,
      timestamp: Date.now(),
    };
    setMessages((prev) => [...prev.slice(-59), msg]);
    if (isQuickPhrase) setChatOpen(false);
    showChatPopup(msg);
    return true;
  };

  const handleSendEmoji = (emoji: string): boolean => {
    if (Date.now() < socialCooldownEndAtRef.current) {
      return false;
    }
    startSocialCooldown();
    setEmojiTrayOpen(false);
    if (playMode === 'online') {
      socketRef.current?.emit('emojiReaction', { emoji }, (res: AckResult) => {
        if (!res?.ok && res?.error) {
          showToast(res.error, 1400, true);
        }
      });
      return true;
    }
    const senderColor: PlayerColor = playMode === 'demo' ? gameRef.current.currentTurn : myColor;
    const senderName = players[senderColor]?.name ?? senderColor;
    spawnEmoji(`emj_${Date.now()}_${Math.random()}`, emoji, senderColor, senderName);
    return true;
  };

  const handleRematch = () => {
    if (playMode === 'online') {
      socketRef.current?.emit('rematch');
      return;
    }
    matchEpochRef.current += 1;
    seenEventIdsRef.current.clear();
    pendingSnapshotRef.current = null;
    clearScheduled();
    lockRef.current = false;
    isRollingRef.current = false;
    isAnimatingRef.current = false;
    setIsRolling(false);
    setIsAnimating(false);
    setDisplayOverrides({});
    setHoppingKey(null);
    setSlidingBackKeys(new Set());
    setGameState(
      resetForRematch(gameState.winner, {
        now: Date.now(),
        config: { gameMode, protectSameColorBlock: protectBlocks },
      }),
    );
    setSixGlowPlayer(null);
    setMatchStats(createInitialStats(Date.now()));
    setCaptureCeleb(null);
    soundFx.rematchChime();
  };

  const handleBackHome = () => {
    matchEpochRef.current += 1;
    seenEventIdsRef.current.clear();
    pendingSnapshotRef.current = null;
    clearScheduled();
    lockRef.current = false;
    isRollingRef.current = false;
    isAnimatingRef.current = false;
    setIsRolling(false);
    setIsAnimating(false);
    setChatOpen(false);
    setPopupMsgs([]);
    setEmojiTrayOpen(false);
    setConfirmLeaveOpen(false);
    setSixGlowPlayer(null);
    setErrorMsg(null);
    setReconnecting(false);
    setToast(null);
    if (playMode === 'online') {
      socketRef.current?.emit('leaveRoom');
      try {
        sessionStorage.removeItem(LAST_ROOM_KEY);
      } catch {
        // ignore
      }
    }
    setView('home');
  };

  const isMyTurn =
    playMode === 'demo' || (playMode === 'bot' ? gameState.currentTurn === 'blue' : gameState.currentTurn === myColor);
  const canRoll =
    gameState.status === 'playing' &&
    gameState.phase === 'rolling' &&
    isMyTurn &&
    !isRolling &&
    !isAnimating;
  const canMove = gameState.status === 'playing' && gameState.phase === 'moving' && isMyTurn && !isRolling && !isAnimating;

  const blueName = players.blue?.name ?? 'Player 1';
  const yellowName = players.yellow?.name ?? 'Player 2';
  const blueHome = getFinishedCount(gameState, 'blue');
  const yellowHome = getFinishedCount(gameState, 'yellow');
  const requiredHome = getRequiredHomeCount(gameState);
  const timerProgress = secondsLeft / (TURN_DURATION_MS / 1000);
  const isTimerUrgent = secondsLeft <= 4 && gameState.status === 'playing';

  // Every player ALWAYS sees their OWN home yard & card at BOTTOM-LEFT,
  // and their opponent's home yard & card at TOP-RIGHT!
  const viewerColor: PlayerColor = playMode === 'online' ? myColor : 'blue';
  const opponentColor: PlayerColor = viewerColor === 'blue' ? 'yellow' : 'blue';
  const myDisplayName = viewerColor === 'blue' ? blueName : yellowName;
  const oppDisplayName = opponentColor === 'blue' ? blueName : yellowName;
  const myHomeCount = viewerColor === 'blue' ? blueHome : yellowHome;
  const oppHomeCount = opponentColor === 'blue' ? blueHome : yellowHome;

  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(
    `Play Ludo Raja with me! Room Code: ${roomCode}`,
  )}`;

  const opponentOffline =
    playMode === 'online' &&
    view === 'game' &&
    ((myColor === 'blue' && players.yellow && !players.yellow.connected) ||
      (myColor === 'yellow' && players.blue && !players.blue.connected));

  // Hindi/Hinglish friendly turn indicator: "Aapki baari" / "Dost ki baari"
  const turnLabel = toast
    ? toast.text
    : isRolling
      ? 'Rolling...'
      : isAnimating
        ? 'Moving...'
        : isMyTurn
          ? gameState.phase === 'moving'
            ? 'Aapki baari · Goti chuno'
            : 'Aapki baari'
          : playMode === 'bot'
            ? 'Bot soch raha hai...'
            : 'Dost ki baari';

  return (
    <MotionConfig reducedMotion="user">
      <div className="viewport-stage">
        <div className="phone-frame">
          <AnimatePresence mode="wait">
            {/* HOME — Exact user mockup with borderless 3D blended hero image */}
            {view === 'home' && (
              <motion.main
                key="home"
                className="home-hero-screen"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
              >
                {/* Top Status Pills */}
                <div className="home-top-pills">
                  <span className="pill-gold-outline">2-PLAYER ONLINE</span>
                  <span className="pill-private">
                    <span className="pill-private-dot" />
                    Private Room
                  </span>
                </div>

                {/* Borderless 3D Floating Hero Artwork */}
                <div className="hero-3d-stage">
                  <motion.img
                    src="/hero-ludo-raja.jpg"
                    alt="Ludo Raja — Played With Love"
                    className="hero-3d-img"
                    animate={{ y: [0, -6, 0], rotateX: [2, 0, 2] }}
                    transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}
                  />
                  <div className="hero-blend-top" aria-hidden="true" />
                  <div className="hero-blend-bottom" aria-hidden="true" />
                </div>

                {/* Bottom Translucent Glass Card */}
                <motion.div
                  className="home-glass-card"
                  initial={{ y: 18, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  transition={{ duration: 0.28, ease: 'easeOut' }}
                >
                  <h1 className="glass-title">LUDO RAJA</h1>
                  <p className="glass-subtitle">Play together from any two cities</p>

                  <div className="glass-field">
                    <label htmlFor="player-name" className="glass-label">
                      YOUR NAME
                    </label>
                    <input
                      id="player-name"
                      type="text"
                      maxLength={18}
                      className="glass-input"
                      value={myName}
                      onChange={(e) => setMyName(e.target.value)}
                      placeholder="Enter your name"
                    />
                  </div>

                  <div className="game-mode-pills" role="group" aria-label="Game mode">
                    <button
                      type="button"
                      className={`mode-pill-btn ${gameMode === 'classic' ? 'active' : ''}`}
                      onClick={() => setGameMode('classic')}
                    >
                      Classic (4 Goti)
                    </button>
                    <button
                      type="button"
                      className={`mode-pill-btn ${gameMode === 'quick' ? 'active' : ''}`}
                      onClick={() => setGameMode('quick')}
                    >
                      ⚡ Quick (2 Home)
                    </button>
                  </div>

                  {errorMsg && <div className="error-pill">{errorMsg}</div>}

                  <button type="button" className="btn-create-gold" onClick={handleCreateRoom} disabled={busy}>
                    <span aria-hidden="true">👑</span>
                    <span>{busy ? 'Creating...' : 'Create Room'}</span>
                  </button>

                  <button
                    type="button"
                    className="btn-join-glass"
                    onClick={() => {
                      setErrorMsg(null);
                      setView('join_form');
                    }}
                  >
                    <span aria-hidden="true">🔑</span>
                    <span>Join Room</span>
                  </button>

                  <div className="home-secondary-divider" aria-hidden="true">
                    <span>OR PLAY INSTANTLY</span>
                  </div>

                  <button type="button" className="btn-secondary-pill" onClick={handleStartBot}>
                    <span aria-hidden="true">🤖</span>
                    <span>Play vs Bot</span>
                  </button>

                  <button type="button" className="btn-secondary-pill demo" onClick={handleStartDemo}>
                    <span aria-hidden="true">⚡</span>
                    <span>Quick Demo • 2P</span>
                  </button>
                </motion.div>
              </motion.main>
            )}

            {/* LOBBY */}
            {view === 'create_lobby' && (
              <motion.main
                key="lobby"
                className="home-screen"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.14 }}
              >
                <Logo />

                <div className="home-card">
                  <div className="room-code-box">
                    <div className="room-code-label">6-Digit Room Code</div>
                    <div className="room-code-digits">{roomCode}</div>
                  </div>

                  <button type="button" className="btn-outline" onClick={handleCopyCode}>
                    {copied ? <Check size={17} /> : <Copy size={17} />}
                    {copied ? 'Copied' : 'Copy Code'}
                  </button>

                  <a href={whatsappUrl} target="_blank" rel="noreferrer" className="btn-whatsapp">
                    <Share2 size={17} />
                    Share on WhatsApp
                  </a>

                  <button
                    type="button"
                    className="mode-toggle"
                    onClick={() => setProtectBlocks((v) => !v)}
                  >
                    <span>Same-colour block protection</span>
                    <span className={`mode-toggle-badge ${protectBlocks ? 'on' : ''}`}>
                      {protectBlocks ? 'ON' : 'Classic'}
                    </span>
                  </button>

                  <div style={{ display: 'flex', justifyContent: 'center' }}>
                    <span className="waiting-pill">
                      <span className="pulse-dot" />
                      Waiting for Player 2...
                    </span>
                  </div>

                  <button type="button" className="btn-outline" onClick={handleStartDemo}>
                    Quick Test (Demo Mode)
                  </button>
                </div>

                <button type="button" className="text-link-btn" onClick={handleBackHome}>
                  ← Back to Home
                </button>
              </motion.main>
            )}

            {/* JOIN */}
            {view === 'join_form' && (
              <motion.main
                key="join"
                className="home-screen"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.14 }}
              >
                <Logo />

                <div className="home-card">
                  <div className="field-group">
                    <label htmlFor="room-code-input" className="field-label">
                      Enter 6-Digit Room Code
                    </label>
                    <input
                      id="room-code-input"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      className="field-input code-input"
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="000000"
                    />
                    <span style={{ fontSize: '0.72rem', opacity: 0.72, textAlign: 'center', marginTop: 4 }}>
                      Disconnected mid-game? Enter the same room code to rejoin.
                    </span>
                  </div>

                  <button
                    type="button"
                    className="mode-toggle"
                    onClick={() => setProtectBlocks((v) => !v)}
                  >
                    <span>Same-colour block protection</span>
                    <span className={`mode-toggle-badge ${protectBlocks ? 'on' : ''}`}>
                      {protectBlocks ? 'ON' : 'Classic'}
                    </span>
                  </button>

                  {errorMsg && <div className="error-pill">{errorMsg}</div>}

                  <button type="button" className="btn-primary" onClick={handleJoinRoom} disabled={busy}>
                    {busy ? 'Joining...' : 'Join Game'}
                  </button>
                </div>

                <button type="button" className="text-link-btn" onClick={handleBackHome}>
                  ← Back to Home
                </button>
              </motion.main>
            )}

            {/* GAME SCREEN */}
            {view === 'game' && (
              <motion.main
                key="game"
                className="game-screen"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.14 }}
              >
                {/* 1. Ultra-Slim Smart Top Bar (h-12): Back + Online/Offline | Room Code + Sound */}
                <header className="compact-header slim-top-bar">
                  <div className="top-bar-group">
                    <button
                      type="button"
                      className="hdr-btn hdr-circle"
                      onClick={() => setConfirmLeaveOpen(true)}
                      aria-label="Leave game"
                    >
                      <ArrowLeft size={17} />
                    </button>

                    {(() => {
                      const isOnlineLive = playMode === 'online' && !reconnecting && !opponentOffline;
                      const statusLabel = reconnecting
                        ? 'Reconnecting'
                        : isOnlineLive
                          ? 'Online'
                          : 'Offline';
                      return (
                        <span
                          className={`live-status-pill ${isOnlineLive ? 'online' : 'offline'}`}
                          aria-live="polite"
                        >
                          <span className={`live-dot ${isOnlineLive ? 'online' : 'offline'}`} />
                          <span>{statusLabel}</span>
                        </span>
                      );
                    })()}
                  </div>

                  <div className="top-bar-group">
                    <button
                      type="button"
                      className="room-copy-pill"
                      onClick={handleCopyCode}
                      aria-label="Copy room code"
                    >
                      <span>{copied ? 'Copied!' : roomCode}</span>
                      {copied ? <Check size={13} /> : <Copy size={13} />}
                    </button>

                    <button
                      type="button"
                      className="hdr-btn hdr-circle"
                      onClick={() => {
                        setMuted((m) => !m);
                        setSoundMenuOpen(false);
                      }}
                      aria-label={muted ? 'Unmute sound' : 'Mute sound'}
                      title={muted ? 'Unmute' : 'Mute'}
                    >
                      {muted ? <VolumeX size={17} /> : <Volume2 size={17} />}
                    </button>
                  </div>
                </header>

                <AnimatePresence>
                  {(opponentOffline || reconnecting) && (
                    <motion.div
                      className="offline-alert-banner"
                      initial={{ opacity: 0, y: -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.16 }}
                      role="status"
                    >
                      <span className="live-dot offline" />
                      <span>
                        {reconnecting
                          ? 'Connection lost — attempting to reconnect...'
                          : `${oppDisplayName} disconnected — waiting to rejoin`}
                      </span>
                    </motion.div>
                  )}
                </AnimatePresence>

                <AnimatePresence>
                  {soundMenuOpen && (
                    <motion.div
                      className="sound-popover"
                      initial={{ opacity: 0, y: -8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.14 }}
                    >
                      <div className="sound-row">
                        <span>Sound Effects</span>
                        <button
                          type="button"
                          className="mode-toggle-badge on"
                          onClick={() => setMuted((m) => !m)}
                          style={{ border: 'none', cursor: 'pointer' }}
                        >
                          {muted ? 'Muted' : 'On'}
                        </button>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={muted ? 0 : volume}
                        className="sound-slider"
                        onChange={(e) => {
                          const next = Number(e.target.value);
                          setVolume(next);
                          if (next > 0 && muted) setMuted(false);
                        }}
                        aria-label="Master volume"
                      />
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* 2. Opponent Card — compact, tightly placed right below the top bar (mt-1.5) */}
                <div className="corner-row top-right opponent-tight-row">
                  <div
                    className={`player-chip compact mirrored ${
                      gameState.currentTurn === opponentColor ? `active-${opponentColor}` : ''
                    } ${sixGlowPlayer === opponentColor ? 'six-glow' : ''}`}
                  >
                    <AvatarWithTimer
                      color={opponentColor}
                      name={oppDisplayName}
                      isActive={gameState.status === 'playing' && gameState.currentTurn === opponentColor}
                      progress={timerProgress}
                      urgent={gameState.currentTurn === opponentColor && isTimerUrgent}
                    />
                    <div className="chip-info">
                      <span className="chip-name">{oppDisplayName}</span>
                      <div className="chip-dots" aria-label={`${oppHomeCount} of ${requiredHome} home`}>
                        {gameState.status === 'playing' && gameState.currentTurn === opponentColor && (
                          <span className={`chip-timer-sec ${isTimerUrgent ? 'urgent' : ''}`}>{secondsLeft}s</span>
                        )}
                        {Array.from({ length: requiredHome }).map((_, i) => (
                          <span key={i} className={`home-dot ${i < oppHomeCount ? `done-${opponentColor}` : ''}`} />
                        ))}
                      </div>
                      {gameState.status === 'playing' && gameState.currentTurn === opponentColor && (
                        <div className="chip-timer-bar-track" aria-hidden="true">
                          <div
                            className={`chip-timer-bar-fill ${isTimerUrgent ? 'urgent' : opponentColor}`}
                            style={{ width: `${Math.max(0, Math.min(100, timerProgress * 100))}%` }}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* 3. Handcrafted Ludo Board (w-[97vw] max-w-[500px], shifted upward into upper-center sweet spot) */}
                <div className="board-wrap board-wrap-upper">
                  <Board2D
                    tokens={gameState.tokens}
                    displayOverrides={displayOverrides}
                    validMoves={gameState.validMoves}
                    currentTurn={gameState.currentTurn}
                    viewerColor={viewerColor}
                    canMove={canMove}
                    hoppingKey={hoppingKey}
                    hopSeq={hopSeq}
                    hopStepIndex={hopStepIndex}
                    slidingBackKeys={slidingBackKeys}
                    shake={boardShake}
                    effects={boardEffects}
                    onTokenClick={handleTokenClick}
                  />
                  <EmojiOverlay items={floatingEmojis} />
                  <ChatPopup
                    messages={chatOpen ? [] : popupMsgs}
                    viewerColor={viewerColor}
                  />
                </div>

                {/* 4. Symmetric 3-Column Bottom Dock: Local Profile | Raised Center 3D Dice | Chat & Emoji */}
                <footer className="action-dock dock-3col">
                  {/* Bottom-Left: Local Player Compact Profile Card */}
                  <div className="dock-zone dock-left">
                    <div
                      className={`player-chip compact dock-player-chip ${
                        gameState.currentTurn === viewerColor ? `active-${viewerColor}` : ''
                      } ${sixGlowPlayer === viewerColor ? 'six-glow' : ''}`}
                    >
                      <AvatarWithTimer
                        color={viewerColor}
                        name={myDisplayName}
                        isActive={gameState.status === 'playing' && gameState.currentTurn === viewerColor}
                        progress={timerProgress}
                        urgent={gameState.currentTurn === viewerColor && isTimerUrgent}
                      />
                      <div className="chip-info">
                        <span className="chip-name">{myDisplayName}</span>
                        <div className="chip-dots" aria-label={`${myHomeCount} of ${requiredHome} home`}>
                          {Array.from({ length: requiredHome }).map((_, i) => (
                            <span key={i} className={`home-dot ${i < myHomeCount ? `done-${viewerColor}` : ''}`} />
                          ))}
                          {gameState.status === 'playing' && gameState.currentTurn === viewerColor && (
                            <span className={`chip-timer-sec ${isTimerUrgent ? 'urgent' : ''}`}>{secondsLeft}s</span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Dead-Center: Raised Circular Pedestal + True Isometric 3D Cube Dice + Turn Pill */}
                  <div className="dock-zone dock-center">
                    <Dice3D
                      value={displayDice}
                      rollTrigger={rollTrigger}
                      rolling={isRolling}
                      canRoll={canRoll}
                      isMyTurn={isMyTurn}
                      currentTurn={gameState.currentTurn}
                      sixGlow={sixGlowPlayer !== null}
                      onRoll={handleRollDice}
                    />
                    <div
                      className={`turn-status-pill ${
                        toast
                          ? toast.warn
                            ? 'warn'
                            : 'toast'
                          : isMyTurn
                            ? `mine-${gameState.currentTurn}`
                            : 'waiting'
                      }`}
                    >
                      <span>{turnLabel}</span>
                      {gameState.consecutiveSixes > 0 && !toast && (
                        <span className="dice-streak">{gameState.consecutiveSixes}×6</span>
                      )}
                    </div>
                  </div>

                  {/* Bottom-Right: Chat & Emoji Buttons + Floating 1-Tap Emoji Bar above Smiley */}
                  <div className="dock-zone dock-right">
                    <AnimatePresence>
                      {emojiTrayOpen && (
                        <motion.div
                          className={`emoji-popover-bar ${socialCooldownProgress > 0 ? 'cooling' : ''}`}
                          role="toolbar"
                          aria-label="Quick emoji reactions"
                          initial={{ opacity: 0, y: 10, scale: 0.9 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 8, scale: 0.92 }}
                          transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                        >
                          {socialCooldownProgress > 0 && (
                            <span
                              className="qr-cooldown-sweep"
                              style={{ width: `${Math.round(socialCooldownProgress * 100)}%` }}
                              aria-hidden="true"
                            />
                          )}
                          {QUICK_BAR_EMOJIS.map((emoji) => (
                            <button
                              key={emoji}
                              type="button"
                              disabled={socialCooldownProgress > 0}
                              className="qr-emoji-btn"
                              onClick={() => handleSendEmoji(emoji)}
                              aria-label={`React ${emoji}`}
                            >
                              {emoji}
                            </button>
                          ))}
                        </motion.div>
                      )}
                    </AnimatePresence>

                    <button
                      type="button"
                      className={`round-icon-btn ${chatOpen ? 'active' : ''}`}
                      onClick={() => {
                        setEmojiTrayOpen(false);
                        setPopupMsgs([]);
                        setChatOpen(true);
                        setUnreadChat(false);
                      }}
                      aria-label="Open chat"
                    >
                      <MessageCircle size={20} />
                      {unreadChat && <span className="unread-dot" aria-label="Unread message" />}
                    </button>

                    <button
                      type="button"
                      className={`round-icon-btn ${emojiTrayOpen ? 'active' : ''}`}
                      onClick={() => setEmojiTrayOpen((open) => !open)}
                      aria-label="Send emoji"
                    >
                      {socialCooldownProgress > 0 && (
                        <svg className="qr-cooldown-ring" viewBox="0 0 46 46" aria-hidden="true">
                          <circle
                            cx="23"
                            cy="23"
                            r="21"
                            fill="none"
                            stroke="rgba(240, 185, 77, 0.9)"
                            strokeWidth="2.4"
                            strokeDasharray={2 * Math.PI * 21}
                            strokeDashoffset={2 * Math.PI * 21 * (1 - socialCooldownProgress)}
                            strokeLinecap="round"
                          />
                        </svg>
                      )}
                      <Smile size={20} />
                    </button>
                  </div>
                </footer>

                <ChatDrawer
                  open={chatOpen}
                  messages={messages}
                  myColor={playMode === 'demo' ? gameState.currentTurn : myColor}
                  cooldownProgress={socialCooldownProgress}
                  onClose={() => setChatOpen(false)}
                  onSend={handleSendChat}
                />

                {/* Confirm Leave Dialog */}
                <AnimatePresence>
                  {confirmLeaveOpen && (
                    <motion.div
                      className="confirm-overlay"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                    >
                      <motion.div
                        className="confirm-card"
                        initial={{ scale: 0.92, y: 12, opacity: 0 }}
                        animate={{ scale: 1, y: 0, opacity: 1 }}
                        exit={{ scale: 0.94, opacity: 0 }}
                        transition={{ duration: 0.16 }}
                      >
                        <h3 className="confirm-title">Game chhodna hai?</h3>
                        <p className="confirm-sub">You will return to the Home screen.</p>
                        <div className="confirm-actions">
                          <button type="button" className="btn-outline" onClick={() => setConfirmLeaveOpen(false)}>
                            Ruko
                          </button>
                          <button type="button" className="btn-danger" onClick={handleBackHome}>
                            Leave
                          </button>
                        </div>
                      </motion.div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.main>
            )}
          </AnimatePresence>

          <CaptureCelebration info={view === 'game' ? captureCeleb : null} />

          <AnimatePresence>
            {view === 'game' && gameState.status === 'finished' && gameState.winner && (
              <ResultModal
                winner={gameState.winner}
                isLocalWinner={playMode === 'demo' || gameState.winner === myColor}
                winnerName={gameState.winner === 'blue' ? blueName : yellowName}
                blueName={blueName}
                yellowName={yellowName}
                blueHome={blueHome}
                yellowHome={yellowHome}
                requiredHome={requiredHome}
                totalTurns={gameState.turnNumber}
                stats={matchStats}
                onRematch={handleRematch}
                onHome={handleBackHome}
              />
            )}
          </AnimatePresence>
        </div>
      </div>
    </MotionConfig>
  );
}
