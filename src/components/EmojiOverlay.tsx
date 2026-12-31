import { AnimatePresence, motion } from 'framer-motion';

export interface FloatingEmojiItem {
  id: string;
  emoji: string;
  xPct: number;
}

export function EmojiOverlay({ items }: { items: readonly FloatingEmojiItem[] }) {
  return (
    <div className="emoji-float-layer" aria-hidden="true">
      <AnimatePresence>
        {items.map((item) => (
          <motion.span
            key={item.id}
            className="emoji-float-item"
            style={{ left: `${item.xPct}%` }}
            initial={{ opacity: 0, y: 0, scale: 0.4 }}
            animate={{ opacity: [0, 1, 1, 0], y: -290, scale: [0.6, 1.3, 1.05, 0.9] }}
            exit={{ opacity: 0 }}
            transition={{ duration: 1.55, ease: 'easeOut' }}
          >
            {item.emoji}
          </motion.span>
        ))}
      </AnimatePresence>
    </div>
  );
}
