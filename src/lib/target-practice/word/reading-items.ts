import { cardSensesFor, foldKey, glossFor } from '../dictionary';
import type { DictionaryEntry, DictSense } from '../dictionary';
import { normalizeAnswer, toHiragana } from '../normalize';
import type { WordCard } from '../types';
import { formIdsFor, formLabel, inflect, inflectionFor } from './inflect';
import type { Inflection } from './inflect';
import { alignReading, readingsByKanji } from './kanji-align';
import type { ReadingGroups, Segment } from './kanji-align';

/**
 * The reading drill's items (design doc §0.3), built entirely by code: no model
 * writes any of them. Three kinds: `type` the reading of a spelling, `pick` it
 * from options, and pick the `spell`ing of a reading and meaning. Wrong
 * spellings are, in order of preference, real homophones, spellings with a
 * same-sounding kanji swapped in, and broken okurigana; an item that cannot get
 * two wrong options is not built. Pure: the dictionary reads are the server's.
 */

export type ReadingKind = 'type' | 'pick' | 'spell';

export interface ReadingOption {
	text: string;
	correct: boolean;
	/** Wrong options only, where something specific can be said about this one. */
	why?: string;
}

export interface ReadingItem {
	id: string;
	drill: 'reading';
	kind: ReadingKind;
	/** The form's spelling: what "Another round" avoids repeating. */
	form: string;
	/** The spelling to read, or (for `spell`) the reading to write. */
	prompt: string;
	/** Which form this is, e.g. `past of 厳しい`. */
	note?: string;
	/** The meaning meant; always on `spell`, otherwise only when the spelling reads two ways. */
	gloss?: string;
	/** The key as shown. */
	answer: string;
	/** `type` only: every reading that counts. */
	accepted: string[];
	/** `pick` and `spell`. */
	options: ReadingOption[];
	spare?: boolean;
}

export type Rng = () => number;

/** A spelling and reading to ask about. */
export interface ReadingForm {
	surface: string;
	reading: string;
	/** The dictionary form it is built from (itself, for a dictionary form). */
	base: { surface: string; reading: string };
	/** Readings that answer "how is this read?" for the card's meaning. */
	accepted: string[];
	/** Every reading the spelling has, in hiragana: never offered as a wrong one. */
	valid: string[];
	gloss: string;
	/** All meanings in question, for telling homophones apart. */
	meanings: string[];
	/** On a compound: the card's word, whose kanji are the ones worth swapping. */
	focus?: string;
	/** `past`, absent for a dictionary form. */
	label?: string;
	/** Set when the form is built with the engine (including する added to a noun). */
	inflection?: Inflection;
	formId?: string;
}

const HAN = /\p{Script=Han}/u;
const hira = (s: string) => toHiragana(s);
const unique = <T>(list: T[]) => [...new Set(list)];

export function shuffle<T>(list: T[], rng: Rng): T[] {
	const out = [...list];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(rng() * (i + 1));
		[out[i], out[j]] = [out[j], out[i]];
	}
	return out;
}

// --- Which forms ------------------------------------------------------------

/** Readings the entry gives `spelling`, as written in the dictionary. */
function readingsOf(entry: DictionaryEntry, spelling: string): string[] {
	return entry.kana.map((k) => k.text).filter((r) => cardSensesFor(entry, spelling, r) !== null);
}

const glossesOf = (senses: DictSense[]) => senses.flatMap((s) => s.glosses);

/**
 * Whether the word has a reading to practise: it has kanji, and the dictionary
 * does not say its meaning here is usually written in kana (下さい, 有る).
 */
export function hasReadingDrill(card: WordCard, entry: DictionaryEntry): boolean {
	const senses = cardSensesFor(entry, card.target, card.reading);
	return HAN.test(card.target) && !!senses && !senses[0].misc.includes('uk');
}

/**
 * The word itself and its forms. A verb or い-adjective gets its conjugations; a
 * する-noun gets the one する form and still counts as not inflecting.
 * `sameSpelling` are all entries with the card's spelling, so that a reading
 * belonging to another of them is never offered as a wrong one.
 */
