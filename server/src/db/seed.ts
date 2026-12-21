import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { pool, withTransaction } from './pool.js';
import type pg from 'pg';

export const DEMO_MATCH_ID = '11111111-1111-4111-8111-111111111111';

interface SeedPlayer {
  full_name: string;
  batting_order: number;
  batting_role: 'BATTER' | 'BOWLER' | 'ALL_ROUNDER' | 'WK_BATTER';
}

const INDIA_PLAYERS: SeedPlayer[] = [
  { full_name: 'Rohit Sharma', batting_order: 1, batting_role: 'BATTER' },
  { full_name: 'Yashasvi Jaiswal', batting_order: 2, batting_role: 'BATTER' },
  { full_name: 'Virat Kohli', batting_order: 3, batting_role: 'BATTER' },
  { full_name: 'Suryakumar Yadav', batting_order: 4, batting_role: 'BATTER' },
  { full_name: 'Rishabh Pant', batting_order: 5, batting_role: 'WK_BATTER' },
  { full_name: 'Hardik Pandya', batting_order: 6, batting_role: 'ALL_ROUNDER' },
  { full_name: 'Ravindra Jadeja', batting_order: 7, batting_role: 'ALL_ROUNDER' },
  { full_name: 'Axar Patel', batting_order: 8, batting_role: 'ALL_ROUNDER' },
  { full_name: 'Jasprit Bumrah', batting_order: 9, batting_role: 'BOWLER' },
  { full_name: 'Mohammed Siraj', batting_order: 10, batting_role: 'BOWLER' },
  { full_name: 'Arshdeep Singh', batting_order: 11, batting_role: 'BOWLER' },
];

const AUSTRALIA_PLAYERS: SeedPlayer[] = [
  { full_name: 'Travis Head', batting_order: 1, batting_role: 'BATTER' },
  { full_name: 'David Warner', batting_order: 2, batting_role: 'BATTER' },
  { full_name: 'Mitchell Marsh', batting_order: 3, batting_role: 'ALL_ROUNDER' },
  { full_name: 'Glenn Maxwell', batting_order: 4, batting_role: 'ALL_ROUNDER' },
  { full_name: 'Marcus Stoinis', batting_order: 5, batting_role: 'ALL_ROUNDER' },
  { full_name: 'Josh Inglis', batting_order: 6, batting_role: 'WK_BATTER' },
  { full_name: 'Tim David', batting_order: 7, batting_role: 'BATTER' },
  { full_name: 'Pat Cummins', batting_order: 8, batting_role: 'BOWLER' },
  { full_name: 'Mitchell Starc', batting_order: 9, batting_role: 'BOWLER' },
  { full_name: 'Adam Zampa', batting_order: 10, batting_role: 'BOWLER' },
  { full_name: 'Josh Hazlewood', batting_order: 11, batting_role: 'BOWLER' },
];

async function upsertTeam(
  client: pg.PoolClient,
  name: string,
  shortCode: string,
  colorHex: string
): Promise<string> {
  const res = await client.query<{ id: string }>(
    `INSERT INTO teams (name, short_code, color_hex)
     VALUES ($1, $2, $3)
     ON CONFLICT (short_code) DO UPDATE SET name = EXCLUDED.name, color_hex = EXCLUDED.color_hex
     RETURNING id`,
    [name, shortCode, colorHex]
  );
  return res.rows[0].id;
}

async function upsertPlayers(
  client: pg.PoolClient,
  teamId: string,
  players: SeedPlayer[]
): Promise<{ id: string; batting_order: number; batting_role: string; full_name: string }[]> {
  const out = [];
  for (const p of players) {
    const res = await client.query<{
      id: string;
      batting_order: number;
      batting_role: string;
      full_name: string;
    }>(
      `INSERT INTO players (team_id, full_name, batting_order, batting_role)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (team_id, full_name)
       DO UPDATE SET batting_order = EXCLUDED.batting_order, batting_role = EXCLUDED.batting_role
       RETURNING id, batting_order, batting_role, full_name`,
      [teamId, p.full_name, p.batting_order, p.batting_role]
    );
    out.push(res.rows[0]);
  }
  return out;
}

