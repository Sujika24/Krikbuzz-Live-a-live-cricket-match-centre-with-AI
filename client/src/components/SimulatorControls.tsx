import { Pause, Play, RotateCcw, SkipForward, Wifi, WifiOff } from 'lucide-react';
import type { WsConnectionState } from '../types';

interface SimulatorControlsProps {
  running: boolean;
  matchStatus: string;
  wsState: WsConnectionState;
  busy: boolean;
  onAction: (action: 'start' | 'pause' | 'step' | 'reset') => void;
  onToggleWs: () => void;
}

export function SimulatorControls({
  running,
  matchStatus,
  wsState,
  busy,
  onAction,
  onToggleWs,
}: SimulatorControlsProps) {
  return (
    <div className="sim-bar">
      <div className="sim-group">
        <span className="crease-label" style={{ marginRight: 4 }}>
          Ball Simulator
        </span>
        {running ? (
          <button className="btn btn-amber btn-sm" onClick={() => onAction('pause')} disabled={busy}>
            <Pause size={13} /> Pause
          </button>
        ) : (
          <button
            className="btn btn-primary btn-sm"
            onClick={() => onAction('start')}
            disabled={busy || matchStatus === 'COMPLETED'}
          >
            <Play size={13} /> Start Auto-Sim
          </button>
        )}
        <button
          className="btn btn-sm"
          onClick={() => onAction('step')}
          disabled={busy || matchStatus === 'COMPLETED'}
        >
          <SkipForward size={13} /> Next Ball
        </button>
        <button className="btn btn-danger btn-sm" onClick={() => onAction('reset')} disabled={busy}>
          <RotateCcw size={13} /> Reset Match
        </button>
      </div>

      <div className="sim-group">
        <button
          className={`btn btn-sm ${wsState === 'paused' ? 'btn-primary' : ''}`}
          onClick={onToggleWs}
          title="Temporarily drop WebSocket, let deliveries happen, then reconnect to watch sequence-numbered catch-up!"
        >
          {wsState === 'paused' ? (
            <>
              <Wifi size={13} /> Reconnect & Replay Missed
            </>
          ) : (
            <>
              <WifiOff size={13} /> Simulate Disconnect
            </>
          )}
        </button>
      </div>
    </div>
  );
}
