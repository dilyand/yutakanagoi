import { normalizeAnswer } from '../normalize';
import type { WordCard } from '../types';
import type { FixItem } from './fix-items';
import type { ReadingItem, Rng } from './reading-items';
import type { SenseItem } from './sense-items';
import type { TileItem } from './tile-items';
import type { TranslateItem } from './translate-items';

/**
 * The Word practice session (design doc §0.4, §0.5): one running list of items,
 * no phases. Plain JSON, like the phase-based session it replaces for Words — the
 * same object is the localStorage snapshot, and every function returns a new one.
 * Items come in sets, one per drill, each loaded on its own. Start waits for the
 * first two; a later set joins the unplayed part when it arrives.
 */

export type WordItem = ReadingItem | SenseItem | FixItem | TileItem | TranslateItem;
export type WordDrill = WordItem['drill'];

/** Playing order: all of sense in context first, then the rest, mixed. */
export const DRILL_ORDER: readonly WordDrill[] = ['sense', 'reading', 'fix', 'tiles', 'translate'];
/** The drills Start does not wait for, and that are skipped if they fail. */
const LATE_DRILLS: readonly WordDrill[] = ['fix', 'tiles', 'translate'];

/** The drills that are asked for in one request each. */
const BATCHES: readonly WordDrill[][] = [['sense'], ['reading'], ['fix'], ['tiles', 'translate']];

/** The requests that cover `drills`. */
export function batchesFor(drills: WordDrill[]): WordDrill[][] {
	return BATCHES.filter((batch) => batch.some((d) => drills.includes(d)));
}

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
	/** `neutral`: the grader could not be reached, so the item is not scored. */
	outcome: 'correct' | 'wrong' | 'neutral';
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
	v: 4;
	round: number;
	card: WordCard;
	load: Record<WordDrill, LoadState>;
	/** Why loading failed, for the learner. */
	message: string;
	items: WordItem[];
	spares: WordItem[];
	/** `waiting`: everything here is answered and a later set is still on its way. */
	at: 'not_started' | 'item' | 'waiting' | 'done';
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
		v: 4,
		round,
		card,
		load: {
			sense: 'pending',
			reading: 'pending',
			fix: 'pending',
			tiles: 'pending',
			translate: 'pending'
		},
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

/**
 * Puts a late drill's items into the order from `from` on, each at a random place
 * where its neighbours are other drills (at the end when there is none), between
 * two of a kind where it can. Translate goes in the second half.
 */
function weave(
	queue: string[],
	ids: string[],
	drillOf: (id: string) => WordDrill | undefined,
	from: number,
	rng: Rng
): string[] {
	const mixed = [...queue];
	const lead = mixed.findLastIndex((id) => drillOf(id) === 'sense') + 1;
	for (const id of ids) {
		const drill = drillOf(id);
		const half = lead + Math.ceil((mixed.length - lead) / 2);
		const start = Math.max(from, lead, drill === 'translate' ? half : 0);
		const places = [];
		const between = [];
		for (let at = start; at <= mixed.length; at++) {
			const [before, after] = [drillOf(mixed[at - 1]), drillOf(mixed[at])];
			if (before === drill || after === drill) continue;
			places.push(at);
			if (before && before === after) between.push(at);
		}
		const best = between.length > 0 ? between : places;
		mixed.splice(best[Math.floor(rng() * best.length)] ?? mixed.length, 0, id);
	}
	return mixed;
}

/** Where a session goes once it is past the last item it has. */
function afterLast(state: WordSession): 'item' | 'waiting' | 'done' {
	if (state.pos < state.queue.length) return 'item';
	return LATE_DRILLS.some((d) => state.load[d] === 'pending') ? 'waiting' : 'done';
}

/** One drill's items arriving; they take their drill's place in the playing order. */
export function applyItems(
	state: WordSession,
	drill: WordDrill,
	set: WordSet,
	rng: Rng = Math.random
): WordSession {
	// The sets are written apart, so the same sentence could come twice.
	const sentenceOf = (i: WordItem) => (i.drill === 'reading' ? [] : [normalizeAnswer(i.sentence)]);
	const others = [...state.items, ...state.spares].filter((i) => i.drill !== drill);
	const taken = new Set(others.flatMap(sentenceOf));
	const place = (have: WordItem[], more: WordItem[]) =>
		[
			...have.filter((i) => i.drill !== drill),
			...more.filter((i) => sentenceOf(i).every((s) => !taken.has(s)))
		].sort((a, b) => DRILL_ORDER.indexOf(a.drill) - DRILL_ORDER.indexOf(b.drill));
	const items = place(state.items, set.items);
	const spares = place(state.spares, set.spares);

	const loaded = { ...setLoad(state, drill, 'ready'), items, spares };
	if (state.at !== 'item' && state.at !== 'waiting') return loaded;
	const ids = items.filter((i) => i.drill === drill).map((i) => i.id);
	// The item on screen stays where it is.
	const from = state.at === 'item' ? state.pos + 1 : state.pos;
	const queue = weave(state.queue, ids, (id) => findItem(loaded, id)?.drill, from, rng);
	const next = { ...loaded, queue };
	return { ...next, at: afterLast(next) };
}

export function applyLoadFailure(
	state: WordSession,
	drill: WordDrill,
	message: string
): WordSession {
	const failed = {
		...setLoad(state, drill, 'failed'),
		message: LATE_DRILLS.includes(drill) ? state.message : message
	};
	return state.at === 'waiting' ? { ...failed, at: afterLast(failed) } : failed;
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

/** Where the card screen stands: it waits only for the drills a session opens with. */
export function wordLoadState(state: WordSession): LoadState {
	const waitsFor = DRILL_ORDER.filter((d) => !LATE_DRILLS.includes(d));
	if (waitsFor.some((d) => state.load[d] === 'pending')) return 'pending';
	return waitsFor.some((d) => state.load[d] === 'failed') ? 'failed' : 'ready';
}

export function canStartWord(state: WordSession): boolean {
	return state.at === 'not_started' && wordLoadState(state) === 'ready' && state.items.length > 0;
}

export function startWord(state: WordSession, rng: Rng = Math.random): WordSession {
	if (!canStartWord(state)) return state;
	const early = state.items.filter((i) => !LATE_DRILLS.includes(i.drill)).map((i) => i.id);
	const late = state.items.filter((i) => LATE_DRILLS.includes(i.drill)).map((i) => i.id);
	const queue = weave(early, late, (id) => findItem(state, id)?.drill, 0, rng);
	return { ...state, at: 'item', queue, pos: 0 };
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

	const next = { ...state, results, queue, comebacks, pos: state.pos + 1 };
	return { ...next, at: afterLast(next) };
}

export function finishWord(state: WordSession): WordSession {
	return { ...state, at: 'done', finishedEarly: true };
}

export interface Tally {
	correct: number;
	total: number;
}

function tally(results: WordResult[]): Tally {
	const graded = results.filter((r) => r.outcome !== 'neutral');
	return { correct: graded.filter((r) => r.outcome === 'correct').length, total: graded.length };
}

/** Over the session's own items; comebacks are extra practice. */
export function wordScore(state: WordSession): Tally {
	return tally(state.results.filter((r) => !r.extra));
}

/** How many answers the grader could not check. */
export function wordUngraded(state: WordSession): number {
	return state.results.filter((r) => r.outcome === 'neutral').length;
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
				shown.flatMap((i) => (i.drill === 'reading' ? [] : [i.sentence]))
			)
		},
		state.round + 1
	);
}
