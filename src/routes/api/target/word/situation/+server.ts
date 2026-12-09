import Anthropic from '@anthropic-ai/sdk';
import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { z, ZodError } from 'zod';
import { createServiceClient } from '$lib/server/supabase';
import { verifyUserExists, UserNotFoundError } from '$lib/server/conjugation-auth';
import { logError } from '$lib/server/logger';
import { checkRateLimit } from '$lib/server/rate-limit';
import { requireUserId } from '$lib/server/require-session';
import { UsageCapError } from '$lib/server/target-practice/claude-call';
import { parseRequestCard } from '$lib/server/target-practice/request-card';
import { SituationBatchError, situationSetFor } from '$lib/server/target-practice/word-situation';
import type { WordCard } from '$lib/target-practice/types';

// One writing call (45s) and one check (30s), SDK retries off — see
// word-situation.ts. A literal because adapter-vercel reads `config` statically.
export const config = { maxDuration: 90 };

const LIMIT = 30;
const WINDOW_MS = 5 * 60 * 1000;

const RequestSchema = z.object({
	// Round-trips through the client, so untrusted: re-validated below.
	card: z.record(z.string(), z.unknown()),
	// Sentences from earlier rounds, not to be written again.
	avoid: z.array(z.string().max(200)).max(40).optional()
});

export const POST: RequestHandler = async ({ request, getClientAddress, locals }) => {
	const userId = requireUserId(locals);
	if (!checkRateLimit(`target-word-situation:${getClientAddress()}`, LIMIT, WINDOW_MS)) {
		error(429, 'Too many requests — please wait and try again.');
	}

	const parsedBody = RequestSchema.safeParse(await request.json());
	if (!parsedBody.success) error(400, 'Invalid request body');
	const card = parseRequestCard('word', parsedBody.data.card) as WordCard;

	const supabase = createServiceClient();
	try {
		await verifyUserExists(supabase, userId);
	} catch (e) {
		if (e instanceof UserNotFoundError) error(403, e.message);
		throw e;
	}

	try {
		return json(await situationSetFor(supabase, userId, card, parsedBody.data.avoid ?? []));
	} catch (e) {
		if (e instanceof UsageCapError) error(429, e.message);
		// A response that parses as JSON but not as our schema is a model failure too.
		if (
			e instanceof Anthropic.AnthropicError ||
			e instanceof ZodError ||
			e instanceof SituationBatchError
		) {
			await logError('target-practice/word/situation', e, { target: card.target });
			error(502, "Couldn't write the situation — please try again.");
		}
		throw e;
	}
};
