import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
	GRADING_MODEL,
	REVIEW_EFFORT,
	REVIEW_MODEL,
	REVIEW_THINKING
} from '$lib/server/claude-shared';
import { logError } from '$lib/server/logger';
import { cardSensesFor } from '$lib/target-practice/dictionary';
import type { DictionaryEntry } from '$lib/target-practice/dictionary';
import type { WordCard } from '$lib/target-practice/types';
import { cardModelSentences } from '$lib/target-practice/validate-items';
import {
	errorCandidates,
	fixClassFor,
	usableErrors
} from '$lib/target-practice/word/error-patterns';
import type { ErrorPattern, FixClass } from '$lib/target-practice/word/error-patterns';
import { applyChecked, checkFix, fixSet, planFix } from '$lib/target-practice/word/fix-items';
import type { FixSet } from '$lib/target-practice/word/fix-items';
import type { Rng } from '$lib/target-practice/word/reading-items';
import type { Dropped } from '$lib/target-practice/word/sense-items';
import { callClaude } from './claude-call';
import { dictionaryWords, wordEntries, wordEntryFor } from './word-reading';
import { CheckResult, FixResult, checkPrompt, fixPrompt } from './word-fix-prompts';

/**
 * Find and fix for one session: the dictionary says how the word can be broken,
 * one call writes correct sentences, the review model checks them. A word that
 * does not inflect costs no call. Fails CLOSED, like sense in context.
 */

/** Truncated JSON wastes the call; three sentences in parts are well under this. */
const GENERATE_MAX_TOKENS = 2400;
const GENERATE_TIMEOUT_MS = 40_000;
const CHECK_MAX_TOKENS = 1600;
const CHECK_TIMEOUT_MS = 25_000;

export class FixBatchError extends Error {
	constructor() {
		super('No find-and-fix sentence passed its checks.');
		this.name = 'FixBatchError';
	}
}

/** The errors that are safe to inject for this card's word; empty when it does not inflect. */
export async function errorsFor(
	supabase: SupabaseClient,
	card: WordCard,
	found: Awaited<ReturnType<typeof wordEntries>>
): Promise<ErrorPattern[]> {
	return errorsForWord(supabase, card.target, card.reading, found);
}

/** The same for any word: the card's, or a second one in the sentence. */
export async function errorsForWord(
	supabase: SupabaseClient,
	word: string,
	reading: string,
	{ entry, sameSpelling }: Awaited<ReturnType<typeof wordEntries>>
): Promise<ErrorPattern[]> {
	if (!entry) return [];
	const classOf = (e: DictionaryEntry) =>
		(cardSensesFor(e, word, reading) ?? e.senses).flatMap((s) => fixClassFor(word, s.pos) ?? []);
	const senses = cardSensesFor(entry, word, reading);
	const wordClass = senses ? fixClassFor(word, senses[0].pos) : null;
	if (!wordClass) return [];
	const candidates = errorCandidates(word, reading, wordClass);
	const classes: FixClass[] = [wordClass, ...sameSpelling.flatMap(classOf)];
	const words = await dictionaryWords(
		supabase,
		candidates.flatMap((c) => c.mustNotBeWords)
	);
	return usableErrors(word, candidates, [...new Set(classes)], words);
}

export async function fixSetFor(
	supabase: SupabaseClient,
	userId: number,
	card: WordCard,
	avoid: string[] = [],
	rng: Rng = Math.random
): Promise<FixSet> {
	const errors = await errorsFor(supabase, card, await wordEntries(supabase, card));
	const plan = planFix(card, errors, rng);
	if (plan.length === 0) return { items: [], spares: [] };
	const seen = [...cardModelSentences(card), ...avoid];
	const shared = { supabase, userId, kind: 'ceiling' as const, maxRetries: 0 };

	const write = fixPrompt(card, plan, seen);
	const written = await callClaude({
		...shared,
		timeoutMs: GENERATE_TIMEOUT_MS,
		call: (client) =>
			client.messages.parse({
				model: GRADING_MODEL,
				max_tokens: GENERATE_MAX_TOKENS,
				thinking: { type: 'disabled' },
				output_config: { format: zodOutputFormat(FixResult) },
				system: write.system,
				messages: [{ role: 'user', content: write.user }]
			})
	});
	const raw = FixResult.parse(written.parsed_output).sentences;
	// For each sentence whose mistake is in a second word, what the table can break there.
	const others = new Map<number, ErrorPattern[]>();
	for (const slot of plan.filter((p) => p.mistake === 'other')) {
		const sentence = raw.find((r) => r.n === slot.n);
		const word = sentence?.otherBase.trim();
		const reading = sentence?.otherBaseKana.trim();
		if (!word || !reading || word === card.target) continue;
		others.set(
			slot.n,
			await errorsForWord(supabase, word, reading, await wordEntryFor(supabase, word, reading))
		);
	}
	const { candidates, dropped } = checkFix(plan, raw, seen, others);

	/** What was dropped and why is how the prompts get tuned. */
	const report = async (all: Dropped[]) => {
		if (all.length === 0) return;
		await logError('target-practice/word/fix', new Error('fix items dropped'), {
			target: card.target,
			dropped: all.map((d) => ({
				...d,
				item: JSON.stringify(raw.find((r) => r.n === d.n))?.slice(0, 600)
			}))
		});
	};

	if (candidates.length === 0) {
		await report(dropped);
		throw new FixBatchError();
	}

	const check = checkPrompt(card, candidates);
	const verdicts = await callClaude({
		...shared,
		timeoutMs: CHECK_TIMEOUT_MS,
		call: (client) =>
			client.messages.parse({
				model: REVIEW_MODEL,
				max_tokens: CHECK_MAX_TOKENS,
				thinking: REVIEW_THINKING,
				output_config: { effort: REVIEW_EFFORT, format: zodOutputFormat(CheckResult) },
				system: check.system,
				messages: [{ role: 'user', content: check.user }]
			})
	});
	const checked = applyChecked(candidates, CheckResult.parse(verdicts.parsed_output).results);
	await report([...dropped, ...checked.dropped]);
	if (checked.kept.length === 0) throw new FixBatchError();
	return fixSet(checked.kept);
}
