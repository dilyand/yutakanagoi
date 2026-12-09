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
	applySituationChecks,
	checkSituation,
	planSituation,
	situationSet
} from '$lib/target-practice/word/situation-items';
import type { SituationSet } from '$lib/target-practice/word/situation-items';
import { answerStems } from '$lib/target-practice/word/translate-items';
import { callClaude } from './claude-call';
import {
	SituationCheckResult,
	SituationResult,
	situationCheckPrompt,
	situationPrompt
} from './word-situation-prompts';
import { wordEntries } from './word-reading';

/**
 * The situation-reply scenario for one session: one call writes two scenarios,
 * one call to the review model checks them. Fails CLOSED, like the other
 * model-written drills: a scenario the checker doubts is not played.
 */

const GENERATE_MAX_TOKENS = 1500;
const GENERATE_TIMEOUT_MS = 40_000;
const CHECK_MAX_TOKENS = 1200;
const CHECK_TIMEOUT_MS = 30_000;

export class SituationBatchError extends Error {
	constructor() {
		super('No situation reply passed its checks.');
		this.name = 'SituationBatchError';
	}
}

export async function situationSetFor(
	supabase: SupabaseClient,
	userId: number,
	card: WordCard,
	avoid: string[] = [],
	rng: Rng = Math.random
): Promise<SituationSet> {
	const found = await wordEntries(supabase, card);
	const needs = answerStems(card, found.entry);
	const plan = planSituation(card, rng);
	const seen = [...cardModelSentences(card), ...avoid];
	const shared = { supabase, userId, kind: 'ceiling' as const, maxRetries: 0 };

	const write = situationPrompt(card, plan, seen);
	const written = await callClaude({
		...shared,
		timeoutMs: GENERATE_TIMEOUT_MS,
		call: (client) =>
			client.messages.parse({
				model: GRADING_MODEL,
				max_tokens: GENERATE_MAX_TOKENS,
				thinking: { type: 'disabled' },
				output_config: { format: zodOutputFormat(SituationResult) },
				system: write.system,
				messages: [{ role: 'user', content: write.user }]
			})
	});
	const raw = SituationResult.parse(written.parsed_output);
	const { candidates, dropped } = checkSituation(card, plan, raw.scenarios, needs, seen);

	/** What was dropped and why is how the prompts get tuned. */
	const report = async (all: typeof dropped) => {
		if (all.length === 0) return;
		await logError('target-practice/word/situation', new Error('situation scenarios dropped'), {
			target: card.target,
			dropped: all.map((d) => ({
				...d,
				item: JSON.stringify(raw.scenarios.find((r) => r.n === d.n))?.slice(0, 600)
			}))
		});
	};

	if (candidates.length === 0) {
		await report(dropped);
		throw new SituationBatchError();
	}

	const check = situationCheckPrompt(card, candidates);
	const verdicts = await callClaude({
		...shared,
		timeoutMs: CHECK_TIMEOUT_MS,
		call: (client) =>
			client.messages.parse({
				model: REVIEW_MODEL,
				max_tokens: CHECK_MAX_TOKENS,
				thinking: REVIEW_THINKING,
				output_config: { effort: REVIEW_EFFORT, format: zodOutputFormat(SituationCheckResult) },
				system: check.system,
				messages: [{ role: 'user', content: check.user }]
			})
	});
	const checked = applySituationChecks(
		candidates,
		SituationCheckResult.parse(verdicts.parsed_output).results
	);
	await report([...dropped, ...checked.dropped]);
	if (checked.kept.length === 0) throw new SituationBatchError();
	return situationSet(checked.kept);
}
