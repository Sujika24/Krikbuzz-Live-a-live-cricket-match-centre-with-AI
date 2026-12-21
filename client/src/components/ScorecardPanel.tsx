import type { BattingRow, BowlingRow } from '../types';

export function ScorecardPanel({
  batting,
  bowling,
  strikerId,
  nonStrikerId,
}: {
  batting: BattingRow[];
  bowling: BowlingRow[];
  strikerId: string | null;
  nonStrikerId: string | null;
}) {
  return (
    <div>
      <div className="section-label">Batting</div>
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
            return (
              <tr key={b.playerId}>
                <td>
                  <div style={{ fontWeight: onCrease ? 700 : 500 }}>
                    {b.fullName}
                    {b.playerId === strikerId ? ' *' : ''}
                  </div>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                    {b.status === 'OUT' ? b.dismissalText : onCrease ? 'batting' : 'not out'}
                  </div>
                </td>
                <td className="num" style={{ fontWeight: 700 }}>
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

      <div className="section-label" style={{ marginTop: 20 }}>
        Bowling
      </div>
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
            <tr key={bw.playerId}>
              <td style={{ fontWeight: 600 }}>{bw.fullName}</td>
              <td className="num">{bw.overs}</td>
              <td className="num">{bw.maidens}</td>
              <td className="num">{bw.runsConceded}</td>
              <td className="num" style={{ fontWeight: 700, color: '#34d399' }}>
                {bw.wickets}
              </td>
              <td className="num">{bw.economy.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
