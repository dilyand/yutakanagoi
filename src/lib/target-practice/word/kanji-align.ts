/**
 * Which part of a word's reading belongs to which kanji. The dictionary does not
 * say, so `buildReadingGroups` works it out from the two-kanji words in it (a
 * one-time step: scripts/build-kanji-readings.ts writes the result to
 * kanji-readings.json), and `alignReading` applies that to one word.
 *
 * The result only ever feeds WRONG options in the reading drill, so a mistake
 * here makes an option weaker, never a right answer wrong. Pure and
 * relative-import only, because the script is run by tsx without `$lib`.
 */

/** Reading -> the kanji that have it, the one with the most words first. */
export type ReadingGroups = Record<string, string>;

/** A reading is a kanji's own only when this many words use it that way. */
const MIN_WORDS = 3;
const ROUNDS = 5;
const MAX_SEGMENT = 3;
/** Kana that cannot start a kanji's reading. */
const NOT_INITIAL = 'ゃゅょっんぁぃぅぇぉ';

const TWO_KANJI = /^\p{Script=Han}{2}$/u;
const HIRAGANA = /^[ぁ-ゖ]+$/;
const KANA = /^[ぁ-ゖァ-ヶー]$/;

function splits(reading: string): [string, string][] {
	const out: [string, string][] = [];
	for (let i = 1; i < reading.length; i++) {
		if (i > MAX_SEGMENT || reading.length - i > MAX_SEGMENT) continue;
		if (NOT_INITIAL.includes(reading[i])) continue;
		out.push([reading.slice(0, i), reading.slice(i)]);
	}
	return out;
}

/**
 * Splits every two-kanji word's reading in two, preferring the split whose two
 * halves are the ones those kanji have in other words, and keeps the
 * (kanji, reading) pairs enough words agree on.
 */
export function buildReadingGroups(words: [string, string][]): ReadingGroups {
	const usable = words
		.filter(([w, r]) => TWO_KANJI.test(w) && HIRAGANA.test(r))
		.map(([w, r]) => ({ chars: [...w], splits: splits(r) }))
		.filter((w) => w.splits.length > 0);
	const key = (kanji: string, reading: string) => `${kanji} ${reading}`;

	let counts = new Map<string, number>();
	const add = (into: Map<string, number>, k: string, n: number) =>
		into.set(k, (into.get(k) ?? 0) + n);
	for (const { chars, splits: options } of usable) {
		for (const [a, b] of options) {
			add(counts, key(chars[0], a), 1 / options.length);
			add(counts, key(chars[1], b), 1 / options.length);
		}
	}
	for (let round = 0; round < ROUNDS; round++) {
		const next = new Map<string, number>();
		for (const { chars, splits: options } of usable) {
			const score = ([a, b]: [string, string]) =>
				(counts.get(key(chars[0], a)) ?? 0) * (counts.get(key(chars[1], b)) ?? 0);
			const best = options.reduce((x, y) => (score(y) > score(x) ? y : x));
			add(next, key(chars[0], best[0]), 1);
			add(next, key(chars[1], best[1]), 1);
		}
		counts = next;
	}

	const byReading = new Map<string, [string, number][]>();
	for (const [k, n] of counts) {
		if (n < MIN_WORDS) continue;
		const [kanji, reading] = k.split(' ');
		byReading.set(reading, [...(byReading.get(reading) ?? []), [kanji, n]]);
	}
	return Object.fromEntries(
		[...byReading.keys()].sort().map((reading) => [
			reading,
			byReading
				.get(reading)!
				.sort((a, b) => b[1] - a[1] || a[0].codePointAt(0)! - b[0].codePointAt(0)!)
				.map(([kanji]) => kanji)
				.join('')
		])
	);
}

/** Kanji -> its readings, from the groups. */
export function readingsByKanji(groups: ReadingGroups): Map<string, string[]> {
	const out = new Map<string, string[]>();
	for (const [reading, kanji] of Object.entries(groups)) {
		for (const k of kanji) out.set(k, [...(out.get(k) ?? []), reading]);
	}
	return out;
}

export interface Segment {
	/** One character of the word. */
	char: string;
	reading: string;
	kana: boolean;
}

const sameKana = (a: string, b: string) => {
	const fold = (s: string) =>
		s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
	return fold(a) === fold(b);
};

/**
 * `reading` divided over the characters of `word`: kana in the word must read as
 * themselves and kanji take a known reading. A kanji with no fitting one takes
 * what is left over: freely when kana (or an end of the word) pins it on both
 * sides (締め切り: し, き), otherwise for ONE kanji only. Null when that is not
 * enough (今日 = きょう, two kanji side by side with nothing known).
 */
export function alignReading(
	word: string,
	reading: string,
	byKanji: Map<string, string[]>
): Segment[] | null {
	const chars = [...word];
	const pinned = (i: number) =>
		(i === 0 || KANA.test(chars[i - 1])) && (i === chars.length - 1 || KANA.test(chars[i + 1]));
	// `guesses`: kanji next to another kanji that may still take a left-over reading.
	const walk = (i: number, j: number, guesses: number, free: boolean): Segment[] | null => {
		if (i === chars.length) return j === reading.length ? [] : null;
		const char = chars[i];
		const kana = KANA.test(char);
		const tryWith = (part: string, left: number): Segment[] | null => {
			const rest = walk(i + 1, j + part.length, left, free);
			return rest ? [{ char, reading: part, kana }, ...rest] : null;
		};
		if (kana) {
			return j < reading.length && sameKana(reading[j], char) ? tryWith(reading[j], guesses) : null;
		}
		for (const known of byKanji.get(char) ?? []) {
			if (reading.startsWith(known, j)) {
				const found = tryWith(known, guesses);
				if (found) return found;
			}
		}
		const anchored = free && pinned(i);
		if (anchored || guesses > 0) {
			for (let end = j + 1; end <= reading.length; end++) {
				const found = tryWith(reading.slice(j, end), anchored ? guesses : guesses - 1);
				if (found) return found;
			}
		}
		return null;
	};
	// Known readings first, then guesses.
	return walk(0, 0, 0, false) ?? walk(0, 0, 0, true) ?? walk(0, 0, 1, true);
}
