import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  CLIENT_ORIGIN: z.string().default('http://localhost:5173'),
  DATABASE_URL: z
    .string()
    .default('postgresql://postgres:postgres@localhost:5432/krikbuzz_live'),
  JWT_SECRET: z.string().min(12).default('dev-krikbuzz-live-jwt-secret-change-me'),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(300).default(2800),
  SIMULATOR_AUTO_START: z
    .string()
    .transform((v) => v === 'true')
    .default('false'),
  AI_PROVIDER: z.enum(['mock', 'gemini']).default('mock'),
  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_MODEL: z.string().default('gemini-2.0-flash'),
  AI_TIMEOUT_MS: z.coerce.number().int().min(500).default(4500),
  MAX_REPLAY_EVENTS: z.coerce.number().int().min(10).default(200),
  WS_HEARTBEAT_INTERVAL_MS: z.coerce.number().int().min(5000).default(25000),
  WS_HEARTBEAT_TIMEOUT_MS: z.coerce.number().int().min(5000).default(35000),
});

export const env = envSchema.parse(process.env);
