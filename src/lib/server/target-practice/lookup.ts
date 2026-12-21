import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { error } from '@sveltejs/kit';
import { ZodError } from 'zod';
import { GRADING_MODEL } from '$lib/server/claude-shared';
import { logError } from '$lib/server/logger';
import { applyGrammarReview, withoutUnreviewedFields } from '$lib/target-practice/grammar-review';
import { checkCardResult, validateCandidates } from '$lib/target-practice/lookup';
import type {
	CandidatesResponse,
	CardResponse,
	ConfirmedTarget
} from '$lib/target-practice/lookup';
import type { CardCheck } from '$lib/target-practice/validate-card';
import type { CardDictionary } from '$lib/target-practice/dictionary';
import type { GrammarCard, TargetType } from '$lib/target-practice/types';
import { UsageCapError, callClaude } from './claude-call';
import { readCardDictionary } from './dictionary-lookup';
import { limitOutcome } from './limit-outcome';
import { GRAMMAR_REVIEW_TIMEOUT_MS, reviewGrammarCard } from './grammar-review';
import { cardPrompt, candidatePrompt } from './prompts';
import { CandidatesResult, cardResultSchemaFor, toModelCardResult } from './schemas';

/**
 * The lookup step's Claude calls (design doc §2 steps 2-3): the candidate
 * picker and the target card. Both go through `callClaude` as kind 'lookup',
 * so the daily cap, the output-token ceiling and the kill switch apply; a cap
 * hit comes back as a normal `limit` outcome, anything that went wrong with
 * the model or its output as a logged 502.
 */

const CANDIDATES_MAX_TOKENS = 512;
// A Word or Kanji card is roughly 700-900 output tokens; headroom, not a target.
const CARD_MAX_TOKENS = 2048;
// ~10-12s typical for a card, so the default 20s leaves little room for a slow
// call; the route's maxDuration (60s) is the outer bound.
const CARD_TIMEOUT_MS = 25_000;
// A Grammar card whose core the review disputes is written once more, but only if
// the whole lookup still fits the route's 60s maxDuration. The budget is split
// between the retry's two calls (card 45%, review 55%), each capped at its usual
// timeout; below MIN_RETRY_MS left there is no point starting.
const LOOKUP_BUDGET_MS = 55_000;
const MIN_RETRY_MS = 30_000;

/** Maps a model/SDK failure to the shared 502, logging it so outages stay visible. */
async function failLookup(
	step: string,
	e: unknown,
	context: Record<string, unknown>
): Promise<never> {
	if (e instanceof Anthropic.AnthropicError) {
		await logError(`target-practice/lookup/${step}`, e, context);
		error(502, 'The lookup service is temporarily unavailable — please try again.');
	}
	throw e;
}

export async function lookupCandidates(
	supabase: SupabaseClient,
	userId: number,
	type: TargetType,
	input: string
): Promise<CandidatesResponse> {
	const { system, user } = candidatePrompt(type, input);
	try {
		const response = await callClaude({
			supabase,
			userId,
			kind: 'lookup',
			call: (client) =>
				client.messages.parse({
					model: GRADING_MODEL,
					max_tokens: CANDIDATES_MAX_TOKENS,
					thinking: { type: 'disabled' },
					output_config: { format: zodOutputFormat(CandidatesResult) },
					system,
					messages: [{ role: 'user', content: user }]
				})
		});
		const parsed = CandidatesResult.parse(response.parsed_output);
		const { valid, dropped } = validateCandidates(type, parsed.candidates);
		if (dropped.length > 0) {
			// Dropped reasons are how the candidate prompt gets tuned.
			await logError('target-practice/lookup/candidates', new Error('candidates dropped'), {
				type,
				dropped: dropped.map((d) => ({ ...d, entry: parsed.candidates[d.index] }))
			});
		}
		return valid.length > 0 ? { status: 'ok', candidates: valid } : { status: 'none' };
	} catch (e) {
		if (e instanceof UsageCapError) return limitOutcome(e);
		return failLookup('candidates', e, { type });
	}
}

/**
 * What a Word card is written from: its dictionary senses and any second reading
 * to compare. A mismatch is refused before the model is called (so it spends no
 * lookup); it is logged because the picker should only ever offer pairs that pass.
 */
async function wordDictionary(
	supabase: SupabaseClient,
	{ entryId, target, reading }: ConfirmedTarget
): Promise<CardDictionary> {
	const dictionary =
		entryId && reading ? await readCardDictionary(supabase, entryId, target, reading) : null;
	if (dictionary) return dictionary;
	await logError('target-practice/lookup/card', new Error('no matching dictionary entry'), {
		entryId,
		target,
		reading
	});
	error(400, "That doesn't match the dictionary — look the word up again.");
}

/** A card whose core the review disputed (or whose every use it disputed). */
interface Disputed {
	status: 'disputed';
	problem: string;
}

/**
 * A new Grammar card after the review: a disputed field is dropped and named in `dropped`;
 * a disputed core, or no use left, comes back as `disputed` for the caller to retry or fail.
 * If the review cannot run, the card is kept without the fields later drills would be keyed
 * on, and the failure is logged; a usage cap is the normal limit outcome.
 */
