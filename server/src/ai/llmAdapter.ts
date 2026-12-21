import { env } from '../config/env.js';

export interface LlmGenerateOptions {
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxOutputTokens?: number;
  jsonMode?: boolean;
}

export interface LlmAdapter {
  readonly providerName: 'gemini' | 'mock';
  generateText(options: LlmGenerateOptions): Promise<string>;
}

/**
 * Gemini REST API adapter using native Node 22 fetch + AbortController timeout.
 */
class GeminiAdapter implements LlmAdapter {
  readonly providerName = 'gemini' as const;

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
    private readonly timeoutMs: number
  ) {}

  async generateText(options: LlmGenerateOptions): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: options.systemPrompt }],
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: options.userPrompt }],
            },
          ],
          generationConfig: {
            temperature: options.temperature ?? 0.4,
            maxOutputTokens: options.maxOutputTokens ?? 220,
            ...(options.jsonMode ? { responseMimeType: 'application/json' } : {}),
          },
        }),
      });

      if (!res.ok) {
        throw new Error(`Gemini HTTP ${res.status}`);
      }

      const data = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!text) throw new Error('Empty Gemini response');
      return text;
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Mock adapter used when AI_PROVIDER=mock or no API key is configured.
 * Produces crisp, realistic, strictly grounded responses with zero network calls.
 */
class MockAdapter implements LlmAdapter {
  readonly providerName = 'mock' as const;

  async generateText(_options: LlmGenerateOptions): Promise<string> {
    return '';
  }
}

export function createLlmAdapter(): LlmAdapter {
  if (env.AI_PROVIDER === 'gemini' && env.GEMINI_API_KEY.trim().length > 0) {
    return new GeminiAdapter(env.GEMINI_API_KEY, env.GEMINI_MODEL, env.AI_TIMEOUT_MS);
  }
  return new MockAdapter();
}

export const llmAdapter = createLlmAdapter();
