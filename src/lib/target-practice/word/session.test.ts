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
	finishWord,
	newWordSession,
	nextWordRound,
	recordWordResult,
	startWord,
	wordExtras,
	wordMisses,
	wordScore
} from './session';
import type { WordSession } from './session';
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

function started(items: ReadingItem[], spares: ReadingItem[] = []): WordSession {
	return startWord(applyItems(newWordSession(wordCard), { items, spares }));
}

const right = { outcome: 'correct' as const, answer: 'a' };
const wrong = { outcome: 'wrong' as const, answer: 'b', feedback: 'why' };

describe('loading', () => {
	it('can start only once there is something to practise', () => {
		const fresh = newWordSession(wordCard);
		expect(canStartWord(fresh)).toBe(false);
		expect(canStartWord(applyItems(fresh, { items: [], spares: [] }))).toBe(false);
		expect(canStartWord(applyItems(fresh, { items: [item('r1')], spares: [] }))).toBe(true);
	});

	it('records a failure and can reload', () => {
		const failed = applyLoadFailure(newWordSession(wordCard), 'No network.');
		expect(failed).toMatchObject({ load: 'failed', message: 'No network.' });
		expect(beginReload(failed)).toMatchObject({ load: 'pending', message: '' });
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

describe('another round', () => {
	it('keeps the card and remembers the forms asked about', () => {
		let state = started([item('r1'), item('r2')], [item('s1', 'type', true)]);
		state = recordWordResult(state, right);
		const next = nextWordRound(state);
		expect(next).toMatchObject({ round: 2, at: 'not_started', load: 'pending', card: wordCard });
		expect(next.seenForms).toEqual(['form-r1', 'form-r2']);
	});
});
