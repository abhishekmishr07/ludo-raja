-- Ludo राजा — PostgreSQL / Supabase Persistent Schema
-- Optional persistence layer for storing rooms, players, matches, stats & audit events.
-- Currently the live Socket.IO server keeps active rooms in memory for zero-latency play;
-- wire these tables when deploying with persistent match history.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS players (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id    TEXT UNIQUE NOT NULL,
  display_name  TEXT NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 24),
  avatar_color  TEXT NOT NULL CHECK (avatar_color IN ('blue', 'yellow')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rooms (
  code                      CHAR(6) PRIMARY KEY CHECK (code ~ '^[0-9]{6}$'),
  host_player_id            UUID REFERENCES players(id) ON DELETE SET NULL,
  guest_player_id           UUID REFERENCES players(id) ON DELETE SET NULL,
  status                    TEXT NOT NULL CHECK (status IN ('waiting', 'playing', 'finished')) DEFAULT 'waiting',
  protect_same_color_block  BOOLEAN NOT NULL DEFAULT FALSE,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS matches (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_code         CHAR(6) NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
  winner_color      TEXT CHECK (winner_color IN ('blue', 'yellow')),
  win_reason        TEXT CHECK (win_reason IN ('completed', 'opponent_timeout', 'forfeit')),
  total_turns       INT NOT NULL DEFAULT 0,
  duration_ms       BIGINT NOT NULL DEFAULT 0,
  final_state_json  JSONB,
  started_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at          TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS match_stats (
  match_id         UUID NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_color     TEXT NOT NULL CHECK (player_color IN ('blue', 'yellow')),
  rolls            INT NOT NULL DEFAULT 0,
  sixes            INT NOT NULL DEFAULT 0,
  captures         INT NOT NULL DEFAULT 0,
  completed_gotis  INT NOT NULL DEFAULT 0,
  PRIMARY KEY (match_id, player_color)
);

CREATE TABLE IF NOT EXISTS match_events (
  id            BIGSERIAL PRIMARY KEY,
  match_id      UUID NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  event_id      TEXT NOT NULL,
  player_color  TEXT NOT NULL CHECK (player_color IN ('blue', 'yellow')),
  event_type    TEXT NOT NULL CHECK (event_type IN ('dice_roll', 'goti_move', 'capture', 'triple_six', 'chat')),
  payload_json  JSONB NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, event_id)
);

CREATE INDEX IF NOT EXISTS idx_matches_room_code ON matches(room_code);
CREATE INDEX IF NOT EXISTS idx_match_events_match_id ON match_events(match_id);
