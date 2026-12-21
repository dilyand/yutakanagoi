import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import Anthropic from '@anthropic-ai/sdk';
import { isHttpError } from '@sveltejs/kit';

const logError = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('$lib/server/logger', () => ({ logError }));

const callClaudeMock = vi.hoisted(() => vi.fn());
vi.mock('./claude-call', async (importOriginal) => ({
	...(await importOriginal<typeof import('./claude-call')>()),
	callClaude: callClaudeMock
}));

const readCardDictionary = vi.hoisted(() => vi.fn());
vi.mock('./dictionary-lookup', () => ({ readCardDictionary }));

import { UsageCapError } from './claude-call';
import { lookupCandidates, lookupCard } from './lookup';
import {
	contrastKimeruKimaru,
	grammarKakadouka,
	wordKibishii
} from '$lib/target-practice/fixtures';
import { grammarModelBody } from '$lib/target-practice/fixtures/grammar-wire';
import { dictionarySensesFor, wordWireBody } from '$lib/target-practice/fixtures/word-dictionary';
import type { Card, GrammarCard, WordCard } from '$lib/target-practice/types';

const supabase = {} as SupabaseClient;

/** Makes callClaude run the route's `call` against a fake client returning `parsed`. */
function modelReturns(parsed: unknown) {
	const parse = vi
		.fn()
		.mockResolvedValue({ usage: { input_tokens: 1, output_tokens: 1 }, parsed_output: parsed });
	callClaudeMock.mockImplementation(async (opts: { call: (c: unknown) => unknown }) =>
		opts.call({ messages: { parse } })
	);
	return parse;
}

