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

const ROYAL_CONFETTI_COLORS = [
  '#FFD700',
  '#FDE047',
  '#F59E0B',
  '#FFF5C8',
  '#D97706',
  '#FFFFFF',
  '#60A5FA',
  '#34D399',
];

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
      Array.from({ length: isLocalWinner ? 54 : 24 }).map((_, i) => ({
        id: i,
        left: (i * 17.7 + (i % 6) * 8) % 100,
        size: 6 + (i % 4) * 2,
        color: ROYAL_CONFETTI_COLORS[i % ROYAL_CONFETTI_COLORS.length]!,
        delay: (i % 9) * 0.12,
        duration: 2.4 + (i % 5) * 0.32,
        drift: (i % 2 === 0 ? 1 : -1) * (18 + (i % 4) * 10),
        round: i % 5 === 0,
      })),
    [isLocalWinner],
  );

  const durationMs = (stats.endedAt ?? Date.now()) - stats.startedAt;
  const totalRolls = stats.blue.rolls + stats.yellow.rolls;
  const totalSixes = stats.blue.sixes + stats.yellow.sixes;
  const totalCaptures = stats.blue.captures + stats.yellow.captures;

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
              height: c.round ? c.size : c.size * 1.45,
              borderRadius: c.round ? '50%' : '2px',
              background: c.color,
              boxShadow: c.color.startsWith('#F') || c.color === '#FFD700' ? '0 0 8px rgba(253, 224, 71, 0.55)' : undefined,
            }}
            initial={{ y: -24, x: 0, rotate: 0, opacity: 0.95 }}
            animate={{ y: '106dvh', x: c.drift, rotate: 420, opacity: [1, 0.92, 0.2] }}
            transition={{ duration: c.duration, delay: c.delay, repeat: Infinity, ease: 'easeIn' }}
          />
        ))}
      </div>

      <motion.div
        className="win-card royal-win-card"
        initial={{ scale: 0.86, y: 22, opacity: 0 }}
        animate={{ scale: 1, y: 0, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 310, damping: 24 }}
      >
        <div className="win-crown-halo" aria-hidden="true">
          <MiniCrown size={58} />
        </div>
        <div className={`win-badge royal-winner-badge ${winner}`}>
          {winnerName.slice(0, 1).toUpperCase()}
        </div>
        <div className="win-kicker-tag">
          <Trophy size={13} />
          <span>{isLocalWinner ? 'ROYAL VICTORY' : 'MATCH COMPLETE'}</span>
        </div>
        <h2 className="win-title royal-win-title">{winnerName} Wins!</h2>
        <p className="win-sub">
          {isLocalWinner ? `Reached Home with ${requiredHome} gotis!` : 'Great match — ready for a rematch?'}
        </p>

        {/* Highlight Stat Pills */}
        <div className="win-stat-cards" role="region" aria-label="Match highlights">
          <div className="win-stat-card">
            <span className="win-stat-val">{totalRolls}</span>
            <span className="win-stat-lbl">Total Rolls</span>
          </div>
          <div className="win-stat-card gold">
            <span className="win-stat-val">{totalSixes}</span>
            <span className="win-stat-lbl">Sixes Rolled</span>
          </div>
          <div className="win-stat-card">
            <span className="win-stat-val">{totalCaptures}</span>
            <span className="win-stat-lbl">Gotis Captured</span>
          </div>
        </div>

        {/* Detailed Authoritative Player Breakdown */}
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
          <button type="button" className="btn-create-gold win-play-again" onClick={onRematch}>
            <RotateCcw size={17} />
            Play Again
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
