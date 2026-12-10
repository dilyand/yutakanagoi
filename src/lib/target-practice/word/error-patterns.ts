import { conjugate } from '../../conjugation-engine';
import { COPULA_FORMS, I_ADJECTIVE_FORMS, VERB_FORMS } from '../../conjugation-forms';
import type { WordClass } from '../../conjugation-word-list';
import { foldKey } from '../dictionary';
import { inflectionFor } from './inflect';

/**
 * Find and fix's errors (design doc §0.3): a hand-written table, per word class
 * and form, of what a learner might write instead of the right form. Code breaks
 * the sentence, so neither the error nor the key is ever a model's claim. A
 * wrong form is only used when it is not a form of the word (in any class the
 * dictionary gives it) and not a word of its own. Left out on purpose: dialect
 * forms (言うた, 食べるて), negatives (sentences forced into them come out
 * unnatural), and 厳しく -> 厳しい (natural when を is dropped: 厳しい指導してる).
 */

export type FixClass = WordClass | 'na_adjective';

export interface ErrorPattern {
	formId: string;
	/** The correct form, spelled and read. */
	right: string;
	rightReading: string;
	wrong: string;
	wrongReading: string;
	/** One line for the learner; it names the right form, so it is shown last. */
	why: string;
	/** The error only counts as one when the form ends the sentence. */
	finalOnly?: boolean;
	/** The wrong form is dropped if any of these is a dictionary word. */
	mustNotBeWords: string[];
}

/** How `word` can be broken, from its parts of speech; null for what the table has nothing for. */
export function fixClassFor(word: string, pos: string[]): FixClass | null {
	// Two kana (いる, する, くる) collide with other words' forms too easily.
	if (/^[ぁ-ゟ]{1,2}$/.test(word)) return null;
	const inflection = inflectionFor(word, pos);
	if (inflection && !inflection.suru) return inflection.wordClass;
	return pos.includes('adj-na') ? 'na_adjective' : null;
}

const NA_FORMS: Record<string, string> = { attributive: 'な', adverbial: 'に' };

/** Every form the word really has in `wordClass`. */
function realForms(word: string, wordClass: FixClass): string[] {
	const engine = wordClass === 'na_adjective' ? 'copula' : wordClass;
	const forms =
		engine === 'copula' ? COPULA_FORMS : engine === 'i_adjective' ? I_ADJECTIVE_FORMS : VERB_FORMS;
	return [
		word,
		...forms.flatMap(({ id }) => {
			try {
				return [conjugate(word, engine, id)];
			} catch {
				return []; // ある has no regular negative.
			}
		}),
		...(wordClass === 'na_adjective' ? Object.values(NA_FORMS).map((end) => word + end) : [])
	];
}

/** `reading` with the same change of ending that turned `word` into `surface`. */
function readAs(word: string, reading: string, surface: string): string {
	let same = 0;
	while (same < word.length && word[same] === surface[same]) same++;
	return reading.slice(0, reading.length - (word.length - same)) + surface.slice(same);
}

interface Row {
	formId: string;
	right: string;
	wrong: string;
	why: string;
	finalOnly?: boolean;
	mustNotBeWords?: string[];
}

function naRows(word: string): Row[] {
	const row = (formId: string, end: string, wrongEnd: string, what: string): Row => ({
		formId,
		right: word + end,
		wrong: word + wrongEnd,
		why: `${word} is a na-adjective: ${what} is ${word}${end}.`,
		// 温かい is a word, so 温かく and 温かかった are not mistakes.
		mustNotBeWords: [`${word}い`]
	});
	return [
		row('attributive', 'な', 'い', 'before a noun it'),
		row('adverbial', 'に', 'く', 'before a verb it'),
		row('past', 'だった', 'かった', 'its past'),
		row('te', 'で', 'くて', 'its joining form'),
		row('deshita', 'でした', 'かったです', 'its polite past')
	];
}

function adjectiveRows(word: string): Row[] {
	const stem = word.slice(0, -1);
	const rows = (formId: string, wrongs: string[], what: string): Row[] => {
		const right = conjugate(word, 'i_adjective', formId);
		return wrongs.map((wrong) => ({
			formId,
			right,
			wrong,
			why: `${word} is an i-adjective: ${what} is ${right}.`
		}));
	};
	return [
		...rows('past', [`${word}だった`, `${stem}くだった`], 'its past'),
		...rows('polite_past', [`${word}でした`, `${stem}くでした`], 'its polite past'),
		...rows('te', [`${word}くて`, `${stem}くで`], 'its joining form'),
		{
			formId: 'dictionary',
			right: word,
			wrong: `${word}だ`,
			why: `An i-adjective takes no だ: it is just ${word}.`,
			finalOnly: true
		}
	];
}

