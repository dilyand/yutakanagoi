import type { DictionaryEntry } from '../dictionary';
import { cardSensesFor } from '../dictionary';
import { hasJapaneseScript, normalizeAnswer } from '../normalize';
import type { WordCard } from '../types';
import { isKanaLine } from '../validate-items';
import { formIdsFor, inflect, inflectionFor } from './inflect';
import { shuffle } from './reading-items';
import type { Rng } from './reading-items';

/**
 * Sense in context (design doc §0.3): a sentence with the word in it, and either
 * "which meaning is used here?" (`which`, options are the card's own senses) or
 * "what does this sentence say?" (`says`, four English readings). Code decides
 * what each sentence is for, which sense and which form it uses; a model writes
 * it; code checks its shape; a second model solves it without the key. Anything
 * doubtful is dropped. Pure: the model calls are the server's.
 */

export type SenseKind = 'which' | 'says';

export interface SenseOption {
	text: string;
	correct: boolean;
	/** `says` only, on wrong options. */
	why?: string;
}

export interface SenseItem {
	id: string;
	drill: 'sense';
	kind: SenseKind;
	sentence: string;
	/** The whole sentence in kana, shown on tap. */
	kana: string;
	/** The target as it appears in the sentence. */
	focus: string;
	english: string;
	senseId: number;
	options: SenseOption[];
	spare?: boolean;
}

export interface SenseSet {
	items: SenseItem[];
	/** Fresh items for after a miss. */
	spares: SenseItem[];
}

/** One sentence to be written. */
export interface SensePlan {
	n: number;
	kind: SenseKind;
	senseId: number;
	/** The exact form of the word the sentence must contain. */
	form: string;
}

/** A sentence asked to use one of these tends to come out unnatural. */
const NEGATIVE_FORM_IDS = new Set(['nai', 'nakatta', 'negative', 'past_negative']);

/** The forms a sentence may be asked to use: the word, and its affirmative conjugations. */
export function sentenceForms(card: WordCard, entry: DictionaryEntry | null): string[] {
	const senses = entry ? cardSensesFor(entry, card.target, card.reading) : null;
	const inflection = senses ? inflectionFor(card.target, senses[0].pos) : null;
	// A する-noun is found inside its する forms, so the noun itself is enough.
	if (!inflection || inflection.suru) return [card.target];
	const conjugated = formIdsFor(inflection)
		.filter((formId) => !NEGATIVE_FORM_IDS.has(formId))
		.flatMap((formId) => inflect(card.target, card.reading, inflection, formId)?.surface ?? []);
	return [...new Set([card.target, ...conjugated])];
}

/** How many items a session asks; one more sentence is written as the spare. */
export function senseCount(card: WordCard): number {
	return card.senses.length > 1 ? 3 : 2;
}

const SPARES = 1;

/**
 * With three or more senses: two `which`, one `says`, and a `which` spare;
 * otherwise all `says` (two senses would make `which` a coin toss). Senses and
 * forms are spread over the sentences.
 */
export function planSense(card: WordCard, forms: string[], rng: Rng): SensePlan[] {
	const total = senseCount(card) + SPARES;
	const which = card.senses.length > 2;
	const senses = shuffle(card.senses, rng);
	const spread = shuffle(forms, rng);
	return Array.from({ length: total }, (_, i) => ({
		n: i + 1,
		kind: which && i !== senseCount(card) - 1 ? 'which' : 'says',
		senseId: senses[i % senses.length].id,
		form: spread[i % spread.length]
	}));
}

export interface RawSentence {
	n: number;
	sentence: string;
	kana: string;
	english: string;
}

export interface RawSays extends RawSentence {
	wrong1: { text: string; why: string };
	wrong2: { text: string; why: string };
	wrong3: { text: string; why: string };
}

export interface RawSense {
	which: RawSentence[];
	says: RawSays[];
}

export interface Dropped {
	n: number;
	reason: string;
}

const MAX_SENTENCE = 60;

const isEnglish = (text: string) => text.trim() !== '' && !hasJapaneseScript(text);

