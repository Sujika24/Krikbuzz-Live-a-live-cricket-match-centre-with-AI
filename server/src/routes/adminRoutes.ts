import { Router } from 'express';
import type { BallSimulator } from '../simulator/ballSimulator.js';

export function createAdminRouter(simulator: BallSimulator) {
  const router = Router();

  router.get('/matches/:id/simulator', (req, res) => {
    res.json(simulator.getStatus(req.params.id));
  });

  router.post('/matches/:id/simulator/:action', async (req, res) => {
    const { id, action } = req.params;
    const intervalMs =
      typeof req.body?.intervalMs === 'number' ? req.body.intervalMs : undefined;

    try {
      switch (action) {
        case 'start':
          res.json(simulator.start(id, intervalMs));
          return;
        case 'pause':
          res.json(simulator.pause(id));
          return;
        case 'step': {
          const stepRes = await simulator.step(id);
          res.json({ ...simulator.getStatus(id), ...stepRes });
          return;
        }
        case 'reset':
          res.json(await simulator.reset(id));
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
