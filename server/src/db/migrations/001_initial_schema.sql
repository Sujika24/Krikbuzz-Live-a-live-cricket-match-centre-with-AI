-- Krikbuzz Live - Initial PostgreSQL Schema
-- Idempotent migration (safe to re-run)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- =========================================================
-- 1. USERS & TEAMS
-- =========================================================
CREATE TABLE IF NOT EXISTS users (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username        VARCHAR(40) NOT NULL UNIQUE,
    email           VARCHAR(255) NOT NULL UNIQUE,
    password_hash   TEXT NOT NULL,
    role            VARCHAR(16) NOT NULL DEFAULT 'USER'
                    CHECK (role IN ('USER', 'ADMIN')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS teams (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            VARCHAR(80) NOT NULL UNIQUE,
    short_code      VARCHAR(8) NOT NULL UNIQUE,
    color_hex       CHAR(7) NOT NULL DEFAULT '#1B5E20'
);

CREATE TABLE IF NOT EXISTS players (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    team_id         UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    full_name       VARCHAR(100) NOT NULL,
    batting_order   SMALLINT NOT NULL DEFAULT 1,
    batting_role    VARCHAR(24) NOT NULL
                    CHECK (batting_role IN ('BATTER', 'BOWLER', 'ALL_ROUNDER', 'WK_BATTER')),
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (team_id, full_name)
);

-- =========================================================
-- 2. MATCHES & INNINGS
-- =========================================================
CREATE TABLE IF NOT EXISTS matches (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title               VARCHAR(160) NOT NULL,
    venue               VARCHAR(120) NOT NULL DEFAULT 'Wankhede Stadium, Mumbai',
    format              VARCHAR(16) NOT NULL DEFAULT 'MINI_5'
                        CHECK (format IN ('T20', 'T10', 'MINI_5', 'ODI')),
    overs_per_innings   SMALLINT NOT NULL CHECK (overs_per_innings > 0),
    team_a_id           UUID NOT NULL REFERENCES teams(id),
    team_b_id           UUID NOT NULL REFERENCES teams(id),
    toss_winner_id      UUID REFERENCES teams(id),
    toss_decision       VARCHAR(8) CHECK (toss_decision IN ('BAT', 'BOWL')),
    status              VARCHAR(20) NOT NULL DEFAULT 'SCHEDULED'
                        CHECK (status IN ('SCHEDULED', 'LIVE', 'INNINGS_BREAK', 'COMPLETED', 'ABANDONED')),
    winner_team_id      UUID REFERENCES teams(id),
    result_text         TEXT,
    current_innings_id  UUID,
    last_match_seq      BIGINT NOT NULL DEFAULT 0,
    last_chat_seq       BIGINT NOT NULL DEFAULT 0,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS innings (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    match_id            UUID NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    innings_number      SMALLINT NOT NULL CHECK (innings_number IN (1, 2)),
    batting_team_id     UUID NOT NULL REFERENCES teams(id),
    bowling_team_id     UUID NOT NULL REFERENCES teams(id),
    target_runs         INTEGER,
    total_runs          INTEGER NOT NULL DEFAULT 0 CHECK (total_runs >= 0),
    wickets             SMALLINT NOT NULL DEFAULT 0 CHECK (wickets BETWEEN 0 AND 10),
    legal_balls         INTEGER NOT NULL DEFAULT 0 CHECK (legal_balls >= 0),
    extras_wide         INTEGER NOT NULL DEFAULT 0,
    extras_no_ball      INTEGER NOT NULL DEFAULT 0,
    extras_bye          INTEGER NOT NULL DEFAULT 0,
    extras_leg_bye      INTEGER NOT NULL DEFAULT 0,
    extras_penalty      INTEGER NOT NULL DEFAULT 0,
    striker_id          UUID REFERENCES players(id),
    non_striker_id      UUID REFERENCES players(id),
    current_bowler_id   UUID REFERENCES players(id),
    previous_bowler_id  UUID REFERENCES players(id),
    next_batter_pos     SMALLINT NOT NULL DEFAULT 3,
    is_free_hit         BOOLEAN NOT NULL DEFAULT FALSE,
    status              VARCHAR(20) NOT NULL DEFAULT 'NOT_STARTED'
                        CHECK (status IN ('NOT_STARTED', 'IN_PROGRESS', 'ALL_OUT', 'OVERS_COMPLETED', 'TARGET_CHASED')),
    UNIQUE (match_id, innings_number)
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.table_constraints
        WHERE constraint_name = 'fk_matches_current_innings'
    ) THEN
        ALTER TABLE matches
            ADD CONSTRAINT fk_matches_current_innings
            FOREIGN KEY (current_innings_id) REFERENCES innings(id) ON DELETE SET NULL;
    END IF;
END $$;

-- =========================================================
-- 3. DELIVERIES (Immutable Ball-by-Ball Ledger)
-- =========================================================
CREATE TABLE IF NOT EXISTS deliveries (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    match_id                UUID NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    innings_id              UUID NOT NULL REFERENCES innings(id) ON DELETE CASCADE,
    match_seq               BIGINT NOT NULL,
    idempotency_key         VARCHAR(100) NOT NULL,
    over_number             SMALLINT NOT NULL CHECK (over_number >= 0),
    ball_in_over            SMALLINT NOT NULL CHECK (ball_in_over >= 1),
    legal_ball_after        INTEGER NOT NULL CHECK (legal_ball_after >= 0),
    is_legal                BOOLEAN NOT NULL,
    batter_id               UUID NOT NULL REFERENCES players(id),
    non_striker_id          UUID NOT NULL REFERENCES players(id),
    bowler_id               UUID NOT NULL REFERENCES players(id),

    runs_bat                SMALLINT NOT NULL DEFAULT 0 CHECK (runs_bat BETWEEN 0 AND 6),
    extra_type              VARCHAR(12) NOT NULL DEFAULT 'NONE'
                            CHECK (extra_type IN ('NONE', 'WIDE', 'NO_BALL', 'BYE', 'LEG_BYE', 'PENALTY')),
    runs_extra              SMALLINT NOT NULL DEFAULT 0 CHECK (runs_extra >= 0),
    total_runs              SMALLINT NOT NULL CHECK (total_runs = runs_bat + runs_extra),

    is_wicket               BOOLEAN NOT NULL DEFAULT FALSE,
    dismissal_type          VARCHAR(20)
                            CHECK (dismissal_type IN (
                                'BOWLED', 'CAUGHT', 'LBW', 'RUN_OUT', 'STUMPED',
                                'HIT_WICKET', 'OBSTRUCTING', 'HIT_TWICE', 'TIMED_OUT'
                            )),
    dismissed_player_id     UUID REFERENCES players(id),
    fielder_id              UUID REFERENCES players(id),

    score_after             INTEGER NOT NULL,
    wickets_after           SMALLINT NOT NULL,

    commentary_fallback     TEXT NOT NULL,
    commentary_ai           TEXT,
    commentary_status       VARCHAR(24) NOT NULL DEFAULT 'PENDING'
                            CHECK (commentary_status IN ('PENDING', 'READY', 'FAILED_VERIFICATION', 'TIMEOUT')),
    commentary_version      SMALLINT NOT NULL DEFAULT 1,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),

    UNIQUE (match_id, match_seq),
    UNIQUE (match_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_deliveries_innings_order
    ON deliveries (innings_id, over_number, ball_in_over);
CREATE INDEX IF NOT EXISTS idx_deliveries_match_seq
    ON deliveries (match_id, match_seq DESC);

-- =========================================================
-- 4. SCORECARD PROJECTIONS (Updated in Same Transaction)
-- =========================================================
CREATE TABLE IF NOT EXISTS batting_scorecard (
    innings_id          UUID NOT NULL REFERENCES innings(id) ON DELETE CASCADE,
    player_id           UUID NOT NULL REFERENCES players(id),
    batting_position    SMALLINT NOT NULL,
    runs                INTEGER NOT NULL DEFAULT 0,
    balls_faced         INTEGER NOT NULL DEFAULT 0,
    fours               SMALLINT NOT NULL DEFAULT 0,
    sixes               SMALLINT NOT NULL DEFAULT 0,
    status              VARCHAR(16) NOT NULL DEFAULT 'NOT_OUT'
                        CHECK (status IN ('NOT_OUT', 'OUT', 'RETIRED_HURT')),
    dismissal_text      TEXT,
    PRIMARY KEY (innings_id, player_id)
);

CREATE TABLE IF NOT EXISTS bowling_scorecard (
    innings_id          UUID NOT NULL REFERENCES innings(id) ON DELETE CASCADE,
    player_id           UUID NOT NULL REFERENCES players(id),
    legal_balls         INTEGER NOT NULL DEFAULT 0,
    runs_conceded       INTEGER NOT NULL DEFAULT 0,
    wickets             SMALLINT NOT NULL DEFAULT 0,
    wides               SMALLINT NOT NULL DEFAULT 0,
    no_balls            SMALLINT NOT NULL DEFAULT 0,
    maidens             SMALLINT NOT NULL DEFAULT 0,
    PRIMARY KEY (innings_id, player_id)
);

-- =========================================================
-- 5. MATCH EVENT LOG (Authoritative Replay & Outbox)
-- =========================================================
CREATE TABLE IF NOT EXISTS match_events (
    match_id            UUID NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    match_seq           BIGINT NOT NULL,
    event_id            UUID NOT NULL DEFAULT gen_random_uuid(),
    event_type          VARCHAR(32) NOT NULL
                        CHECK (event_type IN (
                            'MATCH_STARTED',
                            'MATCH_RESET',
                            'DELIVERY_RECORDED',
                            'COMMENTARY_UPDATED',
                            'OVER_COMPLETED',
                            'INNINGS_ENDED',
                            'INNINGS_STARTED',
                            'MATCH_COMPLETED',
                            'PREDICTION_WINDOW_OPENED',
                            'PREDICTION_WINDOW_LOCKED',
                            'PREDICTIONS_RESOLVED',
                            'LEADERBOARD_UPDATED'
                        )),
    payload             JSONB NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (match_id, match_seq)
);

CREATE INDEX IF NOT EXISTS idx_match_events_created
    ON match_events (match_id, created_at);

-- =========================================================
-- 6. OVER-BASED PREDICTIONS & LEADERBOARD
-- =========================================================
CREATE TABLE IF NOT EXISTS predictions (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    match_id            UUID NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    innings_id          UUID NOT NULL REFERENCES innings(id) ON DELETE CASCADE,
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_over         SMALLINT NOT NULL CHECK (target_over >= 1),
    prediction_type     VARCHAR(24) NOT NULL
                        CHECK (prediction_type IN (
                            'RUNS_BUCKET',
                            'WICKET_IN_OVER',
                            'BOUNDARY_IN_OVER'
                        )),
    predicted_value     VARCHAR(24) NOT NULL,
    status              VARCHAR(12) NOT NULL DEFAULT 'PENDING'
                        CHECK (status IN ('PENDING', 'WON', 'LOST', 'VOID')),
    points_awarded      INTEGER NOT NULL DEFAULT 0,
    submitted_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at         TIMESTAMPTZ,
    UNIQUE (user_id, innings_id, target_over, prediction_type)
);

CREATE INDEX IF NOT EXISTS idx_predictions_resolution
    ON predictions (innings_id, target_over) WHERE status = 'PENDING';

CREATE TABLE IF NOT EXISTS leaderboard_entries (
    match_id            UUID NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    total_points        INTEGER NOT NULL DEFAULT 0,
    correct_count       INTEGER NOT NULL DEFAULT 0,
    total_predictions   INTEGER NOT NULL DEFAULT 0,
    current_streak      SMALLINT NOT NULL DEFAULT 0,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (match_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_leaderboard_rank
    ON leaderboard_entries (match_id, total_points DESC, correct_count DESC, updated_at ASC);

-- =========================================================
-- 7. CHAT MESSAGES (Separate Chat Sequence Stream)
-- =========================================================
CREATE TABLE IF NOT EXISTS chat_messages (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    match_id            UUID NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    chat_seq            BIGINT NOT NULL,
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_msg_id       VARCHAR(64) NOT NULL,
    body                TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 400),
    moderation_status   VARCHAR(16) NOT NULL DEFAULT 'PENDING'
                        CHECK (moderation_status IN ('PENDING', 'APPROVED', 'FLAGGED', 'REJECTED')),
    moderation_reason   VARCHAR(120),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (match_id, chat_seq),
    UNIQUE (user_id, client_msg_id)
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_visible
    ON chat_messages (match_id, chat_seq DESC)
    WHERE moderation_status = 'APPROVED';

-- =========================================================
-- 8. AI INTERACTIONS (Audit & Hallucination Tracking)
-- =========================================================
CREATE TABLE IF NOT EXISTS ai_interactions (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    match_id            UUID NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    user_id             UUID REFERENCES users(id) ON DELETE SET NULL,
    as_of_match_seq     BIGINT NOT NULL,
    user_question       TEXT NOT NULL,
    tools_invoked       JSONB NOT NULL DEFAULT '[]'::jsonb,
    grounded_facts      JSONB NOT NULL DEFAULT '{}'::jsonb,
    answer              TEXT NOT NULL,
    verification_status VARCHAR(32) NOT NULL
                        CHECK (verification_status IN ('VERIFIED', 'REFUSED_OUT_OF_SCOPE', 'FALLBACK_NUMERIC_MISMATCH')),
    latency_ms          INTEGER,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
