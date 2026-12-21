import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyDelivery } from './scoringEngine.js';
import type { InningsState, PlayerRef } from './types.js';
import { formatOvers } from './types.js';

const BATTING_SQUAD: PlayerRef[] = Array.from({ length: 11 }, (_, i) => ({
  id: `bat-${i + 1}`,
  fullName: `Batter ${i + 1}`,
  battingOrder: i + 1,
  battingRole: i < 6 ? 'BATTER' : 'BOWLER',
}));

const BOWLING_SQUAD: PlayerRef[] = [
  { id: 'bowl-1', fullName: 'Starc', battingOrder: 9, battingRole: 'BOWLER' },
  { id: 'bowl-2', fullName: 'Cummins', battingOrder: 8, battingRole: 'BOWLER' },
  { id: 'bowl-3', fullName: 'Zampa', battingOrder: 10, battingRole: 'BOWLER' },
];

function makeInitialState(overrides: Partial<InningsState> = {}): InningsState {
  return {
    inningsId: 'inn-1',
    inningsNumber: 1,
    oversPerInnings: 5,
    targetRuns: null,
    totalRuns: 0,
    wickets: 0,
    legalBalls: 0,
    extrasWide: 0,
    extrasNoBall: 0,
    extrasBye: 0,
    extrasLegBye: 0,
    extrasPenalty: 0,
    strikerId: 'bat-1',
    nonStrikerId: 'bat-2',
    currentBowlerId: 'bowl-1',
    previousBowlerId: null,
    nextBatterPos: 3,
    isFreeHit: false,
    status: 'IN_PROGRESS',
    ballsInCurrentOver: 0,
    runsInCurrentOverForBowler: 0,
    ...overrides,
  };
}

