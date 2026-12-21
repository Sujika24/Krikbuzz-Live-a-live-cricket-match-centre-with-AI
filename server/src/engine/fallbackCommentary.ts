import type { DismissalType, ExtraType } from './types.js';

export interface FallbackCommentaryContext {
  batterName: string;
  bowlerName: string;
  fielderName?: string | null;
  runsBat: number;
  extraType: ExtraType;
  runsExtra: number;
  isWicket: boolean;
  dismissalType: DismissalType | null;
  wasFreeHit: boolean;
  scoreAfter: number;
  wicketsAfter: number;
}

export function generateFallbackCommentary(ctx: FallbackCommentaryContext): string {
  const scoreTag = `(${ctx.scoreAfter}/${ctx.wicketsAfter})`;

  if (ctx.isWicket) {
    const how = (() => {
      switch (ctx.dismissalType) {
        case 'BOWLED':
          return `clean bowled! ${ctx.bowlerName} shatters the stumps`;
        case 'CAUGHT':
          return ctx.fielderName
            ? `caught by ${ctx.fielderName}!`
            : `caught in the deep!`;
        case 'LBW':
          return `trapped LBW! Umpire raises the finger immediately`;
        case 'STUMPED':
          return `stumped! Beats the outside edge and the bails are whipped off`;
        case 'RUN_OUT':
          return `RUN OUT! Sharp fielding breaks the stumps`;
        case 'HIT_WICKET':
          return `hit wicket! Unfortunate dismissal`;
        default:
          return `OUT!`;
      }
    })();
    return `WICKET! ${ctx.batterName} departs — ${how}. ${scoreTag}`;
  }

  if (ctx.extraType === 'WIDE') {
    const extraNote = ctx.runsExtra > 1 ? ` + ${ctx.runsExtra - 1} bonus run(s)` : '';
    return `Wide ball from ${ctx.bowlerName}${extraNote}. ${ctx.runsExtra} extra added. ${scoreTag}`;
  }

  if (ctx.extraType === 'NO_BALL') {
    const batNote =
      ctx.runsBat === 6
        ? `and ${ctx.batterName} launches it for SIX!`
        : ctx.runsBat === 4
          ? `and ${ctx.batterName} crunches it for FOUR!`
          : ctx.runsBat > 0
            ? `and ${ctx.batterName} takes ${ctx.runsBat}.`
            : `no extra runs off the bat.`;
    return `NO BALL from ${ctx.bowlerName} ${batNote} Free hit coming up! ${scoreTag}`;
  }

  if (ctx.extraType === 'BYE') {
    return `${ctx.runsExtra} bye(s) taken as the ball slips past the keeper. ${scoreTag}`;
  }

  if (ctx.extraType === 'LEG_BYE') {
    return `${ctx.runsExtra} leg bye(s) off the pads from ${ctx.bowlerName}. ${scoreTag}`;
  }

  if (ctx.extraType === 'PENALTY') {
    return `${ctx.runsExtra} penalty runs awarded to the batting side. ${scoreTag}`;
  }

  const fhPrefix = ctx.wasFreeHit ? 'FREE HIT: ' : '';
  if (ctx.runsBat === 6) {
    return `${fhPrefix}SIX! ${ctx.batterName} sends ${ctx.bowlerName} soaring over the ropes! ${scoreTag}`;
  }
  if (ctx.runsBat === 4) {
    return `${fhPrefix}FOUR! Crisp timing from ${ctx.batterName} off ${ctx.bowlerName} to the fence. ${scoreTag}`;
  }
  if (ctx.runsBat === 0) {
    return `${fhPrefix}Dot ball. Tight line from ${ctx.bowlerName} to ${ctx.batterName}. ${scoreTag}`;
  }
  return `${fhPrefix}${ctx.runsBat} run${ctx.runsBat > 1 ? 's' : ''}. ${ctx.batterName} works ${ctx.bowlerName} into the gap. ${scoreTag}`;
}
