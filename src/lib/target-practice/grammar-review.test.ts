import { describe, expect, it } from 'vitest';
import { applyGrammarReview, withoutUnreviewedFields } from './grammar-review';
import type { GrammarReview } from './grammar-review';
import { grammarKakadouka } from './fixtures';
import type { GrammarCard } from './types';

const card = grammarKakadouka.card as GrammarCard;
const pass = (n: number) => ({ n, ok: true, why: '' });
const allPass: GrammarReview = {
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

describe('applyGrammarReview', () => {
	it('keeps the card as it is when everything passes', () => {
		expect(applyGrammarReview(card, allPass)).toEqual({ ok: true, card, dropped: [] });
	});

	it('drops a disputed field and keeps the card', () => {
		const outcome = applyGrammarReview(card, {
			...allPass,
			attachmentOk: false,
			attachmentWhy: 'な-adjective takes だ',
			neighbours: [pass(1), { n: 2, ok: false, why: 'not a real pattern' }],
			variants: [{ n: 1, ok: false, why: '' }]
		});
		expect(outcome.ok).toBe(true);
		if (!outcome.ok) return;
		expect(outcome.card.attachment).toBeNull();
		expect(outcome.card.neighbours.map((n) => n.pattern)).toEqual(['〜ても〜なくても']);
		expect(outcome.card.variants).toEqual([]);
		expect(outcome.card.uses).toEqual(card.uses);
		expect(outcome.dropped).toHaveLength(3);
	});

	it('replaces a disputed form line with the reviewer’s correction and says so', () => {
		const outcome = applyGrammarReview(card, {
			...allPass,
			formSound: false,
			formWhy: 'な-adjectives take な',
			formFix: 'Verb: dictionary form + かどうか. な-adjective: stem + かどうか (静かかどうか).'
		});
		expect(outcome.ok && outcome.card.form).toBe(
			'Verb: dictionary form + かどうか. な-adjective: stem + かどうか (静かかどうか).'
		);
		expect(outcome.ok && outcome.dropped).toEqual([expect.stringContaining('form line corrected')]);
		expect(outcome.ok && outcome.card.rule).toBe(card.rule);
	});

	it('fails the card, with the reviewer’s reason, when the form line is disputed and cannot be corrected', () => {
		const disputed = { ...allPass, formSound: false, formWhy: 'Contradicts itself.' };
		expect(applyGrammarReview(card, { ...disputed, formFix: '  ' })).toEqual({
			ok: false,
			problem: 'Contradicts itself.'
		});
		expect(applyGrammarReview(card, { ...disputed, formFix: 'x'.repeat(401) })).toMatchObject({
			ok: false
		});
	});

	it('drops a disputed model sentence and keeps the card while two remain', () => {
		const outcome = applyGrammarReview(card, {
			...allPass,
			modelSentences: [pass(1), { n: 2, ok: false, why: 'awkward particle' }, pass(3)]
		});
		expect(outcome.ok && outcome.card.modelSentences).toEqual([
			card.modelSentences[0],
			card.modelSentences[2]
		]);
		expect(outcome.ok && outcome.dropped).toEqual([
			`model sentence ${card.modelSentences[1]}: awkward particle`
		]);
	});

	it('fails the card, with the reasons, when fewer than two model sentences pass', () => {
		const outcome = applyGrammarReview(card, {
			...allPass,
			modelSentences: [pass(1), { n: 2, ok: false, why: 'awkward particle' }]
		});
		expect(outcome).toMatchObject({ ok: false });
		expect(!outcome.ok && outcome.problem).toMatch(
			/too few model sentences.*awkward particle.*not reviewed/
		);
	});

	it('drops a disputed watch-out and keeps the card', () => {
		const outcome = applyGrammarReview(card, { ...allPass, watchOutSound: false });
		expect(outcome.ok && outcome.card.watchOut).toBe('');
		expect(outcome.ok && outcome.dropped).toEqual(['watch-out: disputed']);
	});

	it('counts a position without a verdict as not passed', () => {
		const outcome = applyGrammarReview(card, { ...allPass, neighbours: [pass(1)] });
		expect(outcome.ok && outcome.card.neighbours).toHaveLength(1);
		expect(outcome.ok && outcome.dropped[0]).toMatch(/not reviewed/);
	});

	it('fails the card when the core is disputed or no use survives', () => {
		expect(
			applyGrammarReview(card, { ...allPass, ruleSound: false, ruleProblem: 'Wrong rule.' })
		).toEqual({
			ok: false,
			problem: 'Wrong rule.'
		});
		expect(
			applyGrammarReview(card, { ...allPass, uses: [{ n: 1, ok: false, why: 'ambiguous' }] })
		).toMatchObject({ ok: false });
	});
});

describe('withoutUnreviewedFields', () => {
	it('keeps the core and uses and removes what the drills would be keyed on', () => {
		const stripped = withoutUnreviewedFields(card);
		expect(stripped.uses).toEqual(card.uses);
		expect(stripped.rule).toBe(card.rule);
		expect(stripped.watchOut).toBe('');
		expect(stripped).toMatchObject({
			attachment: null,
			register: null,
			neighbours: [],
			variants: [],
			restrictions: []
		});
	});
});
