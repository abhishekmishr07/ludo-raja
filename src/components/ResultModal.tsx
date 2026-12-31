import { useMemo } from 'react';
import { motion } from 'framer-motion';
import { Home, RotateCcw, Trophy } from 'lucide-react';
import { MiniCrown } from './Logo';
import type { MatchStats, PlayerColor } from '../game';

interface ResultModalProps {
  winner: PlayerColor;
  isLocalWinner: boolean;
  winnerName: string;
  blueName: string;
  yellowName: string;
  blueHome: number;
  yellowHome: number;
  requiredHome?: number;
  totalTurns: number;
  stats: MatchStats;
  onRematch: () => void;
  onHome: () => void;
}

const CONFETTI_COLORS = ['#1E73E8', '#F7C600', '#FFFFFF', '#60A5FA', '#FDE047', '#4ADE80'];

function formatDuration(ms: number): string {
  const totalSec = Math.max(1, Math.round(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return min > 0 ? `${min}m ${sec}s` : `${sec}s`;
}

export function ResultModal({
  winner,
  isLocalWinner,
  winnerName,
  blueName,
  yellowName,
  blueHome,
  yellowHome,
  requiredHome = 4,
  totalTurns,
  stats,
  onRematch,
  onHome,
}: ResultModalProps) {
  const confetti = useMemo(
    () =>
      Array.from({ length: isLocalWinner ? 44 : 18 }).map((_, i) => ({
        id: i,
        left: (i * 19.3 + (i % 5) * 9) % 100,
        size: 6 + (i % 3) * 2,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length]!,
        delay: (i % 8) * 0.14,
        duration: 2.5 + (i % 5) * 0.35,
        drift: (i % 2 === 0 ? 1 : -1) * (16 + (i % 3) * 10),
      })),
    [isLocalWinner],
  );

  const durationMs = (stats.endedAt ?? Date.now()) - stats.startedAt;

  return (
    <motion.div className="win-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div className="confetti-wrap" aria-hidden="true">
        {confetti.map((c) => (
          <motion.span
            key={c.id}
            className="confetti-piece"
            style={{
              left: `${c.left}%`,
              width: c.size,
              height: c.size * 1.4,
              background: c.color,
            }}
            initial={{ y: -20, x: 0, rotate: 0, opacity: 0.9 }}
            animate={{ y: '105dvh', x: c.drift, rotate: 380, opacity: [0.95, 0.9, 0.2] }}
            transition={{ duration: c.duration, delay: c.delay, repeat: Infinity, ease: 'easeIn' }}
          />
        ))}
      </div>

      <motion.div
        className="win-card"
        initial={{ scale: 0.88, y: 20, opacity: 0 }}
        animate={{ scale: 1, y: 0, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 300, damping: 24 }}
      >
        <MiniCrown size={56} />
        <div className={`win-badge ${winner}`}>{winnerName.slice(0, 1).toUpperCase()}</div>
        <div className="win-kicker-tag">
          <Trophy size={13} />
          <span>{isLocalWinner ? 'VICTORY' : 'MATCH OVER'}</span>
        </div>
        <h2 className="win-title">{winnerName} Wins!</h2>
        <p className="win-sub">
          {isLocalWinner ? `Reached Home with ${requiredHome} gotis!` : 'Better luck in the rematch!'}
        </p>

        {/* Detailed Authoritative Match Statistics */}
        <div className="win-scoreboard">
          <div className="sb-header">
            <span>Player</span>
            <span>Home</span>
            <span>6s</span>
            <span>Cut</span>
            <span>Rolls</span>
          </div>
          <div className={`sb-grid-row ${winner === 'blue' ? 'sb-winner' : ''}`}>
            <span className="sb-player-cell">
              <span className="sb-dot blue" />
              <span className="sb-name">{blueName}</span>
            </span>
            <span>{blueHome}/{requiredHome}</span>
            <span>{stats.blue.sixes}</span>
            <span>{stats.blue.captures}</span>
            <span>{stats.blue.rolls}</span>
          </div>
          <div className={`sb-grid-row ${winner === 'yellow' ? 'sb-winner' : ''}`}>
            <span className="sb-player-cell">
              <span className="sb-dot yellow" />
              <span className="sb-name">{yellowName}</span>
            </span>
            <span>{yellowHome}/{requiredHome}</span>
            <span>{stats.yellow.sixes}</span>
            <span>{stats.yellow.captures}</span>
            <span>{stats.yellow.rolls}</span>
          </div>
          <div className="sb-turns">
            Turns: {totalTurns} · Duration: {formatDuration(durationMs)}
          </div>
        </div>

        <div className="win-actions">
          <button type="button" className="btn-primary" onClick={onRematch}>
            <RotateCcw size={17} />
            Rematch
          </button>
          <button type="button" className="btn-outline" onClick={onHome}>
            <Home size={17} />
            Home
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
