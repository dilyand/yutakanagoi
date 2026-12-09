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

import { SituationBatchError, situationSetFor } from './word-situation';
import { situationCheckPrompt, situationPrompt } from './word-situation-prompts';

const wordCard = card('厳しい', 'きびしい', 'severe');
const adjective = entry(1, '厳しい', 'きびしい', ['adj-i'], ['severe']);
const supabase = {} as SupabaseClient;

function models(fits: (item: number) => boolean, answers = ['明日までは厳しいかも。']) {
	const sent: { model: string; messages: { content: string }[] }[] = [];
	mocks.callClaude.mockImplementation(async ({ call }) =>
		call({
			messages: {
				parse: async (request: (typeof sent)[number]) => {
					sent.push(request);
					if (sent.length === 1) {
						const numbers = [...request.messages[0].content.matchAll(/^Scenario (\d):/gm)];
						return {
							parsed_output: {
								scenarios: numbers.map(([, n]) => ({
									n: Number(n),
									message: `${n}番目：明日の宿題、終わりそう？`,
									intent: 'Tell your friend you will not manage it by tomorrow. Keep it casual.',
									answers
								}))
							}
						};
					}
					const items = [...request.messages[0].content.matchAll(/^Item (\d)/gm)];
					return {
						parsed_output: {
							results: items.map(([, item]) => ({
								item: Number(item),
								natural: true,
								fits: fits(Number(item)),
								badAnswers: [],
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
});

describe('situationSetFor', () => {
	it('writes three scenarios in one call, checks them in one, and plays the first that passes', async () => {
		const sent = models(() => true);
		const set = await situationSetFor(supabase, 1, wordCard, [], seeded());
		expect(sent.map((r) => r.model)).toEqual([GRADING_MODEL, REVIEW_MODEL]);
		expect(set.items.map((i) => i.id)).toEqual(['s1']);
		expect(set.spares).toEqual([]);
		expect(mocks.logError).not.toHaveBeenCalled();
	});

	it('falls back to the second when the first does not pass, and logs the drop', async () => {
		models((item) => item === 2);
		const set = await situationSetFor(supabase, 1, wordCard, [], seeded());
		expect(set.items.map((i) => i.id)).toEqual(['s2']);
		expect(mocks.logError).toHaveBeenCalledOnce();
	});

	it('still has a scenario when the first two are dropped', async () => {
		const sent = models((item) => item === 3);
		const set = await situationSetFor(supabase, 1, wordCard, [], seeded());
		expect(set.items.map((i) => i.id)).toEqual(['s3']);
		expect(sent[0].messages[0].content).toContain('Scenario 3:');
	});

	it('is an error when nothing passes the checker', async () => {
		models(() => false);
		await expect(situationSetFor(supabase, 1, wordCard, [], seeded())).rejects.toBeInstanceOf(
			SituationBatchError
		);
	});

	it('is an error, before the checker, when no example reply uses the word', async () => {
		const sent = models(() => true, ['明日は無理かも。']);
		await expect(situationSetFor(supabase, 1, wordCard, [], seeded())).rejects.toBeInstanceOf(
			SituationBatchError
		);
		expect(sent).toHaveLength(1);
	});
});

describe('situationPrompt', () => {
	it('names the senses, and keeps the card and the seen messages in <untrusted>', () => {
		const { user, system } = situationPrompt(
			wordCard,
			[
				{ n: 1, senseId: 1 },
				{ n: 2, senseId: 1 }
			],
			['前の文。']
		);
		expect(user).toContain('Scenario 1: sense 1');
		expect(user).toContain('前の文。');
		expect(user.match(/<untrusted>/g)).toHaveLength(2);
		expect(system).toContain('no Japanese characters at all');
		expect(system).toContain('THE LEARNER RECEIVES THE MESSAGE');
		expect(system).toContain('"casual" or "polite"');
		expect(situationCheckPrompt(wordCard, []).system).toContain('Check the roles');
	});
});
