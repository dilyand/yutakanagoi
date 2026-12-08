import { normalizeAnswer, hasJapaneseScript } from '../normalize';
import type { GradeInput } from '../grade';
import type { WordCard } from '../types';
import { isKanaLine } from '../validate-items';
import type { ErrorPattern } from './error-patterns';
import { TAIL, isolate } from './fix-items';
import type { Chunk } from './fix-items';
import { shuffle } from './reading-items';
import type { Rng } from './reading-items';
import type { Dropped } from './sense-items';

/**
 * Tiles (design doc §0.3, §0.4): put the pieces of a sentence in order, with no
 * English shown. A model writes the sentence in pieces and any other natural
 * order; code checks them, adds wrong forms of the word from the error table
 * (provably wrong, so using one needs no grader), and shuffles. Pure.
 */

export interface PoolTile extends Chunk {
	/** A wrong form that belongs nowhere. */
	decoy?: boolean;
}

export interface TileItem {
	id: string;
	drill: 'tiles';
	kind: 'tiles';
	english: string;
	/** The correct sentence, punctuated, and its reading. */
	sentence: string;
	kana: string;
	/** Its pieces in order, without punctuation. */
	parts: Chunk[];
	/** How many leading and trailing pieces are already in place. */
	before: number;
	after: number;
	/** What there is to tap, shuffled. */
	pool: PoolTile[];
	/** Every accepted whole sentence, normalized. */
	accepted: string[];
	/** The explanation for the wrong forms; empty when there are none. */
	decoyWhy: string;
	spare?: boolean;
}

/** One sentence to be written. */
export interface TilePlan {
	n: number;
	senseId: number;
	/** The exact form of the word the sentence must contain. */
	form: string;
	/** The wrong versions of that form, if the table has any. */
	errors: ErrorPattern[];
}

export const TILE_COUNT = 2;
const SPARES = 1;
const MIN_PARTS = 4;
const MAX_PARTS = 8;
/** At most this many pieces to order; the rest of a long sentence is given. */
export const MAX_TO_ORDER = 6;
const MAX_DECOYS = 2;
const MAX_SENTENCE = 60;
/** Pieces that only ever follow the piece before them. */
const ATTACHED = new Set([
	'です',
	'だ',
	'でした',
	'だった',
	'だろう',
	'よ',
	'ね',
	'か',
	'する',
	'した'
]);

const strip = (text: string) => text.replace(/[。、！？!?…「」『』.,]/g, '').trim();

/**
 * Where the table can break the word, the sentences use those forms (so there are
 * wrong tiles to offer); otherwise any form a sentence can take.
 */
export function planTiles(
	card: WordCard,
	forms: string[],
	errors: ErrorPattern[],
	rng: Rng,
	first = 1
): TilePlan[] {
	const usable = errors.filter((e) => !e.finalOnly);
	const spread = shuffle(usable.length > 0 ? [...new Set(usable.map((e) => e.right))] : forms, rng);
	const senses = shuffle(card.senses, rng);
	return Array.from({ length: TILE_COUNT + SPARES }, (_, i) => {
		const form = spread[i % spread.length];
		return {
			n: first + i,
			senseId: senses[i % senses.length].id,
			form,
			errors: usable.filter((e) => e.right === form)
		};
	});
}

export interface RawTiles {
	n: number;
	chunks: Chunk[];
	english: string;
	otherOrders: string[];
}

/** The pieces in the order that spells `sentence`, using each exactly once. */
function sequenceOf(pieces: string[], sentence: string): string[] | null {
	const used = pieces.map(() => false);
	const go = (rest: string, left: number): string[] | null => {
		if (left === 0) return rest === '' ? [] : null;
		for (const [i, piece] of pieces.entries()) {
			if (used[i] || !rest.startsWith(piece)) continue;
			used[i] = true;
			const tail = go(rest.slice(piece.length), left - 1);
			used[i] = false;
			if (tail) return [piece, ...tail];
		}
		return null;
	};
	return go(sentence, pieces.length);
}

/** The first attached piece that does not follow the one it belongs to. */
function misplaced(parts: Chunk[], order: string[]): string | null {
	const found = parts.find((part, i) => {
		if (i === 0 || !ATTACHED.has(part.text)) return false;
		const at = order.indexOf(part.text);
		return at >= 0 && order[at - 1] !== parts[i - 1].text;
	});
	return found?.text ?? null;
}

/** How much of a long sentence is given, keeping the word's own piece to be placed. */
function givenBlock(count: number, target: number): { before: number; after: number } | null {
	const extra = Math.max(0, count - MAX_TO_ORDER);
	if (extra === 0) return { before: 0, after: 0 };
	if (target >= extra) return { before: extra, after: 0 };
	return target < count - extra ? { before: 0, after: extra } : null;
}

/** Wrong tiles made from the word's own piece, when that piece is the form and little else. */
function decoysFor(plan: TilePlan, piece: Chunk, rng: Rng): { tiles: PoolTile[]; why: string } {
	const none = { tiles: [], why: '' };
	if (!piece.text.startsWith(plan.form)) return none;
	const tail = piece.text.slice(plan.form.length);
	const fits = plan.errors.filter((e) => piece.kana.startsWith(e.rightReading));
	if (!TAIL.test(tail) || fits.length === 0) return none;
	const count = Math.floor(rng() * (Math.min(MAX_DECOYS, fits.length) + 1));
	const tiles = shuffle(fits, rng)
		.slice(0, count)
		.map((e) => ({
			text: e.wrong + tail,
			kana: e.wrongReading + piece.kana.slice(e.rightReading.length),
			decoy: true
		}));
	return { tiles, why: tiles.length > 0 ? fits[0].why : '' };
}

