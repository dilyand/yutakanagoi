import { describe, expect, it } from 'vitest';
import { errorCandidates, fixClassFor, usableErrors } from './error-patterns';
import type { FixClass } from './error-patterns';

const wrongs = (
	word: string,
	reading: string,
	wordClass: FixClass,
	{ classes = [wordClass], words = [] as string[] } = {}
) =>
	usableErrors(word, errorCandidates(word, reading, wordClass), classes, new Set(words)).map(
		(e) => e.wrong
	);

describe('fixClassFor', () => {
	it('takes verbs, i-adjectives and na-adjectives', () => {
		expect(fixClassFor('取る', ['v5r'])).toBe('godan_ru');
		expect(fixClassFor('食べる', ['v1'])).toBe('ichidan');
		expect(fixClassFor('厳しい', ['adj-i'])).toBe('i_adjective');
		expect(fixClassFor('心配', ['adj-na', 'n', 'vs'])).toBe('na_adjective');
	});

	it('leaves out nouns, する-nouns and very short kana words', () => {
		expect(fixClassFor('机', ['n'])).toBeNull();
		expect(fixClassFor('準備', ['n', 'vs'])).toBeNull();
		expect(fixClassFor('いる', ['v1'])).toBeNull();
	});
});

describe('errorCandidates', () => {
	it('breaks an i-adjective the ways a learner might', () => {
		const found = errorCandidates('厳しい', 'きびしい', 'i_adjective');
		expect(found.find((e) => e.wrong === '厳しいでした')).toMatchObject({
			right: '厳しかったです',
			rightReading: 'きびしかったです',
			wrongReading: 'きびしいでした'
		});
		expect(found.find((e) => e.wrong === '厳しいだ')?.finalOnly).toBe(true);
	});

	it('reads the 行く and 来る irregulars correctly', () => {
		const iku = errorCandidates('行く', 'いく', 'godan_ku').find((e) => e.formId === 'ta');
		expect(iku).toMatchObject({ right: '行った', rightReading: 'いった' });
		const kuru = errorCandidates('来る', 'くる', 'kuru').find((e) => e.formId === 'ta');
		expect(kuru).toMatchObject({ right: '来た', rightReading: 'きた' });
	});

	it('offers no negative and no dialect past', () => {
		const verb = errorCandidates('言う', 'いう', 'godan_u');
		expect(verb.map((e) => e.wrong)).not.toContain('言うた');
		expect(verb.map((e) => e.formId)).not.toContain('nai');
	});
});

describe('usableErrors', () => {
	it('drops a candidate that is a real form of the word', () => {
		const found = wrongs('話す', 'はなす', 'godan_su');
		expect(found).not.toContain('話した');
		expect(found).toContain('話すた');
	});

	it('keeps the wrong-class error unless the dictionary gives the word that class', () => {
		expect(wrongs('食べる', 'たべる', 'ichidan')).toContain('食べった');
		const both = wrongs('かえる', 'かえる', 'ichidan', { classes: ['ichidan', 'godan_ru'] });
		expect(both).not.toContain('かえった');
	});

	it('drops a candidate that is a word of its own', () => {
		expect(wrongs('温か', 'あたたか', 'na_adjective', { words: ['温かい'] })).toEqual([]);
		expect(wrongs('静か', 'しずか', 'na_adjective')).toContain('静かい');
		// あげった could be the past of a verb あげう or あげつ.
		const found = wrongs('あげる', 'あげる', 'ichidan', { words: ['あげつ'] });
		expect(found).not.toContain('あげった');
		expect(found).toContain('あげるた');
	});
});
