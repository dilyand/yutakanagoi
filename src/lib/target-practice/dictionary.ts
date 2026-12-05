import { isKana } from './normalize';
import type { Candidate } from './lookup';

/**
 * Word lookup against a local copy of JMdict (design doc §2 step 2, as revised:
 * the dictionary replaces the Word candidate model call). Pure and
 * relative-import only, because scripts/import-dictionary.ts (run by tsx, which
 * has no `$lib` alias) shares `toDictionaryRow` with the lookup route.
 *
 * JMdict is the Electronic Dictionary Research and Development Group's data,
 * used under their licence (CC BY-SA 4.0) — see README.md for the credit line.
 * The app reads it from the `dictionary_entries` table; nothing here touches
 * the network or the database.
 */

const MAX_GLOSS_LENGTH = 100;
/** Glosses of the first sense that feed the picker's one-line gloss. */
const GLOSS_PARTS = 3;

// --- Stored shape --------------------------------------------------------

export interface DictForm {
	text: string;
	/** JMdict's "common" priority flag for this specific form. */
	common: boolean;
	/** JMdict tags, e.g. `rK` (rarely used kanji form). */
	tags: string[];
	/** Kana forms only: which kanji forms this reading belongs to; omitted when all. */
	appliesToKanji?: string[];
}

export interface DictSense {
	/** Parts of speech, e.g. `v1`, `adj-i`, `n`. */
	pos: string[];
	/** Misc tags; `uk` = usually written in kana. */
	misc: string[];
	glosses: string[];
	/** Omitted when the sense applies to every kanji form. */
	appliesToKanji?: string[];
	/** Omitted when the sense applies to every reading. */
	appliesToKana?: string[];
}

/** What the lookup reads back; the row minus its bookkeeping columns. */
export interface DictionaryEntry {
	id: number;
	common: boolean;
	kanji: DictForm[];
	kana: DictForm[];
	senses: DictSense[];
}

export interface DictionaryRow extends DictionaryEntry {
	/** NFKC-folded text of every written and kana form: the lookup key. */
	lookup_keys: string[];
	dict_version: string;
}

/** The slice of a jmdict-simplified word the import reads. Untrusted file contents. */
export interface JmdictWord {
	id: string | number;
	kanji: { common: boolean; text: string; tags: string[] }[];
	kana: { common: boolean; text: string; tags: string[]; appliesToKanji: string[] }[];
	sense: {
		partOfSpeech: string[];
		appliesToKanji: string[];
		appliesToKana: string[];
		misc: string[];
		gloss: { text: string }[];
	}[];
}

/**
 * JMdict stores Latin letters fullwidth (Ｔシャツ, ＳＮＳ); the input path folds
 * them with NFKC (cleanInput), so the lookup key is folded the same way.
 */
export function foldKey(text: string): string {
	return text.normalize('NFKC');
}

/** Whether an `appliesToKanji` / `appliesToKana` list restricts nothing. */
function appliesToAll(applies: string[] | undefined): boolean {
	return !applies || applies.length === 0 || applies.includes('*');
}

/** Slims one jmdict-simplified word into the stored row. */
export function toDictionaryRow(word: JmdictWord, dictVersion: string): DictionaryRow {
	const kanji: DictForm[] = word.kanji.map((k) => ({
		text: k.text,
		common: k.common,
		tags: k.tags
	}));
	const kana: DictForm[] = word.kana.map((k) => ({
		text: k.text,
		common: k.common,
		tags: k.tags,
		...(appliesToAll(k.appliesToKanji) ? {} : { appliesToKanji: k.appliesToKanji })
	}));
	const senses: DictSense[] = word.sense.map((s) => ({
		pos: s.partOfSpeech,
		misc: s.misc,
		glosses: s.gloss.map((g) => g.text),
		...(appliesToAll(s.appliesToKanji) ? {} : { appliesToKanji: s.appliesToKanji }),
		...(appliesToAll(s.appliesToKana) ? {} : { appliesToKana: s.appliesToKana })
	}));
	return {
		id: Number(word.id),
		common: kanji.some((k) => k.common) || kana.some((k) => k.common),
		kanji,
		kana,
		senses,
		lookup_keys: [...new Set([...kanji, ...kana].map((f) => foldKey(f.text)))],
		dict_version: dictVersion
	};
}

// --- Building the picker's candidates -----------------------------------

/** Tags that make a form a poor choice to show a learner as "the" spelling or reading. */
const RARE_KANJI_TAGS = ['rK', 'iK', 'oK', 'sK'];
const RARE_KANA_TAGS = ['rk', 'ik', 'ok', 'sk'];

function hasAny(tags: string[], wanted: string[]): boolean {
	return tags.some((t) => wanted.includes(t));
}

interface Match {
	entry: DictionaryEntry;
	kind: 'kanji' | 'kana';
	form: DictForm;
}

