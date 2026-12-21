# Krikbuzz Live — Real-Time Cricket Match Centre

A full-stack real-time cricket match centre featuring sequence-numbered WebSocket streaming with gap recovery, a deterministic ACID cricket scoring engine, an automated delivery simulator, over-based fan predictions with a live leaderboard, moderated fan chat, and a grounded AI match assistant.

## Stack

- **Frontend:** React 18, TypeScript, Vite, Lucide Icons, custom broadcast-dark CSS
- **Backend:** Node.js (v22+), Express.js, TypeScript, native `ws` WebSockets
- **Database:** PostgreSQL (source of truth, monotonic `match_seq` & `chat_seq`, transactional scoring)
- **AI:** Pluggable LLM adapter — runs out of the box in `mock` mode (no API key needed) or live with Google Gemini (`AI_PROVIDER=gemini`)

## Quickstart

### 1. Create PostgreSQL Database

Using your local PostgreSQL installation (`psql`):

```sql
CREATE DATABASE krikbuzz_live;
```

Or with Docker Compose:

```bash
docker compose up -d
```

### 2. Configure Environment

Copy `server/.env.example` to `server/.env` and update `DATABASE_URL` to match your local PostgreSQL credentials.

To enable live Gemini LLM commentary, chat moderation, and match Q&A, set:

```env
AI_PROVIDER=gemini
GEMINI_API_KEY=your_key_here
```

### 3. Install Dependencies

```bash
npm run install:all
```

### 4. Start Backend & Frontend

In terminal 1 (migrations & demo seed run automatically on startup):

```bash
npm run dev:server
```

In terminal 2:

```bash
npm run dev:client
```

Open **http://localhost:5173** in your browser.

### Demo Fan Account

- **Email:** `fan1@krikbuzz.live`
- **Password:** `krikbuzz123`
- (Also seeded: `fan2@krikbuzz.live`, `fan3@krikbuzz.live`, `admin@krikbuzz.live` with password `krikbuzz123`)

## Scripts

| Command | Description |
| :--- | :--- |
| `npm run test:server` | Run unit tests for the pure cricket scoring state machine (`node:test`) |
| `npm run build` | Type-check and compile both `server/` and `client/` |
| `npm run db:migrate` | Run idempotent SQL schema migration |
| `npm run db:seed` | Seed teams, players, demo users, and the 5-over demo match |

## Key Engineering Highlights

1. **Sequence-Numbered WebSocket Catch-Up:** Every state-mutating match event increments `matches.last_match_seq` atomically and appends to `match_events`. Use the **Simulate Disconnect** button in the UI while the simulator runs, then click **Reconnect & Replay Missed** to watch missed deliveries replay in order with zero data loss.
2. **Deterministic Scoring Engine:** Pure state machine in `server/src/engine/scoringEngine.ts` handles legal vs. illegal balls, wides, no-balls, free-hit dismissal rules, byes/leg-byes, end-of-over double-swap cancellation, maidens, run-outs, `ALL_OUT`, and mid-over `TARGET_CHASED`.
3. **Concurrency Safety:** Deliveries serialize per match via `SELECT ... FOR UPDATE` and deduplicate via `idempotency_key`. Predictions check the over-lock window transactionally with `FOR SHARE`. WebSocket events broadcast strictly **after `COMMIT`**.
4. **Hallucination-Resistant AI:**
   - Instant deterministic commentary broadcasts immediately; async AI commentary runs through a factual contradiction verifier before patching via `COMMENTARY_UPDATED`.
   - Two-tier chat moderation blocks obvious spam/profanity synchronously and runs an async Tier-2 classifier that can emit `chat.moderated` retractions.
   - AI Match Assistant queries allowlisted parameterized SQL tools against PostgreSQL, verifies numbers in the response, refuses out-of-scope questions, and cites its exact `asOfMatchSeq` watermark.
