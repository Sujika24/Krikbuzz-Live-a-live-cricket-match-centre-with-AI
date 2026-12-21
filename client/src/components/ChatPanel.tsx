import { useEffect, useRef, useState } from 'react';
import { Send, ShieldCheck } from 'lucide-react';
import type { AuthUser, ChatMessageItem } from '../types';
import { api } from '../api/client';

interface ChatPanelProps {
  matchId: string;
  messages: ChatMessageItem[];
  user: AuthUser | null;
  onRequireAuth: () => void;
}

export function ChatPanel({ matchId, messages, user, onRequireAuth }: ChatPanelProps) {
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    const clean = text.trim();
    if (!clean) return;
    setSending(true);
    setErr(null);
    try {
      const clientMsgId = `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      await api.sendChat(matchId, clean, clientMsgId);
      setText('');
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="chat-wrap">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          fontSize: '0.72rem',
          color: 'var(--text-muted)',
        }}
      >
        <ShieldCheck size={13} style={{ color: 'var(--emerald)' }} />
        Two-tier AI moderation active (instant spam filter + async toxicity retraction)
      </div>

      <div className="chat-messages">
        {messages.length === 0 ? (
          <div className="hint-box">Be the first fan to cheer in live chat!</div>
        ) : (
          messages.map((m) => {
            const retracted = m.moderationStatus === 'REJECTED' || m.moderationStatus === 'FLAGGED';
            return (
              <div key={m.id} className={`chat-bubble ${retracted ? 'retracted' : ''}`}>
                <div className="chat-head">
                  <span className="chat-user">{m.username}</span>
                  <span className="badge-seq">#{m.chatSeq}</span>
                </div>
                <div>
                  {retracted
                    ? `[Removed by AI moderation: ${m.moderationReason ?? 'policy violation'}]`
                    : m.body}
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {err && <div className="error-text">{err}</div>}

      <form className="chat-input-row" onSubmit={(e) => void handleSend(e)}>
        <input
          className="input"
          placeholder={user ? 'Say something to the stadium...' : 'Sign in to chat live...'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={400}
        />
        <button className="btn btn-primary" type="submit" disabled={sending}>
          <Send size={14} />
        </button>
      </form>
    </div>
  );
}
