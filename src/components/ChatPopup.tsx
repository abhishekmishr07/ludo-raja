import { AnimatePresence, motion } from 'framer-motion';
import type { ChatMessage } from '../shared/protocol';

interface ChatPopupProps {
  message: ChatMessage | null;
  onTap: () => void;
}

export function ChatPopup({ message, onTap }: ChatPopupProps) {
  return (
    <AnimatePresence>
      {message && (
        <motion.button
          key={message.id}
          type="button"
          className={`chat-popup accent-${message.senderColor}`}
          onClick={onTap}
          initial={{ opacity: 0, y: -12, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -10, scale: 0.96 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          aria-live="polite"
        >
          <span className={`popup-avatar ${message.senderColor}`}>
            {message.senderName.slice(0, 1).toUpperCase()}
          </span>
          <span className="popup-body">
            <span className="popup-who">{message.senderName} wrote:</span>
            <span className="popup-text">{message.text}</span>
          </span>
        </motion.button>
      )}
    </AnimatePresence>
  );
}
