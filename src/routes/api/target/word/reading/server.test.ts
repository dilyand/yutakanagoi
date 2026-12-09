import { describe, expect, it, vi, afterEach } from 'vitest';
import { isHttpError } from '@sveltejs/kit';
import { card } from '$lib/target-practice/word/test-support';

vi.mock('$lib/server/supabase', () => ({ createServiceClient: vi.fn(() => ({})) }));

const mocks = vi.hoisted(() => ({
	verifyUserExists: vi.fn(),
	readingSetFor: vi.fn(),
	freeSetForCard: vi.fn(),
	recordPracticedTarget: vi.fn(),
	logError: vi.fn()
}));

vi.mock('$lib/server/conjugation-auth', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/server/conjugation-auth')>();
	return { ...actual, verifyUserExists: mocks.verifyUserExists };
});
vi.mock('$lib/server/logger', () => ({ logError: mocks.logError }));
vi.mock('$lib/server/target-practice/word-reading', () => ({
	readingSetFor: mocks.readingSetFor
}));
vi.mock('$lib/server/target-practice/word-free', () => ({
	freeSetForCard: mocks.freeSetForCard
}));
vi.mock('$lib/server/target-practice/history-repository', () => ({
	recordPracticedTarget: mocks.recordPracticedTarget
}));

import { POST } from './+server';
import { UserNotFoundError } from '$lib/server/conjugation-auth';

const wordCard = card('厳しい', 'きびしい', 'severe');
const valid = { card: wordCard, avoid: ['厳しかった'] };
const SET = { items: [], spares: [] };
const FREE = { items: [], spares: [] };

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
		for (const s of [400, 401, 403, 429]) if (isHttpError(e, s)) return s;
		throw e;
	}
	return 200;
}

afterEach(() => vi.resetAllMocks());

describe('POST /api/target/word/reading', () => {
	it('rejects with 401 when unauthenticated', async () => {
		expect(await status(POST(makeEvent({ userId: null })))).toBe(401);
		expect(mocks.readingSetFor).not.toHaveBeenCalled();
	});

	it('rejects a malformed body or card with 400', async () => {
		for (const body of [
			{ card: { ...wordCard, rule: '' } },
			{ card: { ...wordCard, type: 'grammar' } },
			{ card: wordCard, avoid: ['x'.repeat(41)] },
			{}
		]) {
			expect(await status(POST(makeEvent({ body })))).toBe(400);
		}
		expect(mocks.readingSetFor).not.toHaveBeenCalled();
	});

	it('rejects with 403 when the user does not exist', async () => {
		mocks.verifyUserExists.mockRejectedValueOnce(new UserNotFoundError());
		expect(await status(POST(makeEvent()))).toBe(403);
	});

	it('returns the items and the free sentence, and records the target for the session user', async () => {
		mocks.readingSetFor.mockResolvedValue(SET);
		mocks.freeSetForCard.mockResolvedValue(FREE);
		const response = await POST(makeEvent({ userId: 7 }));
		expect(await response.json()).toEqual({ ...SET, free: FREE });
		expect(mocks.readingSetFor).toHaveBeenCalledWith(expect.anything(), wordCard, valid.avoid);
		expect(mocks.freeSetForCard).toHaveBeenCalledWith(expect.anything(), wordCard, valid.avoid);
		expect(mocks.recordPracticedTarget).toHaveBeenCalledWith(expect.anything(), 7, wordCard);
	});

	it('still returns the items when recording fails', async () => {
		mocks.readingSetFor.mockResolvedValue(SET);
		mocks.freeSetForCard.mockResolvedValue(FREE);
		mocks.recordPracticedTarget.mockRejectedValueOnce(new Error('down'));
		expect(await status(POST(makeEvent()))).toBe(200);
		expect(mocks.logError).toHaveBeenCalledOnce();
	});
});
