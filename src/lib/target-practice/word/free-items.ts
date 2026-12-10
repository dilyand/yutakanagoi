import { cardSensesFor } from '../dictionary';
import type { DictionaryEntry } from '../dictionary';
import type { GradeInput } from '../grade';
import { hasJapaneseScript, normalizeAnswer, toHiragana } from '../normalize';
import type { WordCard } from '../types';
import type { ErrorPattern } from './error-patterns';
import { formIdsFor, formLabel, inflect, inflectionFor } from './inflect';
import { shuffle } from './reading-items';
import type { Rng } from './reading-items';
import { answerStems } from './translate-items';

/**
 * Free sentence (design doc §0.3): the learner writes a sentence of their own, in
 * a form and sense the session picks. Built entirely by code (no model writes
 * anything); the model only grades the answer. Pure.
 */

export interface FreeItem {
	id: string;
	drill: 'free';
	kind: 'free';
	/** The word as the card gives it. */
	target: string;
	/** The form to write: its spelling and reading. */
	form: string;
	formReading: string;
	/** `past`; absent for the dictionary form. */
	label?: string;
	senseId: number;
	gloss: string;
	/** Spellings that count as the requested form (the surface and its reading). */
	accepts: string[];
	/** An answer must contain one of these (the word's stems) to count as an answer at all. */
	needs: string[];
	/** Known mistakes for this form, with the line that explains each. */
	wrong: { text: string; why: string }[];
	/** The card's own sentence for this sense, shown with "Show answer". */
	example: string;
	spare?: boolean;
}

export interface FreeSet {
	items: FreeItem[];
	spares: FreeItem[];
}

export interface FreeForm {
	surface: string;
	reading: string;
	label?: string;
}

/** A sentence shorter than the form plus this is not a sentence. */
const MIN_EXTRA = 4;

/**
 * The forms a sentence may be asked to use: the word itself and, for a word that
 * inflects, its everyday forms (negatives included: a learner writing their own
 * sentence is not forced into an unnatural one).
 */
export function freeForms(card: WordCard, entry: DictionaryEntry | null): FreeForm[] {
	const own: FreeForm = { surface: card.target, reading: card.reading };
	const senses = entry ? cardSensesFor(entry, card.target, card.reading) : null;
	const inflection = senses ? inflectionFor(card.target, senses[0].pos) : null;
	// A する-noun is written inside its する forms, so the noun itself is the form.
	if (!inflection || inflection.suru) return [own];
	const made = formIdsFor(inflection).flatMap((id) => {
		const form = inflect(card.target, card.reading, inflection, id);
		return form
			? [{ surface: form.surface, reading: form.reading, label: formLabel(inflection, id) }]
			: [];
	});
	const seen = new Set([own.surface]);
	return [own, ...made.filter((f) => !seen.has(f.surface) && seen.add(f.surface))];
}

/**
 * One item: a form (preferring one not asked about before) and a sense, both at
 * random. `errors` are the table's mistakes for the word, if any.
 */
export function buildFreeItem(
	card: WordCard,
	entry: DictionaryEntry | null,
	errors: ErrorPattern[],
	avoid: string[],
	rng: Rng
): FreeItem {
	const seen = new Set(avoid);
	const form = shuffle(freeForms(card, entry), rng).sort(
		(a, b) => Number(seen.has(a.surface)) - Number(seen.has(b.surface))
	)[0];
	const sense = shuffle(card.senses, rng)[0];
	return {
		// Not `f1`: find and fix items are `f1`, `f2`, ... and items are found by id alone.
		id: 'free1',
		drill: 'free',
		kind: 'free',
		target: card.target,
		form: form.surface,
		formReading: form.reading,
		...(form.label ? { label: form.label } : {}),
		senseId: sense.id,
		gloss: sense.gloss,
		accepts: [...new Set([form.surface, form.reading])],
		needs: answerStems(card, entry),
		wrong: errors
			.filter((e) => e.right === form.surface)
			.map((e) => ({ text: e.wrong, why: e.why })),
		example: sense.example
	};
}

export function freeSetFor(
	card: WordCard,
	entry: DictionaryEntry | null,
	errors: ErrorPattern[],
	avoid: string[] = [],
	rng: Rng = Math.random
): FreeSet {
	return { items: [buildFreeItem(card, entry, errors, avoid, rng)], spares: [] };
}

/** What the learner is asked, as one line (also the grader's task). */
export function freeTask(item: FreeItem): string {
	const form = item.label
		? `${item.form}, the ${formName(item.label)} of ${item.target}`
		: item.form;
	return `Write one sentence of your own using ${form}, with the meaning “${item.gloss}”.`;
}

/** `past` -> `past form`; `〜て form` stays as it is. */
const formName = (label: string) => (label.endsWith('form') ? label : `${label} form`);

const compact = (text: string) => toHiragana(normalizeAnswer(text));

/**
 * `short` and `missing_word` are not tries; `wrong_form` is a try (the word is
 * there, in another form) that needs no grader; `check` goes to the grader.
 */
export type FreeVerdict = 'short' | 'missing_word' | 'wrong_form' | 'check';

export function checkFree(item: FreeItem, answer: string): FreeVerdict {
	const text = compact(answer);
	if (!hasJapaneseScript(answer) || text.length < compact(item.form).length + MIN_EXTRA) {
		return 'short';
	}
	if (item.needs.length > 0 && !item.needs.some((stem) => text.includes(stem))) {
		return 'missing_word';
	}
	return item.accepts.some((a) => text.includes(compact(a))) ? 'check' : 'wrong_form';
}

/** The local line for an answer in the wrong form; names the form asked for, not its spelling. */
export function wrongFormProblem(item: FreeItem): string {
	return item.label
		? `This doesn't use the ${formName(item.label)} of ${item.target}.`
		: `This doesn't use ${item.target} as it is written in the dictionary.`;
}

/** The table's explanation when the answer contains one of its known mistakes. */
export function wrongFormWhy(item: FreeItem, answer: string): string | undefined {
	return item.wrong.find((w) => answer.includes(w.text))?.why;
}

export function freeGradeInput(item: FreeItem, learnerAnswer: string): GradeInput {
	return {
		mode: 'use',
		instruction:
			`${freeTask(item)} It must use exactly that form of the word, in that meaning, ` +
			'and be a natural, grammatical sentence.',
		sentence: '',
		expected: [],
		free: true,
		learnerAnswer,
		splitCorrection: true,
		outright: true
	};
}
