import { z } from 'zod';
import { UNTRUSTED_INPUT_NOTE, tagUntrusted } from '$lib/server/claude-shared';
import type { WordCard } from '$lib/target-practice/types';
import type { ComposeCandidate } from '$lib/target-practice/word/compose';
import type { TilePlan } from '$lib/target-practice/word/tile-items';
import type { TranslatePlan } from '$lib/target-practice/word/translate-items';
import { LEARNER_LEVEL } from './prompts';

/** The prompts for tiles and translate: one writes both, one checks both. */

const text = () => z.string();

export const ComposeResult = z.object({
	tiles: z.array(
		z.object({
			n: z.number().int(),
			chunks: z.array(z.object({ text: text(), kana: text() })),
			english: text(),
			otherOrders: z.array(text())
		})
	),
	translate: z.array(
		z.object({
			n: z.number().int(),
			sentence: text(),
			kana: text(),
			english: text(),
			variants: z.array(text())
		})
	)
});

export const ComposeCheckResult = z.object({
	results: z.array(
		z.object({
			item: z.number().int(),
			natural: z.boolean(),
			faithful: z.boolean(),
			oneMeaning: z.boolean(),
			badVersions: z.array(z.number().int()),
			note: text()
		})
	)
});

const GENERATE_SYSTEM = [
	`You write practice sentences for a Japanese learner (${LEARNER_LEVEL}) drilling ONE target ` +
		'word. You are told for each sentence which sense of the word to use and the exact form of the ' +
		'word. A program discards any sentence that breaks a rule below.',
	'EVERY SENTENCE: natural, correct, everyday Japanese of about 12 to 35 characters, from a real ' +
		'situation, containing the given form exactly as given. "english" is its natural English ' +
		'meaning, one sentence, saying everything the Japanese says and nothing more: no "very", ' +
		'"too" or "even" unless the Japanese has a word for it, and none left out. "kana" is in ' +
		'hiragana (katakana words stay katakana) with the same punctuation. No romaji.',
	'"tiles": the learner will put the pieces in order WITHOUT seeing the English.',
	'- "chunks" is the sentence cut into 4 to 8 pieces, in order; joined they are exactly the ' +
		'sentence. A piece is a word with its particle or ending. No two pieces are the same.',
	'- These are pieces of their own: です, だ, でした, だった, だろう after a word that is not the ' +
		'target; sentence-final よ, ね, か; する or した after a noun. Never cut inside the given form.',
	'- Write sentences whose pieces can only mean one thing: not ones where two nouns could swap ' +
		'places and still make sense.',
	'- "otherOrders": every OTHER natural order of the same pieces with the same meaning, each ' +
		'written as a whole sentence (none when there is none).',
	'"translate": the learner will see the English and write the Japanese, using the target word.',
	'- "variants": up to 3 other natural Japanese sentences that translate the same English and use ' +
		'the target word (another politeness level, order or wording).',
	'"n" is the number of the sentence you were asked for.',
	UNTRUSTED_INPUT_NOTE
].join('\n');

export function composePrompt(
	card: WordCard,
	tiles: TilePlan[],
	translate: TranslatePlan[],
	avoid: string[]
): { system: string; user: string } {
	const senses = card.senses.map((s) => `${s.id}. ${s.gloss}`).join('\n');
	const wanted = (plan: TranslatePlan[]) =>
		plan.map((p) => `Sentence ${p.n}: sense ${p.senseId}, form ${p.form}`).join('\n');
	const user = [
		'The target word and its senses:',
		tagUntrusted(`${card.target} (${card.reading})\n${senses}`),
		'Sentences the learner has already seen (do not reuse or lightly rephrase):',
		tagUntrusted(avoid.join('\n') || '(none)'),
		'Write these for "tiles":',
		wanted(tiles),
		'Write these for "translate":',
		wanted(translate)
	].join('\n');
	return { system: GENERATE_SYSTEM, user };
}

const CHECK_SYSTEM = [
	'You are a careful native-level Japanese reader checking practice items for a learner. Each ' +
		'item has a Japanese sentence, an English translation and numbered other versions of the ' +
		'sentence. The learner will be told these are right.',
	'"natural": is the sentence natural, grammatical Japanese that a native speaker would say, with ' +
		'the target word used correctly? Any doubt means false.',
	'"faithful": does the English say what the Japanese says, adding and losing nothing that ' +
		'matters? "he", "she" or "they" for a subject the Japanese leaves out is fine.',
	'"oneMeaning": for an ORDERING item the learner sees only the pieces, no English. False when ' +
		'they could also be arranged into a natural sentence with a DIFFERENT meaning. True for a ' +
		'translation item.',
	'"badVersions": the numbers of the other versions that are not natural Japanese or do not mean ' +
		'the same. Any doubt about a version lists it.',
	'"note": at most 12 words.',
	'Return one result per item, with "item" = the item number.',
	UNTRUSTED_INPUT_NOTE
].join('\n');

export function composeCheckPrompt(
	card: WordCard,
	candidates: ComposeCandidate[]
): { system: string; user: string } {
	const items = candidates
		.map(({ item, versions }, i) => {
			const ordering = item.drill === 'tiles';
			// A tiles version is stored without punctuation, which reads the same here.
			return [
				`Item ${i + 1} (${ordering ? 'ORDERING' : 'translation'})`,
				`Sentence: ${item.sentence}`,
				`English: ${item.english}`,
				...(ordering ? [`Pieces: ${item.parts.map((p) => p.text).join(' / ')}`] : []),
				...versions.map((v, n) => `Version ${n + 1}: ${v}`)
			].join('\n');
		})
		.join('\n\n');
	return {
		system: CHECK_SYSTEM,
		user: `Target word: ${tagUntrusted(card.target)}\n\n${tagUntrusted(items)}`
	};
}