function itemFor(
	plan: TilePlan,
	raw: RawTiles,
	seen: Set<string>,
	rng: Rng
): { item: TileItem; versions: string[] } | string {
	const written = raw.chunks.map((c) => ({ text: c.text.trim(), kana: c.kana.trim() }));
	const sentence = written.map((c) => c.text).join('');
	const kana = written.map((c) => c.kana).join('');
	if (!hasJapaneseScript(sentence) || sentence.length > MAX_SENTENCE) return 'sentence';
	if (!isKanaLine(kana)) return 'kana';
	if (!raw.english.trim() || hasJapaneseScript(raw.english)) return 'english';
	if (seen.has(normalizeAnswer(sentence))) return 'repeated_sentence';

	let parts = written
		.map((c) => ({ text: strip(c.text), kana: strip(c.kana) }))
		.filter((c) => c.text !== '');
	const whole = parts.map((c) => c.text).join('');
	const start = whole.indexOf(plan.form);
	if (start < 0) return `missing_form: ${plan.form}`;
	// A form cut across two pieces is joined back into one.
	parts = isolate(parts, plan.form)?.chunks ?? parts;
	if (parts.length < MIN_PARTS || parts.length > MAX_PARTS) return `parts: ${parts.length}`;
	if (parts.some((c) => !c.kana)) return 'kana';
	if (new Set(parts.map((c) => c.text)).size !== parts.length) return 'duplicate_pieces';
	if (ATTACHED.has(parts[0].text)) return `starts_with: ${parts[0].text}`;

	let end = 0;
	const target = parts.findIndex((c) => (end += c.text.length) > start);
	const block = givenBlock(parts.length, target);
	if (!block) return 'no_given_block';
	const { before, after } = block;
	const toOrder = parts.slice(before, parts.length - after);
	const head = parts.slice(0, before).map((c) => c.text);
	const tail = parts.slice(parts.length - after).map((c) => c.text);

	const texts = parts.map((c) => c.text);
	const versions = raw.otherOrders.flatMap((other) => {
		const order = sequenceOf(texts, strip(other));
		const keepsBlock =
			order &&
			head.every((t, i) => order[i] === t) &&
			tail.every((t, i) => order[order.length - after + i] === t);
		return order && keepsBlock && !misplaced(parts, order) ? [normalizeAnswer(order.join(''))] : [];
	});
	const accepted = [...new Set([normalizeAnswer(texts.join('')), ...versions])];

	const decoys = decoysFor(plan, parts[target], rng);
	const extra = decoys.tiles.filter((d) => !texts.includes(d.text));
	const given = (list: Chunk[]) =>
		normalizeAnswer([...head, ...list.map((c) => c.text), ...tail].join(''));
	let pool: PoolTile[] | null = null;
	for (let attempt = 0; attempt < 20 && !pool; attempt++) {
		const mixed = shuffle<PoolTile>([...toOrder, ...extra], rng);
		if (!accepted.includes(given(mixed.filter((c) => !c.decoy)))) pool = mixed;
	}
	if (!pool) return 'cannot_shuffle';

	return {
		versions: accepted.slice(1),
		item: {
			id: `t${plan.n}`,
			drill: 'tiles',
			kind: 'tiles',
			english: raw.english.trim(),
			sentence,
			kana,
			parts,
			before,
			after,
			pool,
			accepted,
			decoyWhy: extra.length > 0 ? decoys.why : ''
		}
	};
}

/** A checked item still carrying its place in the plan and its other versions. */
export interface TileCandidate {
	n: number;
	item: TileItem;
	versions: string[];
}

export function checkTiles(
	plan: TilePlan[],
	raw: RawTiles[],
	avoid: string[],
	rng: Rng
): { candidates: TileCandidate[]; dropped: Dropped[] } {
	const seen = new Set(avoid.map(normalizeAnswer));
	const candidates: TileCandidate[] = [];
	const dropped: Dropped[] = [];
	for (const slot of plan) {
		const written = raw.find((r) => r.n === slot.n);
		const result = written ? itemFor(slot, written, seen, rng) : 'not_written';
		if (typeof result === 'string') {
			dropped.push({ n: slot.n, reason: result });
			continue;
		}
		seen.add(normalizeAnswer(result.item.sentence));
		candidates.push({ n: slot.n, ...result });
	}
	return { candidates, dropped };
}

/** The whole sentence made by the given pieces and the ones placed (pool indices). */
export function tileSentence(item: TileItem, placed: number[]): string[] {
	return [
		...item.parts.slice(0, item.before).map((c) => c.text),
		...placed.map((i) => item.pool[i].text),
		...item.parts.slice(item.parts.length - item.after).map((c) => c.text)
	];
}

export type TileVerdict =
	{ verdict: 'correct' | 'missing' | 'check' } | { verdict: 'decoy' | 'misplaced'; tile: string };

/** `missing` is not a try; `check` needs the grader. */
export function gradeTiles(item: TileItem, placed: number[]): TileVerdict {
	const decoy = placed.map((i) => item.pool[i]).find((t) => t.decoy);
	if (decoy) return { verdict: 'decoy', tile: decoy.text };
	if (item.pool.some((t, i) => !t.decoy && !placed.includes(i))) return { verdict: 'missing' };
	const order = tileSentence(item, placed);
	if (item.accepted.includes(normalizeAnswer(order.join('')))) return { verdict: 'correct' };
	const tile = misplaced(item.parts, order);
	return tile ? { verdict: 'misplaced', tile } : { verdict: 'check' };
}

/** The grade request for an order no list settled. */
export function tilesGradeInput(item: TileItem, placed: number[]): GradeInput {
	return {
		mode: 'tiles',
		sentence: item.sentence,
		english: item.english,
		learnerAnswer: tileSentence(item, placed).join('')
	};
}
