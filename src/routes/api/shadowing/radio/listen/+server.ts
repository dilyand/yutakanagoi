import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { z } from 'zod';
import { createServiceClient } from '$lib/server/supabase';
import { recordRadioListen } from '$lib/server/shadowing-repository';
import { verifyUserExists, UserNotFoundError } from '$lib/server/conjugation-auth';
import { checkRateLimit } from '$lib/server/rate-limit';
import { requireUserId } from '$lib/server/require-session';

// Radio sends one of these per finished clip (all its repeats), so the
// steady-state rate is at most one per clip — the same order as /clips.
// Its own bucket.
const LIMIT = 120;
const WINDOW_MS = 5 * 60 * 1000;

const RequestSchema = z.object({ chunkId: z.string().min(1).max(200) });

/**
 * Adds one listen to a clip's radio count. The only thing radio writes, and
 * only to shadowing_radio_listens: never to the drill's progress tables. The
 * id comes from the client, so the database function only counts a chunk
 * that belongs to the session user — any other id is a silent no-op.
 */
export const POST: RequestHandler = async ({ request, getClientAddress, locals }) => {
	const userId = requireUserId(locals);
	if (!checkRateLimit(`shadowing-radio-listen:${getClientAddress()}`, LIMIT, WINDOW_MS)) {
		error(429, 'Too many requests — please wait and try again.');
	}

	let body: unknown;
	try {
		body = await request.json();
	} catch {
		error(400, 'Invalid request body');
	}
	const parsedBody = RequestSchema.safeParse(body);
	if (!parsedBody.success) {
		error(400, 'Invalid request body');
	}

	const supabase = createServiceClient();
	try {
		await verifyUserExists(supabase, userId);
	} catch (e) {
		if (e instanceof UserNotFoundError) error(403, e.message);
		throw e;
	}

	await recordRadioListen(supabase, userId, parsedBody.data.chunkId);
	return json({ ok: true });
};