export function targetForms(
	card: WordCard,
	entry: DictionaryEntry,
	sameSpelling: DictionaryEntry[]
): ReadingForm[] {
	const { target, reading } = card;
	const senses = cardSensesFor(entry, target, reading);
	if (!senses) return [];
	const accepted = unique([
		reading,
		...readingsOf(entry, target).filter((r) => cardSensesFor(entry, target, r)!.includes(senses[0]))
	]);
	const valid = unique([
		...accepted,
		...[entry, ...sameSpelling].flatMap((e) => readingsOf(e, target))
	]);
	const base = { surface: target, reading };
	const shared = {
		base,
		gloss: card.senses[0].gloss,
		meanings: [...card.senses.map((s) => s.gloss), ...glossesOf(senses)]
	};
	const dictionaryForm: ReadingForm = {
		...shared,
		surface: target,
		reading,
		accepted,
		valid: valid.map(hira)
	};

	const inflection = inflectionFor(target, senses[0].pos);
	if (!inflection) return [dictionaryForm];

	const conjugated = (readings: string[], formId: string) =>
		readings.flatMap((r) => inflect(target, r, inflection, formId)?.reading ?? []);
	if (inflection.suru) {
		const add = (r: string) => `${r}する`;
		return [
			dictionaryForm,
			{
				...shared,
				surface: add(target),
				reading: add(reading),
				accepted: accepted.map(add),
				valid: valid.map(add).map(hira),
				label: 'with する',
				inflection
			}
		];
	}
	const forms = formIdsFor(inflection).flatMap((formId): ReadingForm[] => {
		const made = inflect(target, reading, inflection, formId);
		if (!made) return [];
		return [
			{
				...shared,
				...made,
				accepted: conjugated(accepted, formId),
				valid: conjugated(valid, formId).map(hira),
				label: formLabel(inflection, formId),
				inflection,
				formId
			}
		];
	});
	return [dictionaryForm, ...forms];
}

/** A verb or い-adjective: three reading items instead of two. */
export function isInflecting(forms: ReadingForm[]): boolean {
	return forms.some((f) => f.formId !== undefined);
}

const MAX_HEAD_LENGTH = 10;
const JAPANESE_WORD = /^[\p{Script=Han}ぁ-ゖァ-ヶー々]+$/u;

/**
 * The card's forms that could be words of their own (影響力, 悪影響). The card
 * writes them as `form — gloss`, often as phrases; only those the dictionary has
 * as entries are used, since nothing else gives them a reliable reading.
 */
export function compoundHeads(card: WordCard): string[] {
	const kanji = [...card.target].filter((c) => HAN.test(c));
	return unique(card.forms.map((f) => foldKey(f.split(/\s*[—–]\s*/)[0].trim()))).filter(
		(head) =>
			head !== card.target &&
			head.length <= MAX_HEAD_LENGTH &&
			JAPANESE_WORD.test(head) &&
			kanji.some((c) => head.includes(c))
	);
}

export function compoundForms(card: WordCard, entries: DictionaryEntry[]): ReadingForm[] {
	return compoundHeads(card).flatMap((head): ReadingForm[] => {
		for (const entry of entries) {
			if (!entry.kanji.some((k) => foldKey(k.text) === head)) continue;
			const readings = readingsOf(entry, head);
			// It must read the word the way the card does.
			const reading = readings.find((r) => hira(r).includes(hira(card.reading)));
			if (!reading) continue;
			const senses = cardSensesFor(entry, head, reading)!;
			if (senses[0].misc.includes('uk')) continue;
			return [
				{
					surface: head,
					reading,
					base: { surface: head, reading },
					focus: card.target,
					accepted: readings,
					valid: readings.map(hira),
					gloss: glossFor(senses),
					meanings: glossesOf(senses)
				}
			];
		}
		return [];
	});
}

// --- Wrong spellings --------------------------------------------------------

interface Wrong {
	text: string;
	why?: string;
}