function sentenceProblem(plan: SensePlan, raw: RawSentence, seen: Set<string>): string | null {
	const sentence = raw.sentence.trim();
	if (!hasJapaneseScript(sentence) || sentence.length > MAX_SENTENCE) return 'sentence';
	if (!sentence.includes(plan.form)) return `missing_form: ${plan.form}`;
	if (!raw.kana.trim() || !isKanaLine(raw.kana)) return 'kana';
	if (!isEnglish(raw.english)) return 'english';
	if (seen.has(normalizeAnswer(sentence))) return 'repeated_sentence';
	return null;
}

function optionsFor(
	card: WordCard,
	plan: SensePlan,
	raw: RawSentence | RawSays,
	rng: Rng
): SenseOption[] | string {
	if (plan.kind === 'which') {
		return card.senses.map((s) => ({ text: s.gloss, correct: s.id === plan.senseId }));
	}
	const { wrong1, wrong2, wrong3, english } = raw as RawSays;
	const wrong = [wrong1, wrong2, wrong3];
	if (!wrong.every((w) => isEnglish(w.text) && w.why.trim() !== '')) return 'wrong_option';
	const texts = [english, ...wrong.map((w) => w.text)].map(normalizeAnswer);
	if (new Set(texts).size !== texts.length) return 'duplicate_options';
	return shuffle<SenseOption>(
		[
			{ text: english.trim(), correct: true },
			...wrong.map((w) => ({ text: w.text.trim(), correct: false, why: w.why.trim() }))
		],
		rng
	);
}

/** A checked item still carrying its place in the plan. */
export interface Candidate {
	n: number;
	item: SenseItem;
}

/**
 * The model's sentences that have the right shape, in plan order. `avoid` are
 * sentences the learner has already seen (earlier rounds, the card).
 */
export function checkSense(
	card: WordCard,
	plan: SensePlan[],
	raw: RawSense,
	avoid: string[],
	rng: Rng
): { candidates: Candidate[]; dropped: Dropped[] } {
	const seen = new Set(avoid.map(normalizeAnswer));
	const candidates: Candidate[] = [];
	const dropped: Dropped[] = [];
	for (const slot of plan) {
		const written = raw[slot.kind].find((r) => r.n === slot.n);
		if (!written) {
			dropped.push({ n: slot.n, reason: 'not_written' });
			continue;
		}
		const problem = sentenceProblem(slot, written, seen);
		const options = problem ?? optionsFor(card, slot, written, rng);
		if (typeof options === 'string') {
			dropped.push({ n: slot.n, reason: options });
			continue;
		}
		seen.add(normalizeAnswer(written.sentence));
		candidates.push({
			n: slot.n,
			item: {
				id: `m${slot.n}`,
				drill: 'sense',
				kind: slot.kind,
				sentence: written.sentence.trim(),
				kana: written.kana.trim(),
				focus: slot.form,
				english: written.english.trim(),
				senseId: slot.senseId,
				options
			}
		});
	}
	return { candidates, dropped };
}

/** The solver's answer for the item it was given as number `item` (from 1). */
export interface Solved {
	item: number;
	/** Numbers (from 1) of every option it would accept. */
	defensible: number[];
	natural: boolean;
	note: string;
}

/**
 * Keeps what the solver confirms: natural, and exactly the keyed option
 * accepted. An item it did not answer is dropped too.
 */
export function applySolved(
	candidates: Candidate[],
	results: Solved[]
): { kept: Candidate[]; dropped: Dropped[] } {
	const kept: Candidate[] = [];
	const dropped: Dropped[] = [];
	candidates.forEach((candidate, i) => {
		const solved = results.find((r) => r.item === i + 1);
		const key = candidate.item.options.findIndex((o) => o.correct) + 1;
		const accepted = solved ? [...new Set(solved.defensible)] : [];
		if (solved?.natural && accepted.length === 1 && accepted[0] === key) {
			kept.push(candidate);
		} else {
			dropped.push({
				n: candidate.n,
				reason: solved
					? `solver: accepts ${accepted.join(',') || 'none'}, key ${key}, natural ${solved.natural} (${solved.note})`
					: 'solver: no answer'
			});
		}
	});
	return { kept, dropped };
}

/** The first `senseCount` survivors are the session's items; any left over is the spare. */
export function senseSet(card: WordCard, kept: Candidate[]): SenseSet {
	const items = kept.slice(0, senseCount(card)).map((c) => c.item);
	const spares = kept.slice(items.length).map((c) => ({ ...c.item, spare: true }));
	return { items, spares };
}
