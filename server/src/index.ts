import http from 'node:http';
import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { runMigrations } from './db/migrate.js';
import { DEMO_MATCH_ID, runSeed } from './db/seed.js';
import { commentaryWorker } from './ai/commentaryWorker.js';
import { llmAdapter } from './ai/llmAdapter.js';
import { BallSimulator } from './simulator/ballSimulator.js';
import { attachWebSocketServer } from './realtime/wsServer.js';
import { createApp } from './app.js';

async function main() {
  console.log('[server] Starting Krikbuzz Live backend...');
  await runMigrations();
  await runSeed();

  const simulator = new BallSimulator((job) => commentaryWorker.enqueue(job));
  const app = createApp(simulator);
  const server = http.createServer(app);
  attachWebSocketServer(server);

  server.listen(env.PORT, () => {
    console.log(`[server] HTTP API ready on http://localhost:${env.PORT}`);
    console.log(`[server] WebSocket endpoint ready on ws://localhost:${env.PORT}/ws`);
    console.log(`[server] AI provider: ${llmAdapter.providerName}`);
    if (env.SIMULATOR_AUTO_START) {
      console.log(`[server] Auto-starting ball simulator for demo match ${DEMO_MATCH_ID}`);
      simulator.start(DEMO_MATCH_ID, env.SIMULATOR_INTERVAL_MS);
    }
  });

  const shutdown = async () => {
    console.log('[server] Shutting down gracefully...');
    simulator.stopAll();
    server.close();
    await pool.end();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('[server] Fatal startup error:', err);
  process.exit(1);
});
