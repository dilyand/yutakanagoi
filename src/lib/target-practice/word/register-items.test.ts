import { describe, expect, it } from 'vitest';
import type { DictionaryEntry } from '../dictionary';
import {
	REGISTER_RULES,
	applyRegisterChecks,
	checkRegister,
	diffSpans,
	planRegister,
	registerSenses,
	registerSet,
	shownRegister
} from './register-items';
import type { RawRegister, RegisterSense } from './register-items';
import { answerStems } from './translate-items';
import { card, entry, seeded } from './test-support';

function tagged(
	spelling: string,
	reading: string,
	pos: string[],
	misc: string[],
	gloss: string
): DictionaryEntry {
	return entry(1, spelling, reading, pos, [gloss], { misc });
}

describe('registerSenses', () => {
	it('finds the card sense whose dictionary sense carries a usable tag', () => {
		const e = tagged('伺う', 'うかがう', ['v5u', 'vt'], ['hum'], 'to call on');
		const c = card('伺う', 'うかがう', 'to call on');
		expect(registerSenses(c, e)).toEqual([{ senseId: 1, gloss: 'to call on', tag: 'hum' }]);
	});

	it('gives hon and hum the priority over a second tag, and ignores tags that are not register', () => {
		const e = tagged('お願いします', 'おねがいします', ['exp'], ['pol', 'hum'], 'please');
		expect(registerSenses(card('お願いします', 'おねがいします', 'please'), e)[0].tag).toBe('hum');
		const none = tagged('走る', 'はしる', ['v5r'], ['uk'], 'to run');
		expect(registerSenses(card('走る', 'はしる', 'to run'), none)).toEqual([]);
	});

	it('leaves out grammar fragments for informal tags and nouns for the polite tag', () => {
		const fragment = tagged('てる', 'てる', ['exp'], ['col'], 'to be ...-ing');
		expect(registerSenses(card('てる', 'てる', 'to be ...-ing'), fragment)).toEqual([]);
		const polNoun = tagged('お茶', 'おちゃ', ['n'], ['pol'], 'tea');
		expect(registerSenses(card('お茶', 'おちゃ', 'tea'), polNoun)).toEqual([]);
		const polExp = tagged('畏まりました', 'かしこまりました', ['exp'], ['pol', 'uk'], 'certainly');
		expect(
			registerSenses(card('畏まりました', 'かしこまりました', 'certainly'), polExp)
		).toHaveLength(1);
		const adj = tagged('やばい', 'やばい', ['adj-i'], ['col'], 'dangerous');
		expect(registerSenses(card('やばい', 'やばい', 'dangerous'), adj)[0].tag).toBe('col');
	});

	it('finds nothing without an entry or when the tag is on a sense the card does not cover', () => {
		expect(registerSenses(card('伺う', 'うかがう', 'to call on'), null)).toEqual([]);
		const e = tagged('伺う', 'うかがう', ['v5u'], ['hum'], 'to call on');
		expect(registerSenses(card('伺う', 'うかがう', 'something else'), e)).toEqual([]);
	});
});