async function reviewedGrammarCard(
	supabase: SupabaseClient,
	userId: number,
	card: GrammarCard,
	dropped: string[],
	reviewTimeoutMs: number
): Promise<
	{ status: 'ok'; card: GrammarCard } | Disputed | Exclude<CardResponse, { status: 'ok' }>
> {
	try {
		const outcome = applyGrammarReview(
			card,
			await reviewGrammarCard(supabase, userId, card, reviewTimeoutMs)
		);
		if (outcome.ok) {
			dropped.push(...outcome.dropped);
			return { status: 'ok', card: outcome.card };
		}
		return { status: 'disputed', problem: outcome.problem };
	} catch (e) {
		if (e instanceof UsageCapError) return limitOutcome(e);
		if (e instanceof Anthropic.AnthropicError || e instanceof ZodError) {
			await logError('target-practice/lookup/card', e, { type: 'grammar', step: 'review' });
			return { status: 'ok', card: withoutUnreviewedFields(card) };
		}
		throw e;
	}
}

export async function lookupCard(
	supabase: SupabaseClient,
	userId: number,
	confirmed: ConfirmedTarget
): Promise<CardResponse> {
	const dictionary = confirmed.type === 'word' ? await wordDictionary(supabase, confirmed) : null;
	const startedAt = Date.now();

	let attempt = await attemptCard(supabase, userId, confirmed, dictionary, {
		cardTimeoutMs: CARD_TIMEOUT_MS,
		reviewTimeoutMs: GRAMMAR_REVIEW_TIMEOUT_MS
	});
	for (let tries = 1; attempt.status === 'disputed'; tries++) {
		const remaining = LOOKUP_BUDGET_MS - (Date.now() - startedAt);
		const retry = tries === 1 && remaining >= MIN_RETRY_MS;
		// The problems are how the card and review prompts get tuned.
		await logError('target-practice/lookup/card', new Error('card failed review'), {
			type: confirmed.type,
			target: confirmed.target,
			problem: attempt.problem,
			attempt: tries,
			retried: retry
		});
		if (!retry) error(502, "Couldn't build the card for that — please try again.");
		attempt = await attemptCard(supabase, userId, confirmed, dictionary, {
			rejection: attempt.problem,
			cardTimeoutMs: Math.min(CARD_TIMEOUT_MS, Math.floor(remaining * 0.45)),
			reviewTimeoutMs: Math.min(GRAMMAR_REVIEW_TIMEOUT_MS, Math.floor(remaining * 0.55))
		});
	}
	return attempt;
}

/**
 * One go at a card: the model writes it, code checks it and, for Grammar, the review model
 * does too. `disputed` means the review rejected the core, with its reason.
 */
async function attemptCard(
	supabase: SupabaseClient,
	userId: number,
	confirmed: ConfirmedTarget,
	dictionary: CardDictionary | null,
	opts: { rejection?: string; cardTimeoutMs: number; reviewTimeoutMs: number }
): Promise<CardResponse | Disputed> {
	const { system, user } = cardPrompt(
		confirmed,
		dictionary?.senses,
		dictionary?.contrast,
		opts.rejection
	);
	const schema = cardResultSchemaFor(confirmed.type, Boolean(dictionary?.contrast));

	let checked: CardCheck;
	try {
		const response = await callClaude({
			supabase,
			userId,
			kind: 'lookup',
			timeoutMs: opts.cardTimeoutMs,
			call: (client) =>
				client.messages.parse({
					model: GRADING_MODEL,
					max_tokens: CARD_MAX_TOKENS,
					thinking: { type: 'disabled' },
					output_config: { format: zodOutputFormat(schema) },
					system,
					messages: [{ role: 'user', content: user }]
				})
		});
		const parsed = schema.parse(response.parsed_output);
		checked = checkCardResult(
			toModelCardResult(parsed),
			confirmed,
			dictionary?.senses,
			dictionary?.contrast
		);
	} catch (e) {
		if (e instanceof UsageCapError) return limitOutcome(e);
		return failLookup('card', e, { type: confirmed.type });
	}

	if (checked.status === 'ok') {
		let card = checked.card;
		const dropped = checked.dropped ?? [];
		if (card.type === 'grammar') {
			// No dictionary grounds a Grammar card, so a stronger model reviews it before it is shown.
			const reviewed = await reviewedGrammarCard(
				supabase,
				userId,
				card,
				dropped,
				opts.reviewTimeoutMs
			);
			if (reviewed.status !== 'ok') return reviewed;
			card = reviewed.card;
		}
		// A dropped optional field is not an error, but the reasons are how the card prompt gets tuned.
		if (dropped.length > 0) {
			await logError('target-practice/lookup/card', new Error('card fields dropped'), {
				type: confirmed.type,
				target: confirmed.target,
				dropped
			});
		}
		return { status: 'ok', card };
	}
	if (checked.status === 'rejected') {
		return { status: 'rejected', reason: checked.reason, suggestedType: checked.suggestedType };
	}
	// Malformed card: log the problems so the prompt can be tuned. Not retried (only a
	// Grammar card the review disputed is) — the logged rate says whether it is worth building.
	await logError('target-practice/lookup/card', new Error('invalid card'), {
		type: confirmed.type,
		target: confirmed.target,
		problems: checked.problems
	});
	error(502, "Couldn't build the card for that — please try again.");
}
