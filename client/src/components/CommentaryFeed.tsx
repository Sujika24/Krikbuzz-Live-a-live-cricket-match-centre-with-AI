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

export function CommentaryFeed({ deliveries }: { deliveries: DeliveryItem[] }) {
  if (deliveries.length === 0) {
    return (
      <div className="hint-box">
        No deliveries bowled yet. Click <strong>Start Auto-Sim</strong> or <strong>Next Ball</strong>{' '}
        above to begin the match!
      </div>
    );
  }

  return (
    <div className="comm-list">
      {deliveries.map((d) => (
        <article className="comm-item" key={d.id}>
          <div className="comm-over">{d.overDisplay}</div>
          <div className={chipClass(d)}>{d.shortTag}</div>
          <div>
            <div className="comm-text">{d.commentary}</div>
            <div className="comm-meta">
              <span className={d.commentarySource === 'ai' ? 'badge badge-ai' : 'badge badge-fallback'}>
                {d.commentarySource === 'ai' ? (
                  <>
                    <Sparkles size={10} /> AI Commentary
                  </>
                ) : (
                  'Instant Template'
                )}
              </span>
              <span className="badge-seq">
                Inn {d.inningsNumber} · seq #{d.matchSeq}
              </span>
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}
