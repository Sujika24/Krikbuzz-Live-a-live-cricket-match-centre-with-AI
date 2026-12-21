import { useState } from 'react';
import { Bot, CheckCircle2, Send, ShieldAlert } from 'lucide-react';
import { api } from '../api/client';
import type { AssistantReply } from '../types';

interface Exchange {
  id: string;
  question: string;
  reply: AssistantReply;
}

const SUGGESTIONS = [
  'Who is the top scorer?',
  'Who is the best bowler so far?',
  'What happened in the last few balls?',
  'How many runs were scored in over 1?',
  'Who leads the fan leaderboard?',
];

export function AiAssistantPanel({ matchId }: { matchId: string }) {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState<Exchange[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function ask(q: string) {
    const clean = q.trim();
    if (!clean) return;
    setLoading(true);
    setErr(null);
    try {
      const reply = await api.askAssistant(matchId, clean);
      setHistory((prev) => [
        { id: `${Date.now()}`, question: clean, reply },
        ...prev,
      ]);
      setQuestion('');
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Assistant error.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="pred-group">
      <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
        <Bot size={14} style={{ verticalAlign: 'middle', marginRight: 5, color: '#7dd3fc' }} />
        Grounded strictly in PostgreSQL match stats via allowlisted query tools — every answer cites
        its exact sequence watermark.
      </div>

      <div className="ai-prompts">
        {SUGGESTIONS.map((s) => (
          <button key={s} className="btn btn-sm" onClick={() => void ask(s)} disabled={loading}>
            {s}
          </button>
        ))}
      </div>

      <form
        className="chat-input-row"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(question);
        }}
      >
        <input
          className="input"
          placeholder="Ask about scores, overs, players, or leaderboard..."
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          disabled={loading}
        />
        <button className="btn btn-primary" type="submit" disabled={loading}>
          <Send size={14} />
        </button>
      </form>

      {err && <div className="error-text">{err}</div>}
      {loading && <div className="hint-box">Querying committed match snapshot…</div>}

      {history.map((item) => (
        <div key={item.id} className="ai-reply">
          <div className="ai-q">Q: {item.question}</div>
          <div>{item.reply.answer}</div>
          <div className="ai-verify">
            {item.reply.verificationStatus === 'VERIFIED' ? (
              <span className="badge badge-ai">
                <CheckCircle2 size={10} /> Verified · seq #{item.reply.asOfMatchSeq} ({item.reply.overDisplay} ov)
              </span>
            ) : (
              <span className="badge badge-fallback">
                <ShieldAlert size={10} /> {item.reply.verificationStatus.replaceAll('_', ' ')}
              </span>
            )}
            {item.reply.toolsInvoked.map((t) => (
              <span key={t} className="badge-seq">
                {t}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
