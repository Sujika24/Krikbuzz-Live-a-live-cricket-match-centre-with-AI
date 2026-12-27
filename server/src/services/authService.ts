import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { pool } from '../db/pool.js';
import { env } from '../config/env.js';

export type UserRole = 'fan' | 'admin';

export interface AuthUser {
  id: string;
  name: string;
  username: string;
  email: string;
  role: UserRole;
}

export interface JwtPayload {
  sub: string;
  username: string;
  name: string;
  role: UserRole;
}

export function signToken(user: AuthUser): string {
  const payload: JwtPayload = {
    sub: user.id,
    username: user.username,
    name: user.name,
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
  name: string,
  email: string,
  password: string
): Promise<{ user: AuthUser; token: string }> {
  const normalizedEmail = email.trim().toLowerCase();
  // Generate unique safe handle from name while keeping display name clean
  const baseHandle = name
    .trim()
    .slice(0, 32)
    .replace(/\s+/g, '_');
  const passwordHash = await bcrypt.hash(password, 10);

  const res = await pool.query<{
    id: string;
    username: string;
    email: string;
    role: UserRole;
  }>(
    `INSERT INTO users (username, email, password_hash, role)
     VALUES ($1, $2, $3, 'fan')
     RETURNING id, username, email, role`,
    [baseHandle, normalizedEmail, passwordHash]
  );

  const row = res.rows[0];
  const user: AuthUser = {
    id: row.id,
    name: row.username,
    username: row.username,
    email: row.email,
    role: row.role,
  };
  return { user, token: signToken(user) };
}

export async function loginUser(
  email: string,
  password: string
): Promise<{ user: AuthUser; token: string } | null> {
  const normalizedEmail = email.trim().toLowerCase();
  const res = await pool.query<{
    id: string;
    username: string;
    email: string;
    role: UserRole;
    password_hash: string;
  }>(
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
    name: row.username,
    username: row.username,
    email: row.email,
    role: row.role,
  };
  return { user, token: signToken(user) };
}