const FILLER_WORDS = new Set(
	(
		'the and for from with one ones something someone etc not way being into out off esp ' +
		'usually used make become'
	).split(' ')
);

function contentWords(glosses: string[]): Set<string> {
	return new Set(
		glosses
			.join(' ')
			.toLowerCase()
			.match(/[a-z]+/g)
			?.filter((w) => w.length > 2 && !FILLER_WORDS.has(w)) ?? []
	);
}

/**
 * Other common words with the same reading, inflected the same way. One whose
 * meaning shares a word with the card's is left out: it might be right too.
 */
function homophones(
	form: ReadingForm,
	entry: DictionaryEntry,
	pool: DictionaryEntry[]
): Required<Wrong>[] {
	const ours = contentWords(form.meanings);
	const ownSpellings = new Set(entry.kanji.map((k) => k.text));
	return pool.flatMap((other) => {
		if (other.id === entry.id || !other.common) return [];
		const kana = other.kana.find((k) => k.common && k.text === form.base.reading);
		if (!kana) return [];
		const spelling = other.kanji.find(
			(k) => k.common && HAN.test(k.text) && cardSensesFor(other, k.text, kana.text) !== null
		);
		if (!spelling || ownSpellings.has(spelling.text)) return [];
		const senses = cardSensesFor(other, spelling.text, kana.text)!;
		if (senses[0].misc.includes('uk')) return [];
		if ([...contentWords(glossesOf(other.senses))].some((w) => ours.has(w))) return [];

		let surface = spelling.text;
		if (form.inflection) {
			const theirs = inflectionFor(spelling.text, senses[0].pos);
			const { wordClass, suru } = form.inflection;
			if (!theirs || theirs.wordClass !== wordClass || theirs.suru !== suru) return [];
			if (!form.formId) surface = `${spelling.text}する`;
			else {
				const made = inflect(spelling.text, kana.text, theirs, form.formId);
				if (!made || made.reading !== form.reading) return [];
				surface = made.surface;
			}
		}
		return [{ text: surface, why: `${surface} means “${glossFor(senses)}”.` }];
	});
}

/** An invented spelling: what is shown, and its dictionary form, which must not be a word. */
interface Invented {
	surface: string;
	base: string;
}

const SWAPS_PER_KANJI = 4;
const MAX_SWAPPED_KANJI = 2;

function replaceChar(text: string, at: number, char: string): string {
	const chars = [...text];
	chars[at] = char;
	return chars.join('');
}

/**
 * Same-sounding kanji swapped in, for up to two of the word's kanji: `single`
 * per kanji, and `both` for every pair, so the options can share kanji two ways
 * (影響 / 映響 / 影境 / 映境) and none stands out as the one in common.
 */
function swappedSpellings(form: ReadingForm, groups: ReadingGroups) {
	const segments = alignReading(form.base.surface, form.base.reading, readingsByKanji(groups));
	const ownKanji = (at: number) => Number(form.focus?.includes(segments![at].char) ?? false);
	const positions = (segments ?? [])
		.map((s, at) => {
			const kanji = s.kana ? [] : [...(groups[s.reading] ?? '')];
			return {
				at,
				swaps: kanji.filter((k) => !form.base.surface.includes(k)).slice(0, SWAPS_PER_KANJI)
			};
		})
		.filter((p) => p.swaps.length > 0)
		.sort((a, b) => ownKanji(b.at) - ownKanji(a.at))
		.slice(0, MAX_SWAPPED_KANJI);

	const swap = (changes: [number, string][]): Invented => ({
		surface: changes.reduce((text, [at, c]) => replaceChar(text, at, c), form.surface),
		base: changes.reduce((text, [at, c]) => replaceChar(text, at, c), form.base.surface)
	});
	const single = positions.map((p) => p.swaps.map((c) => swap([[p.at, c]])));
	const both =
		positions.length < 2
			? []
			: positions[0].swaps.flatMap((a, i) =>
					positions[1].swaps.map((b, j) => ({
						first: i,
						second: j,
						...swap([
							[positions[0].at, a],
							[positions[1].at, b]
						])
					}))
				);
	return { single, both };
}

