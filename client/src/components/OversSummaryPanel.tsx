import type { DeliveryItem } from '../types';

function chipClass(d: DeliveryItem): string {
  if (d.isWicket) return 'ball-chip ball-W';
  if (d.shortTag === '6') return 'ball-chip ball-6';
  if (d.shortTag === '4') return 'ball-chip ball-4';
  if (d.extraType !== 'NONE') return 'ball-chip ball-extra';
  if (d.shortTag === '0') return 'ball-chip ball-dot';
  return 'ball-chip';
}

export function OversSummaryPanel({ deliveries }: { deliveries: DeliveryItem[] }) {
  if (deliveries.length === 0) {
    return (
      <div className="empty-state">
        Over-by-over run-rate bars will appear here as soon as the first ball is bowled.
      </div>
    );
  }

  const ordered = [...deliveries].sort((a, b) => a.matchSeq - b.matchSeq);
  const byOver = new Map<
    string,
    {
      inningsNumber: number;
      overLabel: number;
      bowlerName: string;
      runs: number;
      wickets: number;
      balls: DeliveryItem[];
    }
  >();

  for (const d of ordered) {
    const key = `${d.inningsNumber}-${d.overNumber}`;
    let entry = byOver.get(key);
    if (!entry) {
      entry = {
        inningsNumber: d.inningsNumber,
        overLabel: d.overNumber + 1,
        bowlerName: d.bowlerName,
        runs: 0,
        wickets: 0,
        balls: [],
      };
      byOver.set(key, entry);
    }
    entry.runs += d.totalRuns;
    if (d.isWicket) entry.wickets += 1;
    entry.balls.push(d);
  }

  const rows = [...byOver.values()].reverse();
  const maxRuns = Math.max(12, ...rows.map((r) => r.runs));

  return (
    <div className="overs-chart">
      {rows.map((r) => {
        const widthPct = Math.max(4, Math.round((r.runs / maxRuns) * 100));
        return (
          <div className="over-bar-card" key={`${r.inningsNumber}-${r.overLabel}`}>
            <div className="over-bar-top">
              <div>
                <strong style={{ fontFamily: 'var(--font-display)' }}>
                  Over {r.overLabel}
                </strong>{' '}
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  · Inn {r.inningsNumber} · {r.bowlerName}
                </span>
              </div>
              <div style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: '0.82rem' }}>
                {r.runs} runs
                {r.wickets > 0 && (
                  <span style={{ color: 'var(--wkt-fg)', marginLeft: 8 }}>
                    {r.wickets} W
                  </span>
                )}
              </div>
            </div>

            <div className="over-bar-track">
              <div
                className={`over-bar-fill ${r.runs >= 14 ? 'high' : ''}`}
                style={{ width: `${widthPct}%` }}
              />
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {r.balls.map((d) => (
                <span key={d.id} className={chipClass(d)} style={{ minWidth: 28, height: 28, fontSize: '0.7rem' }}>
                  {d.shortTag}
                </span>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
