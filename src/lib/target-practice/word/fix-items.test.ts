import { describe, expect, it } from 'vitest';
import { errorCandidates } from './error-patterns';
import type { ErrorPattern } from './error-patterns';
import {
	applyChecked,
	brokenSentence,
	checkFix,
	fixGradeInput,
	fixSet,
	gradeFix,
	planFix
} from './fix-items';
import type { FixPlan, RawFix } from './fix-items';
import { card, seeded } from './test-support';

const errors = errorCandidates('厳しい', 'きびしい', 'i_adjective');
const pattern = (wrong: string): ErrorPattern => errors.find((e) => e.wrong === wrong)!;
const plan = (wrong: string, n = 1): FixPlan => ({ n, senseId: 1, error: pattern(wrong) });

/** Parts written as "text/kana"; a part with no slash is read as written. */
const raw = (parts: string[], n = 1, english = 'My old teacher was strict.'): RawFix => ({
	n,
	english,
	chunks: parts.map((p) => {
		const [text, kana = text] = p.split('/');
		return { text, kana };
	})
});

const PAST = ['昔の/むかしの', '先生は/せんせいは', '厳しかったです。/きびしかったです。'];
const build = (parts = PAST, wrong = '厳しいでした') =>
	checkFix([plan(wrong)], [raw(parts)], []).candidates[0]?.item;
const reason = (parts: string[], wrong = '厳しいでした', avoid: string[] = []) =>
	checkFix([plan(wrong)], [raw(parts)], avoid).dropped[0]?.reason;

describe('planFix', () => {
	it('asks for three sentences on three different forms', () => {
		const plans = planFix(card('厳しい', 'きびしい', 'severe'), errors, seeded());
		expect(plans.map((p) => p.n)).toEqual([1, 2, 3]);
		expect(new Set(plans.map((p) => p.error.formId)).size).toBe(3);
	});

	it('varies the kind of mistake', () => {
		const verb = errorCandidates('掛ける', 'かける', 'ichidan');
		for (let seed = 1; seed <= 20; seed++) {
			const plans = planFix(card('掛ける', 'かける', 'to hang'), verb, seeded(seed));
			const doubled = plans.filter((p) => p.error.wrong.includes('っ'));
			expect(doubled.length).toBeLessThan(plans.length);
		}
	});

	it('asks for nothing when no error is safe', () => {
		expect(planFix(card('机', 'つくえ', 'desk'), [], seeded())).toEqual([]);
	});
});

describe('checkFix', () => {
	it('breaks the part with the form and keeps the original as the key', () => {
		const item = build()!;
		expect(brokenSentence(item)).toBe('昔の先生は厳しいでした。');
		expect(item.wrong).toBe(2);
		expect(item.key).toEqual({ text: '厳しかったです。', kana: 'きびしかったです。' });
		expect(item.chunks[2].kana).toBe('きびしいでした。');
		expect(item.sentence).toBe('昔の先生は厳しかったです。');
	});

	it('merges a form the model cut in two', () => {
		const item = build([
			'昔の/むかしの',
			'先生は/せんせいは',
			'とても',
			'厳しかった/きびしかった',
			'です。'
		])!;
		expect(item.chunks.map((c) => c.text)).toEqual(['昔の', '先生は', 'とても', '厳しいでした。']);
	});

	it('does not offer a lone full stop as a part', () => {
		const item = build([
			'昔の/むかしの',
			'先生は/せんせいは',
			'厳しかったです/きびしかったです',
			'。'
		])!;
		expect(item.chunks.map((c) => c.text)).toEqual(['昔の', '先生は', '厳しいでした。']);
	});

	it('rejects a form that does not start its part or has something else attached', () => {
		expect(
			reason(['昔の/むかしの', '先生は厳しかったです。/せんせいはきびしかったです。'])
		).toContain('missing_form');
		expect(
			reason(['昔の/むかしの', '先生は/せんせいは', '厳しかったですって。/きびしかったですって。'])
		).toContain('attached');
	});

	it('wants an i-adjective + だ only at the very end', () => {
		const mid = ['先生は/せんせいは', '厳しい/きびしい', '人です。/ひとです。'];
		expect(reason(mid, '厳しいだ')).toContain('attached');
		const end = ['うちの', '先生は/せんせいは', '厳しい。/きびしい。'];
		expect(brokenSentence(build(end, '厳しいだ')!)).toBe('うちの先生は厳しいだ。');
	});

	it('rejects too few parts, a wrong reading and a repeated sentence', () => {
		expect(reason(['先生は/せんせいは', '厳しかったです。/きびしかったです。'])).toBe(
			'too_few_parts'
		);
		expect(
			reason(['昔の/むかしの', '先生は/せんせいは', '厳しかったです。/こわかったです。'])
		).toContain('form_kana');
		expect(reason(PAST, '厳しいでした', ['昔の先生は厳しかったです。'])).toBe('repeated_sentence');
	});
});

describe('applyChecked and fixSet', () => {
	it('keeps only confirmed sentences, two as items and the rest as spares', () => {
		const plans = [1, 2, 3, 4].map((n) => plan('厳しいでした', n));
		const written = plans.map((p) => raw([`${p.n}番の/ばんの`, ...PAST.slice(1)], p.n));
		const { candidates } = checkFix(plans, written, []);
		const verdict = (item: number, natural = true) => ({
			item,
			natural,
			faithful: true,
			note: ''
		});
		const { kept, dropped } = applyChecked(candidates, [verdict(1), verdict(2, false), verdict(3)]);
		expect(dropped.map((d) => d.n)).toEqual([2, 4]);
		expect(fixSet(kept).items.map((i) => i.id)).toEqual(['f1', 'f3']);
		expect(fixSet(candidates).spares.map((i) => i.spare)).toEqual([true, true]);
	});
});

describe('grading', () => {
	const item = build()!;

	it('accepts the part, the form alone, kana and the whole sentence', () => {
		for (const answer of [
			'厳しかったです',
			'きびしかったです',
			'昔の先生は厳しかったです',
			'むかしのせんせいはきびしかったです。'
		]) {
			expect(gradeFix(item, answer)).toBe('correct');
		}
	});

	it('does not count the part sent back as it was', () => {
		expect(gradeFix(item, '厳しいでした')).toBe('unchanged');
		expect(gradeFix(item, '昔の先生は厳しいでした。')).toBe('unchanged');
	});

	it('sends anything else to the grader, without letting it give the answer away', () => {
		expect(gradeFix(item, '厳しかった')).toBe('check');
		expect(fixGradeInput(item, '厳しかった')).toMatchObject({
			mode: 'typed',
			sentence: '昔の先生は厳しいでした。',
			learnerAnswer: '厳しかった',
			splitCorrection: true
		});
	});
});