describe('planRegister', () => {
	const col: RegisterSense = { senseId: 1, gloss: 'dangerous', tag: 'col' };

	it('asks for three scenes, alternating the polarity when the tag allows both', () => {
		const plan = planRegister([{ ...col, tag: 'hum' }], seeded());
		expect(plan.map((p) => p.n)).toEqual([1, 2, 3]);
		expect(plan[0].polarity).not.toBe(plan[1].polarity);
		for (const p of plan) {
			expect(REGISTER_RULES.hum.scenes[p.polarity]).toContain(p.scene);
		}
	});

	it('asks for the first tagged sense for the pairs that would be played, another for the extra', () => {
		const senses: RegisterSense[] = [
			col,
			{ senseId: 2, gloss: 'awful', tag: 'sl' },
			{ senseId: 3, gloss: 'crazy', tag: 'sl' }
		];
		for (let seed = 1; seed <= 10; seed++) {
			const plan = planRegister(senses, seeded(seed));
			expect(plan.map((p) => p.senseId).slice(0, 2)).toEqual([1, 1]);
			expect([2, 3]).toContain(plan[2].senseId);
			expect(plan[2].tag).toBe('sl');
		}
		// One tagged sense: all three use it.
		expect(new Set(planRegister([col], seeded()).map((p) => p.senseId))).toEqual(new Set([1]));
	});

	it('keeps to the one polarity a tag allows', () => {
		const derog = planRegister([{ ...col, tag: 'derog' }], seeded());
		expect(new Set(derog.map((p) => p.polarity))).toEqual(new Set(['clash']));
		for (const tag of ['col', 'sl', 'fam', 'vulg'] as const) {
			const casual = planRegister([{ ...col, tag }], seeded());
			expect(new Set(casual.map((p) => p.polarity))).toEqual(new Set(['clash']));
			expect(casual.every((p) => REGISTER_RULES[tag].scenes.clash!.includes(p.scene))).toBe(true);
		}
		const pol = planRegister([{ ...col, tag: 'pol' }], seeded());
		expect(new Set(pol.map((p) => p.polarity))).toEqual(new Set(['fits']));
	});

	it('asks for nothing when no sense is tagged', () => {
		expect(planRegister([], seeded())).toEqual([]);
	});
});

describe('diffSpans', () => {
	it('returns the part of each sentence between what they share', () => {
		expect(diffSpans('明日伺います。', '明日参ります。')).toEqual({
			a: '伺い',
			b: '参り',
			shared: 5
		});
	});
});

const humble = card('伺う', 'うかがう', 'to call on');
const needs = answerStems(humble, tagged('伺う', 'うかがう', ['v5u'], ['hum'], 'to call on'));

function raw(n: number, extra: Partial<RawRegister> = {}): RawRegister {
	return {
		n,
		situation: `Case ${n}: you tell a customer you will visit their office tomorrow.`,
		withTarget: `${n}番、明日お客様の会社に伺います。`,
		withTargetKana: `${n}ばん、あしたおきゃくさまのかいしゃにうかがいます。`,
		withOther: `${n}番、明日お客様の会社にいらっしゃいます。`,
		withOtherKana: `${n}ばん、あしたおきゃくさまのかいしゃにいらっしゃいます。`,
		equivalent: 'いらっしゃる',
		...extra
	};
}

describe('checkRegister', () => {
	const sense: RegisterSense = { senseId: 1, gloss: 'to call on', tag: 'hum' };
	const plan = planRegister([sense], seeded());
	const run = (written: RawRegister[], avoid: string[] = []) =>
		checkRegister(plan, written, humble, needs, avoid, seeded(3));

	it('builds an item whose key follows the polarity, not the order shown', () => {
		const { candidates, dropped } = run([raw(1), raw(2), raw(3)]);
		expect(dropped).toEqual([]);
		for (const c of candidates) {
			const slot = plan.find((p) => p.n === c.n)!;
			const right = c.item.options.find((o) => o.correct)!;
			const usesTarget = right.text.includes('伺');
			expect(usesTarget).toBe(slot.polarity === 'fits');
			expect(c.item.kind).toBe(slot.polarity);
			expect(c.key).toBe(right.text);
			expect(c.item).toMatchObject({ drill: 'register', tag: 'hum', gloss: 'to call on' });
			expect(c.item.why).toContain('いらっしゃる');
			expect(c.item.why).toContain('humble');
			if (slot.polarity === 'fits') expect(c.item.why).toContain('honorific counterpart');
		}
	});

	it('drops a pair whose situation has Japanese in it or is missing', () => {
		expect(run([raw(1, { situation: '明日伺います、と言う。' })]).dropped[0].reason).toBe(
			'situation'
		);
		expect(run([raw(1, { situation: '' })]).dropped[0].reason).toBe('situation');
	});

	it('drops a pair with an English sentence, a bad kana line or a long sentence', () => {
		expect(run([raw(1, { withOther: 'I will go.' })]).dropped[0].reason).toBe('sentence');
		expect(run([raw(1, { withTargetKana: '明日伺います。' })]).dropped[0].reason).toBe('kana');
		expect(run([raw(1, { withTargetKana: '' })]).dropped[0].reason).toBe('kana');
		expect(run([raw(1, { withTarget: `伺います${'あ'.repeat(60)}` })]).dropped[0].reason).toBe(
			'sentence'
		);
	});

	it('drops a pair where the target is missing from its sentence or is in the other one', () => {
		expect(
			run([raw(1, { withTarget: '1番、明日お客様の会社に行きます。' })]).dropped[0].reason
		).toBe('target_missing');
		expect(
			run([raw(1, { withOther: '1番、明日お客様の会社に伺いますか。' })]).dropped[0].reason
		).toBe('other_uses_target');
		expect(run([raw(1, { equivalent: '伺う' })]).dropped[0].reason).toBe('other_uses_target');
		expect(run([raw(1, { equivalent: '' })]).dropped[0].reason).toBe('equivalent');
	});

	it('drops a pair that differs in more than one short span', () => {
		const apart = raw(1, { withOther: '来週お客様の工場にいらっしゃいます。' });
		expect(run([apart]).dropped[0].reason).toBe('not_one_span');
		const same = raw(1, { withOther: '1番、明日お客様の会社に伺います。' });
		expect(run([same]).dropped[0].reason).toBe('other_uses_target');
	});

	it('drops what was shown before and what was not written', () => {
		const seen = run(
			[raw(1)],
			['明日お客様の会社にいらっしゃいます。'.replace('明日', '1番、明日')]
		);
		expect(seen.dropped[0]).toEqual({ n: 1, reason: 'repeated' });
		expect(run([raw(1)]).dropped.map((d) => d.n)).toEqual([2, 3]);
	});
});

