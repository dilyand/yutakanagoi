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
import { applyComposeChecks, composeSets } from '$lib/target-practice/word/compose';
import type { ComposeSet } from '$lib/target-practice/word/compose';
import type { Rng } from '$lib/target-practice/word/reading-items';
import { sentenceForms } from '$lib/target-practice/word/sense-items';
import type { Dropped } from '$lib/target-practice/word/sense-items';
import { checkTiles, planTiles } from '$lib/target-practice/word/tile-items';
import {
	answerStems,
	checkTranslate,
	planTranslate
} from '$lib/target-practice/word/translate-items';
import { callClaude } from './claude-call';
import {
	ComposeCheckResult,
	ComposeResult,
	composeCheckPrompt,
	composePrompt
} from './word-compose-prompts';
import { errorsFor } from './word-fix';
import { wordEntries } from './word-reading';

/**
 * Tiles and translate for one session: one call writes both sets of sentences,
 * one call to the review model checks them. Fails CLOSED, like the other
 * model-written drills.
 */

/** Truncated JSON wastes the call; six sentences with pieces and versions fit well under this. */
const GENERATE_MAX_TOKENS = 4000;
const GENERATE_TIMEOUT_MS = 45_000;
const CHECK_MAX_TOKENS = 2000;
const CHECK_TIMEOUT_MS = 30_000;

export class ComposeBatchError extends Error {
	constructor() {
		super('No tiles or translate sentence passed its checks.');
		this.name = 'ComposeBatchError';
	}
}

export async function composeSetFor(
	supabase: SupabaseClient,
	userId: number,
	card: WordCard,
	avoid: string[] = [],
	rng: Rng = Math.random
): Promise<ComposeSet> {
	const found = await wordEntries(supabase, card);
	const forms = sentenceForms(card, found.entry);
	const tilePlan = planTiles(card, forms, await errorsFor(supabase, card, found), rng);
	const translatePlan = planTranslate(card, forms, rng, tilePlan.length + 1);
	const seen = [...cardModelSentences(card), ...avoid];
	const shared = { supabase, userId, kind: 'ceiling' as const, maxRetries: 0 };

	const write = composePrompt(card, tilePlan, translatePlan, seen);
	const written = await callClaude({
		...shared,
		timeoutMs: GENERATE_TIMEOUT_MS,
		call: (client) =>
			client.messages.parse({
				model: GRADING_MODEL,
				max_tokens: GENERATE_MAX_TOKENS,
				thinking: { type: 'disabled' },
				output_config: { format: zodOutputFormat(ComposeResult) },
				system: write.system,
				messages: [{ role: 'user', content: write.user }]
			})
	});
	const raw = ComposeResult.parse(written.parsed_output);
	const tiles = checkTiles(tilePlan, raw.tiles, seen, rng);
	const translate = checkTranslate(
		card,
		translatePlan,
		raw.translate,
		answerStems(card, found.entry),
		[...seen, ...tiles.candidates.map((c) => c.item.sentence)]
	);
	const candidates = [...tiles.candidates, ...translate.candidates];
	const dropped = [...tiles.dropped, ...translate.dropped];

	/** What was dropped and why is how the prompts get tuned. */
	const report = async (all: Dropped[]) => {
		if (all.length === 0) return;
		await logError('target-practice/word/compose', new Error('compose items dropped'), {
			target: card.target,
			dropped: all.map((d) => ({
				...d,
				item: JSON.stringify([...raw.tiles, ...raw.translate].find((r) => r.n === d.n))?.slice(
					0,
					600
				)
			}))
		});
	};

	if (candidates.length === 0) {
		await report(dropped);
		throw new ComposeBatchError();
	}

	const check = composeCheckPrompt(card, candidates);
	const verdicts = await callClaude({
		...shared,
		timeoutMs: CHECK_TIMEOUT_MS,
		call: (client) =>
			client.messages.parse({
				model: REVIEW_MODEL,
				max_tokens: CHECK_MAX_TOKENS,
				thinking: REVIEW_THINKING,
				output_config: { effort: REVIEW_EFFORT, format: zodOutputFormat(ComposeCheckResult) },
				system: check.system,
				messages: [{ role: 'user', content: check.user }]
			})
	});
	const checked = applyComposeChecks(
		candidates,
		ComposeCheckResult.parse(verdicts.parsed_output).results
	);
	await report([...dropped, ...checked.dropped]);
	if (checked.kept.length === 0) throw new ComposeBatchError();
	return composeSets(checked.kept);
}
