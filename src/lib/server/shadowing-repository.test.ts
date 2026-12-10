import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
	fetchChunkDetailsWithSignedUrls,
	fetchRadioListenCounts,
	recordRadioListen
} from './shadowing-repository';

interface RecordedCall {
	method: string;
	args: unknown[];
}

/**
 * A just-enough fake of supabase-js for fetchChunkDetailsWithSignedUrls: a
 * chainable, awaitable query builder that records every call made on it and
 * resolves to `rows`, plus a storage stub that "signs" any path. It does NOT
 * evaluate the filters — it only records them, so these tests pin which
 * filters the repository applies, not what Postgres does with them (that's
 * covered by running against the local Supabase stack).
 */
function fakeSupabase(rows: unknown[]) {
	const calls: RecordedCall[] = [];
	const builder: Record<string, unknown> = {
		then: (resolve: (value: unknown) => unknown) => resolve({ data: rows, error: null })
	};
	for (const method of ['select', 'eq', 'is', 'not', 'in']) {
		builder[method] = (...args: unknown[]) => {
			calls.push({ method, args });
			return builder;
		};
	}
	const signed: string[] = [];
	const client = {
		from: (table: string) => {
			calls.push({ method: 'from', args: [table] });
			return builder;
		},
		storage: {
			from: () => ({
				createSignedUrl: async (path: string) => {
					signed.push(path);
					return { data: { signedUrl: `https://signed.test/${path}` }, error: null };
				}
			})
		}
	} as unknown as SupabaseClient;
	return { client, calls, signed };
}

function row(chunkId: string) {
	return {
		chunk_id: chunkId,
		audio_path: `u/${chunkId}.m4a`,
		transcript: 't',
		kana: 'k',
		translation: 'x',
		duration_ms: 1000
	};
}

describe('fetchChunkDetailsWithSignedUrls', () => {
	it('returns [] without querying anything for an empty id list', async () => {
		const { client, calls } = fakeSupabase([]);
		expect(await fetchChunkDetailsWithSignedUrls(client, 1, [])).toEqual([]);
		expect(calls).toEqual([]);
	});

	it('only serves this user’s verified, unflagged chunks — the serving gate', async () => {
		const { client, calls } = fakeSupabase([row('a')]);

		await fetchChunkDetailsWithSignedUrls(client, 7, ['a']);

		expect(calls).toContainEqual({ method: 'from', args: ['shadowing_chunks'] });
		expect(calls).toContainEqual({ method: 'eq', args: ['user_id', 7] });
		expect(calls).toContainEqual({ method: 'is', args: ['flagged_at', null] });
		expect(calls).toContainEqual({ method: 'not', args: ['verified_at', 'is', null] });
		expect(calls).toContainEqual({ method: 'in', args: ['chunk_id', ['a']] });
	});

	it('returns details in the order of the requested ids, signing each returned row', async () => {
		// The query doesn't preserve order, so the function must re-order.
		const { client, signed } = fakeSupabase([row('c'), row('a'), row('b')]);

		const details = await fetchChunkDetailsWithSignedUrls(client, 1, ['a', 'b', 'c']);

		expect(details.map((d) => d.chunkId)).toEqual(['a', 'b', 'c']);
		expect(details[0].audioUrl).toBe('https://signed.test/u/a.m4a');
		expect(signed.sort()).toEqual(['u/a.m4a', 'u/b.m4a', 'u/c.m4a']);
	});

	it('omits requested ids the query did not return, rather than failing', async () => {
		const { client } = fakeSupabase([row('b')]);

		const details = await fetchChunkDetailsWithSignedUrls(client, 1, ['a', 'b', 'missing']);

		expect(details.map((d) => d.chunkId)).toEqual(['b']);
	});
});

describe('fetchRadioListenCounts', () => {
	it('returns a chunk_id -> count map, scoped to the user and batched at 100 ids', async () => {
		const { client, calls } = fakeSupabase([
			{ chunk_id: 'a', listen_count: 3 },
			{ chunk_id: 'b', listen_count: 1 }
		]);
		const ids = Array.from({ length: 250 }, (_, i) => `id${i}`);

		const counts = await fetchRadioListenCounts(client, 7, ids);

		expect(counts.get('a')).toBe(3);
		expect(counts.get('b')).toBe(1);
		expect(counts.get('never')).toBeUndefined();
		expect(calls.filter((c) => c.method === 'from')).toEqual(
			Array(3).fill({ method: 'from', args: ['shadowing_radio_listens'] })
		);
		expect(calls.filter((c) => c.method === 'eq')).toEqual(
			Array(3).fill({ method: 'eq', args: ['user_id', 7] })
		);
		const batches = calls
			.filter((c) => c.method === 'in')
			.map((c) => (c.args[1] as string[]).length);
		expect(batches).toEqual([100, 100, 50]);
	});

	it('makes no query for an empty library', async () => {
		const { client, calls } = fakeSupabase([]);
		expect((await fetchRadioListenCounts(client, 1, [])).size).toBe(0);
		expect(calls).toEqual([]);
	});
});

describe('recordRadioListen', () => {
	function fakeRpc(error: unknown = null) {
		const rpcCalls: { fn: string; args: unknown }[] = [];
		const client = {
			rpc: (fn: string, args: unknown) => {
				rpcCalls.push({ fn, args });
				return Promise.resolve({ data: null, error });
			}
		} as unknown as SupabaseClient;
		return { client, rpcCalls };
	}

	it('calls the atomic increment function with the user and chunk', async () => {
		const { client, rpcCalls } = fakeRpc();
		await recordRadioListen(client, 5, 'rec:1:02');
		expect(rpcCalls).toEqual([
			{ fn: 'increment_shadowing_radio_listen', args: { p_user_id: 5, p_chunk_id: 'rec:1:02' } }
		]);
	});

	it('throws when the database reports an error', async () => {
		const { client } = fakeRpc({ message: 'boom' });
		await expect(recordRadioListen(client, 5, 'x')).rejects.toBeTruthy();
	});
});
