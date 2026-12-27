import { useState } from 'react';
import { Radio, X } from 'lucide-react';
import { api, saveAuth } from '../api/client';
import type { AuthUser } from '../types';

export function AuthModal({
  onClose,
  onSuccess,
}: {
  onClose: () => void;
  onSuccess: (user: AuthUser) => void;
}) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('fan1@krikbuzz.live');
  const [password, setPassword] = useState('krikbuzz123');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const res =
        mode === 'login'
          ? await api.login(email, password)
          : await api.register(username, email, password);
      saveAuth(res.token, res.user);
      onSuccess(res.user);
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 10,
                background: 'var(--brand)',
                color: '#fff',
                display: 'grid',
                placeItems: 'center',
              }}
            >
              <Radio size={17} />
            </div>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.12rem', fontWeight: 800 }}>
              {mode === 'login' ? 'Sign In' : 'Create Fan Account'}
            </h2>
          </div>
          <button className="btn btn-sm" onClick={onClose} aria-label="Close">
            <X size={14} />
          </button>
        </div>

        <form className="form-col" onSubmit={(e) => void submit(e)}>
          {mode === 'register' && (
            <input
              className="input input-rect"
              placeholder="Username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
          )}
          <input
            className="input input-rect"
            type="email"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <input
            className="input input-rect"
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />

          {err && <div className="msg-err">{err}</div>}

          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? 'Please wait…' : mode === 'login' ? 'Sign In to Match Centre' : 'Register'}
          </button>
        </form>

        <div
          style={{
            fontSize: '0.74rem',
            color: 'var(--text-secondary)',
            textAlign: 'center',
            padding: '8px 10px',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--surface-subtle)',
            border: '1px solid var(--border)',
          }}
        >
          Demo fan: <code>fan1@krikbuzz.live</code> · Admin: <code>admin@krikbuzz.live</code>{' '}
          (pw: <code>krikbuzz123</code>)
        </div>

        <button
          className="btn btn-sm"
          onClick={() => {
            setMode(mode === 'login' ? 'register' : 'login');
            setErr(null);
          }}
        >
          {mode === 'login' ? 'Need an account? Register' : 'Already have an account? Sign In'}
        </button>
      </div>
    </div>
  );
}
