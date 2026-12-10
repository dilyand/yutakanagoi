import { describe, expect, it } from 'vitest';
import type { ReadingItem, ReadingKind } from './reading-items';
import {
	COMEBACK_GAP,
	MAX_COMEBACKS,
	applyItems,
	applyLoadFailure,
	batchesFor,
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
	rapidMisses,
	wordMisses,
	wordRapid,
	wordScore,
	wordUngraded
} from './session';
import type { WordDrill, WordItem, WordSession } from './session';
import type { FixItem } from './fix-items';
import type { SenseItem } from './sense-items';
import { freeSetFor } from './free-items';
import { card, entry, seeded } from './test-support';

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
	return (
		[
			'reading',
			'free',
			'situation',
			'sense',
			'fix',
			'collocation',
			'tiles',
			'translate',
			'register',
			'rapid'
		] as const
	).reduce(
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

/** A new session whose free sentence has come (it arrives with the reading items). */
const fresh = () =>
	(['free', 'situation'] as const).reduce(
		(state, drill) => applyItems(state, drill, { items: [], spares: [] }),
		newWordSession(wordCard)
	);

const right = { outcome: 'correct' as const, answer: 'a' };
const wrong = { outcome: 'wrong' as const, answer: 'b', feedback: 'why' };

describe('loading', () => {
	const nothing = { items: [], spares: [] };

	it('can start only once both sets are in and there is something to practise', () => {
		const fresh = newWordSession(wordCard);
		const half = applyItems(fresh, 'reading', { items: [item('r1')], spares: [] });
		expect(canStartWord(half)).toBe(false);
		expect(wordLoadState(half)).toBe('pending');
		const noFree = applyItems(half, 'sense', nothing);
		expect(canStartWord(noFree)).toBe(false);
		expect(canStartWord(applyItems(noFree, 'free', nothing))).toBe(true);
		expect(canStartWord(loaded([]))).toBe(false);
	});

	it('records a failure and reloads only what failed', () => {
		const ready = applyItems(
			applyItems(newWordSession(wordCard), 'reading', nothing),
			'free',
			nothing
		);
		const failed = applyLoadFailure(ready, 'sense', 'No network.');
		expect(wordLoadState(failed)).toBe('failed');
		expect(failed.message).toBe('No network.');
		const again = beginReload(failed);
		expect(drillsIn(again, 'pending')).toEqual([
			'sense',
			'fix',
			'collocation',
			'tiles',
			'translate',
			'register',
			'rapid',
			'situation'
		]);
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
		expect(drillsIn(next, 'pending')).toEqual([
			'sense',
			'reading',
			'fix',
			'collocation',
			'tiles',
			'translate',
			'register',
			'rapid',
			'situation',
			'free'
		]);
		expect(next.seenForms).toEqual(['form-r1', 'form-r2']);
		expect(next.seenSentences).toEqual(['m1の文']);
	});
});

describe('find and fix, which arrives late', () => {
	function broken(id: string, spare = false): FixItem {
		const part = { text: id, kana: id };
		return {
			id,
			mistake: 'target',
			drill: 'fix',
			kind: 'fix',
			english: id,
			sentence: `${id}の直した文`,
			kana: id,
			chunks: [part],
			wrong: 0,
			key: part,
			broken: id,
			accepted: [id],
			why: 'why',
			...(spare ? { spare } : {})
		};
	}
	const early = (items: WordItem[]) =>
		(
			[
				'sense',
				'reading',
				'free',
				'situation',
				'collocation',
				'tiles',
				'translate',
				'register',
				'rapid'
			] as const
		).reduce(
			(state, drill) =>
				applyItems(state, drill, { items: items.filter((i) => i.drill === drill), spares: [] }),
			newWordSession(wordCard)
		);
	const drills = (state: WordSession) =>
		state.queue.map((id) => state.items.find((i) => i.id === id)?.drill);

	it('does not hold up Start, and is skipped if it fails', () => {
		const state = early([item('r1')]);
		expect(canStartWord(state)).toBe(true);
		const failed = applyLoadFailure(state, 'fix', 'No.');
		expect(canStartWord(failed)).toBe(true);
		expect(failed.message).toBe('');
	});

	it('is mixed with the reading items, after sense in context', () => {
		const items = [meaning('m1'), item('r1'), item('r2'), item('r3')];
		const state = startWord(
			applyItems(
				early(items),
				'fix',
				{ items: [broken('f1'), broken('f2')], spares: [] },
				seeded()
			),
			seeded()
		);
		expect(drills(state)[0]).toBe('sense');
		expect(drills(state).slice(1)).toEqual(
			expect.arrayContaining(['reading', 'fix', 'reading', 'fix', 'reading'])
		);
		const order = drills(state).slice(1);
		expect(order.some((d, i) => d === 'fix' && order[i + 1] === 'fix')).toBe(false);
	});

	it('joins the unplayed part when it arrives mid-session', () => {
		let state = startWord(early([meaning('m1'), meaning('m2'), item('r1')]));
		state = applyItems(state, 'fix', { items: [broken('f1')], spares: [] }, seeded());
		expect(currentWordItem(state)?.id).toBe('m1');
		expect(state.queue.indexOf('f1')).toBeGreaterThan(state.queue.indexOf('m2'));
	});

	it('is waited for at the end, and the session finishes if it never comes', () => {
		let state = recordWordResult(startWord(early([item('r1')])), right);
		expect(state.at).toBe('waiting');
		expect(applyLoadFailure(state, 'fix', 'No.').at).toBe('done');
		expect(applyItems(state, 'fix', { items: [], spares: [] }).at).toBe('done');
		state = applyItems(state, 'fix', { items: [broken('f1')], spares: [] });
		expect(currentWordItem(state)?.id).toBe('f1');
	});

	it('does not repeat a sense sentence', () => {
		const repeat = { ...broken('f1'), sentence: 'm1の文' };
		const state = applyItems(early([meaning('m1')]), 'fix', { items: [repeat], spares: [] });
		expect(state.items.map((i) => i.id)).toEqual(['m1']);
	});

	it('leaves an answer the grader could not check out of the score', () => {
		const state = recordWordResult(started([broken('f1')], [broken('f2', true)]), {
			outcome: 'neutral',
			answer: 'a'
		});
		expect(state.queue).toEqual(['f1']);
		expect(wordScore(state)).toEqual({ correct: 0, total: 0 });
		expect(wordUngraded(state)).toBe(1);
	});
});

describe('tiles and translate, asked for together', () => {
	const made = (id: string, drill: 'tiles' | 'translate') =>
		({ id, drill, kind: drill, sentence: `${id}の文` }) as unknown as WordItem;

	it('are one request, the others one each', () => {
		expect(batchesFor(['sense', 'tiles', 'translate'])).toEqual([
			['sense'],
			['tiles', 'translate']
		]);
	});

	it('are mixed in, with translate in the second half', () => {
		const reading = ['r1', 'r2', 'r3'].map((id) => item(id));
		const tiles = [made('t1', 'tiles'), made('t2', 'tiles')];
		const translate = [made('e1', 'translate'), made('e2', 'translate')];
		for (let seed = 1; seed <= 20; seed++) {
			let state = applyItems(fresh(), 'sense', {
				items: [meaning('m1')],
				spares: []
			});
			state = applyItems(state, 'reading', { items: reading, spares: [] });
			state = applyItems(state, 'fix', { items: [], spares: [] });
			state = applyItems(state, 'tiles', { items: tiles, spares: [] });
			state = applyItems(state, 'translate', { items: translate, spares: [] });
			const { queue } = startWord(state, seeded(seed));
			expect(queue[0]).toBe('m1');
			expect(queue).toHaveLength(8);
			const middle = queue.slice(1);
			const first = middle.findIndex((id) => id.startsWith('e'));
			expect(first).toBeGreaterThanOrEqual(3);
		}
	});

	it('does not repeat a sentence another drill already has', () => {
		let state = applyItems(fresh(), 'sense', {
			items: [meaning('m1')],
			spares: []
		});
		const repeat = { ...made('e1', 'translate'), sentence: 'm1の文' } as WordItem;
		state = applyItems(state, 'translate', { items: [repeat], spares: [] });
		expect(state.items.map((i) => i.id)).toEqual(['m1']);
	});
});

describe('the rapid round, which comes last', () => {
	const rapid = (id = 'p1') =>
		({ id, drill: 'rapid', kind: 'rapid', entries: [] }) as unknown as WordItem;
	const answers = (...ok: boolean[]) =>
		ok.map((correct) => ({
			phrase: { text: 'フレーズ', kana: 'ふれーず' },
			meaning: 'meaning',
			picked: correct ? 'meaning' : null,
			correct
		}));

	function withRapid(items: WordItem[], spares: WordItem[] = []) {
		return startWord(
			applyItems(loaded(items, spares), 'rapid', { items: [rapid()], spares: [] }, seeded()),
			seeded()
		);
	}

	it('is played after every other item', () => {
		for (let seed = 1; seed <= 10; seed++) {
			let state = applyItems(fresh(), 'sense', {
				items: [meaning('m1')],
				spares: []
			});
			state = applyItems(state, 'reading', { items: [item('r1'), item('r2')], spares: [] });
			state = applyItems(state, 'rapid', { items: [rapid()], spares: [] });
			state = startWord(state, seeded(seed));
			expect(state.queue.at(-1)).toBe('p1');
			// A set that arrives afterwards still plays ahead of it.
			state = applyItems(
				state,
				'tiles',
				{
					items: [
						{ id: 't1', drill: 'tiles', kind: 'tiles', sentence: 'x' } as unknown as WordItem
					],
					spares: []
				},
				seeded(seed)
			);
			expect(state.queue.at(-1)).toBe('p1');
		}
	});

	it('is scored on its own, and is never a miss to review or a reason for a comeback', () => {
		let state = withRapid([item('r1')], [item('s1', 'type', true)]);
		state = recordWordResult(state, right);
		expect(currentWordItem(state)?.id).toBe('p1');
		state = recordWordResult(state, {
			outcome: 'wrong',
			answer: '',
			rapid: answers(true, false, false)
		});
		expect(state.at).toBe('done');
		expect(wordScore(state)).toEqual({ correct: 1, total: 1 });
		expect(wordRapid(state)).toEqual({ correct: 1, total: 3 });
		expect(rapidMisses(state)).toHaveLength(2);
		expect(wordMisses(state)).toEqual([]);
		expect(state.comebacks).toBe(0);
	});

	it('has a miss before it bring its comeback back ahead of it', () => {
		let state = withRapid([item('r1')], [item('s1', 'type', true)]);
		state = recordWordResult(state, wrong);
		expect(state.queue).toEqual(['r1', 's1', 'p1']);
	});

	it('is not counted as a question the grader could not check', () => {
		let state = withRapid([item('r1')]);
		state = recordWordResult(state, right);
		state = recordWordResult(state, { outcome: 'neutral', answer: '', rapid: answers(true) });
		expect(wordUngraded(state)).toBe(0);
	});
});

describe('the free sentence, which comes at the very end', () => {
	const free = (id = 'f1') =>
		({ id, drill: 'free', kind: 'free', form: '厳しい' }) as unknown as WordItem;
	const rapid = () =>
		({ id: 'p1', drill: 'rapid', kind: 'rapid', entries: [] }) as unknown as WordItem;

	it('comes with the reading items, in one request, and Start waits for it', () => {
		expect(batchesFor(['reading', 'free', 'sense'])).toEqual([['sense'], ['reading', 'free']]);
		let state = applyItems(newWordSession(wordCard), 'sense', {
			items: [meaning('m1')],
			spares: []
		});
		state = applyItems(state, 'reading', { items: [item('r1')], spares: [] });
		expect(canStartWord(state)).toBe(false);
		state = applyItems(state, 'free', { items: [free()], spares: [] });
		expect(canStartWord(state)).toBe(true);
	});

	it('plays after the rapid round, whichever arrives first', () => {
		const base = () => {
			let state = applyItems(fresh(), 'sense', {
				items: [meaning('m1')],
				spares: []
			});
			state = applyItems(state, 'reading', { items: [item('r1'), item('r2')], spares: [] });
			return applyItems(state, 'free', { items: [free()], spares: [] });
		};
		for (let seed = 1; seed <= 10; seed++) {
			// The rapid round arrives after the session has started.
			const late = applyItems(
				startWord(base(), seeded(seed)),
				'rapid',
				{ items: [rapid()], spares: [] },
				seeded(seed)
			);
			expect(late.queue.slice(-2)).toEqual(['p1', 'f1']);
			// The rapid round is there at Start.
			const early = startWord(
				applyItems(base(), 'rapid', { items: [rapid()], spares: [] }),
				seeded(seed)
			);
			expect(early.queue.slice(-2)).toEqual(['p1', 'f1']);
		}
	});

	it('is never a reason for a comeback, and is a miss to review', () => {
		let state = started([free()]);
		state = recordWordResult(state, wrong);
		expect(state.comebacks).toBe(0);
		expect(state.at).toBe('done');
		expect(wordMisses(state).map((m) => m.itemId)).toEqual(['f1']);
	});

	it('has an id of its own, so a find and fix item never stands in for it', () => {
		const real = freeSetFor(
			wordCard,
			entry(1, '厳しい', 'きびしい', ['adj-i'], ['severe']),
			[],
			[],
			seeded(1)
		).items[0];
		// Find and fix items are named f1, f2, ... after their place in the plan.
		const fix = {
			id: 'f1',
			drill: 'fix',
			kind: 'fix',
			sentence: '直した文'
		} as unknown as WordItem;
		let state = applyItems(fresh(), 'sense', { items: [meaning('m1')], spares: [] });
		state = applyItems(state, 'reading', { items: [item('r1')], spares: [] });
		state = applyItems(state, 'free', { items: [real], spares: [] });
		state = applyItems(startWord(state, seeded(1)), 'fix', { items: [fix], spares: [] }, seeded(1));

		expect(new Set(state.queue).size).toBe(state.queue.length);
		const played: string[] = [];
		while (state.at === 'item') {
			played.push(currentWordItem(state)!.drill);
			state = recordWordResult(state, right);
		}
		expect(played.filter((d) => d === 'fix')).toHaveLength(1);
		expect(played.filter((d) => d === 'free')).toHaveLength(1);
	});

	it('remembers its form for another round', () => {
		const state = started([item('r1'), free()]);
		expect(nextWordRound(state).seenForms).toEqual(expect.arrayContaining(['厳しい', 'form-r1']));
	});
});

describe('the situation reply, which arrives late and plays before the free sentence', () => {
	const situation = (id = 's1') =>
		({
			id,
			drill: 'situation',
			kind: 'situation',
			message: '宿題は終わりそう？',
			examples: ['厳しいかも。']
		}) as unknown as WordItem;
	const free = () =>
		({ id: 'f1', drill: 'free', kind: 'free', form: '厳しい' }) as unknown as WordItem;
	const rapid = () =>
		({ id: 'p1', drill: 'rapid', kind: 'rapid', entries: [] }) as unknown as WordItem;

	function base() {
		let state = applyItems(newWordSession(wordCard), 'sense', {
			items: [meaning('m1')],
			spares: []
		});
		state = applyItems(state, 'reading', { items: [item('r1'), item('r2')], spares: [] });
		return applyItems(state, 'free', { items: [free()], spares: [] });
	}

	it('is its own request, and Start does not wait for it', () => {
		expect(batchesFor(['situation', 'tiles', 'translate'])).toEqual([
			['tiles', 'translate'],
			['situation']
		]);
		expect(batchesFor(['register', 'situation'])).toEqual([['register'], ['situation']]);
		expect(canStartWord(base())).toBe(true);
	});

	it('plays after the rapid round and before the free sentence, whenever it arrives', () => {
		for (let seed = 1; seed <= 10; seed++) {
			const late = applyItems(
				applyItems(startWord(base(), seeded(seed)), 'rapid', { items: [rapid()], spares: [] }),
				'situation',
				{ items: [situation()], spares: [] },
				seeded(seed)
			);
			expect(late.queue.slice(-3)).toEqual(['p1', 's1', 'f1']);
			const early = startWord(
				applyItems(applyItems(base(), 'situation', { items: [situation()], spares: [] }), 'rapid', {
					items: [rapid()],
					spares: []
				}),
				seeded(seed)
			);
			expect(early.queue.slice(-3)).toEqual(['p1', 's1', 'f1']);
		}
	});

	it('is waited for at the end, and the session finishes if it never comes', () => {
		const others = (
			['fix', 'collocation', 'tiles', 'translate', 'register', 'rapid'] as const
		).reduce((state, drill) => applyItems(state, drill, { items: [], spares: [] }), base());
		let state = startWord(others, seeded());
		for (let i = 0; i < 4; i++) state = recordWordResult(state, right);
		expect(state.at).toBe('waiting');
		expect(applyLoadFailure(state, 'situation', 'No.').at).toBe('done');
	});

	it('is never a reason for a comeback, and is a miss to review', () => {
		let state = applyItems(base(), 'situation', { items: [situation()], spares: [] });
		state = startWord(state, seeded());
		while (currentWordItem(state) && currentWordItem(state)!.drill !== 'situation') {
			state = recordWordResult(state, right);
		}
		state = recordWordResult(state, wrong);
		expect(state.comebacks).toBe(0);
		expect(wordMisses(state).map((m) => m.itemId)).toEqual(['s1']);
	});

	it('is not written again in another round', () => {
		const state = applyItems(base(), 'situation', { items: [situation()], spares: [] });
		expect(nextWordRound(startWord(state, seeded())).seenSentences).toContain('宿題は終わりそう？');
	});

	it('is not repeated by a sentence another drill already has', () => {
		const state = applyItems(base(), 'situation', {
			items: [{ ...situation(), message: 'm1の文' } as WordItem],
			spares: []
		});
		expect(state.items.some((i) => i.drill === 'situation')).toBe(false);
	});
});

describe('the register question, which arrives late and plays in the middle', () => {
	const pair = (id: string, kind: 'fits' | 'clash' = 'fits', spare = false) =>
		({
			id,
			drill: 'register',
			kind,
			situation: `${id}: a customer.`,
			options: [
				{ text: `${id}伺います。`, kana: 'a', correct: kind === 'fits' },
				{ text: `${id}いらっしゃいます。`, kana: 'b', correct: kind === 'clash' }
			],
			why: 'why',
			...(spare ? { spare } : {})
		}) as unknown as WordItem;
	const free = () =>
		({ id: 'f1', drill: 'free', kind: 'free', form: '厳しい' }) as unknown as WordItem;

	function base() {
		let state = applyItems(newWordSession(wordCard), 'sense', {
			items: [meaning('m1')],
			spares: []
		});
		state = applyItems(state, 'reading', {
			items: [item('r1'), item('r2'), item('r3')],
			spares: []
		});
		return applyItems(state, 'free', { items: [free()], spares: [] });
	}

	it('is its own request, and Start does not wait for it', () => {
		expect(canStartWord(base())).toBe(true);
		expect(wordLoadState(base())).toBe('ready');
	});

	it('plays among the middle drills, ahead of the tail, whenever it arrives', () => {
		for (let seed = 1; seed <= 10; seed++) {
			const state = applyItems(
				startWord(base(), seeded(seed)),
				'register',
				{ items: [pair('g1')], spares: [] },
				seeded(seed)
			);
			const at = state.queue.indexOf('g1');
			expect(at).toBeGreaterThan(state.queue.indexOf('m1'));
			expect(at).toBeLessThan(state.queue.indexOf('f1'));
			const early = startWord(
				applyItems(base(), 'register', { items: [pair('g1')], spares: [] }),
				seeded(seed)
			);
			expect(early.queue.indexOf('g1')).toBeLessThan(early.queue.indexOf('f1'));
		}
	});

	it('comes back after a miss with the spare of the same kind', () => {
		let state = startWord(
			applyItems(base(), 'register', {
				items: [pair('g1', 'clash')],
				spares: [pair('g2', 'fits', true), pair('g3', 'clash', true)]
			}),
			seeded()
		);
		while (currentWordItem(state) && currentWordItem(state)!.drill !== 'register') {
			state = recordWordResult(state, right);
		}
		state = recordWordResult(state, wrong);
		expect(state.comebacks).toBe(1);
		expect(state.queue.includes('g3')).toBe(true);
		expect(state.queue.includes('g2')).toBe(false);
	});

	it('is not written again in another round, and not repeated by another drill', () => {
		const state = applyItems(base(), 'register', { items: [pair('g1')], spares: [] });
		const seen = nextWordRound(startWord(state, seeded())).seenSentences;
		expect(seen).toEqual(expect.arrayContaining(['g1: a customer.', 'g1伺います。']));
		const dupe = applyItems(base(), 'register', {
			items: [{ ...pair('g1'), situation: 'm1の文' } as WordItem],
			spares: []
		});
		expect(dupe.items.some((i) => i.drill === 'register')).toBe(false);
	});

	it('is skipped if it fails, and a miss is one to review', () => {
		const state = startWord(base(), seeded());
		expect(applyLoadFailure(state, 'register', 'No.').load.register).toBe('failed');
		let played = startWord(
			applyItems(base(), 'register', { items: [pair('g1')], spares: [] }),
			seeded()
		);
		while (currentWordItem(played) && currentWordItem(played)!.drill !== 'register') {
			played = recordWordResult(played, right);
		}
		played = recordWordResult(played, wrong);
		expect(wordMisses(played).map((m) => m.itemId)).toEqual(['g1']);
	});
});
