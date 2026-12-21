import { Router } from 'express';
import { z } from 'zod';
import { loginUser, registerUser } from '../services/authService.js';
import { requireAuth } from '../middleware/auth.js';

export const authRouter = Router();

const registerSchema = z.object({
  username: z.string().trim().min(2).max(32),
  email: z.string().email(),
  password: z.string().min(6).max(100),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

authRouter.post('/register', async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0].message });
    return;
  }
  try {
    const out = await registerUser(parsed.data.username, parsed.data.email, parsed.data.password);
    res.status(201).json(out);
  } catch (err: unknown) {
    const pgErr = err as { code?: string };
    if (pgErr.code === '23505') {
      res.status(409).json({ error: 'DUPLICATE_ACCOUNT', message: 'Username or email already exists.' });
      return;
    }
    console.error('[auth/register]', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Registration failed.' });
  }
});

authRouter.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0].message });
    return;
  }
  try {
    const out = await loginUser(parsed.data.email, parsed.data.password);
    if (!out) {
      res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' });
      return;
    }
    res.json(out);
  } catch (err) {
    console.error('[auth/login]', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Sign-in failed.' });
  }
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({
    user: {
      id: req.user!.sub,
      username: req.user!.username,
      role: req.user!.role,
    },
  });
});
