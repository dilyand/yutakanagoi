import { describe, expect, it } from 'vitest';
import {
	applySituationChecks,
	checkSituation,
	checkSituationReply,
	planSituation,
	situationGradeInput,
	situationSet,
	situationTask
} from './situation-items';
import type { RawSituation } from './situation-items';
import { answerStems } from './translate-items';
import { card, entry, seeded } from './test-support';

const strict = card('厳しい', 'きびしい', 'severe');
const needs = answerStems(strict, entry(1, '厳しい', 'きびしい', ['adj-i'], ['severe']));
const plan = planSituation(strict, seeded());

function raw(n: number, extra: Partial<RawSituation> = {}): RawSituation {
	return {
		n,
		message: `${n}番：宿題は終わりそう？`,
		intent: 'Say you will not manage it by tomorrow. Keep it casual.',
		answers: ['明日までは厳しいかも。', '今日中は厳しいなあ。'],
		...extra
	};
}

describe('planSituation', () => {
	it('asks for three scenarios, the others only in case the first is dropped', () => {
		expect(plan.map((p) => p.n)).toEqual([1, 2, 3]);
		expect(plan.every((p) => p.senseId === 1)).toBe(true);
	});
});

describe('checkSituation', () => {
	it('keeps a scenario whose replies use the word, with its sense', () => {
		const { candidates, dropped } = checkSituation(
			strict,
			plan,
			[raw(1), raw(2), raw(3)],
			needs,
			[]
		);
		expect(dropped).toEqual([]);
		expect(candidates[0].item).toMatchObject({
			id: 's1',
			drill: 'situation',
			gloss: 'severe',
			examples: ['明日までは厳しいかも。', '今日中は厳しいなあ。'],
			needs
		});
	});

	it('drops replies that do not use the word, and a scenario left with none', () => {
		const some = checkSituation(
			strict,
			plan,
			[raw(1, { answers: ['無理かも。', '厳しいかも。'] })],
			needs,
			[]
		);
		expect(some.candidates[0].item.examples).toEqual(['厳しいかも。']);
		const none = checkSituation(strict, plan, [raw(1, { answers: ['無理かも。'] })], needs, []);
		expect(none.dropped).toEqual([
			{ n: 1, reason: 'no_example_uses_word' },
			{ n: 2, reason: 'not_written' },
			{ n: 3, reason: 'not_written' }
		]);
	});

	it('keeps Japanese out of the intent, so it cannot hand over wording', () => {
		const leaked = raw(1, { intent: 'Say 明日までは厳しいかも. Keep it casual.' });
		expect(checkSituation(strict, plan, [leaked], needs, []).dropped[0].reason).toBe('intent');
		// The word itself may be named.
		const named = raw(1, { intent: 'Say that 厳しい is how you feel. Keep it casual.' });
		expect(checkSituation(strict, plan, [named], needs, []).candidates).toHaveLength(1);
		expect(
			checkSituation(strict, plan, [raw(1, { intent: '' })], needs, []).dropped[0].reason
		).toBe('intent');
	});

	it('drops a scenario whose English line does not say the tone', () => {
		const none = raw(1, { intent: 'Say you will not manage it by tomorrow.' });
		expect(checkSituation(strict, plan, [none], needs, []).dropped[0].reason).toBe('tone');
		const polite = raw(1, { intent: 'Tell your boss it is hard. Keep it polite.' });
		expect(checkSituation(strict, plan, [polite], needs, []).candidates).toHaveLength(1);
	});

	it('drops a message with no Japanese, a long one, and one already seen', () => {
		expect(
			checkSituation(strict, plan, [raw(1, { message: 'Are you done?' })], needs, []).dropped[0]
				.reason
		).toBe('message');
		expect(
			checkSituation(strict, plan, [raw(1, { message: 'あ'.repeat(91) })], needs, []).dropped[0]
				.reason
		).toBe('message');
		expect(
			checkSituation(strict, plan, [raw(1)], needs, ['1番：宿題は終わりそう？']).dropped[0].reason
		).toBe('repeated_message');
	});
});

describe('applySituationChecks and the set', () => {
	const { candidates } = checkSituation(strict, plan, [raw(1), raw(2)], needs, []);
	const verdict = (item: number, extra = {}) => ({
		item,
		natural: true,
		fits: true,
		badAnswers: [],
		note: 'ok',
		...extra
	});

	it('keeps what the checker confirms, without the replies it rejects', () => {
		const { kept, dropped } = applySituationChecks(candidates, [
			verdict(1, { badAnswers: [2] }),
			verdict(2, { fits: false })
		]);
		expect(kept.map((c) => c.item.examples)).toEqual([['明日までは厳しいかも。']]);
		expect(dropped).toHaveLength(1);
	});

	it('drops one with no good reply left or no answer from the checker', () => {
		const { kept, dropped } = applySituationChecks(candidates, [
			verdict(1, { badAnswers: [1, 2] })
		]);
		expect(kept).toEqual([]);
		expect(dropped.map((d) => d.n)).toEqual([1, 2]);
	});

	it('plays one scenario and keeps no spare', () => {
		const set = situationSet(applySituationChecks(candidates, [verdict(1), verdict(2)]).kept);
		expect(set.items.map((i) => i.id)).toEqual(['s1']);
		expect(set.spares).toEqual([]);
	});
});

describe('answers and grading', () => {
	const item = checkSituation(strict, plan, [raw(1)], needs, []).candidates[0].item;

	it('turns away a reply without the word or without Japanese, and grades the rest', () => {
		expect(checkSituationReply(item, 'まだ終わらないよ。')).toBe('missing_word');
		expect(checkSituationReply(item, 'It is hard.')).toBe('short');
		expect(checkSituationReply(item, '明日までは厳しいなあ。')).toBe('check');
		expect(checkSituationReply(item, 'きびしいかも')).toBe('check');
	});

	it('is graded outright, with the tone, the message and the examples', () => {
		expect(situationTask(item)).toContain('in the sense “severe”');
		expect(situationTask(item)).toContain('Keep it casual.');
		const input = situationGradeInput(item, '厳しいかも');
		expect(input).toMatchObject({
			mode: 'use',
			free: false,
			outright: true,
			splitCorrection: true,
			expected: item.examples,
			learnerAnswer: '厳しいかも'
		});
		if (input.mode !== 'use') throw new Error('mode');
		expect(input.instruction).toContain(item.message);
		expect(input.instruction).toContain('Keep it casual.');
		expect(input.instruction).toContain('The tone named above is part of the task');
	});
});
