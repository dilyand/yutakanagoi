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
import {
	applyRegisterChecks,
	checkRegister,
	planRegister,
	registerSenses,
	registerSet
} from '$lib/target-practice/word/register-items';
import type { RegisterSet } from '$lib/target-practice/word/register-items';
import type { Rng } from '$lib/target-practice/word/reading-items';
import { answerStems } from '$lib/target-practice/word/translate-items';
import { callClaude } from './claude-call';
import {
	RegisterCheckResult,
	RegisterResult,
	registerCheckPrompt,
	registerPrompt
} from './word-register-prompts';
import { wordEntries } from './word-reading';

/**
 * The register-fit pair for one session: one call writes three scenarios, one call
 * to the review model checks them. Fails CLOSED, like the other model-written
 * drills: a pair the checker doubts is not played. A word whose dictionary entry
 * carries no usable register tag gets nothing, and no model call is made. When the
 * checker drops EVERY pair the answer is an empty set, not an error: its verdict is
 * about the word (お父さん is barely honorific), so a retry would cost two more calls
 * to hear the same thing. Pairs that break a code rule are an error, a writer failure.
 */

const GENERATE_MAX_TOKENS = 2000;
const GENERATE_TIMEOUT_MS = 40_000;
const CHECK_MAX_TOKENS = 1200;
const CHECK_TIMEOUT_MS = 30_000;

const EMPTY: RegisterSet = { items: [], spares: [] };

export class RegisterBatchError extends Error {
	constructor() {
		super('No register-fit pair passed its checks.');
		this.name = 'RegisterBatchError';
	}
}

export async function registerSetFor(
	supabase: SupabaseClient,
	userId: number,
	card: WordCard,
	avoid: string[] = [],
	rng: Rng = Math.random
): Promise<RegisterSet> {
	const { entry } = await wordEntries(supabase, card);
	const needs = answerStems(card, entry);
	const plan = needs.length === 0 ? [] : planRegister(registerSenses(card, entry), rng);
	if (plan.length === 0) return EMPTY;
	const seen = [...cardModelSentences(card), ...avoid];
	const shared = { supabase, userId, kind: 'ceiling' as const, maxRetries: 0 };

	const write = registerPrompt(card, plan, seen);
	const written = await callClaude({
		...shared,
		timeoutMs: GENERATE_TIMEOUT_MS,
		call: (client) =>
			client.messages.parse({
				model: GRADING_MODEL,
				max_tokens: GENERATE_MAX_TOKENS,
				thinking: { type: 'disabled' },
				output_config: { format: zodOutputFormat(RegisterResult) },
				system: write.system,
				messages: [{ role: 'user', content: write.user }]
			})
	});
	const raw = RegisterResult.parse(written.parsed_output);
	const { candidates, dropped } = checkRegister(plan, raw.scenarios, card, needs, seen, rng);

	/** What was dropped and why is how the prompts get tuned. */
	const report = async (all: typeof dropped) => {
		if (all.length === 0) return;
		await logError('target-practice/word/register', new Error('register pairs dropped'), {
			target: card.target,
			dropped: all.map((d) => ({
				...d,
				item: JSON.stringify(raw.scenarios.find((r) => r.n === d.n))?.slice(0, 600)
			}))
		});
	};

	if (candidates.length === 0) {
		await report(dropped);
		throw new RegisterBatchError();
	}

	const check = registerCheckPrompt(card, candidates);
	const verdicts = await callClaude({
		...shared,
		timeoutMs: CHECK_TIMEOUT_MS,
		call: (client) =>
			client.messages.parse({
				model: REVIEW_MODEL,
				max_tokens: CHECK_MAX_TOKENS,
				thinking: REVIEW_THINKING,
				output_config: { effort: REVIEW_EFFORT, format: zodOutputFormat(RegisterCheckResult) },
				system: check.system,
				messages: [{ role: 'user', content: check.user }]
			})
	});
	const checked = applyRegisterChecks(
		candidates,
		RegisterCheckResult.parse(verdicts.parsed_output).results
	);
	await report([...dropped, ...checked.dropped]);
	return registerSet(checked.kept);
}
