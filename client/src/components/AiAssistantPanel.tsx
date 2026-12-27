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
  'Top scorer?',
  'Best bowler?',
  'Last few balls?',
  'Over 1 summary',
  'Leaderboard?',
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
      setHistory((prev) => [{ id: `${Date.now()}`, question: clean, reply }, ...prev]);
      setQuestion('');
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Assistant error.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="pred-stack">
      <div className="chat-note">
        <Bot size={15} style={{ color: 'var(--info-fg)', flexShrink: 0 }} />
        <span>Grounded strictly in PostgreSQL stats — every reply cites its sequence watermark.</span>
      </div>

      <div className="ai-chips">
        {SUGGESTIONS.map((s) => (
          <button key={s} className="ai-chip" onClick={() => void ask(s)} disabled={loading}>
            {s}
          </button>
        ))}
      </div>

      <form
        className="composer-row"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(question);
        }}
      >
        <input
          className="input"
          placeholder="Ask about scores, overs, or players…"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          disabled={loading}
        />
        <button
          className="btn btn-primary"
          type="submit"
          disabled={loading}
          style={{ borderRadius: '999px', padding: '10px 15px' }}
          aria-label="Ask AI Assistant"
        >
          <Send size={14} />
        </button>
      </form>

      {err && <div className="msg-err">{err}</div>}
      {loading && <div className="empty-state">Checking committed match snapshot…</div>}

      {history.length === 0 && !loading && (
        <div className="empty-state">
          Ask a match question above — or try an off-topic question (like weather) to see grounding
          protection in action.
        </div>
      )}

      {history.map((item) => (
        <div key={item.id} className="ai-exchange">
          <div className="ai-q">Q: {item.question}</div>
          <div className="ai-a">{item.reply.answer}</div>
          <div className="ai-verify-row">
            {item.reply.verificationStatus === 'VERIFIED' ? (
              <span className="badge badge-ai">
                <CheckCircle2 size={10} /> Verified · seq #{item.reply.asOfMatchSeq} (
                {item.reply.overDisplay} ov)
              </span>
            ) : (
              <span className="badge badge-tpl">
                <ShieldAlert size={10} /> {item.reply.verificationStatus.replaceAll('_', ' ')}
              </span>
            )}
            {item.reply.toolsInvoked.map((t) => (
              <span key={t} className="seq-tag">
                {t}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