function matchEntry(entry: DictionaryEntry, key: string): Match | null {
	const kanji = entry.kanji.find((f) => foldKey(f.text) === key);
	if (kanji) return { entry, kind: 'kanji', form: kanji };
	const kana = entry.kana.find((f) => foldKey(f.text) === key);
	if (kana) return { entry, kind: 'kana', form: kana };
	return null;
}

function kanaFitsKanji(kana: DictForm, kanjiText: string): boolean {
	return appliesToAll(kana.appliesToKanji) || kana.appliesToKanji!.includes(kanjiText);
}

/**
 * The reading shown for a kanji form: its first ordinary applicable kana form,
 * preferring one written in hiragana (JMdict lists ウブ before うぶ, for 生).
 */
function readingForKanji(entry: DictionaryEntry, kanjiText: string): string | null {
	const fitting = entry.kana.filter((k) => kanaFitsKanji(k, kanjiText));
	const ordinary = fitting.filter((k) => !hasAny(k.tags, RARE_KANA_TAGS));
	const pool = ordinary.length > 0 ? ordinary : fitting;
	const preferred = pool.find((k) => /[ぁ-ゟ]/.test(k.text)) ?? pool[0];
	return preferred?.text ?? null;
}

/**
 * The spelling a learner normally sees. A kanji match keeps that spelling.
 * Kana input resolves to the entry's first ordinary kanji form (たべる → 食べる),
 * unless the word is usually written in kana (ある, ください) or has no kanji.
 */
function pickTarget(match: Match): { target: string; reading: string } | null {
	const { entry, kind, form } = match;
	if (kind === 'kanji') {
		const reading = readingForKanji(entry, form.text);
		return reading ? { target: foldKey(form.text), reading } : null;
	}
	const usuallyKana = entry.senses[0]?.misc.includes('uk') ?? false;
	const kanji = usuallyKana
		? undefined
		: entry.kanji.find((k) => !hasAny(k.tags, RARE_KANJI_TAGS) && kanaFitsKanji(form, k.text));
	return { target: foldKey(kanji ? kanji.text : form.text), reading: form.text };
}

function sensesFor(match: Match): DictSense[] {
	if (match.kind !== 'kanji') return match.entry.senses;
	return match.entry.senses.filter(
		(s) => appliesToAll(s.appliesToKanji) || s.appliesToKanji!.includes(match.form.text)
	);
}

/**
 * The first few glosses of the first sense that has any (厳しい → "severe;
 * strict; rigid"): the picker's one line to tell homographs apart (later and
 * weaker senses, like 締め切り's "cofferdam", would only blur it), and a card
 * sense that cites one dictionary sense. Whole trailing parts are dropped to
 * stay under the length limit.
 */
export function glossFor(senses: DictSense[]): string {
	const first = senses.find((s) => s.glosses.length > 0);
	const parts: string[] = [];
	for (const gloss of first?.glosses.slice(0, GLOSS_PARTS) ?? []) {
		const trimmed = gloss.trim();
		if (trimmed && !parts.includes(trimmed)) parts.push(trimmed);
	}
	while (parts.length > 1 && parts.join('; ').length > MAX_GLOSS_LENGTH) parts.pop();
	return parts.join('; ').slice(0, MAX_GLOSS_LENGTH);
}

/** A card sense that groups several dictionary senses: the first gloss of each. */
export function cardGlossFor(cited: DictSense[]): string {
	if (cited.length === 1) return glossFor(cited);
	return [...new Set(cited.map((s) => s.glosses[0].trim()))].join('; ');
}

// --- The senses behind a card -------------------------------------------

/** JMdict `misc` tags of senses a card leaves out: archaic and obsolete. */
const OLD_SENSE_TAGS = ['arch', 'obs'];

/**
 * The senses a Word card is written from: those of `entry` that apply to this
 * spelling AND this reading, without archaic or obsolete ones (all applicable
 * ones if that would leave none), in JMdict's order.
 *
 * The pair comes back from the client, so it is checked here: null when the
 * entry does not have that spelling with that reading, or no sense applies. A
 * kana spelling is its own reading; a sense restricted to certain kanji still
 * counts for it when one of those takes the reading.
 */
export function cardSensesFor(
	entry: DictionaryEntry,
	target: string,
	reading: string
): DictSense[] | null {
	const resolved = resolveReading(entry, target, reading);
	if (!resolved) return null;
	const listed = listedSenses(entry, resolved.kana, resolved.spellings);
	return listed.length > 0 ? listed : null;
}

/**
 * The kana form and the kanji spellings a (target, reading) pair stands for, or
 * null when the entry does not have that pair. A kana target has no spelling of
 * its own, so it stands for every kanji spelling its reading can be written with.
 */
