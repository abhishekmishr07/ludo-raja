import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Send, Sparkles, X } from 'lucide-react';
import { QUICK_CHAT_PHRASES, type ChatMessage } from '../shared/protocol';
import type { PlayerColor } from '../game';

interface ChatDrawerProps {
  open: boolean;
  messages: readonly ChatMessage[];
  myColor: PlayerColor;
  cooldownProgress?: number; // 0 = ready, (0..1] = cooling down
  onClose: () => void;
  onSend: (text: string, isQuickPhrase?: boolean) => boolean | void;
}

export function ChatDrawer({
  open,
  messages,
  myColor,
  cooldownProgress = 0,
  onClose,
  onSend,
}: ChatDrawerProps) {
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);
  const coolingDown = cooldownProgress > 0;

  useEffect(() => {
    if (open && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [open, messages.length]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned || coolingDown) return;
    const sent = onSend(cleaned, false);
    if (sent !== false) {
      setDraft('');
    }
  };

  const handleQuickPhrase = (text: string) => {
    if (coolingDown) return;
    const sent = onSend(text, true);
    if (sent !== false) {
      onClose();
    }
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
            aria-label="Room chat and quick phrases"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 360, damping: 32 }}
          >
            <div className="chat-header">
              <span>Live Chat &amp; Quick Phrases</span>
              <button type="button" className="drawer-close" onClick={onClose} aria-label="Close chat">
                <X size={18} />
              </button>
            </div>

            {/* 1-Tap Quick Phrases Grid */}
            <div className="quick-phrases-panel">
              <div className="quick-phrases-head">
                <span className="quick-phrases-title">
                  <Sparkles size={13} /> Quick Phrases
                </span>
                {coolingDown && (
                  <span className="quick-phrases-cooldown-track" aria-hidden="true">
                    <span
                      className="quick-phrases-cooldown-fill"
                      style={{ width: `${Math.round(cooldownProgress * 100)}%` }}
                    />
                  </span>
                )}
              </div>
              <div className="quick-phrases-grid">
                {QUICK_CHAT_PHRASES.map((phrase) => (
                  <button
                    key={phrase.label}
                    type="button"
                    disabled={coolingDown}
                    className={`quick-phrase-btn accent-${myColor}`}
                    onClick={() => handleQuickPhrase(phrase.text)}
                  >
                    <span className="quick-phrase-icon" aria-hidden="true">
                      {phrase.icon}
                    </span>
                    <span className="quick-phrase-label">{phrase.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="chat-list" ref={listRef}>
              {messages.length === 0 ? (
                <p className="chat-empty">Tap a quick phrase or say hi! 👋</p>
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
                placeholder="Write a custom message..."
              />
              <button
                type="submit"
                className="chat-send-btn"
                disabled={!draft.trim() || coolingDown}
                aria-label="Send message"
              >
                <Send size={17} />
              </button>
            </form>
          </motion.section>
        </>
      )}
    </AnimatePresence>
  );
}