/** Wrong or missing okurigana: 厳い, 厳びしい, 厳しいかった. */
function brokenOkurigana(form: ReadingForm, groups: ReadingGroups): Invented[] {
	const { base, surface } = form;
	const segments = alignReading(base.surface, base.reading, readingsByKanji(groups));
	if (!segments) return [];
	const at = segments.findIndex((s, i) => i > 0 && s.kana && !segments[i - 1].kana);
	if (at < 0) return [];
	const out: Invented[] = [];
	const drop = (s: string) => s.slice(0, at) + s.slice(at + 1);
	if (surface[at] === base.surface[at]) {
		out.push({ surface: drop(surface), base: drop(base.surface) });
	}
	// The last sound of the kanji written out again: 厳びしい.
	const before = segments[at - 1].reading;
	const extra = before.slice(/[ゃゅょ]$/.test(before) ? -2 : -1);
	if (before.length > extra.length) {
		const add = (s: string) => s.slice(0, at) + extra + s.slice(at);
		out.push({ surface: add(surface), base: add(base.surface) });
	}
	if (
		form.inflection?.wordClass === 'i_adjective' &&
		surface.startsWith(base.surface.slice(0, -1))
	) {
		const ending = surface.slice(base.surface.length - 1);
		if (/^(かった|くない|くて)/.test(ending)) {
			out.push({ surface: base.surface + ending, base: base.surface + ending });
		}
	}
	return out;
}

/** Every invented spelling the forms might use, for the server to check against the dictionary. */
export function spellingsToCheck(forms: ReadingForm[], groups: ReadingGroups): string[] {
	return unique(
		forms.flatMap((form) => {
			const { single, both } = swappedSpellings(form, groups);
			return [...single.flat(), ...both, ...brokenOkurigana(form, groups)].map((i) => i.base);
		})
	);
}

const WRONG_OPTIONS = 3;
const MIN_WRONG_OPTIONS = 2;

interface Sources {
	entry: DictionaryEntry;
	homophones: DictionaryEntry[];
	/** Those of `spellingsToCheck` that turned out to be real words. */
	realWords: Set<string>;
	groups: ReadingGroups;
}

function wrongSpellings(form: ReadingForm, sources: Sources, rng: Rng): Wrong[] {
	const { entry, groups, realWords } = sources;
	const taken = new Set([form.surface, ...entry.kanji.map((k) => k.text)]);
	const wrong: Wrong[] = [];
	const add = (w: Wrong) => {
		if (wrong.length >= WRONG_OPTIONS || taken.has(w.text)) return;
		taken.add(w.text);
		wrong.push(w);
	};
	shuffle(homophones(form, entry, sources.homophones), rng).forEach(add);

	const unreal = (i: Invented) => !realWords.has(i.base);
	const notAWord = (i: Invented) => ({ text: i.surface, why: `${i.surface} is not a word.` });
	const { single, both } = swappedSpellings(form, groups);
	const grid =
		wrong.length === 0
			? shuffle(both, rng).find(
					(b) => unreal(b) && unreal(single[0][b.first]) && unreal(single[1][b.second])
				)
			: undefined;
	if (grid) {
		[single[0][grid.first], single[1][grid.second], grid].map(notAWord).forEach(add);
	} else {
		// One kanji only: swapping different ones would leave the answer as the odd one in.
		const [most = []] = single.map((s) => s.filter(unreal)).sort((a, b) => b.length - a.length);
		shuffle(most, rng).map(notAWord).forEach(add);
	}
	brokenOkurigana(form, groups)
		.filter(unreal)
		.forEach((i) => add({ text: i.surface, why: `${i.surface} is not how it is spelled.` }));
	return wrong;
}

// --- Wrong readings ---------------------------------------------------------

