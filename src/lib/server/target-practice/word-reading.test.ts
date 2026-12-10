import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { DictionaryEntry } from '$lib/target-practice/dictionary';
import { card, entry, seeded } from '$lib/target-practice/word/test-support';

const logError = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('$lib/server/logger', () => ({ logError }));

import { readingSetFor } from './word-reading';

/** A fake dictionary table answering the `lookup_keys` overlap queries, recording each. */
function dictionary(entries: DictionaryEntry[]) {
	const rows = entries.map((e) => ({
		...e,
		lookup_keys: [...e.kanji, ...e.kana].map((f) => f.text)
	}));
	const asked: string[][] = [];
	const from = vi.fn(() => {
		let found = rows;
		const query = {
			select: () => query,
			overlaps: (_column: string, keys: string[]) => {
				asked.push(keys);
				found = found.filter((r) => r.lookup_keys.some((k) => keys.includes(k)));
				return query;
			},
			eq: () => {
				found = found.filter((r) => r.common);
				return query;
			},
			order: () => query,
			limit: () => query,
			then: (resolve: (v: unknown) => unknown) => resolve({ data: found, error: null })
		};
		return query;
	});
	return { supabase: { from } as unknown as SupabaseClient, asked };
}

const KIKAN = entry(1, '期間', 'きかん', ['n'], ['period', 'term']);
const OTHERS = [
	entry(2, '機関', 'きかん', ['n'], ['engine']),
	entry(3, '帰還', 'きかん', ['n'], ['return home']),
	entry(4, '長期間', 'ちょうきかん', ['n'], ['long time'])
];
const wordCard = card('期間', 'きかん', 'period; term', ['長期間 — a long period']);

beforeEach(() => vi.clearAllMocks());

describe('readingSetFor', () => {
	it('builds items from the entry, its homophones and the compounds on the card', async () => {
		const { supabase, asked } = dictionary([KIKAN, ...OTHERS]);
		const { items, spares } = await readingSetFor(supabase, wordCard, [], seeded());
		const spell = items.find((i) => i.kind === 'spell');
		expect(items.find((i) => i.kind === 'type')?.prompt).toBe('期間');
		expect(spell?.prompt).toBe('ちょうきかん');
		expect([...items, ...spares].length).toBeGreaterThanOrEqual(2);
		expect(asked.slice(0, 2)).toEqual([['期間'], ['長期間']]);
	});

	it('picks, among entries with the same spelling and reading, the one the card quotes', async () => {
		const twin = entry(9, '期間', 'きかん', ['v1'], ['to wait out']);
		const { supabase } = dictionary([twin, KIKAN]);
		const { items } = await readingSetFor(supabase, wordCard, [], seeded());
		// The twin would be an inflecting verb, with a conjugated form somewhere.
		expect(items.every((i) => !i.note)).toBe(true);
	});

	it('gives nothing, and logs it, when no entry has the spelling and reading', async () => {
		const { supabase } = dictionary(OTHERS);
		expect(await readingSetFor(supabase, wordCard)).toEqual({ items: [], spares: [] });
		expect(logError).toHaveBeenCalledOnce();
	});

	it('gives nothing, quietly, for a word usually written in kana', async () => {
		const kudasai = entry(5, '下さい', 'ください', ['exp'], ['please'], { misc: ['uk'] });
		const { supabase } = dictionary([kudasai]);
		const result = await readingSetFor(supabase, card('下さい', 'ください', 'please'));
		expect(result).toEqual({ items: [], spares: [] });
		expect(logError).not.toHaveBeenCalled();
	});
});
