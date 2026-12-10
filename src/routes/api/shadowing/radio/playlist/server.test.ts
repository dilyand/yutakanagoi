import { describe, expect, it, vi, afterEach } from 'vitest';
import { isHttpError } from '@sveltejs/kit';

vi.mock('$lib/server/supabase', () => ({
	createServiceClient: vi.fn(() => ({}))
}));

// Every shadowing-repository WRITE export (and the signed-URL-minting one)
// is mocked, not just the functions this route uses, so the "never writes"
// test below can assert on them by name — if the route ever started
// importing one, it'd be a mock here rather than a real DB call, and the
// assertion would catch it.
const mocks = vi.hoisted(() => ({
	verifyUserExists: vi.fn(),
	fetchChunkLibrary: vi.fn(),
	fetchRadioListenCounts: vi.fn(),
	insertSessionRow: vi.fn(),
	completeSession: vi.fn(),
	upsertChunkStates: vi.fn(),
	insertSessionAttempts: vi.fn(),
	flagChunk: vi.fn(),
	fetchChunkDetailsWithSignedUrls: vi.fn()
}));

vi.mock('$lib/server/conjugation-auth', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/server/conjugation-auth')>();
	return { ...actual, verifyUserExists: mocks.verifyUserExists };
});

vi.mock('$lib/server/shadowing-repository', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/server/shadowing-repository')>();
	return {
		...actual,
		fetchChunkLibrary: mocks.fetchChunkLibrary,
		fetchRadioListenCounts: mocks.fetchRadioListenCounts,
		insertSessionRow: mocks.insertSessionRow,
		completeSession: mocks.completeSession,
		upsertChunkStates: mocks.upsertChunkStates,
		insertSessionAttempts: mocks.insertSessionAttempts,
		flagChunk: mocks.flagChunk,
		fetchChunkDetailsWithSignedUrls: mocks.fetchChunkDetailsWithSignedUrls
	};
});

import { POST } from './+server';
import { UserNotFoundError } from '$lib/server/conjugation-auth';

function makeEvent(
	{ userId, ip = '203.0.113.1' }: { userId?: number; ip?: string } = { userId: 1 }
) {
	return { getClientAddress: () => ip, locals: { userId } } as unknown as Parameters<
		typeof POST
	>[0];
}

function fakeLibrary(n: number) {
	return Array.from({ length: n }, (_, i) => ({
		chunkId: `rec:1:${String(i).padStart(2, '0')}`,
		frequencyRank: i
	}));
}

const WRITE_FUNCTIONS = [
	'insertSessionRow',
	'completeSession',
	'upsertChunkStates',
	'insertSessionAttempts',
	'flagChunk'
] as const;

