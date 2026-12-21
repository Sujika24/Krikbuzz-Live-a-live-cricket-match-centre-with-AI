import express from 'express';
import cors from 'cors';
import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { llmAdapter } from './ai/llmAdapter.js';
import { authRouter } from './routes/authRoutes.js';
import { createMatchRouter } from './routes/matchRoutes.js';
import { createAdminRouter } from './routes/adminRoutes.js';
import type { BallSimulator } from './simulator/ballSimulator.js';

export function createApp(simulator: BallSimulator) {
  const app = express();

  app.use(
    cors({
      origin: env.CLIENT_ORIGIN.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({
        status: 'ok',
        db: 'connected',
        aiProvider: llmAdapter.providerName,
        ts: new Date().toISOString(),
      });
    } catch (err) {
      res.status(503).json({
        status: 'degraded',
        db: 'unreachable',
        error: err instanceof Error ? err.message : 'Unknown DB error',
      });
    }
  });

  app.use('/api/auth', authRouter);
  app.use('/api/matches', createMatchRouter(simulator));
  app.use('/api/admin', createAdminRouter(simulator));

  return app;
}
