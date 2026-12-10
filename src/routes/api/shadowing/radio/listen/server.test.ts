import { describe, expect, it, vi, afterEach } from 'vitest';
import { isHttpError } from '@sveltejs/kit';

vi.mock('$lib/server/supabase', () => ({
	createServiceClient: vi.fn(() => ({}))
}));

const mocks = vi.hoisted(() => ({
	verifyUserExists: vi.fn(),
	recordRadioListen: vi.fn(),
	upsertChunkStates: vi.fn(),
	insertSessionRow: vi.fn(),
	insertSessionAttempts: vi.fn()
}));

vi.mock('$lib/server/conjugation-auth', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/server/conjugation-auth')>();
	return { ...actual, verifyUserExists: mocks.verifyUserExists };
});

vi.mock('$lib/server/shadowing-repository', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/server/shadowing-repository')>();
	return {
		...actual,
		recordRadioListen: mocks.recordRadioListen,
		upsertChunkStates: mocks.upsertChunkStates,
		insertSessionRow: mocks.insertSessionRow,
		insertSessionAttempts: mocks.insertSessionAttempts
	};
});

import { POST } from './+server';
import { UserNotFoundError } from '$lib/server/conjugation-auth';

// `userId: null` means unauthenticated (an explicit undefined would be
// turned back into the default by destructuring).
function makeEvent({
	userId = 1,
	ip = '203.0.113.1',
	body = { chunkId: 'rec:1:00' },
	rawJsonThrows = false
}: { userId?: number | null; ip?: string; body?: unknown; rawJsonThrows?: boolean } = {}) {
	return {
		request: {
			json: async () => {
				if (rawJsonThrows) throw new SyntaxError('Unexpected token');
				return body;
			}
		},
		getClientAddress: () => ip,
		locals: { userId: userId ?? undefined }
	} as unknown as Parameters<typeof POST>[0];
}

async function statusOf(event: Parameters<typeof POST>[0]) {
	try {
		await POST(event);
	} catch (e) {
		for (const status of [400, 401, 403, 429]) if (isHttpError(e, status)) return status;
		throw e;
	}
	return 200;
}

describe('POST /api/shadowing/radio/listen', () => {
	afterEach(() => {
		vi.resetAllMocks();
	});

	it('401s when unauthenticated, without touching the database', async () => {
		expect(await statusOf(makeEvent({ userId: null }))).toBe(401);
		expect(mocks.verifyUserExists).not.toHaveBeenCalled();
		expect(mocks.recordRadioListen).not.toHaveBeenCalled();
	});

	it('400s on a malformed, missing or oversized chunkId', async () => {
		expect(await statusOf(makeEvent({ rawJsonThrows: true }))).toBe(400);
		expect(await statusOf(makeEvent({ body: {} }))).toBe(400);
		expect(await statusOf(makeEvent({ body: { chunkId: '' } }))).toBe(400);
		expect(await statusOf(makeEvent({ body: { chunkId: 'x'.repeat(201) } }))).toBe(400);
		expect(mocks.recordRadioListen).not.toHaveBeenCalled();
	});

	it('403s when the user does not exist, and records nothing', async () => {
		mocks.verifyUserExists.mockRejectedValueOnce(new UserNotFoundError());
		expect(await statusOf(makeEvent())).toBe(403);
		expect(mocks.recordRadioListen).not.toHaveBeenCalled();
	});

	it('records one listen for the session user, taking the id from the body only', async () => {
		mocks.verifyUserExists.mockResolvedValueOnce(undefined);
		mocks.recordRadioListen.mockResolvedValueOnce(undefined);

		const response = await POST(makeEvent({ userId: 42, body: { chunkId: 'rec:1:07' } }));

		expect(await response.json()).toEqual({ ok: true });
		expect(mocks.recordRadioListen).toHaveBeenCalledTimes(1);
		expect(mocks.recordRadioListen).toHaveBeenCalledWith(expect.anything(), 42, 'rec:1:07');
	});

	it('writes only the listen count, never drill progress', async () => {
		mocks.verifyUserExists.mockResolvedValueOnce(undefined);
		await POST(makeEvent());
		expect(mocks.upsertChunkStates).not.toHaveBeenCalled();
		expect(mocks.insertSessionRow).not.toHaveBeenCalled();
		expect(mocks.insertSessionAttempts).not.toHaveBeenCalled();
	});

	it('429s once the per-IP rate limit is exceeded', async () => {
		mocks.verifyUserExists.mockResolvedValue(undefined);
		const ip = `198.51.100.${Math.floor(Math.random() * 255)}`;
		for (let i = 0; i < 120; i++) await POST(makeEvent({ ip }));
		expect(await statusOf(makeEvent({ ip }))).toBe(429);
	});
});