const VERB_NAMES: Record<string, string> = {
	ta: 'past',
	te: 'て-form',
	masu: 'polite form',
	tai: '「want to」 form',
	conditional_tara: 'たら-form'
};

function verbRows(word: string, wordClass: WordClass): Row[] {
	const form = (id: string) => conjugate(word, wordClass, id);
	const stem = form('masu').slice(0, -2);
	const aStem = wordClass.startsWith('godan') ? form('nai').slice(0, -2) : '';
	const prefix = word.slice(0, -2); // before する
	// 言うた and 言うたら are western Japanese, not mistakes.
	const dictionary = (end: string) => (wordClass === 'godan_u' ? [] : [word + end]);
	// Xった could be the past of another verb Xう or Xつ.
	const doubled = (end: string) => ({
		wrong: `${stem}っ${end}`,
		mustNotBeWords: [`${stem}う`, `${stem}つ`]
	});

	type Wrong = string | { wrong: string; mustNotBeWords: string[] };
	let table: Record<string, Wrong[]>;
	if (wordClass.startsWith('godan')) {
		table = {
			ta: [`${stem}た`, ...dictionary('た')],
			te: [`${stem}て`],
			masu: [`${word}ます`, `${aStem}ます`],
			tai: [`${aStem}たい`],
			conditional_tara: [`${stem}たら`, ...dictionary('たら')]
		};
	} else if (wordClass === 'ichidan') {
		table = {
			ta: [doubled('た'), `${word}た`],
			te: [doubled('て')],
			masu: [`${stem}ります`, `${word}ます`],
			tai: [`${stem}りたい`],
			conditional_tara: [doubled('たら'), `${word}たら`]
		};
	} else if (wordClass === 'suru') {
		table = {
			ta: [`${prefix}するた`, `${prefix}しった`],
			te: [`${prefix}しって`],
			masu: [`${prefix}するます`],
			tai: [`${prefix}すりたい`],
			conditional_tara: [`${prefix}しったら`, `${prefix}するたら`]
		};
	} else {
		table = {
			ta: [`${word}た`, doubled('た')],
			te: [doubled('て')],
			masu: [`${word}ます`],
			tai: [`${stem}りたい`],
			conditional_tara: [`${word}たら`, doubled('たら')]
		};
	}

	return Object.entries(table).flatMap(([formId, wrongs]) => {
		const right = form(formId);
		const why = `The ${VERB_NAMES[formId]} of ${word} is ${right}.`;
		return wrongs.map((w) => ({
			formId,
			right,
			why,
			...(typeof w === 'string' ? { wrong: w } : w)
		}));
	});
}

/** Everything the table offers for the word, before the dictionary has its say. */
export function errorCandidates(
	word: string,
	reading: string,
	wordClass: FixClass
): ErrorPattern[] {
	const rows =
		wordClass === 'na_adjective'
			? naRows(word)
			: wordClass === 'i_adjective'
				? adjectiveRows(word)
				: verbRows(word, wordClass as WordClass);
	return rows.map((row) => ({
		...row,
		// 来る is read differently inside the kanji, so its right form is conjugated on its own.
		rightReading:
			wordClass === 'kuru' && row.formId !== 'dictionary'
				? conjugate(reading, 'kuru', row.formId)
				: readAs(word, reading, row.right),
		wrongReading: readAs(word, reading, row.wrong),
		mustNotBeWords: [row.wrong, ...(row.mustNotBeWords ?? [])]
	}));
}

/**
 * The candidates that are certainly mistakes: not a form of the word in any of
 * `classes` (every class the dictionary gives this spelling), and nothing in
 * `mustNotBeWords` is a word (`words` holds the folded keys that are).
 */
export function usableErrors(
	word: string,
	candidates: ErrorPattern[],
	classes: FixClass[],
	words: Set<string>
): ErrorPattern[] {
	const real = new Set(classes.flatMap((c) => realForms(word, c)));
	return candidates.filter(
		(c) => !real.has(c.wrong) && !c.mustNotBeWords.some((w) => words.has(foldKey(w)))
	);
}
