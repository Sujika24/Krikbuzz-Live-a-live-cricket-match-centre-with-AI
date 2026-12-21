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
      <div className="hint-box">
        <Trophy size={18} style={{ verticalAlign: 'middle', marginRight: 6, color: 'var(--amber)' }} />
        No scores yet — predictions resolve automatically at the end of each over!
      </div>
    );
  }

  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>#</th>
          <th>Fan</th>
          <th className="num">Acc</th>
          <th className="num">Streak</th>
          <th className="num">Pts</th>
        </tr>
      </thead>
      <tbody>
        {entries.map((entry) => {
          const isMe = entry.userId === currentUserId;
          return (
            <tr
              key={entry.userId}
              style={isMe ? { background: 'rgba(16, 185, 129, 0.08)' } : undefined}
            >
              <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 700 }}>
                {entry.rank === 1 ? '🥇' : entry.rank === 2 ? '🥈' : entry.rank === 3 ? '🥉' : entry.rank}
              </td>
              <td style={{ fontWeight: isMe ? 800 : 600 }}>
                {entry.username} {isMe && <span style={{ color: 'var(--emerald)', fontSize: '0.7rem' }}>(you)</span>}
              </td>
              <td className="num">{entry.accuracyPct}%</td>
              <td className="num">
                {entry.currentStreak > 0 ? (
                  <span style={{ color: 'var(--amber)', fontWeight: 700 }}>
                    <Flame size={11} style={{ verticalAlign: 'middle' }} /> {entry.currentStreak}
                  </span>
                ) : (
                  '—'
                )}
              </td>
              <td className="num" style={{ fontWeight: 800, color: 'var(--emerald)' }}>
                {entry.totalPoints}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
