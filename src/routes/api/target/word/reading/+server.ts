import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { z } from 'zod';
import { createServiceClient } from '$lib/server/supabase';
import { verifyUserExists, UserNotFoundError } from '$lib/server/conjugation-auth';
import { logError } from '$lib/server/logger';
import { checkRateLimit } from '$lib/server/rate-limit';
import { requireUserId } from '$lib/server/require-session';
import { recordPracticedTarget } from '$lib/server/target-practice/history-repository';
import { parseRequestCard } from '$lib/server/target-practice/request-card';
import { freeSetForCard } from '$lib/server/target-practice/word-free';
import { readingSetFor } from '$lib/server/target-practice/word-reading';
import { targetKey } from '$lib/target-practice/lookup';
import type { WordCard } from '$lib/target-practice/types';
import { MAX_SEEN } from '$lib/target-practice/word/session';

// Dictionary reads only, once per session or round.
const LIMIT = 30;
const WINDOW_MS = 5 * 60 * 1000;

const RequestSchema = z.object({
	card: z.unknown(),
	avoid: z.array(z.string().max(40)).max(MAX_SEEN).optional()
});

export const POST: RequestHandler = async ({ request, getClientAddress, locals }) => {
	const userId = requireUserId(locals);
	if (!checkRateLimit(`target-word-reading:${getClientAddress()}`, LIMIT, WINDOW_MS)) {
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

	const avoid = parsedBody.data.avoid;
	const [set, free] = await Promise.all([
		readingSetFor(supabase, card, avoid),
		freeSetForCard(supabase, card, avoid)
	]);

	// Best-effort: a history failure must never cost the learner their session. A word
	// with nothing to drill is recorded too, so its card stays reachable.
	try {
		await recordPracticedTarget(supabase, userId, card);
	} catch (e) {
		await logError('target-practice/word/reading/history', e, { targetKey: targetKey(card) });
	}

	// The free sentence is built by the same dictionary reads, so it rides in this response.
	return json({ ...set, free });
};
