import { Router } from 'express';
import { z } from 'zod';
import { optionalAuth, requireAuth } from '../middleware/auth.js';
import {
  getDeltaEvents,
  getMatchSnapshot,
  listMatches,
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
import { moderationWorker } from '../ai/moderationWorker.js';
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

  router.get('/:id/snapshot', async (req, res) => {
    try {
      const snap = await getMatchSnapshot(req.params.id);
      if (!snap) {
        res.status(404).json({ error: 'MATCH_NOT_FOUND', message: 'Match not found.' });
        return;
      }
      res.json({
        ...snap,
        simulator: simulator.getStatus(req.params.id),
      });
    } catch (err) {
      console.error('[matches/snapshot]', err);
      res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to load snapshot.' });
    }
  });

  router.get('/:id/events', async (req, res) => {
    const fromSeq = Math.max(1, Number(req.query.fromSeq ?? 1));
    const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 200)));
    try {
      const out = await getDeltaEvents(req.params.id, fromSeq, limit);
      res.json(out);
    } catch (err) {
      console.error('[matches/events]', err);
      res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to load events.' });
    }
  });

  router.get('/:id/leaderboard', async (req, res) => {
    try {
      const leaderboard = await getLeaderboard(req.params.id, 20);
      res.json({ leaderboard });
    } catch (err) {
      console.error('[matches/leaderboard]', err);
      res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to load leaderboard.' });
    }
  });

  const predictionSchema = z.object({
    targetOver: z.number().int().min(1).max(50),
    predictionType: z.enum(['RUNS_BUCKET', 'WICKET_IN_OVER', 'BOUNDARY_IN_OVER']),
    predictedValue: z.string().min(1).max(24),
  });

  router.post('/:id/predictions', requireAuth, async (req, res) => {
    const parsed = predictionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0].message });
      return;
    }
    try {
      const prediction = await submitPrediction({
        matchId: req.params.id,
        userId: req.user!.sub,
        ...parsed.data,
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
    try {
      const predictions = await getUserPredictions(req.params.id, req.user!.sub);
      res.json({ predictions });
    } catch (err) {
      console.error('[matches/predictions/me]', err);
      res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to load predictions.' });
    }
  });

  router.get('/:id/chat', async (req, res) => {
    const sinceSeq = req.query.sinceSeq ? Number(req.query.sinceSeq) : undefined;
    try {
      const messages = await getRecentChatMessages(req.params.id, sinceSeq, 60);
      res.json({ messages });
    } catch (err) {
      console.error('[matches/chat GET]', err);
      res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to load chat.' });
    }
  });

  const chatSchema = z.object({
    body: z.string().trim().min(1).max(400),
    clientMsgId: z.string().trim().min(4).max(64),
  });

  router.post('/:id/chat', requireAuth, async (req, res) => {
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0].message });
      return;
    }
    try {
      const out = await postChatMessage({
        matchId: req.params.id,
        userId: req.user!.sub,
        username: req.user!.username,
        clientMsgId: parsed.data.clientMsgId,
        body: parsed.data.body,
      });
      if (!out.duplicate) {
        // Tier-2 async moderation runs off the request path
        moderationWorker.enqueue(req.params.id, out.message.id, out.message.body);
      }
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

  router.post('/:id/assistant', optionalAuth, async (req, res) => {
    const parsed = assistantSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0].message });
      return;
    }
    try {
      const reply = await askMatchAssistant(
        req.params.id,
        req.user?.sub ?? null,
        parsed.data.question
      );
      res.json(reply);
    } catch (err) {
      console.error('[matches/assistant]', err);
      res.status(500).json({ error: 'SERVER_ERROR', message: 'Match assistant unavailable.' });
    }
  });

  return router;
}
