import { describe, expect, it } from 'vitest';
import { applyGrammarReview, describeAttachment, withoutUnreviewedFields } from './grammar-review';
import type { GrammarReview } from './grammar-review';
import { grammarKakadouka } from './fixtures';
import type { GrammarCard } from './types';

const card = grammarKakadouka.card as GrammarCard;
const pass = (n: number) => ({ n, ok: true, why: '' });
const allPass: GrammarReview = {
	coreSound: true,
	coreProblem: '',
	uses: [pass(1)],
	neighbours: [pass(1), pass(2)],
	attachmentOk: true,
	attachmentWhy: '',
	registerOk: true,
	registerWhy: '',
	variants: [pass(1)],
	restrictions: []
};

describe('describeAttachment', () => {
	it('shows each listed host class as sentences built from sample words', () => {
		const lines = describeAttachment(card.target, card.attachment!);
		expect(lines).toEqual([
			'verb (plain): 食べるかどうか / 食べたかどうか / 食べないかどうか / 食べなかったかどうか',
			'い-adjective (plain): 高いかどうか / 高かったかどうか / 高くないかどうか / 高くなかったかどうか',
			'な-adjective (stem): 静かかどうか',
			'noun (stem): 学生かどうか'
		]);
	});

	it('shows an insert, a stem and a class the pattern does not follow', () => {
		const lines = describeAttachment('〜のに', {
			verb: { connector: 'masu_stem', insert: '' },
			iAdjective: { connector: 'stem', insert: '' },
			naAdjective: { connector: 'stem', insert: 'な' },
			noun: null
		});
		expect(lines).toEqual([
			'verb (masu_stem): 食べのに',
			'い-adjective (stem): 高のに',
			'な-adjective (stem, insert な): 静かなのに',
			'noun: does not attach'
		]);
	});

	it('uses the engine for named forms', () => {
		const lines = describeAttachment('〜ば', {
			verb: { connector: 'volitional', insert: '' },
			iAdjective: { connector: 'adverbial', insert: '' },
			naAdjective: null,
			noun: null
		});
		expect(lines[0]).toBe('verb (volitional): 食べようば');
		expect(lines[1]).toBe('い-adjective (adverbial): 高くば');
	});
});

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

	it('counts a position without a verdict as not passed', () => {
		const outcome = applyGrammarReview(card, { ...allPass, neighbours: [pass(1)] });
		expect(outcome.ok && outcome.card.neighbours).toHaveLength(1);
		expect(outcome.ok && outcome.dropped[0]).toMatch(/not reviewed/);
	});

	it('fails the card when the core is disputed or no use survives', () => {
		expect(
			applyGrammarReview(card, { ...allPass, coreSound: false, coreProblem: 'Wrong rule.' })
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
		expect(stripped).toMatchObject({
			attachment: null,
			register: null,
			neighbours: [],
			variants: [],
			restrictions: []
		});
	});
});
