import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { pool } from '../db/pool.js';
import { env } from '../config/env.js';

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  role: 'USER' | 'ADMIN';
}

export interface JwtPayload {
  sub: string;
  username: string;
  role: 'USER' | 'ADMIN';
}

export function signToken(user: AuthUser): string {
  const payload: JwtPayload = {
    sub: user.id,
    username: user.username,
    role: user.role,
  };
  return jwt.sign(payload, env.JWT_SECRET, { expiresIn: '7d' });
}

export function verifyToken(token: string): JwtPayload | null {
  try {
    return jwt.verify(token, env.JWT_SECRET) as JwtPayload;
  } catch {
    return null;
  }
}

export async function registerUser(
  username: string,
  email: string,
  password: string
): Promise<{ user: AuthUser; token: string }> {
  const normalizedEmail = email.trim().toLowerCase();
  const cleanUsername = username.trim();

  const passwordHash = await bcrypt.hash(password, 10);
  const res = await pool.query<AuthUser>(
    `INSERT INTO users (username, email, password_hash, role)
     VALUES ($1, $2, $3, 'USER')
     RETURNING id, username, email, role`,
    [cleanUsername, normalizedEmail, passwordHash]
  );
  const user = res.rows[0];
  return { user, token: signToken(user) };
}

export async function loginUser(
  email: string,
  password: string
): Promise<{ user: AuthUser; token: string } | null> {
  const normalizedEmail = email.trim().toLowerCase();
  const res = await pool.query<AuthUser & { password_hash: string }>(
    `SELECT id, username, email, role, password_hash
     FROM users WHERE email = $1`,
    [normalizedEmail]
  );
  if (res.rowCount === 0) return null;
  const row = res.rows[0];
  const ok = await bcrypt.compare(password, row.password_hash);
  if (!ok) return null;

  const user: AuthUser = {
    id: row.id,
    username: row.username,
    email: row.email,
    role: row.role,
  };
  return { user, token: signToken(user) };
}