describe('POST /api/shadowing/radio/playlist', () => {
	afterEach(() => {
		vi.resetAllMocks();
	});

	it('rejects with 401 and never calls verifyUserExists when unauthenticated', async () => {
		try {
			await POST(makeEvent({ userId: undefined }));
			expect.unreachable();
		} catch (e) {
			expect(isHttpError(e, 401)).toBe(true);
		}
		expect(mocks.verifyUserExists).not.toHaveBeenCalled();
	});

	it('rejects with 403 when the user does not exist, and fetches nothing', async () => {
		mocks.verifyUserExists.mockRejectedValueOnce(new UserNotFoundError());
		try {
			await POST(makeEvent({ userId: 1 }));
			expect.unreachable();
		} catch (e) {
			expect(isHttpError(e, 403)).toBe(true);
		}
		expect(mocks.fetchChunkLibrary).not.toHaveBeenCalled();
	});

	it('returns an empty playlist for an empty library without fetching counts', async () => {
		mocks.verifyUserExists.mockResolvedValueOnce(undefined);
		mocks.fetchChunkLibrary.mockResolvedValueOnce([]);

		const response = await POST(makeEvent({ userId: 1 }));

		expect(await response.json()).toEqual({ chunkIds: [] });
		expect(mocks.fetchRadioListenCounts).not.toHaveBeenCalled();
	});

	it('returns the whole library (not capped at 10), every clip once', async () => {
		mocks.verifyUserExists.mockResolvedValueOnce(undefined);
		mocks.fetchChunkLibrary.mockResolvedValueOnce(fakeLibrary(25));
		mocks.fetchRadioListenCounts.mockResolvedValueOnce(new Map());

		const body = await (await POST(makeEvent({ userId: 1 }))).json();

		expect(body.chunkIds).toHaveLength(25);
		expect(new Set(body.chunkIds)).toEqual(new Set(fakeLibrary(25).map((c) => c.chunkId)));
	});

	it('orders least-listened first and most-listened last', async () => {
		mocks.verifyUserExists.mockResolvedValueOnce(undefined);
		mocks.fetchChunkLibrary.mockResolvedValueOnce(fakeLibrary(4));
		mocks.fetchRadioListenCounts.mockResolvedValueOnce(
			new Map([
				['rec:1:00', 9],
				['rec:1:01', 1],
				['rec:1:02', 4],
				['rec:1:03', 2]
			])
		);

		const body = await (await POST(makeEvent({ userId: 1 }))).json();

		expect(body.chunkIds).toEqual(['rec:1:01', 'rec:1:03', 'rec:1:02', 'rec:1:00']);
	});

	it('puts never-listened clips before listened ones', async () => {
		mocks.verifyUserExists.mockResolvedValueOnce(undefined);
		mocks.fetchChunkLibrary.mockResolvedValueOnce(fakeLibrary(3));
		mocks.fetchRadioListenCounts.mockResolvedValueOnce(new Map([['rec:1:00', 2]]));

		const body = await (await POST(makeEvent({ userId: 1 }))).json();

		expect(body.chunkIds[2]).toBe('rec:1:00');
	});

	it('verifies and queries as the session user, counts restricted to the library it just fetched', async () => {
		mocks.verifyUserExists.mockResolvedValueOnce(undefined);
		mocks.fetchChunkLibrary.mockResolvedValueOnce(fakeLibrary(2));
		mocks.fetchRadioListenCounts.mockResolvedValueOnce(new Map());

		await POST(makeEvent({ userId: 42 }));

		expect(mocks.verifyUserExists).toHaveBeenCalledWith(expect.anything(), 42);
		expect(mocks.fetchChunkLibrary).toHaveBeenCalledWith(expect.anything(), 42);
		expect(mocks.fetchRadioListenCounts).toHaveBeenCalledWith(expect.anything(), 42, [
			'rec:1:00',
			'rec:1:01'
		]);
	});

	it('never writes drill progress, and mints no signed URLs', async () => {
		mocks.verifyUserExists.mockResolvedValue(undefined);
		mocks.fetchChunkLibrary.mockResolvedValue(fakeLibrary(5));
		mocks.fetchRadioListenCounts.mockResolvedValue(new Map([['rec:1:01', 2]]));

		await POST(makeEvent({ userId: 1 }));

		for (const name of WRITE_FUNCTIONS) {
			expect(mocks[name], name).not.toHaveBeenCalled();
		}
		expect(mocks.fetchChunkDetailsWithSignedUrls).not.toHaveBeenCalled();
	});

	it('rejects with 429 once the per-IP rate limit is exceeded', async () => {
		mocks.verifyUserExists.mockResolvedValue(undefined);
		mocks.fetchChunkLibrary.mockResolvedValue(fakeLibrary(1));
		mocks.fetchRadioListenCounts.mockResolvedValue(new Map());

		const ip = `198.51.100.${Math.floor(Math.random() * 255)}`;
		for (let i = 0; i < 20; i++) {
			await POST(makeEvent({ userId: 1, ip }));
		}
		try {
			await POST(makeEvent({ userId: 1, ip }));
			expect.unreachable();
		} catch (e) {
			expect(isHttpError(e, 429)).toBe(true);
		}
	});
});
