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

import { RegisterBatchError, registerSetFor } from './word-register';
import { registerCheckPrompt, registerPrompt } from './word-register-prompts';
import { checkRegister, planRegister } from '$lib/target-practice/word/register-items';
import { answerStems } from '$lib/target-practice/word/translate-items';

const wordCard = card('伺う', 'うかがう', 'to call on');
const humble = entry(1, '伺う', 'うかがう', ['v5u'], ['to call on'], { misc: ['hum'] });
const plain = entry(2, '走る', 'はしる', ['v5r'], ['to run']);
const supabase = {} as SupabaseClient;

/** A writer that follows the plan, and a checker whose verdicts the test decides. */
function models(keyFits: (item: number) => boolean, otherUsesTarget = false) {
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
									situation: `Case ${n}: you tell a customer you will visit tomorrow.`,
									withTarget: `${n}番、明日お客様の会社に伺います。`,
									withTargetKana: `${n}ばん、あしたおきゃくさまのかいしゃにうかがいます。`,
									withOther: otherUsesTarget
										? `${n}番、明日お客様の会社に伺います。`
										: `${n}番、明日お客様の会社にいらっしゃいます。`,
									withOtherKana: `${n}ばん、あしたおきゃくさまのかいしゃにいらっしゃいます。`,
									equivalent: 'いらっしゃる'
								}))
							}
						};
					}
					const items = [...request.messages[0].content.matchAll(/^Item (\d)/gm)];
					return {
						parsed_output: {
							results: items.map(([, item]) => ({
								item: Number(item),
								keyFits: keyFits(Number(item)),
								otherClashes: true,
								sameButRegister: true,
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
	mocks.wordEntries.mockResolvedValue({ entry: humble, sameSpelling: [humble] });
});

describe('registerSetFor', () => {
	it('writes three pairs in one call, checks them in one, plays one and keeps a spare', async () => {
		const sent = models(() => true);
		const set = await registerSetFor(supabase, 1, wordCard, [], seeded());
		expect(sent.map((r) => r.model)).toEqual([GRADING_MODEL, REVIEW_MODEL]);
		expect(set.items.map((i) => i.id)).toEqual(['g1']);
		expect(set.spares).toHaveLength(1);
		expect(set.spares[0].spare).toBe(true);
		expect(mocks.logError).not.toHaveBeenCalled();
	});

	it('falls back to a later pair when the first does not pass, and logs the drop', async () => {
		models((item) => item !== 1);
		const set = await registerSetFor(supabase, 1, wordCard, [], seeded());
		expect(set.items.map((i) => i.id)).toEqual(['g2']);
		expect(mocks.logError).toHaveBeenCalledOnce();
	});

	it('makes no model call for a word with no usable register tag', async () => {
		mocks.wordEntries.mockResolvedValue({ entry: plain, sameSpelling: [plain] });
		const set = await registerSetFor(supabase, 1, card('走る', 'はしる', 'to run'), [], seeded());
		expect(set).toEqual({ items: [], spares: [] });
		expect(mocks.callClaude).not.toHaveBeenCalled();
		mocks.wordEntries.mockResolvedValue({ entry: null, sameSpelling: [] });
		expect(await registerSetFor(supabase, 1, wordCard, [], seeded())).toEqual({
			items: [],
			spares: []
		});
	});

	it('gives an empty set, not an error, when the checker drops every pair, and logs why', async () => {
		const sent = models(() => false);
		expect(await registerSetFor(supabase, 1, wordCard, [], seeded())).toEqual({
			items: [],
			spares: []
		});
		expect(sent).toHaveLength(2);
		expect(mocks.logError).toHaveBeenCalledOnce();
	});

	it('is an error, before the checker, when every pair breaks a code rule', async () => {
		const sent = models(() => true, true);
		await expect(registerSetFor(supabase, 1, wordCard, [], seeded())).rejects.toBeInstanceOf(
			RegisterBatchError
		);
		expect(sent).toHaveLength(1);
		expect(mocks.logError).toHaveBeenCalledOnce();
	});
});

describe('the prompts', () => {
	const senses = [{ senseId: 1, gloss: 'to call on', tag: 'hum' as const }];
	const plan = planRegister(senses, seeded());

	it('tell the writer the polarity and scene, and keep the word and seen text in <untrusted>', () => {
		const { user, system } = registerPrompt(wordCard, plan, ['前の文。']);
		expect(user).toContain('Scenario 1: sense 1');
		expect(user).toContain('the dictionary marks it as humble');
		expect(user).toMatch(/FITS the situation|does NOT FIT/);
		expect(user).toContain('前の文。');
		expect(user.match(/<untrusted>/g)).toHaveLength(2);
		expect(system).toContain('no Japanese characters at all');
		expect(system).toContain('never say which word');
	});

	it('ask for the opposite-direction word for honorific and humble targets only', () => {
		const text = (tag: 'hum' | 'hon' | 'col') =>
			registerPrompt(
				wordCard,
				planRegister([{ senseId: 1, gloss: 'to call on', tag }], seeded()),
				[]
			).user;
		expect(text('hum')).toContain('OPPOSITE-direction word');
		expect(text('hum')).toContain('honorific word for the same action');
		expect(text('hon')).toContain('humble');
		expect(text('col')).not.toContain('OPPOSITE-direction');
	});

	it('show the checker the shuffled order and which sentence is meant to be right', () => {
		const needs = answerStems(wordCard, humble);
		const raw = plan.map((p) => ({
			n: p.n,
			situation: `Case ${p.n}: a customer.`,
			withTarget: `${p.n}番、明日伺います。`,
			withTargetKana: `${p.n}ばん、あしたうかがいます。`,
			withOther: `${p.n}番、明日いらっしゃいます。`,
			withOtherKana: `${p.n}ばん、あしたいらっしゃいます。`,
			equivalent: 'いらっしゃる'
		}));
		const { candidates } = checkRegister(plan, raw, wordCard, needs, [], seeded(2));
		const { user, system } = registerCheckPrompt(wordCard, candidates);
		const right = candidates[0].item.options.findIndex((o) => o.correct) + 1;
		expect(user).toContain(`Meant to be right: Sentence ${right}`);
		expect(user).toContain('marked humble in the dictionary');
		expect(system).toContain('CLEARLY wrong');
	});
});
