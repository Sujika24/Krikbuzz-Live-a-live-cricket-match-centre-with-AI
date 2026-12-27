import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { llmAdapter } from './ai/llmAdapter.js';
import { authRouter } from './routes/authRoutes.js';
import { createMatchRouter } from './routes/matchRoutes.js';
import { createAdminRouter } from './routes/adminRoutes.js';
import type { BallSimulator } from './simulator/ballSimulator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp(simulator: BallSimulator) {
  const app = express();

  const allowedOrigins = env.CLIENT_ORIGIN.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  app.use(
    cors({
      origin: allowedOrigins.includes('*') ? true : allowedOrigins,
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

  // In production (e.g., single Render Web Service), serve built React frontend
  const clientDist = path.resolve(__dirname, '../../client/dist');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get(/^(?!\/api\/|\/ws).*/, (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  return app;
}
