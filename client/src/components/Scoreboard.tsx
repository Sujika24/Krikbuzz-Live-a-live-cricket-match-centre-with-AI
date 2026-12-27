import { Flame, MapPin, Trophy, Zap } from 'lucide-react';
import type { MatchSnapshot } from '../types';

function chipClass(tag: string, isWicket: boolean, extraType: string): string {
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
  const otherInn = innings.find((i) => i.id !== inn?.id);
  const maxBalls = match.oversPerInnings * 6;
  const ballsBowled = inn?.legalBalls ?? 0;
  const progressPct = Math.min(100, Math.round((ballsBowled / maxBalls) * 100));

  const crr =
    inn && inn.legalBalls > 0 ? ((inn.totalRuns / inn.legalBalls) * 6).toFixed(2) : '0.00';
  const ballsLeft = inn ? Math.max(0, maxBalls - inn.legalBalls) : maxBalls;
  const runsNeeded =
    inn && inn.targetRuns !== null ? Math.max(0, inn.targetRuns - inn.totalRuns) : null;
  const rrr =
    runsNeeded !== null && ballsLeft > 0 ? ((runsNeeded / ballsLeft) * 6).toFixed(2) : null;

  const striker = battingScorecard.find((b) => b.playerId === inn?.strikerId);
  const nonStriker = battingScorecard.find((b) => b.playerId === inn?.nonStrikerId);
  const bowler = bowlingScorecard.find((bw) => bw.playerId === inn?.currentBowlerId);

  const latestBall = recentDeliveries[0];
  const flash =
    latestBall && latestBall.isWicket
      ? { label: 'WICKET!', cls: 'event-flash flash-wkt' }
      : latestBall && latestBall.shortTag === '6'
        ? { label: 'SIX!', cls: 'event-flash flash-six' }
        : latestBall && latestBall.shortTag === '4'
          ? { label: 'FOUR!', cls: 'event-flash flash-four' }
          : null;

  const recentStrip = inn
    ? recentDeliveries
        .filter((d) => d.inningsId === inn.id)
        .slice(0, 12)
        .reverse()
    : [];

  return (
    <section className="hero-card">
      <div className="hero-top-strip">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className="hero-title">{match.title}</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <MapPin size={12} /> {match.venue}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {flash && match.status === 'LIVE' && (
            <span key={latestBall?.id} className={flash.cls}>
              <Zap size={12} /> {flash.label}
            </span>
          )}
          {inn?.isFreeHit && (
            <span className="status-pill status-freehit">
              <Flame size={12} /> Free Hit
            </span>
          )}
          <span
            className={`status-pill ${match.status === 'LIVE' ? 'status-live' : 'status-neutral'}`}
          >
            {match.status === 'LIVE' && <span className="pulse-dot" />}
            {match.status}
          </span>
        </div>
      </div>

      <div className="hero-body">
        <div className="teams-scoreboard">
          {/* Active Batting Team */}
          {inn && (
            <div className="team-score-line">
              <div className="team-identity">
                <div className="team-crest" style={{ background: inn.battingTeamColor }}>
                  {inn.battingTeamCode}
                </div>
                <div>
                  <div className="team-name-big">{inn.battingTeamName}</div>
                  <div className="team-name-sub">
                    Innings {inn.inningsNumber} · Batting
                  </div>
                </div>
              </div>
              <div className="score-figure">
                <span className="score-main">
                  {inn.totalRuns}/{inn.wickets}
                </span>
                <span className="score-overs">({inn.overDisplay})</span>
              </div>
            </div>
          )}

          {/* Opponent / Completed First Innings */}
          {inn && (
            <div className="team-score-line" style={{ opacity: otherInn ? 0.92 : 0.68 }}>
              <div className="team-identity">
                <div
                  className="team-crest inactive"
                  style={{
                    background: otherInn
                      ? otherInn.battingTeamColor
                      : inn.bowlingTeamId === match.teamA.id
                        ? match.teamA.color
                        : match.teamB.color,
                  }}
                >
                  {inn.bowlingTeamCode}
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.96rem' }}>{inn.bowlingTeamName}</div>
                  <div className="team-name-sub">
                    {otherInn ? `Innings ${otherInn.inningsNumber}` : 'Yet to bat'}
                  </div>
                </div>
              </div>
              <div className="score-inactive">
                {otherInn
                  ? `${otherInn.totalRuns}/${otherInn.wickets} (${otherInn.overDisplay})`
                  : '—'}
              </div>
            </div>
          )}
        </div>

        {/* Equation & Progress Box */}
        <div className="hero-stats-box">
          <div className="equation-line">
            {match.resultText ? (
              <span className="equation-accent">{match.resultText}</span>
            ) : inn?.targetRuns !== null && runsNeeded !== null ? (
              <>
                {inn?.battingTeamName} need{' '}
                <span className="equation-accent">{runsNeeded} runs</span> in{' '}
                <span className="equation-accent">{ballsLeft} balls</span>
              </>
            ) : (
              <>
                1st Innings · <span className="equation-accent">{ballsLeft} balls</span> remaining
              </>
            )}
          </div>

          <div className="progress-track" title={`Innings progress: ${progressPct}%`}>
            <div className="progress-fill" style={{ width: `${progressPct}%` }} />
          </div>

          <div className="stat-kpis">
            <div className="kpi-chip">
              <div className="kpi-label">CRR</div>
              <div className="kpi-value">{crr}</div>
            </div>
            <div className="kpi-chip">
              <div className="kpi-label">{rrr ? 'RRR' : 'Target'}</div>
              <div className="kpi-value">{rrr ?? inn?.targetRuns ?? '—'}</div>
            </div>
            <div className="kpi-chip">
              <div className="kpi-label">Extras</div>
              <div className="kpi-value">{inn?.extras.total ?? 0}</div>
            </div>
          </div>
        </div>
      </div>

      {match.resultText && (
        <div className="result-banner">
          <Trophy size={18} />
          {match.resultText}
        </div>
      )}

      <div className="crease-bar">
        <div className="crease-cell">
          <div>
            <div className="crease-role">Striker · On Strike</div>
            <div className="crease-player">{inn?.strikerName ?? '—'} *</div>
            <div className="crease-meta">
              {striker ? `${striker.fours}×4 · ${striker.sixes}×6 · SR ${striker.strikeRate.toFixed(1)}` : '—'}
            </div>
          </div>
          <div className="crease-score">
            {striker ? striker.runs : 0} <span>({striker ? striker.ballsFaced : 0})</span>
          </div>
        </div>

        <div className="crease-cell">
          <div>
            <div className="crease-role">Non-Striker</div>
            <div className="crease-player">{inn?.nonStrikerName ?? '—'}</div>
            <div className="crease-meta">
              {nonStriker
                ? `${nonStriker.fours}×4 · ${nonStriker.sixes}×6 · SR ${nonStriker.strikeRate.toFixed(1)}`
                : '—'}
            </div>
          </div>
          <div className="crease-score">
            {nonStriker ? nonStriker.runs : 0} <span>({nonStriker ? nonStriker.ballsFaced : 0})</span>
          </div>
        </div>

        <div className="crease-cell">
          <div>
            <div className="crease-role">Current Bowler</div>
            <div className="crease-player">{inn?.currentBowlerName ?? '—'}</div>
            <div className="crease-meta">
              {bowler ? `Econ ${bowler.economy.toFixed(2)} · ${bowler.overs} ov` : '—'}
            </div>
          </div>
          <div className="crease-score" style={{ color: 'var(--info-fg)' }}>
            {bowler ? `${bowler.wickets}/${bowler.runsConceded}` : '0/0'}
          </div>
        </div>
      </div>

      {recentStrip.length > 0 && (
        <div className="recent-strip">
          <span className="recent-label">This spell</span>
          {recentStrip.map((d) => (
            <span
              key={d.id}
              className={chipClass(d.shortTag, d.isWicket, d.extraType)}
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
