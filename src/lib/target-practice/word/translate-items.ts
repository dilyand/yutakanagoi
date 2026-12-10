import type { DictionaryEntry } from '../dictionary';
import type { GradeInput } from '../grade';
import { hasJapaneseScript, normalizeAnswer, toHiragana } from '../normalize';
import type { WordCard } from '../types';
import { isKanaLine } from '../validate-items';
import { inflectionFor } from './inflect';
import { shuffle } from './reading-items';
import type { Rng } from './reading-items';
import type { Dropped } from './sense-items';

/**
 * Translate (design doc §0.3): English to Japanese, with the word's dictionary
 * form shown. A model writes the sentence and other good translations; an answer
 * that matches none of them goes to the grader, unless it does not use the word
 * at all, which code can see. Pure.
 */

export interface TranslateItem {
	id: string;
	drill: 'translate';
	kind: 'translate';
	english: string;
	sentence: string;
	kana: string;
	/** The word to use, in its dictionary form. */
	cue: string;
	/** Answers that need no grader. */
	accepted: string[];
	/** An answer must contain one of these (the word's stems); none means no check. */
	needs: string[];
	spare?: boolean;
}

export interface TranslatePlan {
	n: number;
	senseId: number;
	form: string;
}

export const TRANSLATE_COUNT = 2;
const SPARES = 1;
const MAX_SENTENCE = 60;
const MAX_VARIANTS = 3;

/**
 * What stays of the word however it is used or spelled: the whole word, or an
 * inflecting word without its ending. Deliberately loose (厳し also covers
 * 厳しすぎる); empty for the verbs whose stem itself changes.
 */
export function answerStems(card: WordCard, entry: DictionaryEntry | null): string[] {
	const pos = entry?.senses.flatMap((s) => s.pos) ?? [];
	const inflection = inflectionFor(card.target, pos);
	const own = inflection && !inflection.suru ? inflection.wordClass : null;
	if (own === 'kuru' || (own === 'suru' && card.target === 'する')) return [];
	const cut = own === null ? 0 : own === 'suru' ? 2 : 1;
	const spellings = [
		card.target,
		card.reading,
		...(entry ? [...entry.kanji, ...entry.kana].map((f) => f.text) : [])
	];
	const stems = spellings.map((s) => toHiragana(s.slice(0, s.length - cut)));
	return stems.every((s) => s !== '') ? [...new Set(stems)] : [];
}

export function planTranslate(
	card: WordCard,
	forms: string[],
	rng: Rng,
	first = 1
): TranslatePlan[] {
	const senses = shuffle(card.senses, rng);
	const spread = shuffle(forms, rng);
	return Array.from({ length: TRANSLATE_COUNT + SPARES }, (_, i) => ({
		n: first + i,
		senseId: senses[i % senses.length].id,
		form: spread[i % spread.length]
	}));
}

export interface RawTranslate {
	n: number;
	sentence: string;
	kana: string;
	english: string;
	variants: string[];
}

export function usesWord(needs: string[], answer: string): boolean {
	const text = toHiragana(normalizeAnswer(answer));
	return needs.length === 0 || needs.some((stem) => text.includes(stem));
}

/** A checked item still carrying its place in the plan and its other versions. */
export interface TranslateCandidate {
	n: number;
	item: TranslateItem;
	versions: string[];
}

export function checkTranslate(
	card: WordCard,
	plan: TranslatePlan[],
	raw: RawTranslate[],
	needs: string[],
	avoid: string[]
): { candidates: TranslateCandidate[]; dropped: Dropped[] } {
	const seen = new Set(avoid.map(normalizeAnswer));
	const candidates: TranslateCandidate[] = [];
	const dropped: Dropped[] = [];
	for (const slot of plan) {
		const written = raw.find((r) => r.n === slot.n);
		const sentence = written?.sentence.trim() ?? '';
		const problem = !written
			? 'not_written'
			: !hasJapaneseScript(sentence) || sentence.length > MAX_SENTENCE
				? 'sentence'
				: !sentence.includes(slot.form)
					? `missing_form: ${slot.form}`
					: !isKanaLine(written.kana.trim())
						? 'kana'
						: !written.english.trim() || hasJapaneseScript(written.english)
							? 'english'
							: seen.has(normalizeAnswer(sentence))
								? 'repeated_sentence'
								: null;
		if (problem || !written) {
			dropped.push({ n: slot.n, reason: problem ?? 'not_written' });
			continue;
		}
		seen.add(normalizeAnswer(sentence));
		const versions = [...new Set(written.variants.map((v) => v.trim()))]
			.filter(
				(v) =>
					hasJapaneseScript(v) &&
					v.length <= MAX_SENTENCE &&
					normalizeAnswer(v) !== normalizeAnswer(sentence) &&
					usesWord(needs, v)
			)
			.slice(0, MAX_VARIANTS);
		const kana = written.kana.trim();
		candidates.push({
			n: slot.n,
			versions,
			item: {
				id: `e${slot.n}`,
				drill: 'translate',
				kind: 'translate',
				english: written.english.trim(),
				sentence,
				kana,
				cue: card.target,
				accepted: [sentence, kana, ...versions],
				needs
			}
		});
	}
	return { candidates, dropped };
}

/** `missing_word` is not a try; `check` needs the grader. */
export function gradeTranslate(
	item: TranslateItem,
	answer: string
): 'correct' | 'missing_word' | 'check' {
	const typed = normalizeAnswer(answer);
	if (item.accepted.some((a) => normalizeAnswer(a) === typed)) return 'correct';
	return usesWord(item.needs, answer) ? 'check' : 'missing_word';
}

export function translateGradeInput(item: TranslateItem, learnerAnswer: string): GradeInput {
	return {
		mode: 'typed',
		instruction: `Translate the English cue into Japanese, using ${item.cue}.`,
		sentence: '',
		cue: item.english,
		answer: item.sentence,
		accepted: item.accepted.filter((a) => a !== item.kana),
		learnerAnswer,
		splitCorrection: true
	};
}
