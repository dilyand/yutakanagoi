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
	applyPartnerChecks,
	checkPartners,
	partnerSets
} from '$lib/target-practice/word/partner-items';
import type { PartnerSet } from '$lib/target-practice/word/partner-items';
import type { Rng } from '$lib/target-practice/word/reading-items';
import type { Dropped } from '$lib/target-practice/word/sense-items';
import { answerStems } from '$lib/target-practice/word/translate-items';
import { callClaude } from './claude-call';
import {
	PartnersCheckResult,
	PartnersResult,
	partnersCheckPrompt,
	partnersPrompt
} from './word-partners-prompts';
import { wordEntries } from './word-reading';

/**
 * Collocation matching and the rapid round for one session: one call writes the
 * word's partners, one call to the review model checks them, and code builds both
 * drills from what survives. Fails CLOSED. A word with too few partners simply
 * gets neither drill.
 */

/** Two blanks of up to eight partners, with English, fit well under this. */
const GENERATE_MAX_TOKENS = 3000;
const GENERATE_TIMEOUT_MS = 40_000;
const CHECK_MAX_TOKENS = 2000;
const CHECK_TIMEOUT_MS = 30_000;

/** Words that have no partners of this kind. */
const PARTNERLESS = new Set([
	'prt',
	'conj',
	'pn',
	'int',
	'cop',
	'aux',
	'aux-v',
	'aux-adj',
	'suf',
	'pref',
	'ctr'
]);

export class PartnersBatchError extends Error {
	constructor() {
		super('No partner phrase passed its checks.');
		this.name = 'PartnersBatchError';
	}
}

const NOTHING: PartnerSet = {
	collocation: { items: [], spares: [] },
	rapid: { items: [], spares: [] }
};

export async function partnerSetFor(
	supabase: SupabaseClient,
	userId: number,
	card: WordCard,
	avoid: string[] = [],
	rng: Rng = Math.random
): Promise<PartnerSet> {
	const { entry } = await wordEntries(supabase, card);
	const pos = entry?.senses.flatMap((s) => s.pos) ?? [];
	if (pos.length > 0 && pos.every((p) => PARTNERLESS.has(p))) return NOTHING;

	const seen = [...cardModelSentences(card), ...avoid];
	const shared = { supabase, userId, kind: 'ceiling' as const, maxRetries: 0 };

	const write = partnersPrompt(card, seen);
	const written = await callClaude({
		...shared,
		timeoutMs: GENERATE_TIMEOUT_MS,
		call: (client) =>
			client.messages.parse({
				model: GRADING_MODEL,
				max_tokens: GENERATE_MAX_TOKENS,
				thinking: { type: 'disabled' },
				output_config: { format: zodOutputFormat(PartnersResult) },
				system: write.system,
				messages: [{ role: 'user', content: write.user }]
			})
	});
	const raw = PartnersResult.parse(written.parsed_output);
	const { phrases, dropped } = checkPartners(raw, answerStems(card, entry), seen);

	/** What was dropped and why is how the prompts get tuned. */
	const report = async (all: Dropped[]) => {
		if (all.length === 0) return;
		await logError('target-practice/word/partners', new Error('partners dropped'), {
			target: card.target,
			dropped: all,
			written: JSON.stringify(raw).slice(0, 1500)
		});
	};

	if (phrases.length === 0) {
		await report(dropped);
		throw new PartnersBatchError();
	}

	const check = partnersCheckPrompt(card, phrases);
	const verdicts = await callClaude({
		...shared,
		timeoutMs: CHECK_TIMEOUT_MS,
		call: (client) =>
			client.messages.parse({
				model: REVIEW_MODEL,
				max_tokens: CHECK_MAX_TOKENS,
				thinking: REVIEW_THINKING,
				output_config: { effort: REVIEW_EFFORT, format: zodOutputFormat(PartnersCheckResult) },
				system: check.system,
				messages: [{ role: 'user', content: check.user }]
			})
	});
	const checked = applyPartnerChecks(
		phrases,
		PartnersCheckResult.parse(verdicts.parsed_output).results
	);
	await report([...dropped, ...checked.dropped]);
	return partnerSets(checked.kept, rng);
}
