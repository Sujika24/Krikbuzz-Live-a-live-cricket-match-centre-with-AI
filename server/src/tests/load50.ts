import WebSocket from 'ws';

const BASE = process.env.API_BASE_URL ?? 'http://localhost:4000';
const WS_BASE = BASE.replace(/^http/, 'ws');
const CLIENT_COUNT = 50;

async function main() {
  console.log(`[load50] Getting current demo seq from ${BASE}...`);
  const snapRes = await fetch(`${BASE}/api/matches/demo/snapshot`);
  const snap = (await snapRes.json()) as { lastMatchSeq: number };
  const startSeq = snap.lastMatchSeq;

  // Login as admin to trigger a controlled delivery once all 50 sockets are connected
  const loginRes = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@krikbuzz.live', password: 'krikbuzz123' }),
  });
  const { token: adminToken } = (await loginRes.json()) as { token: string };

  console.log(`[load50] Opening ${CLIENT_COUNT} WebSocket clients at since=${startSeq}...`);
  const clients: WebSocket[] = [];
  const receivedAt = new Map<number, number>();
  let targetSeq = 0;

  await Promise.all(
    Array.from({ length: CLIENT_COUNT }, (_, idx) => {
      return new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo&since=${startSeq}`);
        clients.push(ws);
        ws.on('open', () => resolve());
        ws.on('error', reject);
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString()) as { type: string; seq: number };
          if (msg.type === 'ball' && msg.seq > startSeq) {
            if (targetSeq === 0 || msg.seq === targetSeq) {
              targetSeq = msg.seq;
              if (!receivedAt.has(idx)) {
                receivedAt.set(idx, performance.now());
              }
            }
          }
        });
      });
    })
  );

  console.log(`[load50] All ${CLIENT_COUNT} clients connected. Triggering delivery...`);
  const t0 = performance.now();
  await fetch(`${BASE}/api/matches/demo/simulate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ action: 'step' }),
  });

  // Wait up to 2s for all 50 clients to receive the ball
  const deadline = performance.now() + 2000;
  while (receivedAt.size < CLIENT_COUNT && performance.now() < deadline) {
    await new Promise((r) => setTimeout(r, 15));
  }

  for (const ws of clients) ws.close();

  const latencies = [...receivedAt.values()].map((t) => Math.max(0, t - t0));
  const maxMs = latencies.length > 0 ? Math.max(...latencies) : -1;
  const avgMs =
    latencies.length > 0
      ? latencies.reduce((a, b) => a + b, 0) / latencies.length
      : -1;

  console.log(
    `[load50] Received ball seq #${targetSeq}: ${receivedAt.size}/${CLIENT_COUNT} clients`
  );
  console.log(
    `[load50] Latency avg=${avgMs.toFixed(1)}ms max=${maxMs.toFixed(1)}ms (SLA: < 1000ms)`
  );

  if (receivedAt.size !== CLIENT_COUNT || maxMs >= 1000) {
    console.error('[load50] FAILED SLA!');
    process.exit(1);
  }
  console.log('[load50] PASSED!');
}

main().catch((err) => {
  console.error('[load50] Error:', err);
  process.exit(1);
});