describe('applyRegisterChecks and the set', () => {
	const sense: RegisterSense = { senseId: 1, gloss: 'to call on', tag: 'hum' };
	const plan = planRegister([sense], seeded());
	const { candidates } = checkRegister(
		plan,
		[raw(1), raw(2), raw(3)],
		humble,
		needs,
		[],
		seeded(3)
	);
	const verdict = (item: number, extra = {}) => ({
		item,
		keyFits: true,
		otherClashes: true,
		sameButRegister: true,
		note: 'ok',
		...extra
	});

	it('keeps a pair only when the checker confirms all three counts', () => {
		const { kept, dropped } = applyRegisterChecks(candidates, [
			verdict(1),
			verdict(2, { otherClashes: false }),
			verdict(3, { sameButRegister: false })
		]);
		expect(kept.map((c) => c.n)).toEqual([1]);
		expect(dropped.map((d) => d.n)).toEqual([2, 3]);
		expect(dropped[0].reason).toContain('other clashes false');
		expect(applyRegisterChecks(candidates, []).dropped).toHaveLength(3);
		expect(
			applyRegisterChecks(candidates, [verdict(1, { keyFits: false })]).kept.map((c) => c.n)
		).toEqual([]);
	});

	it('plays one pair and keeps the next as the spare, of the same polarity if it can', () => {
		const set = registerSet(candidates);
		expect(set.items).toHaveLength(1);
		expect(set.items[0].id).toBe('g1');
		expect(set.spares).toHaveLength(1);
		expect(set.spares[0].spare).toBe(true);
		const [first, second, third] = candidates;
		// n=1 and n=3 share a polarity (they alternate), so the third is the spare.
		expect(first.item.kind).toBe(third.item.kind);
		expect(second.item.kind).not.toBe(first.item.kind);
		expect(set.spares[0].id).toBe('g3');
	});

	it('has no spare when only one pair survived, and nothing when none did', () => {
		expect(registerSet(candidates.slice(0, 1)).spares).toEqual([]);
		expect(registerSet([])).toEqual({ items: [], spares: [] });
	});

	it('lists the situation and both sentences as what was shown', () => {
		const item = registerSet(candidates).items[0];
		expect(shownRegister(item)).toHaveLength(3);
		expect(shownRegister(item)[0]).toBe(item.situation);
	});
});
