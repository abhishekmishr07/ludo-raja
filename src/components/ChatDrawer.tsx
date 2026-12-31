import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Send, X } from 'lucide-react';
import type { ChatMessage } from '../shared/protocol';
import type { PlayerColor } from '../game';

interface ChatDrawerProps {
  open: boolean;
  messages: readonly ChatMessage[];
  myColor: PlayerColor;
  onClose: () => void;
  onSend: (text: string) => void;
}

export function ChatDrawer({ open, messages, myColor, onClose, onSend }: ChatDrawerProps) {
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [open, messages.length]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned) return;
    onSend(cleaned);
    setDraft('');
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            className="drawer-scrim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.section
            className="chat-drawer"
            aria-label="Room chat"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 360, damping: 32 }}
          >
            <div className="chat-header">
              <span>Live Chat</span>
              <button type="button" className="drawer-close" onClick={onClose} aria-label="Close chat">
                <X size={18} />
              </button>
            </div>

            <div className="chat-list" ref={listRef}>
              {messages.length === 0 ? (
                <p className="chat-empty">Say hi to your partner! 👋</p>
              ) : (
                messages.map((msg) => {
                  const mine = msg.senderColor === myColor;
                  return (
                    <div key={msg.id} className={`chat-bubble-row ${mine ? 'mine' : 'theirs'}`}>
                      <div className={`chat-bubble ${mine ? `mine-${msg.senderColor}` : 'theirs'}`}>
                        {!mine && <span className="chat-sender">{msg.senderName}</span>}
                        <span>{msg.text}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <form className="chat-form" onSubmit={handleSubmit}>
              <input
                className="chat-input"
                type="text"
                maxLength={140}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Write a short message..."
              />
              <button type="submit" className="chat-send-btn" disabled={!draft.trim()} aria-label="Send message">
                <Send size={17} />
              </button>
            </form>
          </motion.section>
        </>
      )}
    </AnimatePresence>
  );
}
