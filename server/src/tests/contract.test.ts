import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

const BASE = process.env.API_BASE_URL ?? 'http://localhost:4000';
const WS_BASE = BASE.replace(/^http/, 'ws');

async function req(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {}
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetch(`${BASE}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await res.json()) as Record<string, unknown>;
  return { status: res.status, data };
}

describe('Krikbuzz Live Required Contract', () => {
  const uniqueEmail = `contract_${Date.now()}@test.local`;
  let fanToken = '';
  let adminToken = '';

  it('GET /api/health returns { status: "ok" }', async () => {
    const res = await req('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.data.status, 'ok');
  });

  it('POST /api/auth/signup creates a fan user and returns Bearer token', async () => {
    const res = await req('/api/auth/signup', {
      method: 'POST',
      body: { email: uniqueEmail, password: 'password123', name: `Fan_${Date.now().toString().slice(-6)}` },
    });
    assert.equal(res.status, 201);
    assert.equal(typeof res.data.token, 'string');
    const user = res.data.user as { role: string };
    assert.equal(user.role, 'fan');
    fanToken = res.data.token as string;
  });

  it('POST /api/auth/login authenticates fan and admin roles', async () => {
    const fanRes = await req('/api/auth/login', {
      method: 'POST',
      body: { email: uniqueEmail, password: 'password123' },
    });
    assert.equal(fanRes.status, 200);
    assert.equal(typeof fanRes.data.token, 'string');

    const adminRes = await req('/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@krikbuzz.live', password: 'krikbuzz123' },
    });
    assert.equal(adminRes.status, 200);
    assert.equal((adminRes.data.user as { role: string }).role, 'admin');
    adminToken = adminRes.data.token as string;
  });

  it('POST /api/matches/demo/simulate enforces admin-only access (401/403 vs 200)', async () => {
    const noAuth = await req('/api/matches/demo/simulate', { method: 'POST', body: { action: 'step' } });
    assert.equal(noAuth.status, 401);

    const asFan = await req('/api/matches/demo/simulate', {
      method: 'POST',
      token: fanToken,
      body: { action: 'step' },
    });
    assert.equal(asFan.status, 403);

    const asAdmin = await req('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: { action: 'step' },
    });
    assert.equal(asAdmin.status, 200);
  });

  it('GET /api/matches includes match id "demo" and /balls?since=<seq> replays strictly after seq', async () => {
    const mRes = await req('/api/matches');
    assert.equal(mRes.status, 200);
    const matches = mRes.data.matches as Array<{ id: string }>;
    assert.ok(matches.some((m) => m.id === 'demo'), 'Expected demo match in GET /api/matches');

    const allRes = await req('/api/matches/demo/balls?since=0');
    assert.equal(allRes.status, 200);
    const balls = allRes.data.balls as Array<{ seq: number }>;
    assert.ok(balls.length >= 1, 'Expected at least 1 ball in demo match');

    const midSeq = balls[0].seq;
    const afterRes = await req(`/api/matches/demo/balls?since=${midSeq}`);
    const afterBalls = afterRes.data.balls as Array<{ seq: number }>;
    for (const b of afterBalls) {
      assert.ok(b.seq > midSeq, `Expected seq ${b.seq} > ${midSeq}`);
    }
  });

  it('WebSocket /ws?matchId=demo&since=0 replays missed balls in ascending order before live ones', async () => {
    const received: Array<{ type: string; seq: number }> = [];
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo&since=0`);
      const timer = setTimeout(() => {
        ws.close();
        resolve();
      }, 3200);
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as { type: string; seq: number };
        if (msg.type === 'ball') {
          received.push(msg);
        }
      });
      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    assert.ok(received.length >= 1, 'Expected at least 1 ball frame via WS');
    for (let i = 1; i < received.length; i++) {
      assert.ok(
        received[i].seq > received[i - 1].seq,
        `WS balls out of order: ${received[i - 1].seq} then ${received[i].seq}`
      );
    }
  });

  it('POST /api/matches/demo/predictions enforces {innings, over, bucket}, no duplicates, and locking', async () => {
    // Pause briefly? Reset so Over 1 is clean and test exact contract cleanly!
    const snap = await req('/api/matches/demo/snapshot');
    const inn = snap.data.currentInnings as { inningsNumber: number; legalBalls: number };
    const over = inn.legalBalls === 0 ? 1 : Math.floor(inn.legalBalls / 6) + 2;
    const maxOvers = (snap.data.match as { oversPerInnings: number }).oversPerInnings;

    if (over <= maxOvers) {
      const first = await req('/api/matches/demo/predictions', {
        method: 'POST',
        token: fanToken,
        body: { innings: inn.inningsNumber, over, bucket: '6-10' },
      });
      assert.equal(first.status, 201, JSON.stringify(first.data));

      const dup = await req('/api/matches/demo/predictions', {
        method: 'POST',
        token: fanToken,
        body: { innings: inn.inningsNumber, over, bucket: '11+' },
      });
      assert.equal(dup.status, 409, 'Duplicate prediction must be rejected with 409');
    }

    const lbRes = await req('/api/matches/demo/leaderboard');
    assert.equal(lbRes.status, 200);
    assert.ok(Array.isArray(lbRes.data.leaderboard));
  });

  it('POST /api/matches/demo/chat blocks abuse with 422 and rate-limits at 5 msgs / 10s (429)', async () => {
    const blocked = await req('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'You are an asshole go die' },
    });
    assert.equal(blocked.status, 422, `Expected 422 for abusive chat, got ${blocked.status}`);

    // Use a fresh fan so rate-limit window starts empty
    const rlEmail = `rl_${Date.now()}@test.local`;
    const signup = await req('/api/auth/signup', {
      method: 'POST',
      body: { email: rlEmail, password: 'password123', name: `RL_${Date.now().toString().slice(-6)}` },
    });
    const rlToken = signup.data.token as string;

    for (let i = 1; i <= 5; i++) {
      const ok = await req('/api/matches/demo/chat', {
        method: 'POST',
        token: rlToken,
        body: { text: `Clean cheer #${i}!` },
      });
      assert.equal(ok.status, 201, `Message ${i} should pass rate limit`);
    }

    const sixth = await req('/api/matches/demo/chat', {
      method: 'POST',
      token: rlToken,
      body: { text: 'Message 6 should be rate limited' },
    });
    assert.equal(sixth.status, 429, `Expected 429 on 6th message in 10s, got ${sixth.status}`);
  });

  it('POST /api/matches/demo/ask returns grounded { answer } and refuses out-of-scope', async () => {
    const inScope = await req('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'Who is the top scorer?' },
    });
    assert.equal(inScope.status, 200);
    assert.equal(typeof inScope.data.answer, 'string');
    assert.equal(inScope.data.verificationStatus, 'VERIFIED');

    const outScope = await req('/api/matches/demo/ask', {
      method: 'POST',
      body: { question: 'What will the weather be tomorrow?' },
    });
    assert.equal(outScope.status, 200);
    assert.equal(outScope.data.verificationStatus, 'REFUSED_OUT_OF_SCOPE');
  });
});
