import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { GRADING_MODEL, REVIEW_MODEL } from '$lib/server/claude-shared';
import { card, seeded } from '$lib/target-practice/word/test-support';

const mocks = vi.hoisted(() => ({
	callClaude: vi.fn(),
	cardEntry: vi.fn(),
	logError: vi.fn()
}));
vi.mock('./claude-call', () => ({ callClaude: mocks.callClaude }));
vi.mock('./word-reading', () => ({ cardEntry: mocks.cardEntry }));
vi.mock('$lib/server/logger', () => ({ logError: mocks.logError }));

import { SenseBatchError, senseSetFor } from './word-sense';

// One sense, so three "says" sentences are asked for.
const wordCard = card('準備', 'じゅんび', 'preparation');
const supabase = {} as SupabaseClient;

const sentence = (n: number) => ({
	n,
	sentence: `旅行の準備を${n}回した。`,
	kana: 'りょこうのじゅんびをした。',
	english: `I got ready for the trip ${n}.`,
	wrong1: { text: 'I cancelled the trip.', why: 'No cancelling.' },
	wrong2: { text: 'I came back from a trip.', why: 'Wrong time.' },
	wrong3: { text: 'I forgot about the trip.', why: 'The opposite.' }
});

/** Answers the two calls in turn, keeping what each one sent. */
function models(written: unknown, accept: (options: string[], item: number) => number[]) {
	const sent: { model: string; system: string; messages: { content: string }[] }[] = [];
	mocks.callClaude.mockImplementation(async ({ call }) =>
		call({
			messages: {
				parse: async (request: (typeof sent)[number]) => {
					sent.push(request);
					if (sent.length === 1) return { parsed_output: written };
					const blocks = request.messages[0].content.split('\n\n');
					return {
						parsed_output: {
							results: blocks.map((block, i) => ({
								item: i + 1,
								defensible: accept(
									[...block.matchAll(/^\d\. (.*)$/gm)].map((m) => m[1]),
									i + 1
								),
								natural: true,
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

/** A solver that picks the keyed reading. */
const rightly = (options: string[]) => [options.findIndex((o) => o.startsWith('I got ready')) + 1];
const written = { which: [], says: [1, 2, 3].map(sentence) };

beforeEach(() => {
	vi.resetAllMocks();
	mocks.cardEntry.mockResolvedValue(null);
});

describe('senseSetFor', () => {
	it('writes with one model and has the review model solve without the key', async () => {
		const sent = models(written, rightly);
		const set = await senseSetFor(supabase, 7, wordCard, ['前の文です。'], seeded());
		expect(set.items).toHaveLength(2);
		expect(set.spares).toHaveLength(1);
		expect(sent.map((r) => r.model)).toEqual([GRADING_MODEL, REVIEW_MODEL]);
		// The card's own sentences and earlier rounds are not to be written again.
		expect(sent[0].messages[0].content).toContain('前の文です。');
		expect(sent[0].messages[0].content).toContain('これは文です。');
		expect(sent[1].messages[0].content).not.toContain('No cancelling.');
		expect(mocks.callClaude).toHaveBeenCalledWith(
			expect.objectContaining({ userId: 7, kind: 'ceiling', maxRetries: 0 })
		);
		expect(mocks.logError).not.toHaveBeenCalled();
	});

	it('drops what the solver doubts, and logs it', async () => {
		models(written, (options, item) => (item === 1 ? [1, 2] : rightly(options)));
		const set = await senseSetFor(supabase, 7, wordCard, [], seeded());
		expect(set.items.map((i) => i.id)).toEqual(['m2', 'm3']);
		expect(set.spares).toEqual([]);
		expect(mocks.logError).toHaveBeenCalledOnce();
	});

	it('fails when nothing is confirmed', async () => {
		models(written, () => []);
		await expect(senseSetFor(supabase, 7, wordCard)).rejects.toThrow(SenseBatchError);
	});

	it('fails without a second call when nothing has the right shape', async () => {
		const sent = models({ which: [], says: [] }, rightly);
		await expect(senseSetFor(supabase, 7, wordCard)).rejects.toThrow(SenseBatchError);
		expect(sent).toHaveLength(1);
	});

	it('fails closed when the check itself fails', async () => {
		mocks.callClaude
			.mockResolvedValueOnce({ parsed_output: written })
			.mockRejectedValueOnce(new Error('solver down'));
		await expect(senseSetFor(supabase, 7, wordCard)).rejects.toThrow('solver down');
	});
});
