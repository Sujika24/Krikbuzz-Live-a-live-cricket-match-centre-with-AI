import { applyAiCommentaryUpdate, type CommittedDeliveryContext } from '../services/matchService.js';
import { llmAdapter } from './llmAdapter.js';

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * Post-generation factual verifier: rejects commentary that contradicts
 * exact delivery outcomes (e.g., saying "SIX" on a dot ball or "WICKET" when not out).
 */
export function verifyCommentary(text: string, job: CommittedDeliveryContext): boolean {
  const clean = text.trim();
  if (clean.length < 12 || clean.length > 260) return false;

  const upper = clean.toUpperCase();
  if (!job.isWicket && /\b(WICKET|OUT|CLEAN BOWLED|CAUGHT OUT|LBW)\b/.test(upper)) {
    return false;
  }
  if (job.runsBat !== 6 && /\bSIX\b|\bMAXIMUM\b/.test(upper)) {
    return false;
  }
  if (job.runsBat !== 4 && job.extraType !== 'WIDE' && /\bFOUR\b|\bBOUNDARY\b/.test(upper)) {
    return false;
  }
  return true;
}

function generateMockBroadcastCommentary(job: CommittedDeliveryContext): string {
  const score = `${job.scoreAfter}/${job.wicketsAfter}`;
  const chase =
    job.targetRuns !== null
      ? ` Need ${Math.max(0, job.targetRuns - job.scoreAfter)} off ${job.ballsLeft}.`
      : '';

  if (job.isWicket) {
    const line = pick([
      `HUGE BREAKTHROUGH! ${job.bowlerName} strikes and sends ${job.batterName} packing (${job.dismissalType ?? 'OUT'}).`,
      `Drama under the lights! ${job.batterName} has to walk back after a brilliant piece of cricket from ${job.bowlerName}.`,
      `That's the big wicket the bowling side craved! ${job.batterName} departs off ${job.bowlerName}.`,
    ]);
    return `${line} Score: ${score}.${chase}`;
  }

  if (job.extraType === 'NO_BALL') {
    return `Overstepped! No ball called against ${job.bowlerName} (${job.runsBat} off the bat) — free hit next! ${score}.${chase}`;
  }
  if (job.extraType === 'WIDE') {
    return `Straying down the line, wide signalled by the umpire against ${job.bowlerName}. ${job.runsExtra} extra added. ${score}.${chase}`;
  }
  if (job.extraType === 'LEG_BYE' || job.extraType === 'BYE') {
    return `Smart awareness from ${job.batterName} and ${job.nonStrikerName}, scampering ${job.runsExtra} ${job.extraType.toLowerCase().replace('_', ' ')}. ${score}.${chase}`;
  }
  if (job.runsBat === 6) {
    return `${pick([
      `MONSTER HIT! ${job.batterName} picks the length early and dispatches ${job.bowlerName} deep into the stands for a SIX!`,
      `Clean as a whistle! ${job.batterName} muscles ${job.bowlerName} over the rope — maximum!`,
      `Crowds erupt at Wankhede! ${job.batterName} launches ${job.bowlerName} downtown for SIX!`,
    ])} ${score}.${chase}`;
  }
  if (job.runsBat === 4) {
    return `${pick([
      `Classy stroke! ${job.batterName} threads the gap off ${job.bowlerName} and the ball races away for FOUR.`,
      `Width offered and punished — ${job.batterName} creams ${job.bowlerName} through cover for FOUR.`,
      `Superb timing from ${job.batterName}, beating the dive for a crisp FOUR.`,
    ])} ${score}.${chase}`;
  }
  if (job.runsBat === 0) {
    return `${pick([
      `Right on the money from ${job.bowlerName}, cramping ${job.batterName} for room. Dot ball.`,
      `Sharp seam movement beats the blade — crucial dot ball in a short clash!`,
      `Punched straight back to the bowler, no run. Pressure building on ${job.batterName}.`,
    ])} ${score}.${chase}`;
  }
  return `${job.batterName} rotates strike with ${job.runsBat} run${job.runsBat > 1 ? 's' : ''} off ${job.bowlerName}. ${score}.${chase}`;
}

export class CommentaryWorker {
  enqueue(job: CommittedDeliveryContext): void {
    // Non-blocking async enrichment
    void this.process(job);
  }

  private async process(job: CommittedDeliveryContext): Promise<void> {
    try {
      let text: string;
      if (llmAdapter.providerName === 'mock') {
        // Brief realistic delay so UI smoothly upgrades fallback -> AI badge
        await new Promise((r) => setTimeout(r, 450));
        text = generateMockBroadcastCommentary(job);
      } else {
        const factPack = {
          over: job.overDisplay,
          batter: job.batterName,
          nonStriker: job.nonStrikerName,
          bowler: job.bowlerName,
          fielder: job.fielderName,
          runsBat: job.runsBat,
          extraType: job.extraType,
          runsExtra: job.runsExtra,
          isWicket: job.isWicket,
          dismissalType: job.dismissalType,
          scoreAfter: `${job.scoreAfter}/${job.wicketsAfter}`,
          targetRuns: job.targetRuns,
          ballsLeft: job.ballsLeft,
          recentOutcomes: job.recentOutcomes,
        };

        text = await llmAdapter.generateText({
          systemPrompt:
            'You are an energetic cricket TV commentator. Write 1-2 crisp sentences (max 220 chars) describing ONLY the facts in the provided JSON. Never invent runs, wickets, players, or historical stats.',
          userPrompt: `FACT_PACK:\n${JSON.stringify(factPack)}`,
          temperature: 0.6,
          maxOutputTokens: 120,
        });
      }

      if (!verifyCommentary(text, job)) {
        await applyAiCommentaryUpdate(job.matchId, job.deliveryId, 'FAILED_VERIFICATION', null);
        return;
      }

      await applyAiCommentaryUpdate(job.matchId, job.deliveryId, 'READY', text.trim());
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      await applyAiCommentaryUpdate(
        job.matchId,
        job.deliveryId,
        isTimeout ? 'TIMEOUT' : 'FAILED_VERIFICATION',
        null
      ).catch(() => undefined);
    }
  }
}

export const commentaryWorker = new CommentaryWorker();
