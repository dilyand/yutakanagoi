import { describe, expect, it } from 'vitest';
import {
	buildFreeItem,
	checkFree,
	freeForms,
	freeGradeInput,
	freeSetFor,
	freeTask,
	wrongFormProblem,
	wrongFormWhy
} from './free-items';
import { errorCandidates } from './error-patterns';
import { card, entry, seeded } from './test-support';

const strict = card('厳しい', 'きびしい', 'severe');
const strictEntry = entry(1, '厳しい', 'きびしい', ['adj-i'], ['severe']);
const noun = card('締め切り', 'しめきり', 'deadline');
const nounEntry = entry(2, '締め切り', 'しめきり', ['n'], ['deadline']);

const past = (avoid: string[] = []) => {
	// Find a seed whose pick is the past form.
	for (let seed = 1; seed < 200; seed++) {
		const item = buildFreeItem(strict, strictEntry, [], avoid, seeded(seed));
		if (item.form === '厳しかった') return item;
	}
	throw new Error('no seed picked the past form');
};

describe('freeForms', () => {
	it('is the word itself and its everyday forms for a word that inflects', () => {
		const forms = freeForms(strict, strictEntry);
		expect(forms[0]).toEqual({ surface: '厳しい', reading: 'きびしい' });
		expect(forms.map((f) => f.surface)).toEqual(
			expect.arrayContaining(['厳しかった', '厳しくない', '厳しくて'])
		);
		expect(forms.find((f) => f.surface === '厳しかった')).toMatchObject({
			reading: 'きびしかった',
			label: 'past'
		});
	});

	it('is just the word for a noun, or when there is no dictionary entry', () => {
		expect(freeForms(noun, nounEntry)).toHaveLength(1);
		expect(freeForms(strict, null)).toHaveLength(1);
	});
});

describe('buildFreeItem', () => {
	it('picks a form and a sense of the card, and carries the card’s example for it', () => {
		const item = buildFreeItem(strict, strictEntry, [], [], seeded(3));
		expect(item).toMatchObject({ drill: 'free', senseId: 1, gloss: 'severe', target: '厳しい' });
		expect(item.example).toBe('厳しいの例です。');
		expect(item.accepts).toContain(item.form);
		expect(item.accepts).toContain(item.formReading);
		expect(item.needs).toEqual(['厳し', 'きびし']);
	});

	it('prefers a form that was not asked about before', () => {
		const forms = freeForms(strict, strictEntry).map((f) => f.surface);
		const avoid = forms.slice(1);
		for (let seed = 1; seed < 20; seed++) {
			expect(buildFreeItem(strict, strictEntry, [], avoid, seeded(seed)).form).toBe('厳しい');
		}
	});

	it('uses a sense and a form at random, over a few runs', () => {
		const two = { ...strict, senses: [...strict.senses, { id: 2, gloss: 'harsh', example: 'x' }] };
		const senses = new Set(
			Array.from(
				{ length: 30 },
				(_, i) => buildFreeItem(two, strictEntry, [], [], seeded(i + 1)).senseId
			)
		);
		expect(senses).toEqual(new Set([1, 2]));
	});

	it('keeps only the table mistakes for the requested form', () => {
		const errors = errorCandidates('厳しい', 'きびしい', 'i_adjective');
		expect(past().wrong).toEqual([]); // none were passed in
		for (let seed = 1; seed <= 10; seed++) {
			const built = buildFreeItem(strict, strictEntry, errors, [], seeded(seed));
			for (const w of built.wrong) {
				expect(errors.some((e) => e.right === built.form && e.wrong === w.text)).toBe(true);
			}
		}
	});

	it('is one item and no spares', () => {
		const set = freeSetFor(strict, strictEntry, [], [], seeded(1));
		expect(set.items).toHaveLength(1);
		expect(set.spares).toEqual([]);
	});
});

describe('freeTask and the grader’s task', () => {
	it('names the form and its kind, and the meaning', () => {
		expect(freeTask(past())).toBe(
			'Write one sentence of your own using 厳しかった, the past form of 厳しい, with the meaning “severe”.'
		);
		const plain = buildFreeItem(noun, nounEntry, [], [], seeded(1));
		expect(freeTask(plain)).toBe(
			'Write one sentence of your own using 締め切り, with the meaning “deadline”.'
		);
	});

	it('is graded outright with the correction kept apart', () => {
		const input = freeGradeInput(past(), '昨日の試験は厳しかった。');
		expect(input).toMatchObject({
			mode: 'use',
			free: true,
			outright: true,
			splitCorrection: true,
			learnerAnswer: '昨日の試験は厳しかった。'
		});
		if (input.mode !== 'use') throw new Error('mode');
		expect(input.instruction).toContain('厳しかった');
		expect(input.instruction).toContain('severe');
	});
});

describe('checkFree', () => {
	const item = past();

	it('sends an answer in the requested form to the grader, in kanji or kana', () => {
		expect(checkFree(item, '昨日の試験は厳しかった。')).toBe('check');
		expect(checkFree(item, 'きのうのしけんはきびしかった。')).toBe('check');
	});

	it('counts an answer with the word in another form as a try, answered locally', () => {
		expect(checkFree(item, '先生はとても厳しいです。')).toBe('wrong_form');
		expect(wrongFormProblem(item)).toBe("This doesn't use the past form of 厳しい.");
	});

	it('does not count an answer without the word, or without a sentence', () => {
		expect(checkFree(item, '先生はとても怖かったです。')).toBe('missing_word');
		expect(checkFree(item, '厳しかった')).toBe('short');
		expect(checkFree(item, 'It was severe.')).toBe('short');
		expect(checkFree(item, '')).toBe('short');
	});

	it('checks a noun for the noun only', () => {
		const plain = buildFreeItem(noun, nounEntry, [], [], seeded(1));
		expect(checkFree(plain, '来週が締め切りです。')).toBe('check');
		expect(checkFree(plain, '来週までに出してください。')).toBe('missing_word');
		expect(wrongFormProblem(plain)).toContain('dictionary');
	});

	it('asks for nothing but a sentence from a word it has no stem for', () => {
		const come = card('来る', 'くる', 'to come');
		const comeEntry = entry(4, '来る', 'くる', ['vk'], ['to come']);
		const dictionaryForm = buildFreeItem(
			{ ...come },
			comeEntry,
			[],
			freeForms(come, comeEntry)
				.slice(1)
				.map((f) => f.surface),
			seeded(1)
		);
		expect(dictionaryForm.needs).toEqual([]);
		expect(checkFree(dictionaryForm, '友達が来る予定です。')).toBe('check');
	});
});

describe('wrongFormWhy', () => {
	it('explains a known mistake the answer contains, and nothing otherwise', () => {
		const item = {
			...past(),
			wrong: [{ text: '厳しいかった', why: 'Drop い before かった.' }]
		};
		expect(wrongFormWhy(item, '試験は厳しいかった。')).toBe('Drop い before かった.');
		expect(wrongFormWhy(item, '試験は厳しかった。')).toBeUndefined();
	});
});
