import type { WordCard } from '../types';
import type { ReadingItem } from './reading-items';
import type { SenseItem } from './sense-items';

/**
 * The Word practice session (design doc §0.4, §0.5): one running list of items,
 * no phases. Plain JSON, like the phase-based session it replaces for Words — the
 * same object is the localStorage snapshot, and every function returns a new one.
 * Items come in sets, one per drill, each loaded on its own.
 */

export type WordItem = ReadingItem | SenseItem;
export type WordDrill = WordItem['drill'];

/** Playing order: all of sense in context first, then the rest. */
export const DRILL_ORDER: readonly WordDrill[] = ['sense', 'reading'];

export type LoadState = 'pending' | 'ready' | 'failed';

export interface WordSet {
	items: WordItem[];
	/** Fresh items for after a miss. */
	spares: WordItem[];
}

/** At most this many spare items come back after misses in one session. */
export const MAX_COMEBACKS = 3;
/** A comeback comes this many items after the miss (or at the end). */
export const COMEBACK_GAP = 2;
/** The item routes accept at most this many forms or sentences to avoid. */
export const MAX_SEEN = 40;

export interface WordResult {
	itemId: string;
	outcome: 'correct' | 'wrong';
	/** What the learner answered; empty when they asked to see the answer. */
	answer: string;
	/** What was wrong with that answer in particular, when something says so. */
	feedback?: string;
	/** A comeback item: extra practice, not scored. */
	extra: boolean;
}

export type ResultInput = Pick<WordResult, 'outcome' | 'answer' | 'feedback'>;

export interface WordSession {
	kind: 'word';
	v: 2;
	round: number;
	card: WordCard;
	load: Record<WordDrill, LoadState>;
	/** Why loading failed, for the learner. */
	message: string;
	items: WordItem[];
	spares: WordItem[];
	at: 'not_started' | 'item' | 'done';
	/** Item ids in playing order; comebacks are inserted. */
	queue: string[];
	pos: number;
	comebacks: number;
	results: WordResult[];
	finishedEarly: boolean;
	/** Forms asked about in earlier rounds, so "Another round" prefers others. */
	seenForms: string[];
	/** Sentences shown in earlier rounds, so "Another round" writes new ones. */
	seenSentences: string[];
}

export function newWordSession(
	card: WordCard,
	seen: { forms?: string[]; sentences?: string[] } = {},
	round = 1
): WordSession {
	return {
		kind: 'word',
		v: 2,
		round,
		card,
		load: { sense: 'pending', reading: 'pending' },
		message: '',
		items: [],
		spares: [],
		at: 'not_started',
		queue: [],
		pos: 0,
		comebacks: 0,
		results: [],
		finishedEarly: false,
		seenForms: seen.forms ?? [],
		seenSentences: seen.sentences ?? []
	};
}

function setLoad(state: WordSession, drill: WordDrill, load: LoadState): WordSession {
	return { ...state, load: { ...state.load, [drill]: load } };
}

/** One drill's items arriving; they take their drill's place in the playing order. */
export function applyItems(state: WordSession, drill: WordDrill, set: WordSet): WordSession {
	const place = (have: WordItem[], more: WordItem[]) =>
		[...have.filter((i) => i.drill !== drill), ...more].sort(
			(a, b) => DRILL_ORDER.indexOf(a.drill) - DRILL_ORDER.indexOf(b.drill)
		);
	return {
		...setLoad(state, drill, 'ready'),
		items: place(state.items, set.items),
		spares: place(state.spares, set.spares)
	};
}

export function applyLoadFailure(
	state: WordSession,
	drill: WordDrill,
	message: string
): WordSession {
	return { ...setLoad(state, drill, 'failed'), message };
}

export function drillsIn(state: WordSession, load: LoadState): WordDrill[] {
	return DRILL_ORDER.filter((d) => state.load[d] === load);
}

export function beginReload(state: WordSession): WordSession {
	return drillsIn(state, 'failed').reduce((s, d) => setLoad(s, d, 'pending'), {
		...state,
		message: ''
	});
}

/** Where the card screen stands. */
export function wordLoadState(state: WordSession): LoadState {
	if (drillsIn(state, 'pending').length > 0) return 'pending';
	return drillsIn(state, 'failed').length > 0 ? 'failed' : 'ready';
}

export function canStartWord(state: WordSession): boolean {
	return state.at === 'not_started' && wordLoadState(state) === 'ready' && state.items.length > 0;
}

export function startWord(state: WordSession): WordSession {
	if (!canStartWord(state)) return state;
	return { ...state, at: 'item', queue: state.items.map((i) => i.id), pos: 0 };
}

function findItem(state: WordSession, id: string): WordItem | undefined {
	return state.items.find((i) => i.id === id) ?? state.spares.find((i) => i.id === id);
}

export function currentWordItem(state: WordSession): WordItem | undefined {
	return state.at === 'item' ? findItem(state, state.queue[state.pos]) : undefined;
}

/**
 * Records the current item and moves on. A miss brings back a fresh item of the
 * same drill a little later, if there is an unused spare (never for a comeback
 * itself, and no more than MAX_COMEBACKS).
 */
export function recordWordResult(state: WordSession, result: ResultInput): WordSession {
	const item = currentWordItem(state);
	if (!item) return state;
	const extra = item.spare === true;
	const results = [...state.results, { itemId: item.id, ...result, extra }];

	let { queue, comebacks } = state;
	if (result.outcome === 'wrong' && !extra && comebacks < MAX_COMEBACKS) {
		const unused = state.spares.filter((s) => s.drill === item.drill && !queue.includes(s.id));
		const spare = unused.find((s) => s.kind === item.kind) ?? unused[0];
		if (spare) {
			const at = Math.min(state.pos + 1 + COMEBACK_GAP, queue.length);
			queue = [...queue.slice(0, at), spare.id, ...queue.slice(at)];
			comebacks += 1;
		}
	}

	const pos = state.pos + 1;
	return { ...state, results, queue, comebacks, pos, at: pos < queue.length ? 'item' : 'done' };
}

export function finishWord(state: WordSession): WordSession {
	return { ...state, at: 'done', finishedEarly: true };
}

export interface Tally {
	correct: number;
	total: number;
}

function tally(results: WordResult[]): Tally {
	return { correct: results.filter((r) => r.outcome === 'correct').length, total: results.length };
}

/** Over the session's own items; comebacks are extra practice. */
export function wordScore(state: WordSession): Tally {
	return tally(state.results.filter((r) => !r.extra));
}

/** The comebacks that were answered, reported beside the score. */
export function wordExtras(state: WordSession): Tally {
	return tally(state.results.filter((r) => r.extra));
}

export interface WordMiss extends WordResult {
	item: WordItem;
}

export function wordMisses(state: WordSession): WordMiss[] {
	return state.results.flatMap((r) => {
		const item = findItem(state, r.itemId);
		return r.outcome === 'wrong' && item ? [{ ...r, item }] : [];
	});
}

/** "Another round": same card, fresh items, preferring what has not been shown. */
export function nextWordRound(state: WordSession): WordSession {
	const shown = state.queue.flatMap((id) => findItem(state, id) ?? []);
	const keep = (seen: string[], more: string[]) =>
		[...new Set([...seen, ...more])].slice(-MAX_SEEN);
	return newWordSession(
		state.card,
		{
			forms: keep(
				state.seenForms,
				shown.flatMap((i) => (i.drill === 'reading' ? [i.form] : []))
			),
			sentences: keep(
				state.seenSentences,
				shown.flatMap((i) => (i.drill === 'sense' ? [i.sentence] : []))
			)
		},
		state.round + 1
	);
}
