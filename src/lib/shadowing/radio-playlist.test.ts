import { describe, expect, it } from 'vitest';
import { orderRadioPlaylist } from './radio-playlist';

function library(n: number) {
	return Array.from({ length: n }, (_, i) => ({ chunkId: `c${i}` }));
}

/** Deterministic rng: a repeating sequence in [0, 1). */
function seeded(seed = 1) {
	let s = seed;
	return () => {
		s = (s * 16807) % 2147483647;
		return (s - 1) / 2147483646;
	};
}

describe('orderRadioPlaylist', () => {
	it('returns [] for an empty library', () => {
		expect(orderRadioPlaylist([], new Map())).toEqual([]);
	});

	it('returns every chunk exactly once, uncapped', () => {
		const result = orderRadioPlaylist(library(40), new Map([['c3', 2]]), seeded());
		expect(result).toHaveLength(40);
		expect(new Set(result)).toEqual(new Set(library(40).map((l) => l.chunkId)));
	});

	it('orders least-listened first, most-listened last', () => {
		const counts = new Map([
			['c0', 5],
			['c1', 1],
			['c2', 3],
			['c3', 2]
		]);
		expect(orderRadioPlaylist(library(4), counts, seeded())).toEqual(['c1', 'c3', 'c2', 'c0']);
	});

	it('treats a chunk with no count as never listened to (0), ahead of listened ones', () => {
		const counts = new Map([
			['c0', 1],
			['c2', 4]
		]);
		const result = orderRadioPlaylist(library(4), counts, seeded());
		expect(new Set(result.slice(0, 2))).toEqual(new Set(['c1', 'c3']));
		expect(result.slice(2)).toEqual(['c0', 'c2']);
	});

	it('keeps counts as the primary key whatever the shuffle does', () => {
		const counts = new Map(library(30).map((l, i) => [l.chunkId, i % 3]));
		for (let seed = 1; seed <= 20; seed++) {
			const result = orderRadioPlaylist(library(30), counts, seeded(seed));
			const sequence = result.map((id) => counts.get(id)!);
			expect(sequence).toEqual([...sequence].sort((a, b) => a - b));
		}
	});

	it('shuffles ties: different random sources give different orders', () => {
		const a = orderRadioPlaylist(library(20), new Map(), seeded(1));
		const b = orderRadioPlaylist(library(20), new Map(), seeded(2));
		expect(a).not.toEqual(b);
		expect(a).not.toEqual(library(20).map((l) => l.chunkId));
	});

	it('does not mutate the library', () => {
		const lib = library(10);
		const copy = structuredClone(lib);
		orderRadioPlaylist(lib, new Map(), seeded());
		expect(lib).toEqual(copy);
	});
});