describe('Cricket Scoring Engine', () => {
  it('swaps strike on odd runs and preserves on even runs', () => {
    const s0 = makeInitialState();
    const o1 = applyDelivery(
      s0,
      { idempotencyKey: 'k1', runsBat: 1, extraType: 'NONE', runsExtra: 0, isWicket: false },
      BATTING_SQUAD,
      BOWLING_SQUAD,
      { bowlerName: 'Starc' }
    );
    assert.equal(o1.nextState.strikerId, 'bat-2');
    assert.equal(o1.nextState.nonStrikerId, 'bat-1');
    assert.equal(o1.nextState.legalBalls, 1);

    const o2 = applyDelivery(
      o1.nextState,
      { idempotencyKey: 'k2', runsBat: 4, extraType: 'NONE', runsExtra: 0, isWicket: false },
      BATTING_SQUAD,
      BOWLING_SQUAD,
      { bowlerName: 'Starc' }
    );
    assert.equal(o2.nextState.strikerId, 'bat-2');
    assert.equal(o2.nextState.totalRuns, 5);
    assert.equal(o2.battingDelta.fours, 1);
    assert.equal(formatOvers(o2.nextState.legalBalls), '0.2');
  });

  it('does not increment legal balls or balls faced on a WIDE', () => {
    const s0 = makeInitialState();
    const out = applyDelivery(
      s0,
      { idempotencyKey: 'w1', runsBat: 5, extraType: 'WIDE', runsExtra: 1, isWicket: false },
      BATTING_SQUAD,
      BOWLING_SQUAD,
      { bowlerName: 'Starc' }
    );
    assert.equal(out.delivery.isLegal, false);
    assert.equal(out.delivery.runsBat, 0);
    assert.equal(out.nextState.legalBalls, 0);
    assert.equal(out.nextState.totalRuns, 1);
    assert.equal(out.battingDelta.ballsFaced, 0);
    assert.equal(out.bowlingDelta.runsConceded, 1);
    assert.equal(out.bowlingDelta.wides, 1);
    assert.equal(out.nextState.strikerId, 'bat-1');
  });

  it('triggers free hit on NO_BALL, keeps it across a WIDE, and blocks BOWLED on free hit', () => {
    const s0 = makeInitialState();
    const nb = applyDelivery(
      s0,
      { idempotencyKey: 'nb1', runsBat: 4, extraType: 'NO_BALL', runsExtra: 1, isWicket: false },
      BATTING_SQUAD,
      BOWLING_SQUAD,
      { bowlerName: 'Starc' }
    );
    assert.equal(nb.nextState.isFreeHit, true);
    assert.equal(nb.nextState.legalBalls, 0);
    assert.equal(nb.nextState.totalRuns, 5);
    assert.equal(nb.bowlingDelta.runsConceded, 5);
    assert.equal(nb.battingDelta.ballsFaced, 1);

    const wide = applyDelivery(
      nb.nextState,
      { idempotencyKey: 'w-fh', runsBat: 0, extraType: 'WIDE', runsExtra: 1, isWicket: false },
      BATTING_SQUAD,
      BOWLING_SQUAD,
      { bowlerName: 'Starc' }
    );
    assert.equal(wide.nextState.isFreeHit, true, 'Free hit must survive a wide');

    const fhBowled = applyDelivery(
      wide.nextState,
      {
        idempotencyKey: 'fh-b',
        runsBat: 0,
        extraType: 'NONE',
        runsExtra: 0,
        isWicket: true,
        dismissalType: 'BOWLED',
      },
      BATTING_SQUAD,
      BOWLING_SQUAD,
      { bowlerName: 'Starc' }
    );
    assert.equal(fhBowled.delivery.isWicket, false, 'Bowled is not allowed on a free hit');
    assert.equal(fhBowled.nextState.isFreeHit, false, 'Legal ball consumes free hit');
  });

  it('cancels strike swap on 1 run off the 6th legal ball (double swap)', () => {
    const s0 = makeInitialState({ legalBalls: 5, ballsInCurrentOver: 5, strikerId: 'bat-1', nonStrikerId: 'bat-2' });
    const out = applyDelivery(
      s0,
      { idempotencyKey: 'eoo', runsBat: 1, extraType: 'NONE', runsExtra: 0, isWicket: false },
      BATTING_SQUAD,
      BOWLING_SQUAD,
      { bowlerName: 'Starc' }
    );
    assert.equal(out.overCompleted, true);
    assert.equal(out.completedOverNumber, 1);
    assert.equal(out.nextState.strikerId, 'bat-1', '1 run swap + end-of-over swap cancels out');
    assert.notEqual(out.nextState.currentBowlerId, 'bowl-1', 'Bowler must rotate at end of over');
  });

  it('records a maiden over when all 6 legal balls concede 0 bowler runs (including leg byes)', () => {
    const s0 = makeInitialState({ legalBalls: 5, ballsInCurrentOver: 5, runsInCurrentOverForBowler: 0 });
    const out = applyDelivery(
      s0,
      { idempotencyKey: 'lb6', runsBat: 0, extraType: 'LEG_BYE', runsExtra: 2, isWicket: false },
      BATTING_SQUAD,
      BOWLING_SQUAD,
      { bowlerName: 'Starc' }
    );
    assert.equal(out.bowlingDelta.runsConceded, 0);
    assert.equal(out.bowlingDelta.maidens, 1);
    assert.equal(out.nextState.extrasLegBye, 2);
  });

  it('does not credit bowler for RUN_OUT and brings in next batter at dismissed end', () => {
    const s0 = makeInitialState();
    const out = applyDelivery(
      s0,
      {
        idempotencyKey: 'ro1',
        runsBat: 0,
        extraType: 'NONE',
        runsExtra: 0,
        isWicket: true,
        dismissalType: 'RUN_OUT',
        dismissedEnd: 'STRIKER',
        fielderId: 'bowl-2',
      },
      BATTING_SQUAD,
      BOWLING_SQUAD,
      { bowlerName: 'Starc', fielderName: 'Cummins' }
    );
    assert.equal(out.delivery.isWicket, true);
    assert.equal(out.bowlingDelta.wickets, 0);
    assert.equal(out.incomingBatter?.id, 'bat-3');
    assert.equal(out.nextState.strikerId, 'bat-3');
    assert.equal(out.dismissalDelta?.dismissalText, 'run out (Cummins)');
  });

  it('ends innings immediately on TARGET_CHASED mid-over', () => {
    const s0 = makeInitialState({
      inningsNumber: 2,
      targetRuns: 50,
      totalRuns: 46,
      legalBalls: 14,
      ballsInCurrentOver: 2,
    });
    const out = applyDelivery(
      s0,
      { idempotencyKey: 'win', runsBat: 4, extraType: 'NONE', runsExtra: 0, isWicket: false },
      BATTING_SQUAD,
      BOWLING_SQUAD,
      { bowlerName: 'Starc' }
    );
    assert.equal(out.inningsEnded, true);
    assert.equal(out.nextState.status, 'TARGET_CHASED');
    assert.equal(out.nextState.totalRuns, 50);
  });

  it('ends innings with ALL_OUT on 10th wicket', () => {
    const s0 = makeInitialState({ wickets: 9, strikerId: 'bat-10', nonStrikerId: 'bat-11' });
    const out = applyDelivery(
      s0,
      {
        idempotencyKey: 'w10',
        runsBat: 0,
        extraType: 'NONE',
        runsExtra: 0,
        isWicket: true,
        dismissalType: 'CAUGHT',
      },
      BATTING_SQUAD,
      BOWLING_SQUAD,
      { bowlerName: 'Starc', fielderName: 'Zampa' }
    );
    assert.equal(out.inningsEnded, true);
    assert.equal(out.nextState.status, 'ALL_OUT');
    assert.equal(out.incomingBatter, null);
  });

  it('rotates through all eligible bowlers across consecutive overs without repeating', () => {
    const s1 = makeInitialState({ legalBalls: 5, ballsInCurrentOver: 5, currentBowlerId: 'bowl-1' });
    const o1 = applyDelivery(
      s1,
      { idempotencyKey: 'rot1', runsBat: 0, extraType: 'NONE', runsExtra: 0, isWicket: false },
      BATTING_SQUAD,
      BOWLING_SQUAD,
      { bowlerName: 'Starc' }
    );
    assert.equal(o1.nextState.currentBowlerId, 'bowl-2');

    const s2 = { ...o1.nextState, legalBalls: 11, ballsInCurrentOver: 5 };
    const o2 = applyDelivery(
      s2,
      { idempotencyKey: 'rot2', runsBat: 0, extraType: 'NONE', runsExtra: 0, isWicket: false },
      BATTING_SQUAD,
      BOWLING_SQUAD,
      { bowlerName: 'Cummins' }
    );
    assert.equal(o2.nextState.currentBowlerId, 'bowl-3');

    const s3 = { ...o2.nextState, legalBalls: 17, ballsInCurrentOver: 5 };
    const o3 = applyDelivery(
      s3,
      { idempotencyKey: 'rot3', runsBat: 0, extraType: 'NONE', runsExtra: 0, isWicket: false },
      BATTING_SQUAD,
      BOWLING_SQUAD,
      { bowlerName: 'Zampa' }
    );
    assert.equal(o3.nextState.currentBowlerId, 'bowl-1');
  });
});
