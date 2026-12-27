import { LogOut, Moon, Radio, RefreshCw, Sun, User, Users, Wifi, WifiOff } from 'lucide-react';
import type { AuthUser, WsConnectionState } from '../types';

interface HeaderProps {
  wsState: WsConnectionState;
  lastSeq: number;
  viewers: number;
  user: AuthUser | null;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onOpenAuth: () => void;
  onLogout: () => void;
}

export function Header({
  wsState,
  lastSeq,
  viewers,
  user,
  theme,
  onToggleTheme,
  onOpenAuth,
  onLogout,
}: HeaderProps) {
  const connClass =
    wsState === 'connected'
      ? 'top-pill top-pill-live'
      : wsState === 'reconnecting'
        ? 'top-pill top-pill-warn'
        : 'top-pill top-pill-danger';

  return (
    <header className="topbar-wrap">
      <div className="topbar-inner">
        <div className="brand">
          <div className="brand-mark">
            <Radio size={19} strokeWidth={2.4} />
          </div>
          <div>
            <div className="brand-title">
              Krikbuzz
              <span className="brand-live-tag">LIVE</span>
            </div>
            <div className="brand-sub">Real-Time Cricket Match Centre</div>
          </div>
        </div>

        <div className="topbar-right">
          <span className={connClass} title="Sequence-numbered WebSocket stream">
            {wsState === 'connected' && <span className="pulse-dot" />}
            {wsState === 'reconnecting' && <RefreshCw size={12} />}
            {wsState === 'paused' && <WifiOff size={12} />}
            {wsState === 'connecting' && <Wifi size={12} />}
            {wsState.toUpperCase()}
            <span style={{ fontFamily: 'var(--font-mono)', opacity: 0.9 }}>#{lastSeq}</span>
          </span>

          <span className="top-pill">
            <Users size={13} />
            {viewers}
          </span>

          <button
            className="top-icon-btn"
            onClick={onToggleTheme}
            title={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
            aria-label="Toggle color theme"
          >
            {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
          </button>

          {user ? (
            <>
              <span className="top-pill">
                <User size={13} />
                {user.username}
              </span>
              <button className="top-icon-btn" onClick={onLogout} title="Sign out">
                <LogOut size={15} />
              </button>
            </>
          ) : (
            <button className="top-auth-btn" onClick={onOpenAuth}>
              Sign In
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
