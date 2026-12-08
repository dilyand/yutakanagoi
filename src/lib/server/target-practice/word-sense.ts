import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
	GRADING_MODEL,
	REVIEW_EFFORT,
	REVIEW_MODEL,
	REVIEW_THINKING
} from '$lib/server/claude-shared';
import { logError } from '$lib/server/logger';
import type { WordCard } from '$lib/target-practice/types';
import { cardModelSentences } from '$lib/target-practice/validate-items';
import type { Rng } from '$lib/target-practice/word/reading-items';
import {
	applySolved,
	checkSense,
	planSense,
	senseSet,
	sentenceForms
} from '$lib/target-practice/word/sense-items';
import type { Dropped, SenseSet } from '$lib/target-practice/word/sense-items';
import { callClaude } from './claude-call';
import { cardEntry } from './word-reading';
import { SenseResult, SolveResult, sensePrompt, solvePrompt } from './word-sense-prompts';

/**
 * Sense in context for one session: one call writes the sentences, one call to
 * the review model solves them blind. Fails CLOSED: an item that is not
 * confirmed is never shown, and a batch with nothing left is an error the client
 * retries. No SDK retries, so the route's time budget holds.
 */

/** Measured at 670-980 output tokens for four items; truncated JSON wastes the call. */
const GENERATE_MAX_TOKENS = 3000;
const GENERATE_TIMEOUT_MS = 40_000;
/** Headroom for the review model's (low-effort) thinking before its short answers. */
const SOLVE_MAX_TOKENS = 1500;
const SOLVE_TIMEOUT_MS = 25_000;

export class SenseBatchError extends Error {
	constructor() {
		super('No sense item passed its checks.');
		this.name = 'SenseBatchError';
	}
}

export async function senseSetFor(
	supabase: SupabaseClient,
	userId: number,
	card: WordCard,
	avoid: string[] = [],
	rng: Rng = Math.random
): Promise<SenseSet> {
	const plan = planSense(card, sentenceForms(card, await cardEntry(supabase, card)), rng);
	const seen = [...cardModelSentences(card), ...avoid];
	const shared = { supabase, userId, kind: 'ceiling' as const, maxRetries: 0 };

	const write = sensePrompt(card, plan, seen);
	const written = await callClaude({
		...shared,
		timeoutMs: GENERATE_TIMEOUT_MS,
		call: (client) =>
			client.messages.parse({
				model: GRADING_MODEL,
				max_tokens: GENERATE_MAX_TOKENS,
				thinking: { type: 'disabled' },
				output_config: { format: zodOutputFormat(SenseResult) },
				system: write.system,
				messages: [{ role: 'user', content: write.user }]
			})
	});
	const raw = SenseResult.parse(written.parsed_output);
	const { candidates, dropped } = checkSense(card, plan, raw, seen, rng);

	/** What was dropped and why is how the prompts get tuned. */
	const report = async (all: Dropped[]) => {
		if (all.length === 0) return;
		await logError('target-practice/word/sense', new Error('sense items dropped'), {
			target: card.target,
			dropped: all.map((d) => ({
				...d,
				item: JSON.stringify([...raw.which, ...raw.says].find((r) => r.n === d.n))?.slice(0, 600)
			}))
		});
	};

	if (candidates.length === 0) {
		await report(dropped);
		throw new SenseBatchError();
	}

	const solve = solvePrompt(card, candidates);
	const solved = await callClaude({
		...shared,
		timeoutMs: SOLVE_TIMEOUT_MS,
		call: (client) =>
			client.messages.parse({
				model: REVIEW_MODEL,
				max_tokens: SOLVE_MAX_TOKENS,
				thinking: REVIEW_THINKING,
				output_config: { effort: REVIEW_EFFORT, format: zodOutputFormat(SolveResult) },
				system: solve.system,
				messages: [{ role: 'user', content: solve.user }]
			})
	});
	const checked = applySolved(candidates, SolveResult.parse(solved.parsed_output).results);
	await report([...dropped, ...checked.dropped]);
	if (checked.kept.length === 0) throw new SenseBatchError();
	return senseSet(card, checked.kept);
}
