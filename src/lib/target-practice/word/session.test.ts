import { describe, expect, it } from 'vitest';
import type { ReadingItem, ReadingKind } from './reading-items';
import {
	COMEBACK_GAP,
	MAX_COMEBACKS,
	applyItems,
	applyLoadFailure,
	beginReload,
	canStartWord,
	currentWordItem,
	drillsIn,
	finishWord,
	newWordSession,
	nextWordRound,
	recordWordResult,
	startWord,
	wordLoadState,
	wordExtras,
	wordMisses,
	wordScore
} from './session';
import type { WordDrill, WordItem, WordSession } from './session';
import type { SenseItem } from './sense-items';
import { card } from './test-support';

const wordCard = card('厳しい', 'きびしい', 'severe');

function item(id: string, kind: ReadingKind = 'type', spare = false): ReadingItem {
	return {
		id,
		drill: 'reading',
		kind,
		form: `form-${id}`,
		prompt: id,
		answer: id,
		accepted: [id],
		options: [],
		...(spare ? { spare } : {})
	};
}

/** A session with both sets in: `items` as reading, any sense items first. */
function loaded(items: WordItem[], spares: WordItem[] = []): WordSession {
	const of = (list: WordItem[], drill: WordDrill) => list.filter((i) => i.drill === drill);
	return (['reading', 'sense'] as const).reduce(
		(state, drill) =>
			applyItems(state, drill, { items: of(items, drill), spares: of(spares, drill) }),
		newWordSession(wordCard)
	);
}

function started(items: WordItem[], spares: WordItem[] = []): WordSession {
	return startWord(loaded(items, spares));
}

function meaning(id: string, spare = false): SenseItem {
	return {
		id,
		drill: 'sense',
		kind: 'says',
		sentence: `${id}の文`,
		kana: `${id}のぶん`,
		focus: id,
		english: id,
		senseId: 1,
		options: [{ text: id, correct: true }],
		...(spare ? { spare } : {})
	};
}

const right = { outcome: 'correct' as const, answer: 'a' };
const wrong = { outcome: 'wrong' as const, answer: 'b', feedback: 'why' };

describe('loading', () => {
	const nothing = { items: [], spares: [] };

	it('can start only once both sets are in and there is something to practise', () => {
		const fresh = newWordSession(wordCard);
		const half = applyItems(fresh, 'reading', { items: [item('r1')], spares: [] });
		expect(canStartWord(half)).toBe(false);
		expect(wordLoadState(half)).toBe('pending');
		expect(canStartWord(applyItems(half, 'sense', nothing))).toBe(true);
		expect(canStartWord(loaded([]))).toBe(false);
	});

	it('records a failure and reloads only what failed', () => {
		const ready = applyItems(newWordSession(wordCard), 'reading', nothing);
		const failed = applyLoadFailure(ready, 'sense', 'No network.');
		expect(wordLoadState(failed)).toBe('failed');
		expect(failed.message).toBe('No network.');
		const again = beginReload(failed);
		expect(drillsIn(again, 'pending')).toEqual(['sense']);
		expect(again.message).toBe('');
	});

	it('plays sense in context first, whichever set arrives first', () => {
		const state = started([item('r1'), meaning('m1'), meaning('m2')]);
		expect(state.queue).toEqual(['m1', 'm2', 'r1']);
	});
});

describe('playing', () => {
	it('walks the items and finishes', () => {
		let state = started([item('r1'), item('r2')]);
		expect(currentWordItem(state)?.id).toBe('r1');
		state = recordWordResult(state, right);
		state = recordWordResult(state, wrong);
		expect(state.at).toBe('done');
		expect(wordScore(state)).toEqual({ correct: 1, total: 2 });
		expect(wordMisses(state).map((m) => [m.item.id, m.feedback])).toEqual([['r2', 'why']]);
	});

	it('brings a spare of the same kind back after a miss', () => {
		const state = recordWordResult(
			started(
				['r1', 'r2', 'r3', 'r4'].map((id) => item(id)),
				[item('s1', 'spell', true), item('s2', 'type', true)]
			),
			wrong
		);
		expect(state.queue).toEqual(['r1', 'r2', 'r3', 's2', 'r4']);
		expect(state.queue.indexOf('s2')).toBe(1 + COMEBACK_GAP);
	});

	it('scores comebacks apart and never chains them', () => {
		let state = started([item('r1')], [item('s1', 'type', true), item('s2', 'type', true)]);
		state = recordWordResult(state, wrong);
		expect(state.queue).toEqual(['r1', 's1']);
		state = recordWordResult(state, wrong);
		expect(state.at).toBe('done');
		expect(wordScore(state)).toEqual({ correct: 0, total: 1 });
		expect(wordExtras(state)).toEqual({ correct: 0, total: 1 });
		expect(wordMisses(state)).toHaveLength(2);
	});

	it('stops bringing items back at the cap', () => {
		const ids = Array.from({ length: MAX_COMEBACKS + 2 }, (_, i) => `r${i}`);
		let state = started(
			ids.map((id) => item(id)),
			ids.map((id) => item(`s-${id}`, 'type', true))
		);
		while (state.at === 'item') state = recordWordResult(state, wrong);
		expect(state.queue).toHaveLength(ids.length + MAX_COMEBACKS);
	});

	it('can be ended early', () => {
		const state = finishWord(started([item('r1')]));
		expect(state).toMatchObject({ at: 'done', finishedEarly: true });
		expect(wordScore(state)).toEqual({ correct: 0, total: 0 });
	});
});

describe('a missed sense item', () => {
	it('brings back the sense spare, not a reading one', () => {
		const state = recordWordResult(
			started([meaning('m1'), item('r1')], [item('s1', 'type', true), meaning('m3', true)]),
			wrong
		);
		expect(state.queue).toEqual(['m1', 'r1', 'm3']);
	});
});

describe('another round', () => {
	it('keeps the card and remembers what was shown', () => {
		let state = started(
			[meaning('m1'), item('r1'), item('r2')],
			[item('s1', 'type', true), meaning('m2', true)]
		);
		state = recordWordResult(state, right);
		const next = nextWordRound(state);
		expect(next).toMatchObject({ round: 2, at: 'not_started', card: wordCard });
		expect(drillsIn(next, 'pending')).toEqual(['sense', 'reading']);
		expect(next.seenForms).toEqual(['form-r1', 'form-r2']);
		expect(next.seenSentences).toEqual(['m1の文']);
	});
});
