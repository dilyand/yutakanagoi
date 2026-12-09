import { describe, expect, it, vi, afterEach } from 'vitest';
import { isHttpError } from '@sveltejs/kit';
import { card } from '$lib/target-practice/word/test-support';

vi.mock('$lib/server/supabase', () => ({ createServiceClient: vi.fn(() => ({})) }));

const mocks = vi.hoisted(() => ({
	verifyUserExists: vi.fn(),
	registerSetFor: vi.fn(),
	logError: vi.fn()
}));

vi.mock('$lib/server/conjugation-auth', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/server/conjugation-auth')>();
	return { ...actual, verifyUserExists: mocks.verifyUserExists };
});
vi.mock('$lib/server/logger', () => ({ logError: mocks.logError }));
vi.mock('$lib/server/target-practice/word-register', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/server/target-practice/word-register')>();
	return { ...actual, registerSetFor: mocks.registerSetFor };
});

import { POST } from './+server';
import { UserNotFoundError } from '$lib/server/conjugation-auth';
import { UsageCapError } from '$lib/server/target-practice/claude-call';
import { RegisterBatchError } from '$lib/server/target-practice/word-register';

const wordCard = card('厳しい', 'きびしい', 'severe');
const valid = { card: wordCard, avoid: ['父は厳しい。'] };
const SET = { items: [], spares: [] };

let nextIp = 0;
function makeEvent({ userId = 1, body = valid }: { userId?: number | null; body?: unknown } = {}) {
	return {
		request: { json: async () => body },
		getClientAddress: () => `192.0.2.${(nextIp++ % 250) + 1}`,
		locals: { userId: userId ?? undefined }
	} as unknown as Parameters<typeof POST>[0];
}

async function status(promise: unknown): Promise<number> {
	try {
		await promise;
	} catch (e) {
		for (const s of [400, 401, 403, 429, 502]) if (isHttpError(e, s)) return s;
		throw e;
	}
	return 200;
}

afterEach(() => vi.resetAllMocks());

describe('POST /api/target/word/register', () => {
	it('rejects with 401 when unauthenticated', async () => {
		expect(await status(POST(makeEvent({ userId: null })))).toBe(401);
		expect(mocks.registerSetFor).not.toHaveBeenCalled();
	});

	it('rejects a malformed body or card with 400', async () => {
		for (const body of [
			{ card: { ...wordCard, rule: '' } },
			{ card: { ...wordCard, type: 'grammar' } },
			{ card: wordCard, avoid: ['x'.repeat(201)] },
			{}
		]) {
			expect(await status(POST(makeEvent({ body })))).toBe(400);
		}
		expect(mocks.registerSetFor).not.toHaveBeenCalled();
	});

	it('rejects with 403 when the user does not exist', async () => {
		mocks.verifyUserExists.mockRejectedValueOnce(new UserNotFoundError());
		expect(await status(POST(makeEvent()))).toBe(403);
		expect(mocks.registerSetFor).not.toHaveBeenCalled();
	});

	it('returns the set written for the session user', async () => {
		mocks.registerSetFor.mockResolvedValue(SET);
		const response = await POST(makeEvent({ userId: 7 }));
		expect(await response.json()).toEqual(SET);
		expect(mocks.registerSetFor).toHaveBeenCalledWith(expect.anything(), 7, wordCard, valid.avoid);
	});

	it('maps a usage limit to 429 and an unusable batch to 502', async () => {
		mocks.registerSetFor.mockRejectedValueOnce(
			new UsageCapError('cap_reached', 'ceiling', new Date())
		);
		expect(await status(POST(makeEvent()))).toBe(429);
		mocks.registerSetFor.mockRejectedValueOnce(new RegisterBatchError());
		expect(await status(POST(makeEvent()))).toBe(502);
		expect(mocks.logError).toHaveBeenCalledOnce();
	});
});
