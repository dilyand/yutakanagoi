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
const plan = (wrong: string, n = 1, mistake: FixPlan['mistake'] = 'target', pick = 0): FixPlan => ({
	n,
	senseId: 1,
	error: pattern(wrong),
	mistake,
	pick
});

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

describe('where the mistake is', () => {
	it('is never on the target in both items that are played', () => {
		const verb = errorCandidates('掛ける', 'かける', 'ichidan');
		const seen = new Set<string>();
		for (let seed = 1; seed <= 200; seed++) {
			const kinds = planFix(card('掛ける', 'かける', 'to hang'), verb, seeded(seed)).map(
				(p) => p.mistake
			);
			expect(kinds.slice(0, 2)).not.toEqual(['target', 'target']);
			kinds.forEach((k) => seen.add(k));
		}
		expect([...seen].sort()).toEqual(['other', 'particle', 'target']);
	});
});

describe('a mistake in a particle', () => {
	const parts = ['先生が/せんせいが', '論文を/ろんぶんを', '厳しかったです。/きびしかったです。'];
	const written = (extra: Partial<RawFix> = {}): RawFix => ({
		...raw(parts),
		particlePart: '論文を',
		...extra
	});
	const build = (pick = 0, extra: Partial<RawFix> = {}) =>
		checkFix([plan('厳しいでした', 1, 'particle', pick)], [written(extra)], []);

	it('swaps the particle, leaves the target right and keeps the original as the key', () => {
		const item = build().candidates[0].item;
		expect(item.mistake).toBe('particle');
		expect(brokenSentence(item)).toBe('先生が論文に厳しかったです。');
		expect(item.chunks[2].text).toBe('厳しかったです。');
		expect(item.chunks[1].kana).toBe('ろんぶんに');
		expect(item.wrong).toBe(1);
		expect(item.key.text).toBe('論文を');
		expect(item.broken).toBe('に');
		expect(item.why).toContain('「を」');
		expect(gradeFix(item, 'を')).toBe('correct');
		expect(gradeFix(item, 'ろんぶんを')).toBe('correct');
		expect(gradeFix(item, '論文に')).toBe('unchanged');
	});

	it('picks another swap when asked to', () => {
		expect(brokenSentence(build(1).candidates[0].item)).toContain('論文で');
	});

	it('needs a particle part the sentence really has, and not the target', () => {
		expect(build(0, { particlePart: '' }).dropped[0].reason).toBe('no_particle_part');
		expect(build(0, { particlePart: '先生' }).dropped[0].reason).toContain('particle_part');
		expect(build(0, { particlePart: '厳しかったです。' }).dropped[0].reason).toBe(
			'particle_part_is_target'
		);
		const noun = raw(['先生は/せんせいは', '論文/ろんぶん', '厳しかったです。/きびしかったです。']);
		expect(
			checkFix([plan('厳しいでした', 1, 'particle')], [{ ...noun, particlePart: '先生は' }], [])
				.dropped[0].reason
		).toContain('particle_unknown');
	});
});

