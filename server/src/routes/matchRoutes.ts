import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { optionalAuth, requireAdmin, requireAuth } from '../middleware/auth.js';
import {
  getBallsSince,
  getDeltaEvents,
  getMatchSnapshot,
  listMatches,
  resolveMatchId,
} from '../services/matchService.js';
import {
  getLeaderboard,
  getUserPredictions,
  PredictionError,
  submitPrediction,
} from '../services/predictionService.js';
import {
  ChatError,
  getRecentChatMessages,
  postChatMessage,
} from '../services/chatService.js';
import { askMatchAssistant } from '../ai/matchAssistant.js';
import type { BallSimulator } from '../simulator/ballSimulator.js';

export function createMatchRouter(simulator: BallSimulator) {
  const router = Router();

  router.get('/', async (_req, res) => {
    try {
      const matches = await listMatches();
      res.json({ matches });
    } catch (err) {
      console.error('[matches/list]', err);
      res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to load matches.' });
    }
  });

  // Required contract: GET /api/matches/:id/balls?since=<seq>
  router.get('/:id/balls', async (req, res) => {
    const matchId = resolveMatchId(req.params.id);
    const since = Math.max(0, Number(req.query.since ?? 0) || 0);
    const limit = Math.min(1000, Math.max(1, Number(req.query.limit ?? 500) || 500));
    try {
      const balls = await getBallsSince(matchId, since, limit);
      res.json({ balls });
    } catch (err) {
      console.error('[matches/balls]', err);
      res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to load balls.' });
    }
  });

  router.get('/:id/snapshot', async (req, res) => {
    const matchId = resolveMatchId(req.params.id);
    try {
      const snap = await getMatchSnapshot(matchId);
      if (!snap) {
        res.status(404).json({ error: 'MATCH_NOT_FOUND', message: 'Match not found.' });
        return;
      }
      res.json({
        ...snap,
        match: {
          ...(snap as { match: Record<string, unknown> }).match,
          id: req.params.id === 'demo' ? 'demo' : (snap as { match: { id: string } }).match.id,
        },
        simulator: simulator.getStatus(matchId),
      });
    } catch (err) {
      console.error('[matches/snapshot]', err);
      res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to load snapshot.' });
    }
  });

  router.get('/:id/events', async (req, res) => {
    const matchId = resolveMatchId(req.params.id);
    const fromSeq = Math.max(1, Number(req.query.fromSeq ?? 1));
    const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 200)));
    try {
      const out = await getDeltaEvents(matchId, fromSeq, limit);
      res.json(out);
    } catch (err) {
      console.error('[matches/events]', err);
      res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to load events.' });
    }
  });

  router.get('/:id/leaderboard', async (req, res) => {
    const matchId = resolveMatchId(req.params.id);
    try {
      const leaderboard = await getLeaderboard(matchId, 20);
      res.json({ leaderboard });
    } catch (err) {
      console.error('[matches/leaderboard]', err);
      res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to load leaderboard.' });
    }
  });

  // Accepts contract { innings, over, bucket } AND legacy { targetOver, predictionType, predictedValue }
  const predictionSchema = z.union([
    z.object({
      innings: z.number().int().min(1).max(2).optional(),
      over: z.number().int().min(1).max(50),
      bucket: z.enum(['0-5', '6-10', '11+']),
    }),
    z.object({
      targetOver: z.number().int().min(1).max(50),
      predictionType: z.enum(['RUNS_BUCKET', 'WICKET_IN_OVER', 'BOUNDARY_IN_OVER']),
      predictedValue: z.string().min(1).max(24),
    }),
  ]);

  router.post('/:id/predictions', requireAuth, async (req, res) => {
    const parsed = predictionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0].message });
      return;
    }

    const matchId = resolveMatchId(req.params.id);
    const input =
      'bucket' in parsed.data
        ? {
            inningsNumber: parsed.data.innings,
            targetOver: parsed.data.over,
            predictionType: 'RUNS_BUCKET' as const,
            predictedValue: parsed.data.bucket,
          }
        : {
            inningsNumber: undefined,
            targetOver: parsed.data.targetOver,
            predictionType: parsed.data.predictionType,
            predictedValue: parsed.data.predictedValue,
          };

    try {
      const prediction = await submitPrediction({
        matchId,
        userId: req.user!.sub,
        ...input,
      });
      res.status(201).json({ prediction });
    } catch (err) {
      if (err instanceof PredictionError) {
        res.status(err.statusCode).json({ error: err.code, message: err.message });
        return;
      }
      console.error('[matches/predictions POST]', err);
      res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to submit prediction.' });
    }
  });

  router.get('/:id/predictions/me', requireAuth, async (req, res) => {
    const matchId = resolveMatchId(req.params.id);
    try {
      const predictions = await getUserPredictions(matchId, req.user!.sub);
      res.json({ predictions });
    } catch (err) {
      console.error('[matches/predictions/me]', err);
      res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to load predictions.' });
    }
  });

  router.get('/:id/chat', async (req, res) => {
    const matchId = resolveMatchId(req.params.id);
    const sinceSeq = req.query.sinceSeq ? Number(req.query.sinceSeq) : undefined;
    try {
      const messages = await getRecentChatMessages(matchId, sinceSeq, 60);
      res.json({ messages });
    } catch (err) {
      console.error('[matches/chat GET]', err);
      res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to load chat.' });
    }
  });

  // Accepts contract { text } AND legacy { body, clientMsgId }
  const chatSchema = z
    .object({
      text: z.string().trim().min(1).max(400).optional(),
      body: z.string().trim().min(1).max(400).optional(),
      clientMsgId: z.string().trim().min(4).max(64).optional(),
    })
    .refine((d) => Boolean(d.text || d.body), {
      message: 'text is required',
      path: ['text'],
    });

  router.post('/:id/chat', requireAuth, async (req, res) => {
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0].message });
      return;
    }

    const matchId = resolveMatchId(req.params.id);
    const messageText = (parsed.data.text ?? parsed.data.body)!;
    const clientMsgId = parsed.data.clientMsgId ?? `srv-${crypto.randomUUID().slice(0, 12)}`;

    try {
      const out = await postChatMessage({
        matchId,
        userId: req.user!.sub,
        username: req.user!.username,
        clientMsgId,
        body: messageText,
      });
      res.status(out.duplicate ? 200 : 201).json(out);
    } catch (err) {
      if (err instanceof ChatError) {
        res.status(err.statusCode).json({ error: err.code, message: err.message });
        return;
      }
      console.error('[matches/chat POST]', err);
      res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to send message.' });
    }
  });

  const assistantSchema = z.object({
    question: z.string().trim().min(2).max(300),
  });

  async function handleAsk(req: Request, res: Response) {
    const parsed = assistantSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0].message });
      return;
    }
    const matchId = resolveMatchId(req.params.id);
    try {
      const reply = await askMatchAssistant(matchId, req.user?.sub ?? null, parsed.data.question);
      res.json(reply);
    } catch (err) {
      console.error('[matches/ask]', err);
      res.status(500).json({ error: 'SERVER_ERROR', message: 'Match assistant unavailable.' });
    }
  }

  // Required contract: POST /api/matches/:id/ask (+ /assistant alias)
  router.post('/:id/ask', optionalAuth, handleAsk);
  router.post('/:id/assistant', optionalAuth, handleAsk);

  // Required contract: POST /api/matches/:id/simulate is ADMIN ONLY
  router.post('/:id/simulate', requireAdmin, async (req, res) => {
    const matchId = resolveMatchId(req.params.id);
    const action = typeof req.body?.action === 'string' ? req.body.action : 'step';
    const intervalMs =
      typeof req.body?.intervalMs === 'number' ? req.body.intervalMs : undefined;

    try {
      switch (action) {
        case 'start':
          res.json(simulator.start(matchId, intervalMs, true));
          return;
        case 'pause':
          res.json(simulator.pause(matchId));
          return;
        case 'reset':
          res.json(await simulator.reset(matchId));
          return;
        case 'step':
        default: {
          const stepRes = await simulator.step(matchId);
          res.json({ ...simulator.getStatus(matchId), ...stepRes });
          return;
        }
      }
    } catch (err) {
      console.error('[matches/simulate]', err);
      res.status(500).json({ error: 'SERVER_ERROR', message: 'Simulation failed.' });
    }
  });

  return router;
}