export async function initializeMatchState(
  client: pg.PoolClient,
  matchId: string,
  teamAId: string,
  teamBId: string,
  teamAPlayers: { id: string; batting_order: number; batting_role: string }[],
  teamBPlayers: { id: string; batting_order: number; batting_role: string }[],
  isReset = false
): Promise<void> {
  const opener1 = teamAPlayers.find((p) => p.batting_order === 1)!;
  const opener2 = teamAPlayers.find((p) => p.batting_order === 2)!;
  const openingBowler = teamBPlayers.find((p) => p.batting_order === 9)!; // Starc

  // Clear dependent match state if resetting
  await client.query(`UPDATE matches SET current_innings_id = NULL WHERE id = $1`, [matchId]);
  await client.query(`DELETE FROM deliveries WHERE match_id = $1`, [matchId]);
  await client.query(`DELETE FROM predictions WHERE match_id = $1`, [matchId]);
  await client.query(`DELETE FROM leaderboard_entries WHERE match_id = $1`, [matchId]);
  await client.query(`DELETE FROM match_events WHERE match_id = $1`, [matchId]);
  await client.query(`DELETE FROM innings WHERE match_id = $1`, [matchId]);

  const inn1Res = await client.query<{ id: string }>(
    `INSERT INTO innings (
       match_id, innings_number, batting_team_id, bowling_team_id,
       striker_id, non_striker_id, current_bowler_id, next_batter_pos, status
     ) VALUES ($1, 1, $2, $3, $4, $5, $6, 3, 'IN_PROGRESS')
     RETURNING id`,
    [matchId, teamAId, teamBId, opener1.id, opener2.id, openingBowler.id]
  );
  const inn1Id = inn1Res.rows[0].id;

  // Create initial scorecard entries for openers and opening bowler
  await client.query(
    `INSERT INTO batting_scorecard (innings_id, player_id, batting_position)
     VALUES ($1, $2, 1), ($1, $3, 2)`,
    [inn1Id, opener1.id, opener2.id]
  );
  await client.query(
    `INSERT INTO bowling_scorecard (innings_id, player_id) VALUES ($1, $2)`,
    [inn1Id, openingBowler.id]
  );

  // Create event #1
  await client.query(
    `UPDATE matches
     SET current_innings_id = $2,
         status = 'LIVE',
         winner_team_id = NULL,
         result_text = NULL,
         last_match_seq = 1,
         updated_at = now()
     WHERE id = $1`,
    [matchId, inn1Id]
  );

  await client.query(
    `INSERT INTO match_events (match_id, match_seq, event_type, payload)
     VALUES ($1, 1, $2, $3::jsonb)`,
    [
      matchId,
      isReset ? 'MATCH_RESET' : 'MATCH_STARTED',
      JSON.stringify({
        inningsId: inn1Id,
        inningsNumber: 1,
        note: isReset
          ? 'Demo match reset. India ready to bat first in a 5-over thriller.'
          : 'India won the toss and elected to bat first.',
      }),
    ]
  );
}

export async function runSeed(): Promise<void> {
  await withTransaction(async (client) => {
    const indId = await upsertTeam(client, 'India', 'IND', '#1D4ED8');
    const ausId = await upsertTeam(client, 'Australia', 'AUS', '#CA8A04');

    const indPlayers = await upsertPlayers(client, indId, INDIA_PLAYERS);
    const ausPlayers = await upsertPlayers(client, ausId, AUSTRALIA_PLAYERS);

    // Seed demo accounts (password: krikbuzz123)
    const demoPassHash = await bcrypt.hash('krikbuzz123', 10);
    const demoUsers = [
      { username: 'admin', email: 'admin@krikbuzz.live', role: 'ADMIN' },
      { username: 'virat_fan', email: 'fan1@krikbuzz.live', role: 'USER' },
      { username: 'bumrah_yorker', email: 'fan2@krikbuzz.live', role: 'USER' },
      { username: 'cricket_wizard', email: 'fan3@krikbuzz.live', role: 'USER' },
    ];

    for (const u of demoUsers) {
      await client.query(
        `INSERT INTO users (username, email, password_hash, role)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (email) DO NOTHING`,
        [u.username, u.email, demoPassHash, u.role]
      );
    }

    // Create demo match only if missing (preserves in-progress match on restart)
    const existing = await client.query<{ id: string }>(
      `SELECT id FROM matches WHERE id = $1`,
      [DEMO_MATCH_ID]
    );

    if (existing.rowCount === 0) {
      await client.query(
        `INSERT INTO matches (
           id, title, venue, format, overs_per_innings,
           team_a_id, team_b_id, toss_winner_id, toss_decision, status
         ) VALUES ($1, $2, $3, 'MINI_5', 5, $4, $5, $4, 'BAT', 'LIVE')`,
        [
          DEMO_MATCH_ID,
          'India vs Australia — 5-Over Super Clash',
          'Wankhede Stadium, Mumbai',
          indId,
          ausId,
        ]
      );

      await initializeMatchState(client, DEMO_MATCH_ID, indId, ausId, indPlayers, ausPlayers, false);

      // Seed welcoming chat messages
      const fanRes = await client.query<{ id: string; username: string }>(
        `SELECT id, username FROM users WHERE email IN ('fan1@krikbuzz.live', 'fan2@krikbuzz.live') ORDER BY email`
      );
      if (fanRes.rows.length >= 2) {
        await client.query(
          `INSERT INTO chat_messages (match_id, chat_seq, user_id, client_msg_id, body, moderation_status)
           VALUES
             ($1, 1, $2, 'seed-msg-1', 'Starc with the new ball against Rohit — this 5-over shootout is going to be electric!', 'APPROVED'),
             ($1, 2, $3, 'seed-msg-2', 'Just locked my Over 1 prediction. Backing 11-15 runs!', 'APPROVED')
           ON CONFLICT DO NOTHING`,
          [DEMO_MATCH_ID, fanRes.rows[0].id, fanRes.rows[1].id]
        );
        await client.query(`UPDATE matches SET last_chat_seq = 2 WHERE id = $1`, [DEMO_MATCH_ID]);
      }

      console.log(`[seed] Created demo match ${DEMO_MATCH_ID} (IND vs AUS, 5 overs).`);
    } else {
      console.log(`[seed] Demo match ${DEMO_MATCH_ID} already exists; skipping reset.`);
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runSeed()
    .catch((err) => {
      console.error('[seed] Failed:', err);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