function resolveReading(
	entry: DictionaryEntry,
	target: string,
	reading: string
): { kana: DictForm; spellings: DictForm[] } | null {
	const targetKey = foldKey(target);
	const readingKey = foldKey(reading);
	const kana = entry.kana.find((f) => foldKey(f.text) === readingKey);
	if (!kana) return null;
	const kanji = entry.kanji.find((f) => foldKey(f.text) === targetKey);
	if (kanji ? !kanaFitsKanji(kana, kanji.text) : targetKey !== readingKey) return null;
	return {
		kana,
		spellings: kanji ? [kanji] : entry.kanji.filter((k) => kanaFitsKanji(kana, k.text))
	};
}

/** The current senses (see `cardSensesFor`) of one reading of the given spellings. */
function listedSenses(entry: DictionaryEntry, kana: DictForm, spellings: DictForm[]): DictSense[] {
	const readingKey = foldKey(kana.text);
	const applicable = entry.senses.filter(
		(s) =>
			s.glosses.length > 0 &&
			(appliesToAll(s.appliesToKana) || s.appliesToKana!.some((k) => foldKey(k) === readingKey)) &&
			(appliesToAll(s.appliesToKanji) || spellings.some((k) => s.appliesToKanji!.includes(k.text)))
	);
	const current = applicable.filter((s) => !hasAny(s.misc, OLD_SENSE_TAGS));
	return current.length > 0 ? current : applicable;
}

// --- Two readings of one word -------------------------------------------

/**
 * How another reading of the same word differs from the card's, where the
 * dictionary splits the senses between them (避ける: さける avoids a situation or
 * question, よける dodges something physically).
 */
export interface ReadingContrast {
	/** The other reading, as the dictionary writes it. */
	reading: string;
	/** One per sense `cardSensesFor` lists, in order: whether the other reading has it too. */
	shared: boolean[];
	/** The senses only the other reading has. */
	otherOnly: DictSense[];
}

/**
 * The other reading of the card's word to compare it with, or null when there is
 * none worth comparing: each reading must have a listed sense the other lacks (a
 * reading that only has fewer senses, or the same ones, is not a contrast). With
 * several other readings, the one with the most senses of its own. Rare kana
 * forms are never offered.
 */
export function readingContrastFor(
	entry: DictionaryEntry,
	target: string,
	reading: string
): ReadingContrast | null {
	const resolved = resolveReading(entry, target, reading);
	if (!resolved) return null;
	const { kana, spellings } = resolved;
	const own = listedSenses(entry, kana, spellings);

	let best: ReadingContrast | null = null;
	for (const other of entry.kana) {
		if (foldKey(other.text) === foldKey(kana.text) || hasAny(other.tags, RARE_KANA_TAGS)) continue;
		if (spellings.length > 0 && !spellings.some((k) => kanaFitsKanji(other, k.text))) continue;
		// Archaic senses never make a reading worth comparing, even when it has nothing else.
		const theirs = listedSenses(entry, other, spellings).filter(
			(x) => !hasAny(x.misc, OLD_SENSE_TAGS)
		);
		const otherOnly = theirs.filter((s) => !own.includes(s));
		const hasOwn = own.some((s) => !theirs.includes(s));
		if (otherOnly.length === 0 || !hasOwn) continue;
		if (!best || otherOnly.length > best.otherOnly.length) {
			best = { reading: other.text, shared: own.map((s) => theirs.includes(s)), otherOnly };
		}
	}
	return best;
}

/** What a Word card is written from: its senses, and a second reading to compare. */
export interface CardDictionary {
	senses: DictSense[];
	contrast: ReadingContrast | null;
}

export function cardDictionaryFor(
	entry: DictionaryEntry,
	target: string,
	reading: string
): CardDictionary | null {
	const senses = cardSensesFor(entry, target, reading);
	return senses ? { senses, contrast: readingContrastFor(entry, target, reading) } : null;
}

/**
 * Turns the entries a typed word matched into picker candidates: forms the typed
 * text matches exactly, ordered common first (by the matched form's own flag, so
 * はし ranks 橋 above 嘴, whose common reading is くちばし), then uncommon ones
 * (ひとけ), then JMdict's own order. Not capped here: `validateCandidates` runs
 * over the result as the shared trust boundary, drops invalid or duplicate
 * candidates and applies the cap, so a dropped one doesn't leave the picker short.
 */
export function buildCandidates(typed: string, entries: DictionaryEntry[]): Candidate[] {
	const key = foldKey(typed);
	const matches = entries
		.map((entry) => matchEntry(entry, key))
		.filter((m): m is Match => m !== null)
		.sort(
			(a, b) =>
				Number(b.form.common) - Number(a.form.common) ||
				Number(b.entry.common) - Number(a.entry.common) ||
				a.entry.id - b.entry.id
		);

	const candidates: Candidate[] = [];
	for (const match of matches) {
		const picked = pickTarget(match);
		if (!picked || !isKana(picked.reading, { allowPatternMarks: true })) continue;
		const gloss = glossFor(sensesFor(match));
		if (gloss === '') continue;
		candidates.push({
			target: picked.target,
			reading: picked.reading,
			gloss,
			entryId: match.entry.id
		});
	}
	return candidates;
}
