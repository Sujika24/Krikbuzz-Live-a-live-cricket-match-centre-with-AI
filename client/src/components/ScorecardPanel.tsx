import type { BattingRow, BowlingRow, InningsSummary } from '../types';

export function ScorecardPanel({
  batting,
  bowling,
  currentInnings,
}: {
  batting: BattingRow[];
  bowling: BowlingRow[];
  currentInnings: InningsSummary | null;
}) {
  const maxRuns = Math.max(10, ...batting.map((b) => b.runs));
  const strikerId = currentInnings?.strikerId ?? null;
  const nonStrikerId = currentInnings?.nonStrikerId ?? null;

  return (
    <div>
      <div className="section-heading">
        <span>Batting · {currentInnings?.battingTeamName ?? 'Innings'}</span>
        <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--text)' }}>
          {currentInnings
            ? `${currentInnings.totalRuns}/${currentInnings.wickets} (${currentInnings.overDisplay})`
            : ''}
        </span>
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Batter</th>
              <th className="num">R</th>
              <th className="num">B</th>
              <th className="num">4s</th>
              <th className="num">6s</th>
              <th className="num">SR</th>
            </tr>
          </thead>
          <tbody>
            {batting.map((b) => {
              const onCrease = b.playerId === strikerId || b.playerId === nonStrikerId;
              const pct = Math.round((b.runs / maxRuns) * 100);
              return (
                <tr key={b.playerId} className={onCrease ? 'active-row' : undefined}>
                  <td>
                    <div style={{ fontWeight: onCrease ? 700 : 600 }}>
                      {b.fullName}
                      {b.playerId === strikerId ? ' *' : ''}
                    </div>
                    <div style={{ fontSize: '0.71rem', color: 'var(--text-muted)' }}>
                      {b.status === 'OUT' ? b.dismissalText : onCrease ? 'at crease' : 'not out'}
                    </div>
                    {b.runs > 0 && (
                      <div className="run-bar-bg">
                        <div className="run-bar-fill" style={{ width: `${pct}%` }} />
                      </div>
                    )}
                  </td>
                  <td className="num" style={{ fontWeight: 700, fontSize: '0.9rem' }}>
                    {b.runs}
                  </td>
                  <td className="num">{b.ballsFaced}</td>
                  <td className="num">{b.fours}</td>
                  <td className="num">{b.sixes}</td>
                  <td className="num">{b.strikeRate.toFixed(1)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {currentInnings && (
        <div
          style={{
            marginTop: 10,
            padding: '9px 12px',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--surface-subtle)',
            border: '1px solid var(--border)',
            fontSize: '0.78rem',
            display: 'flex',
            justifyContent: 'space-between',
            color: 'var(--text-secondary)',
          }}
        >
          <span>
            Extras: <strong style={{ color: 'var(--text)' }}>{currentInnings.extras.total}</strong>
          </span>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.73rem' }}>
            wd {currentInnings.extras.wide} · nb {currentInnings.extras.noBall} · b{' '}
            {currentInnings.extras.bye} · lb {currentInnings.extras.legBye}
          </span>
        </div>
      )}

      <div className="section-heading" style={{ marginTop: 22 }}>
        <span>Bowling · {currentInnings?.bowlingTeamName ?? 'Attack'}</span>
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Bowler</th>
              <th className="num">O</th>
              <th className="num">M</th>
              <th className="num">R</th>
              <th className="num">W</th>
              <th className="num">ECON</th>
            </tr>
          </thead>
          <tbody>
            {bowling.map((bw) => (
              <tr
                key={bw.playerId}
                className={bw.playerId === currentInnings?.currentBowlerId ? 'active-row' : undefined}
              >
                <td style={{ fontWeight: 600 }}>
                  {bw.fullName}
                  {bw.playerId === currentInnings?.currentBowlerId ? ' *' : ''}
                </td>
                <td className="num">{bw.overs}</td>
                <td className="num">{bw.maidens}</td>
                <td className="num">{bw.runsConceded}</td>
                <td
                  className="num"
                  style={{ fontWeight: 800, color: bw.wickets > 0 ? 'var(--brand)' : undefined }}
                >
                  {bw.wickets}
                </td>
                <td className="num">{bw.economy.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
