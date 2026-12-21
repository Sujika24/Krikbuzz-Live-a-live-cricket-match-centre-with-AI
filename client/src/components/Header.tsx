import { Radio, LogOut, User, Users, Wifi, WifiOff, RefreshCw } from 'lucide-react';
import type { AuthUser, WsConnectionState } from '../types';

interface HeaderProps {
  wsState: WsConnectionState;
  lastSeq: number;
  viewers: number;
  user: AuthUser | null;
  onOpenAuth: () => void;
  onLogout: () => void;
}

export function Header({ wsState, lastSeq, viewers, user, onOpenAuth, onLogout }: HeaderProps) {
  const pillClass =
    wsState === 'connected'
      ? 'pill pill-live'
      : wsState === 'reconnecting'
        ? 'pill pill-warn'
        : 'pill pill-danger';

  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-mark">
          <Radio size={20} strokeWidth={2.5} />
        </div>
        <div>
          <div className="brand-title">Krikbuzz Live</div>
          <div className="brand-sub">Real-Time Cricket Match Centre</div>
        </div>
      </div>

      <div className="topbar-right">
        <span className={pillClass} title="WebSocket sequence-numbered stream status">
          {wsState === 'connected' && <span className="pulse-dot" />}
          {wsState === 'reconnecting' && <RefreshCw size={12} />}
          {wsState === 'paused' && <WifiOff size={12} />}
          {wsState === 'connecting' && <Wifi size={12} />}
          {wsState.toUpperCase()}
          <span className="pill-mono">· seq #{lastSeq}</span>
        </span>

        <span className="pill">
          <Users size={13} />
          {viewers} watching
        </span>

        {user ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="pill" style={{ color: '#e2e8f0' }}>
              <User size={13} />
              {user.username}
            </span>
            <button className="btn btn-sm" onClick={onLogout} title="Sign out">
              <LogOut size={13} />
            </button>
          </div>
        ) : (
          <button className="btn btn-primary btn-sm" onClick={onOpenAuth}>
            Sign In
          </button>
        )}
      </div>
    </header>
  );
}