function body(card: Card) {
	const { ok: _ok, type: _type, target: _target, ...rest } = card; // eslint-disable-line @typescript-eslint/no-unused-vars
	return rest;
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe('lookupCandidates', () => {
	it('returns validated candidates, as a lookup call on the grading model', async () => {
		const parse = modelReturns({
			candidates: [
				{ target: '〜かどうか', reading: '〜かどうか', gloss: 'whether or not' },
				{
					target: '〜ても〜なくても',
					reading: '〜ても〜なくても',
					gloss: 'whether or not (concessive)'
				}
			]
		});
		const result = await lookupCandidates(supabase, 7, 'grammar', 'whether or not');

		expect(result).toEqual({
			status: 'ok',
			candidates: [
				{ target: '〜かどうか', reading: '〜かどうか', gloss: 'whether or not' },
				{
					target: '〜ても〜なくても',
					reading: '〜ても〜なくても',
					gloss: 'whether or not (concessive)'
				}
			]
		});
		expect(callClaudeMock).toHaveBeenCalledWith(
			expect.objectContaining({ userId: 7, kind: 'lookup' })
		);
		const args = parse.mock.calls[0][0];
		expect(args.model).toBe('claude-sonnet-5');
		expect(args.thinking).toEqual({ type: 'disabled' });
		expect(args.messages[0].content).toContain('<untrusted>');
	});

	it('logs dropped candidates and returns none when nothing survives', async () => {
		modelReturns({ candidates: [{ target: 'run', reading: 'ran', gloss: 'to run' }] });
		expect(await lookupCandidates(supabase, 7, 'grammar', 'to run fast')).toEqual({
			status: 'none'
		});
		expect(logError).toHaveBeenCalledWith(
			'target-practice/lookup/candidates',
			expect.any(Error),
			expect.objectContaining({ dropped: [expect.objectContaining({ index: 0 })] })
		);
	});

	it('turns a usage cap into a limit outcome with the reset time', async () => {
		callClaudeMock.mockRejectedValue(
			new UsageCapError('cap_reached', 'lookup', new Date('2026-10-18T00:00:00Z'))
		);
		expect(await lookupCandidates(supabase, 7, 'grammar', 'whether or not')).toEqual({
			status: 'limit',
			reason: 'cap_reached',
			resetsAt: '2026-10-18T00:00:00.000Z',
			message: 'Daily lookup limit reached — it resets at 00:00 UTC.'
		});
	});

	it('reports the kill switch as its own limit reason', async () => {
		callClaudeMock.mockRejectedValue(
			new UsageCapError('disabled', 'lookup', new Date('2026-10-18T00:00:00Z'))
		);
		expect(await lookupCandidates(supabase, 7, 'grammar', 'whether or not')).toMatchObject({
			status: 'limit',
			reason: 'disabled',
			message: 'Target practice is switched off right now.'
		});
	});

	it('logs a model/SDK failure and raises a 502', async () => {
		callClaudeMock.mockRejectedValue(new Anthropic.AnthropicError('boom'));
		await expect(lookupCandidates(supabase, 7, 'grammar', 'whether or not')).rejects.toSatisfy(
			(e) => isHttpError(e, 502)
		);
		expect(logError).toHaveBeenCalled();
	});

	it('lets unexpected errors (a database failure) propagate unchanged', async () => {
		const dbError = new Error('db down');
		callClaudeMock.mockRejectedValue(dbError);
		await expect(lookupCandidates(supabase, 7, 'grammar', 'whether or not')).rejects.toBe(dbError);
	});
});

describe('lookupCard', () => {
	const card = wordKibishii.card as WordCard;
	const confirmed = {
		type: 'word' as const,
		target: card.target,
		reading: card.reading,
		entryId: 1262530
	};
	const listed = dictionarySensesFor(card);

	beforeEach(() => readCardDictionary.mockResolvedValue({ senses: listed, contrast: null }));

	it('returns the validated card, with a larger timeout and the type-specific schema', async () => {
		const parse = modelReturns({ result: { card: wordWireBody(card) } });
		const result = await lookupCard(supabase, 7, confirmed);

		expect(result).toEqual({ status: 'ok', card });
		expect(readCardDictionary).toHaveBeenCalledWith(supabase, 1262530, '厳しい', 'きびしい');
		expect(parse.mock.calls[0][0].messages[0].content).toContain(
			`1. [adj-i] ${card.senses[0].gloss}`
		);
		expect(callClaudeMock).toHaveBeenCalledWith(
			expect.objectContaining({ kind: 'lookup', timeoutMs: 25_000 })
		);
		expect(parse.mock.calls[0][0].max_tokens).toBe(2048);
	});

	it('asks for, and keeps, a comparison with the other reading when the dictionary has one', async () => {
		const contrast = { reading: 'よける', shared: [true, false, false], otherOnly: [listed[0]] };
		readCardDictionary.mockResolvedValue({ senses: listed, contrast });
		const note = 'さける is for avoiding a situation; よける is for dodging something.';
		const parse = modelReturns({
			result: { card: { ...wordWireBody(card), readingContrast: note } }
		});
		const result = await lookupCard(supabase, 7, confirmed);

		expect(result).toMatchObject({
			status: 'ok',
			card: { readingContrast: { reading: 'よける', note } }
		});
		const args = parse.mock.calls[0][0];
		expect(args.system).toContain('"readingContrast": this word has a second reading, よける');
		expect(args.messages[0].content).toContain('Senses only the other reading, よける, has:');
	});

	it('leaves the comparison out when the dictionary has none, whatever the model wrote', async () => {
		const parse = modelReturns({
			result: { card: { ...wordWireBody(card), readingContrast: 'They differ a lot.' } }
		});
		expect(await lookupCard(supabase, 7, confirmed)).toEqual({ status: 'ok', card });
		expect(parse.mock.calls[0][0].system).not.toContain('readingContrast');
	});

	it('returns a rejection with the suggested type', async () => {
		modelReturns({ result: { reason: 'That is a set phrase.', suggestedType: 'set_phrase' } });
		expect(await lookupCard(supabase, 7, { ...confirmed, target: 'お疲れ様です' })).toEqual({
			status: 'rejected',
			reason: 'That is a set phrase.',
			suggestedType: 'set_phrase'
		});
	});

	it('rejects a similar_kanji Contrast as not supported', async () => {
		const card = { ...body(contrastKimeruKimaru.card), contrastKind: 'similar_kanji' };
		modelReturns({ result: { card } });
		const result = await lookupCard(supabase, 7, {
			type: 'contrast',
			target: '決める vs 決まる',
			sides: ['決める', '決まる']
		});
		expect(result).toMatchObject({
			status: 'rejected',
			reason: expect.stringMatching(/not supported/)
		});
	});

	it('logs the problems of a malformed card and raises a 502', async () => {
		modelReturns({
			result: {
				card: {
					...wordWireBody(card),
					senses: { first: { senseNumbers: [9], example: '厳しい。' } }
				}
			}
		});
		await expect(lookupCard(supabase, 7, confirmed)).rejects.toSatisfy((e) => isHttpError(e, 502));
		expect(logError).toHaveBeenCalledWith(
			'target-practice/lookup/card',
			expect.any(Error),
			expect.objectContaining({
				problems: ['sense 1 cites 9, not on the list of 3']
			})
		);
		// No retry: one bad card is one call.
		expect(callClaudeMock).toHaveBeenCalledTimes(1);
	});

	it('refuses a Word that does not match the dictionary, before any model call', async () => {
		readCardDictionary.mockResolvedValue(null);
		await expect(lookupCard(supabase, 7, confirmed)).rejects.toSatisfy((e) => isHttpError(e, 400));
		expect(callClaudeMock).not.toHaveBeenCalled();
		expect(logError).toHaveBeenCalledWith(
			'target-practice/lookup/card',
			expect.any(Error),
			expect.objectContaining({ entryId: 1262530 })
		);
	});

	it('does not read the dictionary for other types', async () => {
		modelReturns({ result: { reason: 'No.', suggestedType: 'none' } });
		await lookupCard(supabase, 7, { type: 'grammar', target: '〜かどうか' });
		expect(readCardDictionary).not.toHaveBeenCalled();
	});

	it('turns a usage cap into a limit outcome', async () => {
		callClaudeMock.mockRejectedValue(
			new UsageCapError('cap_reached', 'lookup', new Date('2026-10-18T00:00:00Z'))
		);
		expect(await lookupCard(supabase, 7, confirmed)).toMatchObject({ status: 'limit' });
	});
});

describe('lookupCard, Grammar', () => {
	const card = grammarKakadouka.card as GrammarCard;
	const confirmed = { type: 'grammar' as const, target: card.target };
	const pass = (n: number) => ({ n, ok: true, why: '' });
	const passing = {
		ruleSound: true,
		ruleProblem: '',
		formSound: true,
		formWhy: '',
		formFix: '',
		watchOutSound: true,
		modelSentences: [pass(1), pass(2), pass(3)],
		uses: [pass(1)],
		neighbours: [pass(1), pass(2)],
		attachmentOk: true,
		attachmentWhy: '',
		registerOk: true,
		registerWhy: '',
		variants: [pass(1)],
		restrictions: []
	};

	/** The model's answers in call order: card, review, then (after a retry) card, review. A function throws. */
	function modelSaysInOrder(...answers: unknown[]) {
		const parse = vi.fn();
		let call = 0;
		callClaudeMock.mockImplementation(async (opts: { call: (c: unknown) => unknown }) => {
			const next = answers[call++];
			if (typeof next === 'function') return (next as () => never)();
			parse.mockResolvedValueOnce({
				usage: { input_tokens: 1, output_tokens: 1 },
				parsed_output: next
			});
			return opts.call({ messages: { parse } });
		});
		return parse;
	}
	/** The card call's answer, then the review call's. */
	const modelSays = (cardWire: unknown, review: unknown) => modelSaysInOrder(cardWire, review);
	const wire = () => ({ result: { card: grammarModelBody(card) } });

	it('writes the card, then has the review model check it, with no dictionary read', async () => {
		const parse = modelSays(wire(), passing);
		expect(await lookupCard(supabase, 7, confirmed)).toEqual({ status: 'ok', card });
		expect(readCardDictionary).not.toHaveBeenCalled();
		expect(parse).toHaveBeenCalledTimes(2);
		expect(parse.mock.calls[1][0].model).toBe('claude-opus-5-5');
		expect(callClaudeMock.mock.calls.map((c) => c[0].kind)).toEqual(['lookup', 'ceiling']);
		expect(logError).not.toHaveBeenCalled();
	});

	it('drops what the review disputes, keeps the card and logs why', async () => {
		modelSays(wire(), {
			...passing,
			attachmentOk: false,
			attachmentWhy: 'な-adjectives take だ here',
			neighbours: [pass(1), { n: 2, ok: false, why: 'stiff, not confusable' }]
		});
		const result = await lookupCard(supabase, 7, confirmed);
		expect(result).toMatchObject({ status: 'ok', card: { attachment: null } });
		const kept = result.status === 'ok' && (result.card as GrammarCard).neighbours;
		expect(kept).toHaveLength(1);
		expect(logError).toHaveBeenCalledWith(
			'target-practice/lookup/card',
			expect.any(Error),
			expect.objectContaining({
				dropped: expect.arrayContaining([expect.stringMatching(/^attachment/)])
			})
		);
	});

	it('keeps the card with the reviewer’s corrected form line, and logs the correction', async () => {
		modelSays(wire(), {
			...passing,
			formSound: false,
			formWhy: 'wrong linking word',
			formFix: 'Plain verb + かどうか.'
		});
		const result = await lookupCard(supabase, 7, confirmed);
		expect(result).toMatchObject({ status: 'ok', card: { form: 'Plain verb + かどうか.' } });
		expect(callClaudeMock).toHaveBeenCalledTimes(2);
		expect(logError).toHaveBeenCalledWith(
			'target-practice/lookup/card',
			expect.any(Error),
			expect.objectContaining({ dropped: [expect.stringMatching(/^form line corrected/)] })
		);
	});

	it('keeps a field the writer left unusable out of the card and logs it', async () => {
		const bad = wire();
		bad.result.card.register = { level: 'rude', medium: 'spoken' };
		modelSays(bad, { ...passing });
		const result = await lookupCard(supabase, 7, confirmed);
		expect(result).toMatchObject({ status: 'ok', card: { register: null } });
		expect(logError).toHaveBeenCalledWith(
			'target-practice/lookup/card',
			expect.any(Error),
			expect.objectContaining({ dropped: [expect.stringMatching(/^register/)] })
		);
	});

	describe('when the review disputes the core', () => {
		const disputed = { ...passing, ruleSound: false, ruleProblem: 'The rule is wrong.' };

		afterEach(() => vi.restoreAllMocks());

		it('writes the card again with the reviewer’s reason, and returns it if the second review passes', async () => {
			const parse = modelSaysInOrder(wire(), disputed, wire(), passing);
			expect(await lookupCard(supabase, 7, confirmed)).toEqual({ status: 'ok', card });
			expect(callClaudeMock.mock.calls.map((c) => c[0].kind)).toEqual([
				'lookup',
				'ceiling',
				'lookup',
				'ceiling'
			]);
			expect(parse.mock.calls[0][0].messages[0].content).not.toContain('reviewer rejected');
			expect(parse.mock.calls[2][0].messages[0].content).toContain(
				'A reviewer rejected an earlier attempt at this card: The rule is wrong.'
			);
			expect(logError).toHaveBeenCalledWith(
				'target-practice/lookup/card',
				expect.any(Error),
				expect.objectContaining({
					problem: 'The rule is wrong.',
					attempt: 1,
					retried: true
				})
			);
		});

		it('fails the card, as any malformed one, when the second attempt is disputed too', async () => {
			modelSaysInOrder(wire(), disputed, wire(), {
				...passing,
				ruleSound: false,
				ruleProblem: 'Still wrong.'
			});
			await expect(lookupCard(supabase, 7, confirmed)).rejects.toSatisfy((e) =>
				isHttpError(e, 502)
			);
			expect(callClaudeMock).toHaveBeenCalledTimes(4);
			expect(logError).toHaveBeenCalledWith(
				'target-practice/lookup/card',
				expect.any(Error),
				expect.objectContaining({ problem: 'Still wrong.', attempt: 2, retried: false })
			);
		});

		it('does not write it a third time', async () => {
			modelSaysInOrder(wire(), disputed, wire(), disputed, wire(), passing);
			await expect(lookupCard(supabase, 7, confirmed)).rejects.toSatisfy((e) =>
				isHttpError(e, 502)
			);
			expect(callClaudeMock).toHaveBeenCalledTimes(4);
		});

		it('shrinks the retry’s timeouts to what is left of the route’s time', async () => {
			// 20s gone: 35s left, split 45% / 55%.
			vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(20_000);
			modelSaysInOrder(wire(), disputed, wire(), passing);
			await lookupCard(supabase, 7, confirmed);
			const timeouts = callClaudeMock.mock.calls.map((c) => c[0].timeoutMs);
			expect(timeouts).toEqual([25_000, 30_000, 15_750, 19_250]);
		});

		it('fails at once, without a second write, when too little time is left', async () => {
			vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(30_000);
			modelSaysInOrder(wire(), disputed);
			await expect(lookupCard(supabase, 7, confirmed)).rejects.toSatisfy((e) =>
				isHttpError(e, 502)
			);
			expect(callClaudeMock).toHaveBeenCalledTimes(2);
			expect(logError).toHaveBeenCalledWith(
				'target-practice/lookup/card',
				expect.any(Error),
				expect.objectContaining({ problem: 'The rule is wrong.', retried: false })
			);
		});

		it('retries when no use survives the review, too', async () => {
			const noUse = { ...passing, uses: [{ n: 1, ok: false, why: 'not a use' }] };
			modelSaysInOrder(wire(), noUse, wire(), passing);
			expect(await lookupCard(supabase, 7, confirmed)).toEqual({ status: 'ok', card });
		});
	});

	it('keeps the card without the drill-keying fields when the review cannot run', async () => {
		modelSays(wire(), () => {
			throw new Anthropic.AnthropicError('boom');
		});
		const result = await lookupCard(supabase, 7, confirmed);
		expect(result).toMatchObject({
			status: 'ok',
			card: { uses: card.uses, attachment: null, neighbours: [], variants: [], register: null }
		});
		expect(logError).toHaveBeenCalled();
	});

	it('reports a usage cap on the review as the normal limit outcome', async () => {
		modelSays(wire(), () => {
			throw new UsageCapError('cap_reached', 'ceiling', new Date('2026-10-18T00:00:00Z'));
		});
		expect(await lookupCard(supabase, 7, confirmed)).toMatchObject({
			status: 'limit',
			reason: 'cap_reached'
		});
	});
});
