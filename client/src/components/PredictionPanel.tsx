import { useState } from 'react';
import { Lock, Target } from 'lucide-react';
import type { AuthUser, InningsSummary, PredictionItem } from '../types';
import { api } from '../api/client';

interface PredictionPanelProps {
  matchId: string;
  oversPerInnings: number;
  currentInnings: InningsSummary | null;
  user: AuthUser | null;
  predictions: PredictionItem[];
  onRequireAuth: () => void;
  onSubmitted: () => void;
}

export function PredictionPanel({
  matchId,
  oversPerInnings,
  currentInnings,
  user,
  predictions,
  onRequireAuth,
  onSubmitted,
}: PredictionPanelProps) {
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const legalBalls = currentInnings?.legalBalls ?? 0;
  // Next open over: if 0 balls bowled, over 1 is open; otherwise over floor(legalBalls/6)+2
  const nextOpenOver = legalBalls === 0 ? 1 : Math.floor(legalBalls / 6) + 2;
  const windowOpen =
    currentInnings?.status === 'IN_PROGRESS' && nextOpenOver <= oversPerInnings;

  const existingForOver = (type: PredictionItem['predictionType']) =>
    predictions.find(
      (p) =>
        p.inningsId === currentInnings?.id &&
        p.targetOver === nextOpenOver &&
        p.predictionType === type
    )?.predictedValue;

  async function pick(
    type: PredictionItem['predictionType'],
    value: string
  ) {
    if (!user) {
      onRequireAuth();
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      await api.submitPrediction(matchId, {
        targetOver: nextOpenOver,
        predictionType: type,
        predictedValue: value,
      });
      setStatusMsg({ kind: 'ok', text: `Locked in ${value} for Over ${nextOpenOver}!` });
      onSubmitted();
    } catch (err) {
      setStatusMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Prediction failed.',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pred-group">
      {!windowOpen ? (
        <div className="hint-box">
          <Lock size={16} style={{ verticalAlign: 'middle', marginRight: 6 }} />
          No more upcoming overs left to predict in this innings.
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>
              <Target size={15} style={{ verticalAlign: 'middle', marginRight: 6, color: 'var(--emerald)' }} />
              Predict Over {nextOpenOver}
            </div>
            <span className="pill pill-live" style={{ padding: '3px 9px' }}>
              OPEN
            </span>
          </div>

          <div className="pred-card">
            <div className="crease-label">Runs in Over {nextOpenOver} (+25 pts)</div>
            <div className="pred-options">
              {['0-5', '6-10', '11-15', '16+'].map((opt) => (
                <button
                  key={opt}
                  className={`opt-btn ${existingForOver('RUNS_BUCKET') === opt ? 'selected' : ''}`}
                  disabled={busy}
                  onClick={() => void pick('RUNS_BUCKET', opt)}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>

          <div className="pred-card">
            <div className="crease-label">Wicket in Over {nextOpenOver}? (+20 pts)</div>
            <div className="pred-options">
              {['YES', 'NO'].map((opt) => (
                <button
                  key={opt}
                  className={`opt-btn ${existingForOver('WICKET_IN_OVER') === opt ? 'selected' : ''}`}
                  disabled={busy}
                  onClick={() => void pick('WICKET_IN_OVER', opt)}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>

          <div className="pred-card">
            <div className="crease-label">Boundary (4/6) in Over {nextOpenOver}? (+15 pts)</div>
            <div className="pred-options">
              {['YES', 'NO'].map((opt) => (
                <button
                  key={opt}
                  className={`opt-btn ${existingForOver('BOUNDARY_IN_OVER') === opt ? 'selected' : ''}`}
                  disabled={busy}
                  onClick={() => void pick('BOUNDARY_IN_OVER', opt)}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {statusMsg && (
        <div className={statusMsg.kind === 'ok' ? 'ok-text' : 'error-text'}>{statusMsg.text}</div>
      )}

      <div className="section-label">My Predictions</div>
      {!user ? (
        <div className="hint-box">Sign in to submit predictions and climb the fan leaderboard.</div>
      ) : predictions.length === 0 ? (
        <div className="hint-box">You haven&apos;t made any predictions yet.</div>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Over</th>
              <th>Type</th>
              <th>Pick</th>
              <th className="num">Status</th>
            </tr>
          </thead>
          <tbody>
            {predictions.slice(0, 12).map((p) => (
              <tr key={p.id}>
                <td style={{ fontFamily: 'var(--font-mono)' }}>Ov {p.targetOver}</td>
                <td style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                  {p.predictionType.replace('_IN_OVER', '').replace('_', ' ')}
                </td>
                <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 700 }}>{p.predictedValue}</td>
                <td className="num">
                  <span className={`status-${p.status.toLowerCase()}`}>
                    {p.status === 'WON' ? `+${p.pointsAwarded}` : p.status}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
