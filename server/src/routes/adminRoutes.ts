import { Router } from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { resolveMatchId } from '../services/matchService.js';
import type { BallSimulator } from '../simulator/ballSimulator.js';

export function createAdminRouter(simulator: BallSimulator) {
  const router = Router();

  router.get('/matches/:id/simulator', (req, res) => {
    res.json(simulator.getStatus(resolveMatchId(req.params.id)));
  });

  router.post('/matches/:id/simulator/:action', requireAdmin, async (req, res) => {
    const matchId = resolveMatchId(req.params.id);
    const { action } = req.params;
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
        case 'step': {
          const stepRes = await simulator.step(matchId);
          res.json({ ...simulator.getStatus(matchId), ...stepRes });
          return;
        }
        case 'reset':
          res.json(await simulator.reset(matchId));
          return;
        default:
          res.status(400).json({ error: 'INVALID_ACTION', message: `Unknown action: ${action}` });
      }
    } catch (err) {
      console.error(`[admin/simulator/${action}]`, err);
      res.status(500).json({ error: 'SERVER_ERROR', message: 'Simulator action failed.' });
    }
  });

  return router;
}
