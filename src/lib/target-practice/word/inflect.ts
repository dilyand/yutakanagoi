import { conjugate } from '../../conjugation-engine';
import { getFormLabel } from '../../conjugation-forms';
import type { WordClass } from '../../conjugation-word-list';

/**
 * The bridge from a dictionary entry to the app's conjugation engine, for the
 * Word reading drill: which class a word is (only the ones the engine conjugates
 * correctly), and a form's spelling and reading together.
 */

/** A conjugation class, plus whether する is added to the word first (準備 -> 準備する). */
export interface Inflection {
	wordClass: WordClass;
	suru: boolean;
}

const GODAN: Record<string, WordClass> = {
	v5u: 'godan_u',
	v5k: 'godan_ku',
	v5g: 'godan_gu',
	v5s: 'godan_su',
	v5t: 'godan_tsu',
	v5n: 'godan_nu',
	v5b: 'godan_bu',
	v5m: 'godan_mu',
	v5r: 'godan_ru'
};

/** The forms asked about, per class: everyday ones, so a reading item stays a reading item. */
const VERB_FORM_IDS = ['ta', 'te', 'nai', 'nakatta', 'masu', 'conditional_tara'];
const ADJECTIVE_FORM_IDS = ['past', 'negative', 'past_negative', 'te', 'adverbial'];

/**
 * How `word` inflects given its dictionary parts of speech, or null. The
 * irregular classes the engine does not know (ある, くださる, 問う, かっこいい,
 * 愛する) are left uninflected rather than conjugated wrongly.
 */
export function inflectionFor(word: string, pos: string[]): Inflection | null {
	const own = (wordClass: WordClass): Inflection => ({ wordClass, suru: false });
	for (const tag of pos) {
		if (GODAN[tag]) return own(GODAN[tag]);
		if (tag === 'v5k-s') return word === '行く' ? own('godan_ku') : null;
		if (tag === 'v1' || tag === 'v1-s') return own('ichidan');
		if (tag === 'vk') return word.endsWith('来る') ? own('kuru') : null;
		if (tag === 'vs-i') return word.endsWith('する') ? own('suru') : null;
		if (tag === 'adj-i') return own('i_adjective');
	}
	return pos.includes('vs') ? { wordClass: 'suru', suru: true } : null;
}

export function formIdsFor(inflection: Inflection): string[] {
	return inflection.wordClass === 'i_adjective' ? ADJECTIVE_FORM_IDS : VERB_FORM_IDS;
}

export function formLabel(inflection: Inflection, formId: string): string {
	return getFormLabel(inflection.wordClass, formId);
}

/**
 * One form of a word, spelled and read. The engine conjugates the spelling; the
 * reading gets the same change of ending (行く -> 行った, いく -> いった), except
 * 来る, whose reading changes inside the kanji and is conjugated on its own.
 * Null when the reading does not end the way the spelling does.
 */
export function inflect(
	spelling: string,
	reading: string,
	inflection: Inflection,
	formId: string
): { surface: string; reading: string } | null {
	const { wordClass, suru } = inflection;
	const base = suru ? `${spelling}する` : spelling;
	const baseReading = suru ? `${reading}する` : reading;
	const surface = conjugate(base, wordClass, formId);
	if (wordClass === 'kuru') {
		return { surface, reading: conjugate(baseReading, wordClass, formId) };
	}
	let same = 0;
	while (same < base.length && base[same] === surface[same]) same++;
	const dropped = base.slice(same);
	if (!baseReading.endsWith(dropped)) return null;
	return {
		surface,
		reading: baseReading.slice(0, baseReading.length - dropped.length) + surface.slice(same)
	};
}
