import { z } from 'zod';
import { UNTRUSTED_INPUT_NOTE, tagUntrusted } from '$lib/server/claude-shared';
import type { WordCard } from '$lib/target-practice/types';
import type { Candidate, SensePlan } from '$lib/target-practice/word/sense-items';
import { LEARNER_LEVEL } from './prompts';

/**
 * Sense in context's two prompts: write the sentences, then solve them blind.
 * The wrong options are three named fields because an output schema cannot fix
 * the length of a list, and asking for exactly three was not followed.
 */

const text = () => z.string();
const wrong = () => z.object({ text: text(), why: text() });
const sentenceFields = () => ({
	n: z.number().int(),
	sentence: text(),
	kana: text(),
	english: text()
});

export const SenseResult = z.object({
	which: z.array(z.object(sentenceFields())),
	says: z.array(
		z.object({ ...sentenceFields(), wrong1: wrong(), wrong2: wrong(), wrong3: wrong() })
	)
});

export const SolveResult = z.object({
	results: z.array(
		z.object({
			item: z.number().int(),
			defensible: z.array(z.number().int()),
			natural: z.boolean(),
			note: text()
		})
	)
});

const GENERATE_SYSTEM = [
	`You write sense-in-context practice items for a Japanese learner (${LEARNER_LEVEL}) drilling ONE ` +
		'target word. You are told which sentences to write: the kind, the sense of the word to use, ' +
		'and the exact form of the word. A program discards any item that breaks a rule below.',
	'SENTENCES.',
	'- A natural, everyday sentence of about 8 to 30 characters, from a real situation, not a ' +
		'dictionary definition.',
	'- It contains the given form exactly as given, used in the given sense, and supports ONLY that ' +
		'sense. The rest of the sentence should not give the meaning away without the target word.',
	'- "kana" is the WHOLE sentence in hiragana (katakana words stay katakana), keeping the ' +
		'punctuation. No kanji, no romaji.',
	'- "english" is the natural English meaning of the sentence, one sentence.',
	'- "n" is the number of the sentence you were asked for.',
	'KINDS. Put kind "which" sentences in the "which" list and kind "says" sentences in the "says" ' +
		'list; a list with nothing asked for is empty.',
	'- A "says" item asks the learner what the sentence says: "english" is the right answer, and ' +
		'wrong1, wrong2 and wrong3 are three wrong English readings of the same length and style that ' +
		'a learner who misread the sentence could choose. When the word has more than one sense, ' +
		'wrong1 is the sentence read in another of its senses. The others: the opposite, the wrong ' +
		'person or time, or a reading from a wrong situation. Each must be CLEARLY wrong for this ' +
		'sentence, never also a defensible reading.',
	'- Japanese often leaves unsaid who does it (I, you, he, she, they) and whether there is one or ' +
		'many. A wrong option must never differ from "english" only in something the sentence leaves ' +
		'unsaid.',
	'- "why" is one short English sentence (at most 15 words) on why that option is wrong.',
	'Everything except "sentence" and "kana" is in English; "why" may quote Japanese.',
	UNTRUSTED_INPUT_NOTE
].join('\n');

export function sensePrompt(
	card: WordCard,
	plan: SensePlan[],
	avoid: string[]
): { system: string; user: string } {
	const senses = card.senses.map((s) => `${s.id}. ${s.gloss}`).join('\n');
	const wanted = plan
		.map((p) => `Sentence ${p.n}: kind "${p.kind}", sense ${p.senseId}, form ${p.form}`)
		.join('\n');
	const user = [
		'The target word and its senses:',
		tagUntrusted(`${card.target} (${card.reading})\n${senses}`),
		'Sentences the learner has already seen (do not reuse or lightly rephrase):',
		tagUntrusted(avoid.join('\n') || '(none)'),
		'Write these:',
		wanted
	].join('\n');
	return { system: GENERATE_SYSTEM, user };
}

const SOLVE_SYSTEM = [
	'You are a careful native-level Japanese reader checking practice items WITHOUT an answer key. ' +
		'Each item has a Japanese sentence and numbered options: either meanings of one word in it, or ' +
		'English readings of the whole sentence.',
	'For each item list in "defensible" the number of EVERY option a careful native speaker would ' +
		'accept as correct for that sentence: usually exactly one; several if more than one is ' +
		'genuinely defensible; empty if none.',
	'"natural": is the sentence natural, grammatical Japanese that a native speaker would say?',
	'"note": at most 12 words.',
	'Return one result per item, with "item" = the item number.',
	UNTRUSTED_INPUT_NOTE
].join('\n');

/** The items as the learner would see them, with nothing that tells the key. */
export function solvePrompt(
	card: WordCard,
	candidates: Candidate[]
): { system: string; user: string } {
	const user = candidates
		.map(({ item }, i) =>
			[
				`Item ${i + 1}`,
				`Sentence: ${item.sentence}`,
				item.kind === 'which'
					? `Which meaning of ${card.target} is used?`
					: 'What does this sentence say?',
				...item.options.map((o, j) => `${j + 1}. ${o.text}`)
			].join('\n')
		)
		.join('\n\n');
	return { system: SOLVE_SYSTEM, user: tagUntrusted(user) };
}
