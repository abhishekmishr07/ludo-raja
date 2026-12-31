import { AnimatePresence, motion } from 'framer-motion';
import { Swords, Zap, ArrowRight, Eye } from 'lucide-react';
import type { CaptureOpportunity, PlayerColor, TokenId } from '../game';

interface CapturePopupProps {
  open: boolean;
  opportunities: readonly CaptureOpportunity[];
  attackerName: string;
  opponentName: string;
  onSelectStrike: (tokenId: TokenId) => void;
  onViewBoard: () => void;
}

const SPARKS = [
  { x: '8%', y: '14%', d: 0 },
  { x: '90%', y: '18%', d: 0.25 },
  { x: '16%', y: '84%', d: 0.5 },
  { x: '84%', y: '80%', d: 0.7 },
  { x: '50%', y: '6%', d: 0.35 },
  { x: '6%', y: '50%', d: 0.6 },
  { x: '94%', y: '52%', d: 0.15 },
];

function MiniPin({ color, label }: { color: PlayerColor; label: string }) {
  return (
    <span className="cap-pin-preview">
      <svg width="24" height="30" viewBox="0 0 40 50" aria-hidden="true">
        <path
          d="M20 44 C18.4 44 6.5 29.2 6.5 18.2 C6.5 10.6 12.6 4.5 20 4.5 C27.4 4.5 33.5 10.6 33.5 18.2 C33.5 29.2 21.6 44 20 44 Z"
          fill="#FFFFFF"
          stroke="#1E293B"
          strokeWidth="2.4"
        />
        <circle cx="20" cy="18.2" r="8.4" fill={color === 'blue' ? '#1E73E8' : '#F5B800'} stroke="#1E293B" strokeWidth="1.2" />
      </svg>
      <span className="cap-pin-lbl">{label}</span>
    </span>
  );
}

export function CapturePopup({
  open,
  opportunities,
  attackerName,
  opponentName,
  onSelectStrike,
  onViewBoard,
}: CapturePopupProps) {
  const isMultiple = opportunities.length > 1;
  const rollValue = opportunities[0]?.diceValue ?? 1;

  return (
    <AnimatePresence>
      {open && opportunities.length > 0 && (
        <motion.div
          className="cap-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          role="dialog"
          aria-modal="true"
          aria-label="Capture opportunity"
        >
          <motion.div
            className="cap-card"
            initial={{ scale: 0.78, y: 20, opacity: 0 }}
            animate={{ scale: 1, y: 0, opacity: 1 }}
            exit={{ scale: 0.86, y: 12, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 360, damping: 24 }}
          >
            {/* Golden particle sparkles */}
            <div className="cap-sparks" aria-hidden="true">
              {SPARKS.map((s, idx) => (
                <motion.span
                  key={idx}
                  className="cap-spark"
                  style={{ left: s.x, top: s.y }}
                  animate={{ scale: [0.4, 1.3, 0.4], opacity: [0.2, 1, 0.2] }}
                  transition={{ duration: 1.4, delay: s.d, repeat: Infinity, ease: 'easeInOut' }}
                />
              ))}
            </div>

            {/* Animated crossed-swords / lightning badge */}
            <motion.div
              className="cap-icon-badge"
              animate={{ scale: [1, 1.12, 1], rotate: [0, -6, 6, 0] }}
              transition={{ duration: 1.1, repeat: Infinity, ease: 'easeInOut' }}
            >
              {isMultiple ? <Zap size={28} fill="currentColor" /> : <Swords size={28} />}
            </motion.div>

            <div className="cap-count-pill">
              {opportunities.length} {opportunities.length === 1 ? 'ATTACK' : 'ATTACKS'} · DICE {rollValue}
            </div>

            <h2 className="cap-title">
              {isMultiple ? 'MULTIPLE ATTACK OPTIONS AVAILABLE!' : 'CAPTURE OPPORTUNITY!'}
            </h2>
            <p className="cap-sub">
              {isMultiple
                ? `${attackerName}, choose which goti strikes ${opponentName}!`
                : `You have a chance to capture ${opponentName}'s goti!`}
            </p>

            {/* Every legal capture opportunity card */}
            <div className="cap-list">
              {opportunities.map((opp) => (
                <div key={opp.tokenId} className="cap-option-row">
                  <div className="cap-matchup">
                    <MiniPin color={opp.attackerColor} label={`#${opp.tokenId + 1}`} />
                    <ArrowRight size={16} className="cap-arrow" />
                    <div className="cap-targets">
                      {opp.targets.map((t) => (
                        <MiniPin key={`${t.color}:${t.tokenId}`} color={t.color} label={`#${t.tokenId + 1}`} />
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="cap-strike-btn"
                    onClick={() => onSelectStrike(opp.tokenId)}
                  >
                    <Swords size={15} />
                    Strike!
                  </button>
                </div>
              ))}
            </div>

            <button type="button" className="cap-view-btn" onClick={onViewBoard}>
              <Eye size={15} />
              View board
            </button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
