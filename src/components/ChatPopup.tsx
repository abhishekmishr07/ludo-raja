import { AnimatePresence, motion } from 'framer-motion';
import type { ChatMessage } from '../shared/protocol';
import type { PlayerColor } from '../game';

export const CHAT_POPUP_DURATION_MS = 3200;

interface ChatPopupProps {
  messages: readonly ChatMessage[];
  viewerColor: PlayerColor;
}

function SpeechBubble({ msg, isLocal }: { msg: ChatMessage; isLocal: boolean }) {
  const initial = (msg.senderName.trim().slice(0, 1) || '?').toUpperCase();
  return (
    <motion.div
      layout
      className={`speech-bubble ${isLocal ? 'pos-local' : 'pos-opponent'} color-${msg.senderColor}`}
      initial={{ opacity: 0, scale: 0.6, y: isLocal ? 10 : -10 }}
      animate={{
        opacity: 1,
        scale: [0.6, 1.05, 1],
        y: [isLocal ? 6 : -6, -3, 0, -2.5, 0],
      }}
      exit={{ opacity: 0, scale: 0.82, y: isLocal ? 8 : -8 }}
      transition={{
        layout: { type: 'spring', stiffness: 420, damping: 28 },
        opacity: { duration: 0.22 },
        scale: { duration: 0.34, times: [0, 0.65, 1], ease: [0.22, 1, 0.36, 1] },
        y: { duration: 3.1, ease: 'easeInOut' },
      }}
      aria-live="polite"
    >
      <span className={`speech-avatar-ring ${msg.senderColor}`} aria-hidden="true">
        <span className={`speech-avatar ${msg.senderColor}`}>{initial}</span>
      </span>
      <span className="speech-content">
        <span className={`speech-name ${msg.senderColor}`}>{msg.senderName}</span>
        <span className="speech-text">{msg.text}</span>
      </span>
      <span
        className={`speech-tail ${isLocal ? 'tail-down-left' : 'tail-up-right'} color-${msg.senderColor}`}
        aria-hidden="true"
      />
    </motion.div>
  );
}

/**
 * Player-linked directional glassmorphic speech bubbles (non-blocking pointer-events: none).
 * Stacks up to 2 recent bubbles and points each tail straight at the speaker's player card.
 */
export function ChatPopup({ messages, viewerColor }: ChatPopupProps) {
  const recent = messages.slice(-2);
  const localBubbles = recent.filter((m) => m.senderColor === viewerColor);
  const opponentBubbles = recent.filter((m) => m.senderColor !== viewerColor);

  return (
    <div className="chat-popup-layer" aria-hidden={recent.length === 0}>
      <div className="speech-anchor speech-anchor-opponent">
        <AnimatePresence initial={false}>
          {opponentBubbles.map((msg) => (
            <SpeechBubble key={msg.id} msg={msg} isLocal={false} />
          ))}
        </AnimatePresence>
      </div>

      <div className="speech-anchor speech-anchor-local">
        <AnimatePresence initial={false}>
          {localBubbles.map((msg) => (
            <SpeechBubble key={msg.id} msg={msg} isLocal />
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}
