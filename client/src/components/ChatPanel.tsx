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
      <div className="chat-note">
        <ShieldCheck size={14} style={{ color: 'var(--brand)', flexShrink: 0 }} />
        <span>Two-tier AI moderation active — spam filter + async toxicity retraction</span>
      </div>

      <div className="chat-messages">
        {messages.length === 0 ? (
          <div className="empty-state">Be the first fan to cheer in live chat!</div>
        ) : (
          messages.map((m) => {
            const isOwn = user?.id === m.userId;
            const retracted = m.moderationStatus === 'REJECTED' || m.moderationStatus === 'FLAGGED';
            const initials = m.username.slice(0, 2);
            return (
              <div key={m.id} className={`chat-row ${isOwn ? 'own' : ''}`}>
                <div className="avatar-circle">{initials}</div>
                <div className={`chat-bubble ${retracted ? 'retracted' : ''}`}>
                  <div className="chat-head">
                    <span className="chat-user">{isOwn ? 'You' : m.username}</span>
                    <span className="seq-tag">#{m.chatSeq}</span>
                  </div>
                  <div>
                    {retracted
                      ? `[Removed by AI moderation: ${m.moderationReason ?? 'policy violation'}]`
                      : m.body}
                  </div>
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {err && <div className="msg-err">{err}</div>}

      <form className="composer-row" onSubmit={(e) => void handleSend(e)}>
        <input
          className="input"
          placeholder={user ? 'Message the stadium…' : 'Sign in to chat live…'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={400}
        />
        <button
          className="btn btn-primary"
          type="submit"
          disabled={sending}
          style={{ borderRadius: '999px', padding: '10px 15px' }}
          aria-label="Send chat message"
        >
          <Send size={14} />
        </button>
      </form>
    </div>
  );
}
