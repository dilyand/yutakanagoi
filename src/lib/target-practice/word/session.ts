import type { WordCard } from '../types';
import type { ReadingItem, ReadingSet } from './reading-items';

/**
 * The Word practice session (design doc §0.4, §0.5): one running list of items,
 * no phases. Plain JSON, like the phase-based session it replaces for Words — the
 * same object is the localStorage snapshot, and every function returns a new one.
 * Only the reading drill exists so far.
 */

/** At most this many spare items come back after misses in one session. */
export const MAX_COMEBACKS = 3;
/** A comeback comes this many items after the miss (or at the end). */
export const COMEBACK_GAP = 2;
/** The item route accepts at most this many forms to avoid. */
export const MAX_SEEN_FORMS = 40;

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
	v: 1;
	round: number;
	card: WordCard;
	load: 'pending' | 'ready' | 'failed';
	/** Why loading failed, for the learner. */
	message: string;
	items: ReadingItem[];
	spares: ReadingItem[];
	at: 'not_started' | 'item' | 'done';
	/** Item ids in playing order; comebacks are inserted. */
	queue: string[];
	pos: number;
	comebacks: number;
	results: WordResult[];
	finishedEarly: boolean;
	/** Forms asked about in earlier rounds, so "Another round" prefers others. */
	seenForms: string[];
}

export function newWordSession(card: WordCard, seenForms: string[] = [], round = 1): WordSession {
	return {
		kind: 'word',
		v: 1,
		round,
		card,
		load: 'pending',
		message: '',
		items: [],
		spares: [],
		at: 'not_started',
		queue: [],
		pos: 0,
		comebacks: 0,
		results: [],
		finishedEarly: false,
		seenForms
	};
}

export function applyItems(state: WordSession, { items, spares }: ReadingSet): WordSession {
	return { ...state, load: 'ready', message: '', items, spares };
}

export function applyLoadFailure(state: WordSession, message: string): WordSession {
	return { ...state, load: 'failed', message };
}

export function beginReload(state: WordSession): WordSession {
	return { ...state, load: 'pending', message: '' };
}

export function canStartWord(state: WordSession): boolean {
	return state.at === 'not_started' && state.load === 'ready' && state.items.length > 0;
}

export function startWord(state: WordSession): WordSession {
	if (!canStartWord(state)) return state;
	return { ...state, at: 'item', queue: state.items.map((i) => i.id), pos: 0 };
}

function findItem(state: WordSession, id: string): ReadingItem | undefined {
	return state.items.find((i) => i.id === id) ?? state.spares.find((i) => i.id === id);
}

export function currentWordItem(state: WordSession): ReadingItem | undefined {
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
	item: ReadingItem;
}

export function wordMisses(state: WordSession): WordMiss[] {
	return state.results.flatMap((r) => {
		const item = findItem(state, r.itemId);
		return r.outcome === 'wrong' && item ? [{ ...r, item }] : [];
	});
}

/** "Another round": same card, fresh items, preferring forms not yet asked about. */
export function nextWordRound(state: WordSession): WordSession {
	const asked = state.queue.flatMap((id) => findItem(state, id)?.form ?? []);
	const seen = [...new Set([...state.seenForms, ...asked])].slice(-MAX_SEEN_FORMS);
	return newWordSession(state.card, seen, state.round + 1);
}
