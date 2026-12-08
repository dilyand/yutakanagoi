import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { GRADING_MODEL, REVIEW_MODEL } from '$lib/server/claude-shared';
import { card, entry, seeded } from '$lib/target-practice/word/test-support';

const mocks = vi.hoisted(() => ({
	callClaude: vi.fn(),
	wordEntries: vi.fn(),
	dictionaryWords: vi.fn(),
	logError: vi.fn()
}));
vi.mock('./claude-call', () => ({ callClaude: mocks.callClaude }));
vi.mock('./word-reading', () => ({
	wordEntries: mocks.wordEntries,
	dictionaryWords: mocks.dictionaryWords
}));
vi.mock('$lib/server/logger', () => ({ logError: mocks.logError }));

import { ComposeBatchError, composeSetFor } from './word-compose';

const wordCard = card('締め切り', 'しめきり', 'deadline');
const noun = entry(1, '締め切り', 'しめきり', ['n'], ['deadline']);
const supabase = {} as SupabaseClient;

/** Writes each sentence the prompt asked for. */
function written(request: string) {
	const [tiles, translate] = request.split('Write these for "translate":');
	const numbers = (part: string) =>
		[...part.matchAll(/^Sentence (\d):/gm)].map(([, n]) => Number(n));
	return {
		tiles: numbers(tiles).map((n) => ({
			n,
			english: `Tiles ${n}.`,
			otherOrders: [],
			chunks: [
				{ text: `${n}番の`, kana: `${n}ばんの` },
				{ text: '締め切りは', kana: 'しめきりは' },
				{ text: '来週の', kana: 'らいしゅうの' },
				{ text: '金曜日', kana: 'きんようび' }
			]
		})),
		translate: numbers(translate).map((n) => ({
			n,
			english: `Translate ${n}.`,
			sentence: `${n}番の締め切りは明日だ。`,
			kana: `${n}ばんのしめきりはあしただ。`,
			variants: []
		}))
	};
}

function models(natural: (item: number) => boolean) {
	const sent: { model: string; messages: { content: string }[] }[] = [];
	mocks.callClaude.mockImplementation(async ({ call }) =>
		call({
			messages: {
				parse: async (request: (typeof sent)[number]) => {
					sent.push(request);
					if (sent.length === 1) return { parsed_output: written(request.messages[0].content) };
					const items = [...request.messages[0].content.matchAll(/^Item (\d)/gm)];
					return {
						parsed_output: {
							results: items.map(([, item]) => ({
								item: Number(item),
								natural: natural(Number(item)),
								faithful: true,
								oneMeaning: true,
								badVersions: [],
								note: 'ok'
							}))
						}
					};
				}
			}
		})
	);
	return sent;
}

beforeEach(() => {
	vi.resetAllMocks();
	mocks.wordEntries.mockResolvedValue({ entry: noun, sameSpelling: [noun] });
	mocks.dictionaryWords.mockResolvedValue(new Set());
});

describe('composeSetFor', () => {
	it('writes both sets in one call and checks them in one', async () => {
		const sent = models(() => true);
		const sets = await composeSetFor(supabase, 1, wordCard, [], seeded());
		expect(sent.map((r) => r.model)).toEqual([GRADING_MODEL, REVIEW_MODEL]);
		expect([sets.tiles.items.length, sets.tiles.spares.length]).toEqual([2, 1]);
		expect([sets.translate.items.length, sets.translate.spares.length]).toEqual([2, 1]);
		expect(mocks.logError).not.toHaveBeenCalled();
	});

	it('shows only what passed, and logs the rest', async () => {
		models((item) => item > 3);
		const sets = await composeSetFor(supabase, 1, wordCard, [], seeded());
		expect(sets.tiles.items).toEqual([]);
		expect(sets.translate.items).toHaveLength(2);
		expect(mocks.logError).toHaveBeenCalledOnce();
	});

	it('is an error when nothing passes', async () => {
		models(() => false);
		await expect(composeSetFor(supabase, 1, wordCard, [], seeded())).rejects.toBeInstanceOf(
			ComposeBatchError
		);
	});
});
