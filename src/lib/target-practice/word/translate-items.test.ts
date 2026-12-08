import { describe, expect, it } from 'vitest';
import { applyComposeChecks, composeSets } from './compose';
import {
	answerStems,
	checkTranslate,
	gradeTranslate,
	translateGradeInput,
	usesWord
} from './translate-items';
import type { RawTranslate } from './translate-items';
import { card, entry } from './test-support';

const strict = card('厳しい', 'きびしい', 'severe');
const plan = [1, 2, 3, 4].map((n) => ({ n, senseId: 1, form: '厳しい' }));

function raw(n: number, extra: Partial<RawTranslate> = {}): RawTranslate {
	return {
		n,
		sentence: `${n}番の先生は厳しい。`,
		kana: `${n}ばんのせんせいはきびしい。`,
		english: `Teacher ${n} is strict.`,
		variants: [`${n}番の先生は厳しいです。`, `${n}番の先生はこわい。`],
		...extra
	};
}

const needs = answerStems(strict, entry(1, '厳しい', 'きびしい', ['adj-i'], ['severe']));

describe('answerStems', () => {
	it('drops the ending of an inflecting word, in each spelling', () => {
		expect(needs).toEqual(['厳し', 'きびし']);
		const verb = card('掛ける', 'かける', 'to hang');
		expect(
			answerStems(verb, entry(2, ['掛ける', '懸ける'], 'かける', ['v1'], ['to hang']))
		).toEqual(['掛け', 'かけ', '懸け']);
	});

	it('keeps a noun whole, and checks nothing for する and 来る', () => {
		const noun = card('締め切り', 'しめきり', 'deadline');
		expect(answerStems(noun, entry(3, '締め切り', 'しめきり', ['n'], ['deadline']))).toEqual([
			'締め切り',
			'しめきり'
		]);
		const come = card('来る', 'くる', 'to come');
		expect(answerStems(come, entry(4, '来る', 'くる', ['vk'], ['to come']))).toEqual([]);
		expect(usesWord([], 'なんでも')).toBe(true);
	});
});

describe('translate items', () => {
	it('keeps the other translations that use the word', () => {
		const { candidates } = checkTranslate(strict, plan, [raw(1)], needs, []);
		expect(candidates[0].versions).toEqual(['1番の先生は厳しいです。']);
		expect(candidates[0].item.accepted).toHaveLength(3);
	});

	it('settles an exact answer, turns away one without the word, and sends the rest on', () => {
		const { item } = checkTranslate(strict, plan, [raw(1)], needs, []).candidates[0];
		expect(gradeTranslate(item, '1番の先生は厳しい')).toBe('correct');
		expect(gradeTranslate(item, '1番の先生はこわい')).toBe('missing_word');
		expect(gradeTranslate(item, 'あの先生はきびしすぎる')).toBe('check');
		expect(translateGradeInput(item, 'x')).toMatchObject({
			mode: 'typed',
			splitCorrection: true,
			cue: 'Teacher 1 is strict.'
		});
	});

	it('drops what the checker doubts, and the versions it rejects', () => {
		const { candidates } = checkTranslate(
			strict,
			plan,
			[1, 2, 3, 4].map((n) => raw(n)),
			needs,
			[]
		);
		const ok = { natural: true, faithful: true, oneMeaning: true, badVersions: [], note: '' };
		const { kept, dropped } = applyComposeChecks(candidates, [
			{ item: 1, ...ok, badVersions: [1] },
			{ item: 2, ...ok, faithful: false },
			{ item: 3, ...ok }
		]);
		expect(dropped.map((d) => d.n)).toEqual([2, 4]);
		expect(kept[0].item.accepted).toEqual(['1番の先生は厳しい。', '1ばんのせんせいはきびしい。']);
		const sets = composeSets([...kept, kept[0]]);
		expect(sets.translate.items).toHaveLength(2);
		expect(sets.translate.spares[0].spare).toBe(true);
		expect(sets.tiles).toEqual({ items: [], spares: [] });
	});
});
