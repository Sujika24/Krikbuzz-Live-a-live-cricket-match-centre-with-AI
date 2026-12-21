import { Flame, Trophy } from 'lucide-react';
import type { MatchSnapshot } from '../types';

function ballChipClass(tag: string, isWicket: boolean, extraType: string): string {
  if (isWicket) return 'ball-chip ball-W';
  if (tag === '6') return 'ball-chip ball-6';
  if (tag === '4') return 'ball-chip ball-4';
  if (extraType !== 'NONE') return 'ball-chip ball-extra';
  if (tag === '0') return 'ball-chip ball-dot';
  return 'ball-chip';
}

export function Scoreboard({ snapshot }: { snapshot: MatchSnapshot }) {
  const { match, currentInnings, innings, battingScorecard, bowlingScorecard, recentDeliveries } =
    snapshot;

  const inn = currentInnings;
  const inn1 = innings.find((i) => i.inningsNumber === 1);
  const crr =
    inn && inn.legalBalls > 0 ? ((inn.totalRuns / inn.legalBalls) * 6).toFixed(2) : '0.00';

  const ballsLeft = inn ? Math.max(0, match.oversPerInnings * 6 - inn.legalBalls) : 0;
  const runsNeeded =
    inn && inn.targetRuns !== null ? Math.max(0, inn.targetRuns - inn.totalRuns) : null;
  const rrr =
    runsNeeded !== null && ballsLeft > 0 ? ((runsNeeded / ballsLeft) * 6).toFixed(2) : null;

  const striker = battingScorecard.find((b) => b.playerId === inn?.strikerId);
  const nonStriker = battingScorecard.find((b) => b.playerId === inn?.nonStrikerId);
  const bowler = bowlingScorecard.find((bw) => bw.playerId === inn?.currentBowlerId);

  const currentOverBalls = inn
    ? recentDeliveries
        .filter((d) => d.inningsId === inn.id)
        .slice(0, 12)
        .reverse()
    : [];

  return (
    <section className="scoreboard">
      <div className="scoreboard-top">
        <div>
          <div className="match-title">{match.title}</div>
          <div className="match-meta">
            {match.venue} · {match.oversPerInnings} Overs · Innings {inn?.inningsNumber ?? 1}/2
            {inn1 && inn?.inningsNumber === 2 && (
              <>
                {' '}
                · {inn1.battingTeamCode}: {inn1.totalRuns}/{inn1.wickets} ({inn1.overDisplay})
              </>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {inn?.isFreeHit && (
            <span className="freehit-badge">
              <Flame size={13} /> FREE HIT
            </span>
          )}
          <span className={`pill ${match.status === 'LIVE' ? 'pill-live' : 'pill-warn'}`}>
            {match.status}
          </span>
        </div>
      </div>

      {inn && (
        <>
          <div className="score-row">
            <span className="team-chip">
              <span className="team-swatch" style={{ background: inn.battingTeamColor }} />
              {inn.battingTeamCode}
            </span>
            <span className="score-big">
              {inn.totalRuns}/{inn.wickets}
            </span>
            <span className="overs-big">({inn.overDisplay} ov)</span>
          </div>

          <div className="rates-strip">
            <span>
              CRR <strong>{crr}</strong>
            </span>
            {inn.targetRuns !== null && runsNeeded !== null && match.status === 'LIVE' && (
              <>
                <span>
                  Target <strong>{inn.targetRuns}</strong>
                </span>
                <span>
                  Need <strong>{runsNeeded}</strong> off <strong>{ballsLeft}</strong> balls
                </span>
                {rrr && (
                  <span>
                    RRR <strong>{rrr}</strong>
                  </span>
                )}
              </>
            )}
            <span>
              Extras <strong>{inn.extras.total}</strong>
            </span>
          </div>
        </>
      )}

      {match.resultText && (
        <div className="result-banner">
          <Trophy size={16} style={{ verticalAlign: 'middle', marginRight: 6 }} />
          {match.resultText}
        </div>
      )}

      <div className="crease-grid">
        <div className="crease-box">
          <div>
            <div className="crease-label">Striker *</div>
            <div className="crease-name">{inn?.strikerName ?? '—'}</div>
          </div>
          <div className="crease-stat">
            {striker ? `${striker.runs} (${striker.ballsFaced})` : '0 (0)'}
          </div>
        </div>
        <div className="crease-box">
          <div>
            <div className="crease-label">Non-Striker</div>
            <div className="crease-name">{inn?.nonStrikerName ?? '—'}</div>
          </div>
          <div className="crease-stat">
            {nonStriker ? `${nonStriker.runs} (${nonStriker.ballsFaced})` : '0 (0)'}
          </div>
        </div>
        <div className="crease-box">
          <div>
            <div className="crease-label">Bowler</div>
            <div className="crease-name">{inn?.currentBowlerName ?? '—'}</div>
          </div>
          <div className="crease-stat" style={{ color: '#93c5fd' }}>
            {bowler ? `${bowler.wickets}/${bowler.runsConceded} (${bowler.overs})` : '0/0 (0.0)'}
          </div>
        </div>
      </div>

      {currentOverBalls.length > 0 && (
        <div className="balls-strip">
          <span className="crease-label" style={{ marginRight: 4 }}>
            Recent
          </span>
          {currentOverBalls.map((d) => (
            <span
              key={d.id}
              className={ballChipClass(d.shortTag, d.isWicket, d.extraType)}
              title={`${d.overDisplay} — ${d.batterName} vs ${d.bowlerName}`}
            >
              {d.shortTag}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}
