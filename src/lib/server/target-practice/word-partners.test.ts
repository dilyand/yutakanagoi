import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { GRADING_MODEL, REVIEW_MODEL } from '$lib/server/claude-shared';
import { card, entry, seeded } from '$lib/target-practice/word/test-support';

const mocks = vi.hoisted(() => ({
	callClaude: vi.fn(),
	wordEntries: vi.fn(),
	logError: vi.fn()
}));
vi.mock('./claude-call', () => ({ callClaude: mocks.callClaude }));
vi.mock('./word-reading', () => ({ wordEntries: mocks.wordEntries }));
vi.mock('$lib/server/logger', () => ({ logError: mocks.logError }));

import { PartnersBatchError, partnerSetFor } from './word-partners';

const wordCard = card('締め切り', 'しめきり', 'deadline');
const noun = entry(1, '締め切り', 'しめきり', ['n'], ['deadline']);
const supabase = {} as SupabaseClient;

const partners = [
	['延ばす', 'のばす', 'extend', 'extend the deadline'],
	['守る', 'まもる', 'keep to', 'meet the deadline'],
	['破る', 'やぶる', 'break', 'miss the deadline'],
	['設ける', 'もうける', 'set up', 'set a deadline'],
	['過ぎる', 'すぎる', 'pass', 'pass the deadline'],
	['迫る', 'せまる', 'approach', 'the deadline approaches'],
	['繰り上げる', 'くりあげる', 'move up', 'bring the deadline forward']
].map(([text, kana, gloss, meaning]) => ({ text, kana, gloss, meaning }));

function models(natural: (item: number) => boolean) {
	const sent: { model: string; messages: { content: string }[] }[] = [];
	mocks.callClaude.mockImplementation(async ({ call }) =>
		call({
			messages: {
				parse: async (request: (typeof sent)[number]) => {
					sent.push(request);
					if (sent.length === 1) {
						return {
							parsed_output: {
								slots: [
									{
										before: { text: '締め切りを', kana: 'しめきりを' },
										after: { text: '', kana: '' },
										partners
									}
								]
							}
						};
					}
					const items = [...request.messages[0].content.matchAll(/^Item (\d+)/gm)];
					return {
						parsed_output: {
							results: items.map(([, item]) => ({
								item: Number(item),
								natural: natural(Number(item)),
								common: true,
								meaningOk: true,
								readingOk: true,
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
});

describe('partnerSetFor', () => {
	it('writes the partners in one call, checks them in one, and builds both drills', async () => {
		const sent = models(() => true);
		const sets = await partnerSetFor(supabase, 1, wordCard, [], seeded());
		expect(sent.map((r) => r.model)).toEqual([GRADING_MODEL, REVIEW_MODEL]);
		expect(sets.collocation.items.length).toBeGreaterThan(0);
		expect(sets.rapid.items).toHaveLength(1);
		expect(mocks.logError).not.toHaveBeenCalled();
	});

	it('gives a word with too few partners no drills, and logs what it dropped', async () => {
		models((item) => item <= 2);
		const sets = await partnerSetFor(supabase, 1, wordCard, [], seeded());
		expect(sets.collocation.items).toEqual([]);
		expect(sets.rapid.items).toEqual([]);
		expect(mocks.logError).toHaveBeenCalledOnce();
	});

	it('makes no call for a particle', async () => {
		mocks.wordEntries.mockResolvedValue({
			entry: entry(2, 'に', 'に', ['prt'], ['to']),
			sameSpelling: []
		});
		const sets = await partnerSetFor(supabase, 1, card('に', 'に', 'to'), [], seeded());
		expect(sets.collocation.items).toEqual([]);
		expect(mocks.callClaude).not.toHaveBeenCalled();
	});

	it('is an error when nothing usable was written', async () => {
		mocks.callClaude.mockImplementation(async ({ call }) =>
			call({ messages: { parse: async () => ({ parsed_output: { slots: [] } }) } })
		);
		await expect(partnerSetFor(supabase, 1, wordCard, [], seeded())).rejects.toBeInstanceOf(
			PartnersBatchError
		);
	});
});
