import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { REVIEW_EFFORT, REVIEW_MODEL, REVIEW_THINKING } from '$lib/server/claude-shared';
import type { GrammarReview } from '$lib/target-practice/grammar-review';
import type { GrammarCard } from '$lib/target-practice/types';
import { callClaude } from './claude-call';
import { grammarReviewPrompt } from './grammar-review-prompts';
import { GrammarReviewResult } from './schemas';

// A card review answers in well under 500 tokens; the rest is headroom for the (low-effort) thinking.
const MAX_TOKENS = 1500;
export const GRAMMAR_REVIEW_TIMEOUT_MS = 30_000;

/**
 * The review model's verdicts on a new Grammar card. Throws on a model/SDK failure or
 * a usage cap; the caller decides what a card without a review is worth. Counted
 * against the token ceiling only ('ceiling'), not as another lookup: it is part of
 * the one lookup that wrote the card.
 */
export async function reviewGrammarCard(
	supabase: SupabaseClient,
	userId: number,
	card: GrammarCard,
	timeoutMs: number = GRAMMAR_REVIEW_TIMEOUT_MS
): Promise<GrammarReview> {
	const { system, user } = grammarReviewPrompt(card);
	const response = await callClaude({
		supabase,
		userId,
		kind: 'ceiling',
		timeoutMs,
		maxRetries: 0,
		call: (client) =>
			client.messages.parse({
				model: REVIEW_MODEL,
				max_tokens: MAX_TOKENS,
				thinking: REVIEW_THINKING,
				output_config: { effort: REVIEW_EFFORT, format: zodOutputFormat(GrammarReviewResult) },
				system,
				messages: [{ role: 'user', content: user }]
			})
	});
	return GrammarReviewResult.parse(response.parsed_output);
}
