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

const BUCKETS: Array<'0-5' | '6-10' | '11+'> = ['0-5', '6-10', '11+'];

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
  const nextOpenOver = legalBalls === 0 ? 1 : Math.floor(legalBalls / 6) + 2;
  const windowOpen = currentInnings?.status === 'IN_PROGRESS' && nextOpenOver <= oversPerInnings;

  const existingPick = predictions.find(
    (p) =>
      p.inningsId === currentInnings?.id &&
      p.targetOver === nextOpenOver &&
      p.predictionType === 'RUNS_BUCKET'
  )?.predictedValue;

  async function pick(bucket: '0-5' | '6-10' | '11+') {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!currentInnings) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      await api.submitPrediction(matchId, {
        innings: currentInnings.inningsNumber,
        over: nextOpenOver,
        bucket,
      });
      setStatusMsg({
        kind: 'ok',
        text: `Locked in ${bucket} runs for Innings ${currentInnings.inningsNumber}, Over ${nextOpenOver}!`,
      });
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
    <div className="pred-stack">
      {!windowOpen ? (
        <div className="empty-state">
          <Lock size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
          No upcoming overs left to predict in this innings.
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '0.96rem' }}>
              <Target
                size={15}
                style={{ verticalAlign: 'middle', marginRight: 6, color: 'var(--brand)' }}
              />
              Over {nextOpenOver} Prediction
            </div>
            <span className="status-pill status-live">Open</span>
          </div>

          <div className="pred-card">
            <div className="pred-card-head">
              <span>Runs in Over {nextOpenOver}</span>
              <span className="pred-pts">10 exact · 3 next</span>
            </div>
            <div className="pred-options" role="group" aria-label={`Predict runs in over ${nextOpenOver}`}>
              {BUCKETS.map((opt) => (
                <button
                  key={opt}
                  className={`opt-btn ${existingPick === opt ? 'selected' : ''}`}
                  disabled={busy || Boolean(existingPick)}
                  aria-pressed={existingPick === opt}
                  onClick={() => void pick(opt)}
                >
                  {opt}
                </button>
              ))}
            </div>
            <div style={{ marginTop: 8, fontSize: '0.71rem', color: 'var(--text-muted)' }}>
              {existingPick
                ? `Locked: ${existingPick} runs (one prediction per fan per over).`
                : 'Locks automatically when Over ' + nextOpenOver + ' begins.'}
            </div>
          </div>
        </>
      )}

      {statusMsg && (
        <div
          className={statusMsg.kind === 'ok' ? 'msg-ok' : 'msg-err'}
          role="status"
          aria-live="polite"
        >
          {statusMsg.text}
        </div>
      )}

      <div className="section-heading">My Predictions</div>
      {!user ? (
        <div className="empty-state">
          Sign in to predict over runs and compete on the live leaderboard.
        </div>
      ) : predictions.length === 0 ? (
        <div className="empty-state">No predictions submitted yet.</div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Over</th>
                <th>Bucket</th>
                <th className="num">Result</th>
              </tr>
            </thead>
            <tbody>
              {predictions.slice(0, 12).map((p) => (
                <tr key={p.id}>
                  <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>
                    Ov {p.targetOver}
                  </td>
                  <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 700 }}>
                    {p.predictedValue}
                  </td>
                  <td className="num">
                    <span className={`outcome-pill outcome-${p.status.toLowerCase()}`}>
                      {p.status === 'WON' ? `+${p.pointsAwarded}` : p.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
