import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { loginUser, registerUser } from '../services/authService.js';
import { requireAuth } from '../middleware/auth.js';

export const authRouter = Router();

const signupSchema = z
  .object({
    name: z.string().trim().min(2).max(32).optional(),
    username: z.string().trim().min(2).max(32).optional(),
    email: z.string().email(),
    password: z.string().min(6).max(100),
  })
  .refine((d) => Boolean(d.name || d.username), {
    message: 'name is required',
    path: ['name'],
  });

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

async function handleSignup(req: Request, res: Response) {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.issues[0].message });
    return;
  }
  const displayName = (parsed.data.name ?? parsed.data.username)!;
  try {
    const out = await registerUser(displayName, parsed.data.email, parsed.data.password);
    res.status(201).json(out);
  } catch (err: unknown) {
    const pgErr = err as { code?: string };
    if (pgErr.code === '23505') {
      res.status(409).json({ error: 'DUPLICATE_ACCOUNT', message: 'Email or name already exists.' });
      return;
    }
    console.error('[auth/signup]', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Registration failed.' });
  }
}

authRouter.post('/signup', handleSignup);
authRouter.post('/register', handleSignup);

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
      name: req.user!.name,
      username: req.user!.username,
      role: req.user!.role,
    },
  });
});