describe('a mistake in a second word', () => {
	const verb = errorCandidates('取る', 'とる', 'godan_ru');
	const parts = ['論文を/ろんぶんを', '取って/とって', '厳しかったです。/きびしかったです。'];
	const written = (extra: Partial<RawFix> = {}): RawFix => ({
		...raw(parts),
		otherBase: '取る',
		otherBaseKana: 'とる',
		otherForm: 'te',
		...extra
	});
	const build = (extra: Partial<RawFix> = {}, others = verb) =>
		checkFix([plan('厳しいでした', 1, 'other')], [written(extra)], [], new Map([[1, others]]));

	it('breaks the other word from the table and leaves the target right', () => {
		const item = build().candidates[0].item;
		expect(item.mistake).toBe('other');
		expect(brokenSentence(item)).toBe('論文を取りて厳しかったです。');
		expect(item.chunks[2].text).toBe('厳しかったです。');
		expect(item.wrong).toBe(1);
		expect(item.key.text).toBe('取って');
		expect(item.why).toContain('取って');
		expect(gradeFix(item, '取って')).toBe('correct');
		expect(gradeFix(item, '取りて')).toBe('unchanged');
	});

	it('drops what the table has no mistake for', () => {
		expect(build({ otherForm: 'nai' }).dropped[0].reason).toContain('other_word');
		expect(build({}, []).dropped[0].reason).toContain('other_word');
		expect(build({ otherForm: '' }).dropped[0].reason).toContain('other_word');
	});

	it('drops a second word that is not in the sentence in that form, or is the target', () => {
		const elsewhere = raw([
			'論文を/ろんぶんを',
			'持って/もって',
			'厳しかったです。/きびしかったです。'
		]);
		expect(
			checkFix(
				[plan('厳しいでした', 1, 'other')],
				[{ ...elsewhere, otherForm: 'te' }],
				[],
				new Map([[1, verb]])
			).dropped[0].reason
		).toContain('missing_other_form');
		const into = errorCandidates('厳しい', 'きびしい', 'i_adjective').filter(
			(e) => e.formId === 'past'
		);
		expect(
			checkFix(
				[plan('厳しいでした', 1, 'other')],
				[written({ otherForm: 'past' })],
				[],
				new Map([[1, into]])
			).dropped[0].reason
		).toMatch(/other_overlaps_target|missing_other_form/);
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

describe('applyChecked for a changed sentence', () => {
	const parts = ['先生が/せんせいが', '論文を/ろんぶんを', '厳しかったです。/きびしかったです。'];
	const candidates = () =>
		checkFix(
			[plan('厳しいでした', 1, 'particle'), plan('厳しいでした', 2, 'target')],
			[{ ...raw(parts, 1), particlePart: '論文を' }, raw(['昔の/むかしの', ...PAST.slice(1)], 2)],
			[]
		).candidates;
	const verdict = (item: number, brokenOk: boolean, why = '') => ({
		item,
		natural: true,
		faithful: true,
		brokenOk,
		why,
		note: ''
	});

	it('drops a changed sentence the checker does not call certainly wrong', () => {
		const { kept, dropped } = applyChecked(candidates(), [verdict(1, false), verdict(2, false)]);
		expect(kept.map((c) => c.n)).toEqual([2]);
		expect(dropped.map((d) => d.n)).toEqual([1]);
	});

	it("uses the checker's reason for a particle, and the table's for the rest", () => {
		const { kept } = applyChecked(candidates(), [
			verdict(1, true, 'を marks what is being written about.'),
			verdict(2, true, 'ignored')
		]);
		expect(kept[0].item.why).toBe('を marks what is being written about.');
		expect(kept[1].item.why).toContain('厳しい');
		const plain = applyChecked(candidates(), [verdict(1, true), verdict(2, true)]).kept[0];
		expect(plain.item.why).toContain('「を」');
	});
});

describe('fixSet and the target', () => {
	const candidate = (n: number, mistake: FixPlan['mistake']) =>
		({ n, item: { id: `f${n}`, mistake } }) as unknown as Parameters<typeof fixSet>[0][number];

	it('brings in a mistake elsewhere when the played items are both on the target', () => {
		const set = fixSet([
			candidate(1, 'target'),
			candidate(2, 'target'),
			candidate(3, 'target'),
			candidate(4, 'particle')
		]);
		expect(set.items.map((i) => i.id)).toEqual(['f1', 'f4']);
		expect(set.spares.map((i) => i.id)).toEqual(['f2', 'f3']);
	});

	it('leaves the order alone when it is already mixed, or when nothing else survived', () => {
		const mixed = fixSet([candidate(1, 'target'), candidate(2, 'other'), candidate(3, 'target')]);
		expect(mixed.items.map((i) => i.id)).toEqual(['f1', 'f2']);
		const all = fixSet([candidate(1, 'target'), candidate(2, 'target'), candidate(3, 'target')]);
		expect(all.items.map((i) => i.id)).toEqual(['f1', 'f2']);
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
			brokenOk: true,
			why: '',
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