/** Voiced / unvoiced neighbours: the kana a learner mixes up. */
const VOICING = [
	'かが',
	'きぎ',
	'くぐ',
	'けげ',
	'こご',
	'さざ',
	'しじ',
	'すず',
	'せぜ',
	'そぞ',
	'ただ',
	'てで',
	'とど',
	'はばぱ',
	'ひびぴ',
	'ふぶぷ',
	'へべぺ',
	'ほぼぽ'
];
const O_AND_U_ENDINGS = /[おこそとのほもよろをごぞどぼぽょうくすつぬふむゆるぐずづぶぷゅ]$/;

/** Sound slips on one kanji's share of a reading: じゅんび -> じゅんぴ, じゅうんび, … */
function slips(part: string): string[] {
	const out: string[] = [];
	const [first] = part;
	for (const set of VOICING) {
		if (!set.includes(first)) continue;
		for (const other of set) if (other !== first) out.push(other + part.slice(1));
	}
	const tail = part.endsWith('ん') ? 'ん' : '';
	const stem = part.slice(0, part.length - tail.length);
	if (/[うい]$/.test(stem) && stem.length > 1) out.push(stem.slice(0, -1) + tail);
	else if (O_AND_U_ENDINGS.test(stem)) out.push(`${stem}う${tail}`);
	if (part.endsWith('っ')) out.push(part.slice(0, -1));
	else if (!tail) out.push(`${part}っ`);
	return out;
}

/** The reading divided by kanji, or as one kanji block before the shared kana ending. */
function readingParts(form: ReadingForm, groups: ReadingGroups): Segment[] {
	const { surface, reading } = form.base;
	const aligned = alignReading(surface, reading, readingsByKanji(groups));
	if (aligned) return aligned;
	let tail = 0;
	while (tail < reading.length - 1 && surface.at(-1 - tail) === reading.at(-1 - tail)) tail++;
	return [
		{ char: surface, reading: reading.slice(0, reading.length - tail), kana: false },
		...[...reading.slice(reading.length - tail)].map((c) => ({
			char: c,
			reading: c,
			kana: true
		}))
	];
}

const OTHER_READINGS = 2;

function wrongReadings(form: ReadingForm, groups: ReadingGroups, rng: Rng): Wrong[] {
	const byKanji = readingsByKanji(groups);
	const others: string[] = [];
	const slipped: string[] = [];
	let offset = 0;
	for (const part of readingParts(form, groups)) {
		const start = offset;
		offset += part.reading.length;
		// Okurigana stays as written, or the option could be ruled out by sight.
		if (part.kana || !form.reading.startsWith(part.reading, start)) continue;
		const swap = (to: string) =>
			form.reading.slice(0, start) + to + form.reading.slice(start + part.reading.length);
		for (const to of byKanji.get(part.char) ?? []) {
			if (to !== part.reading) others.push(swap(to));
		}
		slipped.push(...slips(part.reading).map(swap));
	}

	const taken = new Set([hira(form.reading), ...form.valid]);
	const wrong: string[] = [];
	const add = (reading: string, upTo: number) => {
		if (wrong.length >= upTo || taken.has(hira(reading))) return;
		if (/^っ|っ$|っ[っんあいうえおなにぬねのまみむめもやゆよらりるれろわ]/.test(reading)) return;
		taken.add(hira(reading));
		wrong.push(reading);
	};
	shuffle(others, rng).forEach((r) => add(r, OTHER_READINGS));
	shuffle(slipped, rng).forEach((r) => add(r, WRONG_OPTIONS));
	return wrong.map((text) => ({ text }));
}

// --- Items ------------------------------------------------------------------

