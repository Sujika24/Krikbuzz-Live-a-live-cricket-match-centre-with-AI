import { Sparkles } from 'lucide-react';
import type { DeliveryItem } from '../types';

function chipClass(d: DeliveryItem): string {
  if (d.isWicket) return 'ball-chip ball-W';
  if (d.shortTag === '6') return 'ball-chip ball-6';
  if (d.shortTag === '4') return 'ball-chip ball-4';
  if (d.extraType !== 'NONE') return 'ball-chip ball-extra';
  if (d.shortTag === '0') return 'ball-chip ball-dot';
  return 'ball-chip';
}

function rowHighlight(d: DeliveryItem): string {
  if (d.isWicket) return 'comm-row highlight-W';
  if (d.shortTag === '6') return 'comm-row highlight-6';
  if (d.shortTag === '4') return 'comm-row highlight-4';
  return 'comm-row';
}

export function CommentaryFeed({ deliveries }: { deliveries: DeliveryItem[] }) {
  if (deliveries.length === 0) {
    return (
      <div className="empty-state">
        No deliveries bowled yet. Click <strong>Auto-Sim</strong> or <strong>+1 Ball</strong> above
        to start live ball-by-ball commentary!
      </div>
    );
  }

  // Group deliveries by (inningsNumber, overNumber) preserving newest-first order
  const groups: Array<{
    key: string;
    inningsNumber: number;
    overLabel: number;
    runs: number;
    wickets: number;
    scoreAfter: number;
    wicketsAfter: number;
    items: DeliveryItem[];
  }> = [];

  for (const d of deliveries) {
    const key = `${d.inningsNumber}-${d.overNumber}`;
    let grp = groups.find((g) => g.key === key);
    if (!grp) {
      grp = {
        key,
        inningsNumber: d.inningsNumber,
        overLabel: d.overNumber + 1,
        runs: 0,
        wickets: 0,
        scoreAfter: d.scoreAfter,
        wicketsAfter: d.wicketsAfter,
        items: [],
      };
      groups.push(grp);
    }
    grp.items.push(d);
    grp.runs += d.totalRuns;
    if (d.isWicket) grp.wickets += 1;
  }

  return (
    <div>
      {groups.map((g) => (
        <div className="over-group" key={g.key}>
          <div className="over-header">
            <span>
              <strong>Over {g.overLabel}</strong> · Innings {g.inningsNumber}
            </span>
            <span>
              {g.runs} runs · {g.wickets} wkt{g.wickets === 1 ? '' : 's'} ·{' '}
              <strong>
                {g.scoreAfter}/{g.wicketsAfter}
              </strong>
            </span>
          </div>

          {g.items.map((d) => (
            <article className={rowHighlight(d)} key={d.id}>
              <div className="comm-over">{d.overDisplay}</div>
              <div className={chipClass(d)}>{d.shortTag}</div>
              <div>
                <div className="comm-text">{d.commentary}</div>
                <div className="comm-footer">
                  <span
                    className={d.commentarySource === 'ai' ? 'badge badge-ai' : 'badge badge-tpl'}
                  >
                    {d.commentarySource === 'ai' ? (
                      <>
                        <Sparkles size={10} /> AI Verified
                      </>
                    ) : (
                      'Live Feed'
                    )}
                  </span>
                  <span className="seq-tag">seq #{d.matchSeq}</span>
                </div>
              </div>
            </article>
          ))}
        </div>
      ))}
    </div>
  );
}
