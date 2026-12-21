import type { DeliveryItem, MatchSnapshot } from '../types';
import type { IncomingMatchEvent } from '../ws/matchSocket';

function formatOversLocal(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function applyMatchEventToSnapshot(
  prev: MatchSnapshot,
  ev: IncomingMatchEvent
): { next: MatchSnapshot; needsRefresh: boolean } {
  const updated: MatchSnapshot = {
    ...prev,
    lastMatchSeq: Math.max(prev.lastMatchSeq, ev.seq),
  };

  switch (ev.eventType) {
    case 'DELIVERY_RECORDED': {
      const data = ev.data as {
        delivery: DeliveryItem;
        inningsState: {
          inningsId: string;
          totalRuns: number;
          wickets: number;
          legalBalls: number;
          overDisplay: string;
          strikerId: string;
          nonStrikerId: string;
          currentBowlerId: string;
          isFreeHit: boolean;
          status: string;
        };
        battingDelta: {
          playerId: string;
          runs: number;
          ballsFaced: number;
          fours: number;
          sixes: number;
        };
        dismissalDelta: { playerId: string; dismissalText: string } | null;
        incomingBatter: { id: string; fullName: string; battingOrder: number } | null;
        bowlingDelta: {
          playerId: string;
          legalBalls: number;
          runsConceded: number;
          wickets: number;
          wides: number;
          noBalls: number;
          maidens: number;
        };
      };

      const exists = prev.recentDeliveries.some((d) => d.id === data.delivery.id);
      const recentDeliveries = exists
        ? prev.recentDeliveries
        : [data.delivery, ...prev.recentDeliveries].slice(0, 40);

      // Update batting scorecard
      let batting = [...prev.battingScorecard];
      const batIdx = batting.findIndex((b) => b.playerId === data.battingDelta.playerId);
      if (batIdx >= 0) {
        const b = batting[batIdx];
        const runs = b.runs + data.battingDelta.runs;
        const balls = b.ballsFaced + data.battingDelta.ballsFaced;
        batting[batIdx] = {
          ...b,
          runs,
          ballsFaced: balls,
          fours: b.fours + data.battingDelta.fours,
          sixes: b.sixes + data.battingDelta.sixes,
          strikeRate: balls > 0 ? Number(((runs / balls) * 100).toFixed(1)) : 0,
        };
      }
      if (data.dismissalDelta) {
        batting = batting.map((b) =>
          b.playerId === data.dismissalDelta!.playerId
            ? { ...b, status: 'OUT', dismissalText: data.dismissalDelta!.dismissalText }
            : b
        );
      }
      if (
        data.incomingBatter &&
        !batting.some((b) => b.playerId === data.incomingBatter!.id)
      ) {
        batting.push({
          playerId: data.incomingBatter.id,
          fullName: data.incomingBatter.fullName,
          battingPosition: data.incomingBatter.battingOrder,
          runs: 0,
          ballsFaced: 0,
          fours: 0,
          sixes: 0,
          strikeRate: 0,
          status: 'NOT_OUT',
          dismissalText: null,
        });
      }

      // Update bowling scorecard
      const bowling = [...prev.bowlingScorecard];
      const bwIdx = bowling.findIndex((bw) => bw.playerId === data.bowlingDelta.playerId);
      if (bwIdx >= 0) {
        const bw = bowling[bwIdx];
        const legalBalls = bw.legalBalls + data.bowlingDelta.legalBalls;
        const runsConceded = bw.runsConceded + data.bowlingDelta.runsConceded;
        bowling[bwIdx] = {
          ...bw,
          legalBalls,
          overs: formatOversLocal(legalBalls),
          runsConceded,
          wickets: bw.wickets + data.bowlingDelta.wickets,
          wides: bw.wides + data.bowlingDelta.wides,
          noBalls: bw.noBalls + data.bowlingDelta.noBalls,
          maidens: bw.maidens + data.bowlingDelta.maidens,
          economy:
            legalBalls > 0 ? Number(((runsConceded / legalBalls) * 6).toFixed(2)) : 0,
        };
      }

      const findName = (id: string | null) => {
        if (!id) return null;
        return (
          batting.find((b) => b.playerId === id)?.fullName ??
          bowling.find((bw) => bw.playerId === id)?.fullName ??
          prev.currentInnings?.strikerName ??
          null
        );
      };

      const currentInnings = prev.currentInnings
        ? {
            ...prev.currentInnings,
            totalRuns: data.inningsState.totalRuns,
            wickets: data.inningsState.wickets,
            legalBalls: data.inningsState.legalBalls,
            overDisplay: data.inningsState.overDisplay,
            strikerId: data.inningsState.strikerId,
            strikerName: findName(data.inningsState.strikerId),
            nonStrikerId: data.inningsState.nonStrikerId,
            nonStrikerName: findName(data.inningsState.nonStrikerId),
            currentBowlerId: data.inningsState.currentBowlerId,
            currentBowlerName:
              bowling.find((bw) => bw.playerId === data.inningsState.currentBowlerId)?.fullName ??
              prev.currentInnings.currentBowlerName,
            isFreeHit: data.inningsState.isFreeHit,
            status: data.inningsState.status,
          }
        : null;

      return {
        next: {
          ...updated,
          currentInnings,
          innings: prev.innings.map((i) =>
            currentInnings && i.id === currentInnings.id ? currentInnings : i
          ),
          battingScorecard: batting,
          bowlingScorecard: bowling,
          recentDeliveries,
        },
        needsRefresh: false,
      };
    }

    case 'COMMENTARY_UPDATED': {
      const data = ev.data as {
        deliveryId: string;
        commentary: string;
        commentarySource: 'ai' | 'fallback';
        commentaryVersion: number;
      };
      return {
        next: {
          ...updated,
          recentDeliveries: prev.recentDeliveries.map((d) =>
            d.id === data.deliveryId
              ? {
                  ...d,
                  commentary: data.commentary,
                  commentarySource: data.commentarySource,
                  commentaryVersion: data.commentaryVersion,
                }
              : d
          ),
        },
        needsRefresh: false,
      };
    }

    case 'OVER_COMPLETED':
    case 'PREDICTIONS_RESOLVED':
    case 'INNINGS_STARTED':
    case 'MATCH_COMPLETED':
      // Fetch fresh snapshot to pick up new bowlers, innings 2 scorecards, resolved predictions & leaderboard
      return { next: updated, needsRefresh: true };

    default:
      return { next: updated, needsRefresh: false };
  }
}