function buildItem(
	kind: ReadingKind,
	form: ReadingForm,
	card: WordCard,
	sources: Sources,
	rng: Rng
): Omit<ReadingItem, 'id'> | null {
	const { surface, reading, label } = form;
	const shared = { drill: 'reading' as const, kind, form: surface };
	if (kind === 'spell') {
		const wrong = wrongSpellings(form, sources, rng);
		if (wrong.length < MIN_WRONG_OPTIONS) return null;
		return {
			...shared,
			prompt: reading,
			// Naming the word the form comes from would spell out the answer.
			...(label ? { note: label } : {}),
			gloss: form.gloss,
			answer: surface,
			accepted: [],
			options: shuffle(
				[{ text: surface, correct: true }, ...wrong.map((w) => ({ ...w, correct: false }))],
				rng
			)
		};
	}

	const item = {
		...shared,
		prompt: surface,
		...(label
			? { note: label === 'with する' ? `${card.target} + する` : `${label} of ${card.target}` }
			: {}),
		...(form.valid.some((r) => !form.accepted.map(hira).includes(r)) ? { gloss: form.gloss } : {}),
		answer: reading
	};
	if (kind === 'type') return { ...item, accepted: form.accepted, options: [] };
	const wrong = wrongReadings(form, sources.groups, rng);
	if (wrong.length < MIN_WRONG_OPTIONS) return null;
	return {
		...item,
		accepted: [],
		options: shuffle(
			[{ text: reading, correct: true }, ...wrong.map((w) => ({ ...w, correct: false }))],
			rng
		)
	};
}

const MAX_SPARES = 2;

export interface ReadingInput extends Sources {
	card: WordCard;
	forms: ReadingForm[];
	/** Spellings asked about in earlier rounds, used again only when nothing else is left. */
	avoid?: string[];
	rng: Rng;
}

export interface ReadingSet {
	items: ReadingItem[];
	/** Fresh items for after a miss. */
	spares: ReadingItem[];
}

/**
 * Two items (three for a word that inflects), each preferably on a different
 * form, plus up to two spares. The reading of a form is asked at most once, so a
 * word with one form and no possible spelling item gets a single item.
 */
export function buildReadingItems(input: ReadingInput): ReadingSet {
	const { card, forms, avoid = [], rng } = input;
	const seen = new Set(avoid);
	// A word that does not inflect is asked about as itself before its compounds.
	const itself = (f: ReadingForm) => Number(!isInflecting(forms) && f.surface === card.target);
	const pool = shuffle(forms, rng).sort(
		(a, b) => Number(seen.has(a.surface)) - Number(seen.has(b.surface)) || itself(b) - itself(a)
	);
	const asked = { read: new Set<string>(), spell: new Set<string>() };
	let count = 0;

	const used = (f: ReadingForm) => Number(asked.read.has(f.surface) || asked.spell.has(f.surface));
	// `untouched`: only a form no item has shown, in either direction.
	const next = (kind: ReadingKind, untouched = false): ReadingItem | null => {
		const done = kind === 'spell' ? asked.spell : asked.read;
		const open = pool.filter((f) => !done.has(f.surface) && !(untouched && used(f)));
		for (const form of [...open].sort((a, b) => used(a) - used(b))) {
			const built = buildItem(kind, form, card, input, rng);
			if (!built) continue;
			done.add(form.surface);
			count += 1;
			return { id: `r${count}`, ...built };
		}
		return null;
	};

	const wanted: ReadingKind[] = isInflecting(forms) ? ['type', 'pick', 'spell'] : ['type', 'spell'];
	const items: ReadingItem[] = [];
	for (const kind of wanted) {
		const item = next(kind) ?? (kind === 'spell' ? next('pick') : null);
		if (item) items.push(item);
	}
	const spares: ReadingItem[] = [];
	for (const kind of ['pick', 'type', 'spell'] as const) {
		if (spares.length >= MAX_SPARES) break;
		const spare = next(kind, true);
		if (spare) spares.push({ ...spare, spare: true });
	}
	return { items: shuffle(items, rng), spares };
}

// --- Grading ----------------------------------------------------------------

export type TypedVerdict = 'correct' | 'wrong' | 'has_kanji';

/**
 * A typed reading: exact, with hiragana and katakana the same. An answer with
 * kanji in it is a keyboard conversion, not an attempt.
 */
export function gradeReading(item: ReadingItem, text: string): TypedVerdict {
	if (HAN.test(text)) return 'has_kanji';
	const given = hira(normalizeAnswer(text));
	return item.accepted.some((r) => hira(normalizeAnswer(r)) === given) ? 'correct' : 'wrong';
}
