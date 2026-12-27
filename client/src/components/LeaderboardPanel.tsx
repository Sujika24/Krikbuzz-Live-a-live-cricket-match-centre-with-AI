import { Flame, Trophy } from 'lucide-react';
import type { LeaderboardEntry } from '../types';

export function LeaderboardPanel({
  entries,
  currentUserId,
}: {
  entries: LeaderboardEntry[];
  currentUserId?: string;
}) {
  if (entries.length === 0) {
    return (
      <div className="empty-state">
        <Trophy size={18} style={{ verticalAlign: 'middle', marginRight: 6, color: '#d97706' }} />
        No scores yet — predictions resolve automatically at the end of each over!
      </div>
    );
  }

  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th>Rank</th>
            <th>Fan</th>
            <th className="num">Acc</th>
            <th className="num">Streak</th>
            <th className="num">Pts</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => {
            const isMe = entry.userId === currentUserId;
            const rankCls =
              entry.rank <= 3 ? `rank-badge rank-${entry.rank}` : 'rank-badge';
            return (
              <tr key={entry.userId} className={isMe ? 'active-row' : undefined}>
                <td>
                  <span className={rankCls}>{entry.rank}</span>
                </td>
                <td>
                  <div style={{ fontWeight: isMe ? 800 : 600 }}>
                    {entry.username}
                    {isMe && (
                      <span style={{ color: 'var(--brand)', fontSize: '0.7rem', marginLeft: 5 }}>
                        (you)
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                    {entry.correctCount}/{entry.totalPredictions} correct
                  </div>
                </td>
                <td className="num">{entry.accuracyPct}%</td>
                <td className="num">
                  {entry.currentStreak > 0 ? (
                    <span style={{ color: '#d97706', fontWeight: 700 }}>
                      <Flame size={11} style={{ verticalAlign: 'middle' }} /> {entry.currentStreak}
                    </span>
                  ) : (
                    '—'
                  )}
                </td>
                <td className="num" style={{ fontWeight: 800, color: 'var(--brand)', fontSize: '0.92rem' }}>
                  {entry.totalPoints}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
