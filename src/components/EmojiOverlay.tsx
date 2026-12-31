import { AnimatePresence, motion } from 'framer-motion';
import type { PlayerColor } from '../game';

export const EMOJI_BUBBLE_DURATION_MS = 3000;

export interface FloatingEmojiItem {
  id: string;
  emoji: string;
  senderColor: PlayerColor;
  senderName: string;
  xShift?: number;
}

/**
 * 3-second floating glossy 3D soap-bubble emoji reactions over the center of the board.
 * Fully non-blocking (`pointer-events: none`) so board taps and dice rolls are never blocked.
 */
export function EmojiOverlay({ items }: { items: readonly FloatingEmojiItem[] }) {
  return (
    <div className="emoji-float-layer" aria-hidden="true">
      <AnimatePresence>
        {items.map((item) => {
          const shift = item.xShift ?? 0;
          return (
            <motion.div
              key={item.id}
              className={`emoji-soap-bubble color-${item.senderColor}`}
              style={{ marginLeft: `${-39 + shift}px` }}
              initial={{ opacity: 0, y: 50, x: 0, scale: 0.4, rotate: 0 }}
              animate={{
                opacity: [0, 1, 1, 0.92, 0],
                y: [50, 12, -32, -76, -115],
                x: [0, -16, 14, -10, 0],
                scale: [0.4, 1.15, 1, 1, 0.84],
                rotate: [0, -6, 6, -3, 0],
              }}
              exit={{ opacity: 0, scale: 0.72 }}
              transition={{
                duration: EMOJI_BUBBLE_DURATION_MS / 1000,
                ease: 'easeInOut',
                times: [0, 0.14, 0.44, 0.76, 1],
              }}
            >
              <span className="soap-specular-arc" />
              <span className="soap-specular-dot" />
              <span className="soap-emoji-char">{item.emoji}</span>
              <span className={`soap-sender-pill color-${item.senderColor}`}>
                {item.senderName}
              </span>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
