import { AnimatePresence, motion } from 'framer-motion';
import { Swords } from 'lucide-react';
import type { PlayerColor } from '../game';

export interface CaptureCelebrationInfo {
  id: number;
  attackerName: string;
  attackerColor: PlayerColor;
  count: number;
}

interface CaptureCelebrationProps {
  info: CaptureCelebrationInfo | null;
}

const SPARKS = [
  { x: '-64px', y: '-34px', c: '#fde047' },
  { x: '68px', y: '-32px', c: '#f59e0b' },
  { x: '-72px', y: '18px', c: '#60a5fa' },
  { x: '70px', y: '22px', c: '#fde047' },
  { x: '0px', y: '-54px', c: '#ffffff' },
  { x: '-40px', y: '-50px', c: '#fb7185' },
  { x: '42px', y: '-48px', c: '#fde047' },
];

/** Post-capture celebration burst — shown ONLY AFTER a player actually captures an opponent's goti! */
export function CaptureCelebration({ info }: CaptureCelebrationProps) {
  return (
    <AnimatePresence>
      {info && (
        <motion.div
          key={info.id}
          className="post-cap-wrap"
          initial={{ opacity: 0, scale: 0.6 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.85, y: -14 }}
          transition={{ type: 'spring', stiffness: 420, damping: 22 }}
          aria-live="polite"
        >
          <div className="post-cap-sparks" aria-hidden="true">
            {SPARKS.map((s, i) => (
              <motion.span
                key={i}
                className="post-cap-spark"
                style={{ background: s.c }}
                initial={{ x: 0, y: 0, scale: 0, opacity: 1 }}
                animate={{ x: s.x, y: s.y, scale: [0, 1.3, 0], opacity: [1, 1, 0] }}
                transition={{ duration: 0.72, ease: 'easeOut' }}
              />
            ))}
          </div>

          <div className={`post-cap-banner accent-${info.attackerColor}`}>
            <span className="post-cap-icon">
              <Swords size={22} />
            </span>
            <div className="post-cap-copy">
              <strong>
                {info.count > 1 ? `DOUBLE CUT! ×${info.count}` : 'CUT! 💥'}
              </strong>
              <span>{info.attackerName} gets a bonus turn!</span>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
