import { Pause, Play, RotateCcw, SkipForward, Wifi, WifiOff } from 'lucide-react';
import type { WsConnectionState } from '../types';

interface SimulatorControlsProps {
  running: boolean;
  matchStatus: string;
  wsState: WsConnectionState;
  busy: boolean;
  isAdmin: boolean;
  simNotice?: string | null;
  onAction: (action: 'start' | 'pause' | 'step' | 'reset') => void;
  onToggleWs: () => void;
}

export function SimulatorControls({
  running,
  matchStatus,
  wsState,
  busy,
  isAdmin,
  simNotice,
  onAction,
  onToggleWs,
}: SimulatorControlsProps) {
  return (
    <div className="control-dock">
      <div className="dock-group">
        <span className="dock-label">Demo Simulator</span>
        {running ? (
          <button
            className="btn btn-warn btn-sm"
            onClick={() => onAction('pause')}
            disabled={busy || !isAdmin}
            title={isAdmin ? 'Pause always-live simulator' : 'Admin role required'}
          >
            <Pause size={13} /> Pause
          </button>
        ) : (
          <button
            className="btn btn-primary btn-sm"
            onClick={() => onAction('start')}
            disabled={busy || !isAdmin || matchStatus === 'COMPLETED'}
            title={isAdmin ? 'Start always-live simulator' : 'Admin role required'}
          >
            <Play size={13} /> Auto-Sim
          </button>
        )}
        <button
          className="btn btn-sm"
          onClick={() => onAction('step')}
          disabled={busy || !isAdmin || matchStatus === 'COMPLETED'}
          title={isAdmin ? 'Bowl next delivery' : 'Admin role required'}
        >
          <SkipForward size={13} /> +1 Ball
        </button>
        <button
          className="btn btn-danger btn-sm"
          onClick={() => onAction('reset')}
          disabled={busy || !isAdmin}
          title={isAdmin ? 'Reset demo match' : 'Admin role required'}
        >
          <RotateCcw size={13} /> Reset
        </button>
        {!isAdmin && (
          <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
            (Admin login required for controls; demo loops automatically)
          </span>
        )}
        {simNotice && <span className="msg-err">{simNotice}</span>}
      </div>

      <div className="dock-group">
        <span className="dock-label">Reconnect Demo</span>
        <button
          className={`btn btn-sm ${wsState === 'paused' ? 'btn-primary' : ''}`}
          onClick={onToggleWs}
          title="Drop WebSocket while deliveries continue, then reconnect to replay missed sequence numbers"
        >
          {wsState === 'paused' ? (
            <>
              <Wifi size={13} /> Reconnect &amp; Replay
            </>
          ) : (
            <>
              <WifiOff size={13} /> Simulate Drop
            </>
          )}
        </button>
      </div>
    </div>
  );
}
