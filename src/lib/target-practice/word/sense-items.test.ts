import { describe, expect, it } from 'vitest';
import type { WordCard } from '../types';
import { applySolved, checkSense, planSense, senseSet, sentenceForms } from './sense-items';
import type { RawSense, SensePlan } from './sense-items';
import { card, entry, seeded } from './test-support';

function withSenses(count: number): WordCard {
	return {
		...card('厳しい', 'きびしい', 'severe'),
		senses: Array.from({ length: count }, (_, i) => ({
			id: i + 1,
			gloss: `sense ${i + 1}`,
			example: '例です。'
		}))
	};
}

const plan = (n: number, kind: SensePlan['kind'], form = '厳しい'): SensePlan => ({
	n,
	kind,
	senseId: n,
	form
});

const which = (n: number, sentence = `父は厳しい人${n}だ。`) => ({
	n,
	sentence,
	kana: 'ちちはきびしいひとだ。',
	english: `My father is strict ${n}.`
});

const says = (n: number, sentence = `冬は厳しい季節${n}だ。`) => ({
	...which(n, sentence),
	wrong1: { text: 'Winter is a strict teacher.', why: 'Wrong sense.' },
	wrong2: { text: 'Winter is an easy season.', why: 'The opposite.' },
	wrong3: { text: 'Summer was a hard season.', why: 'Wrong time.' }
});

const check = (plans: SensePlan[], raw: RawSense, avoid: string[] = [], senses = 3) =>
	checkSense(withSenses(senses), plans, raw, avoid, seeded());

describe('sentenceForms', () => {
	it('adds the conjugations of a word that inflects', () => {
		const forms = sentenceForms(
			card('厳しい', 'きびしい', 'severe'),
			entry(1, '厳しい', 'きびしい', ['adj-i'], ['severe'])
		);
		expect(forms).toContain('厳しい');
		expect(forms).toContain('厳しく');
	});

	it('never asks for a negative', () => {
		const adjective = sentenceForms(
			card('厳しい', 'きびしい', 'severe'),
			entry(1, '厳しい', 'きびしい', ['adj-i'], ['severe'])
		);
		const verb = sentenceForms(
			card('掛ける', 'かける', 'to hang'),
			entry(2, '掛ける', 'かける', ['v1'], ['to hang'])
		);
		expect([...adjective, ...verb].filter((f) => /な(い|かった)$/.test(f))).toEqual([]);
		expect(verb).toContain('掛けた');
	});

	it('uses the word alone for a noun, a する-noun, or with no entry', () => {
		const noun = card('準備', 'じゅんび', 'preparation');
		const suru = entry(1, '準備', 'じゅんび', ['n', 'vs'], ['preparation']);
		expect(sentenceForms(noun, suru)).toEqual(['準備']);
		expect(sentenceForms(noun, null)).toEqual(['準備']);
	});
});

describe('planSense', () => {
	it('asks two "which" and one "says" of three or more senses, plus a spare', () => {
		const plans = planSense(withSenses(4), ['厳しい', '厳しく'], seeded());
		expect(plans.map((p) => p.kind)).toEqual(['which', 'which', 'says', 'which']);
		expect(new Set(plans.map((p) => p.senseId)).size).toBe(4);
		expect(new Set(plans.map((p) => p.form))).toEqual(new Set(['厳しい', '厳しく']));
	});

	it('asks only "says" of one or two senses: three items for two, two for one', () => {
		const two = planSense(withSenses(2), ['厳しい'], seeded());
		expect(two.map((p) => p.kind)).toEqual(['says', 'says', 'says', 'says']);
		const one = planSense(withSenses(1), ['厳しい'], seeded());
		expect(one.map((p) => p.kind)).toEqual(['says', 'says', 'says']);
	});
});

describe('checkSense', () => {
	it('builds a "which" item with the card senses and a "says" item with four readings', () => {
		const { candidates, dropped } = check([plan(1, 'which'), plan(2, 'says')], {
			which: [which(1)],
			says: [says(2)]
		});
		expect(dropped).toEqual([]);
		const [first, second] = candidates.map((c) => c.item);
		expect(first.options).toEqual([
			{ text: 'sense 1', correct: true },
			{ text: 'sense 2', correct: false },
			{ text: 'sense 3', correct: false }
		]);
		expect(second.options).toHaveLength(4);
		expect(second.options.find((o) => o.correct)?.text).toBe(second.english);
	});

	it('drops what is missing, lacks the form, has a bad line or repeats', () => {
		const bad: [string, RawSense][] = [
			['not_written', { which: [], says: [] }],
			['missing_form', { which: [which(1, '父は優しい人だ。')], says: [] }],
			['kana', { which: [{ ...which(1), kana: '父は' }], says: [] }],
			['english', { which: [{ ...which(1), english: '父' }], says: [] }],
			['repeated_sentence', { which: [which(1, 'もう厳しい。')], says: [] }]
		];
		for (const [reason, raw] of bad) {
			const result = check([plan(1, 'which')], raw, ['もう厳しい']);
			expect(result.candidates).toEqual([]);
			expect(result.dropped[0].reason).toContain(reason);
		}
	});

	it('drops a "says" item whose options are not four different English readings', () => {
		const copy = { ...says(1), wrong1: { text: says(1).english, why: 'Same.' } };
		const blank = { ...says(1), wrong2: { text: 'Fine.', why: ' ' } };
		expect(check([plan(1, 'says')], { which: [], says: [copy] }).dropped[0].reason).toBe(
			'duplicate_options'
		);
		expect(check([plan(1, 'says')], { which: [], says: [blank] }).dropped[0].reason).toBe(
			'wrong_option'
		);
	});
});

describe('applySolved', () => {
	const { candidates } = check([plan(1, 'which'), plan(2, 'which'), plan(3, 'which')], {
		which: [which(1), which(2), which(3)],
		says: []
	});
	const solved = (item: number, defensible: number[], natural = true) => ({
		item,
		defensible,
		natural,
		note: ''
	});

	it('keeps only a natural item whose key alone is accepted', () => {
		const { kept, dropped } = applySolved(candidates, [
			solved(1, [1]),
			solved(2, [2, 3]),
			solved(3, [3], false)
		]);
		expect(kept.map((c) => c.n)).toEqual([1]);
		expect(dropped.map((d) => d.n)).toEqual([2, 3]);
	});

	it('drops what the solver did not answer or answered differently', () => {
		const { kept } = applySolved(candidates, [solved(1, [2]), solved(2, [])]);
		expect(kept).toEqual([]);
	});

	it('lets a spare stand in, and marks what is left over as the spare', () => {
		const three = senseSet(withSenses(3), candidates);
		expect(three.items.map((i) => i.id)).toEqual(['m1', 'm2', 'm3']);
		expect(three.spares).toEqual([]);
		const one = senseSet(withSenses(1), candidates);
		expect(one.items.map((i) => i.id)).toEqual(['m1', 'm2']);
		expect(one.spares).toMatchObject([{ id: 'm3', spare: true }]);
	});
});
