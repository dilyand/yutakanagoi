import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { GRADING_MODEL, REVIEW_MODEL } from '$lib/server/claude-shared';
import { card, entry, seeded } from '$lib/target-practice/word/test-support';

const mocks = vi.hoisted(() => ({
	callClaude: vi.fn(),
	wordEntries: vi.fn(),
	dictionaryWords: vi.fn(),
	wordEntryFor: vi.fn(),
	logError: vi.fn()
}));
vi.mock('./claude-call', () => ({ callClaude: mocks.callClaude }));
vi.mock('./word-reading', () => ({
	wordEntries: mocks.wordEntries,
	dictionaryWords: mocks.dictionaryWords,
	wordEntryFor: mocks.wordEntryFor
}));
vi.mock('$lib/server/logger', () => ({ logError: mocks.logError }));

import { FixBatchError, fixSetFor } from './word-fix';

const wordCard = card('厳しい', 'きびしい', 'severe');
const adjective = entry(1, '厳しい', 'きびしい', ['adj-i'], ['severe']);
const takeVerb = entry(3, '取る', 'とる', ['v5r'], ['to take']);
const supabase = {} as SupabaseClient;

/** Writes each sentence the prompt asked for, using the form it asked for. */
function written(request: string) {
	const readings: Record<string, string> = {
		厳しかった: 'きびしかった',
		厳しかったです: 'きびしかったです',
		厳しくて: 'きびしくて',
		厳しい: 'きびしい'
	};
	return {
		sentences: [...request.matchAll(/^Sentence (\d): sense \d, form (\S+)/gm)].map(
			([, n, form]) => ({
				n: Number(n),
				english: `Sentence ${n}.`,
				chunks: [
					{ text: `${n}番の論文を`, kana: `${n}ばんのろんぶんを` },
					{ text: '取って', kana: 'とって' },
					{ text: form, kana: readings[form] }
				],
				particlePart: `${n}番の論文を`,
				otherBase: '取る',
				otherBaseKana: 'とる',
				otherForm: 'te'
			})
		)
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
								brokenOk: true,
								why: '',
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
	mocks.wordEntries.mockResolvedValue({ entry: adjective, sameSpelling: [adjective] });
	mocks.dictionaryWords.mockResolvedValue(new Set());
	mocks.wordEntryFor.mockResolvedValue({ entry: takeVerb, sameSpelling: [takeVerb] });
});

describe('fixSetFor', () => {
	it('writes with one model, checks with the review model, then breaks the sentences', async () => {
		const sent = models(() => true);
		const set = await fixSetFor(supabase, 7, wordCard, ['前の文です。'], seeded());
		expect(set.items).toHaveLength(2);
		expect(set.spares).toHaveLength(1);
		expect(sent.map((r) => r.model)).toEqual([GRADING_MODEL, REVIEW_MODEL]);
		expect(sent[0].messages[0].content).toContain('前の文です。');
		for (const item of set.items) {
			expect(item.chunks[item.wrong].text).not.toBe(item.key.text);
			expect(sent[1].messages[0].content).toContain(item.sentence);
		}
		// The writer is not told where the mistake will be.
		expect(sent[0].messages[0].content).not.toMatch(/particle mistake|target mistake/i);
		// Only a sentence changed away from the target is shown to the checker broken.
		const changed = set.items.filter((i) => i.mistake !== 'target');
		expect(changed.length).toBeGreaterThan(0);
		expect(sent[1].messages[0].content.match(/^Changed:/gm)).toHaveLength(
			[...set.items, ...set.spares].filter((i) => i.mistake !== 'target').length
		);
		expect(mocks.callClaude).toHaveBeenCalledWith(
			expect.objectContaining({ userId: 7, kind: 'ceiling', maxRetries: 0 })
		);
	});

	it('costs no call for a word that does not inflect', async () => {
		const noun = entry(2, '机', 'つくえ', ['n'], ['desk']);
		mocks.wordEntries.mockResolvedValue({ entry: noun, sameSpelling: [noun] });
		const set = await fixSetFor(supabase, 7, card('机', 'つくえ', 'desk'));
		expect(set).toEqual({ items: [], spares: [] });
		expect(mocks.callClaude).not.toHaveBeenCalled();
	});

	it('drops what the checker doubts, and logs it', async () => {
		models((item) => item !== 1);
		const set = await fixSetFor(supabase, 7, wordCard, [], seeded());
		expect(set.items.map((i) => i.id)).toEqual(['f2', 'f3']);
		expect(mocks.logError).toHaveBeenCalledOnce();
	});

	it('fails when nothing is confirmed', async () => {
		models(() => false);
		await expect(fixSetFor(supabase, 7, wordCard, [], seeded())).rejects.toThrow(FixBatchError);
	});
});
