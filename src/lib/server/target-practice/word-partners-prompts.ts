import { z } from 'zod';
import { UNTRUSTED_INPUT_NOTE, tagUntrusted } from '$lib/server/claude-shared';
import type { WordCard } from '$lib/target-practice/types';
import type { PartnerPhrase } from '$lib/target-practice/word/partner-items';
import { LEARNER_LEVEL } from './prompts';

/** The prompts for a word's partners: one writes them, one checks them. */

const text = () => z.string();
const piece = () => z.object({ text: text(), kana: text() });

export const PartnersResult = z.object({
	slots: z.array(
		z.object({
			before: piece(),
			after: piece(),
			partners: z.array(z.object({ text: text(), kana: text(), gloss: text(), meaning: text() }))
		})
	)
});

export const PartnersCheckResult = z.object({
	results: z.array(
		z.object({
			item: z.number().int(),
			natural: z.boolean(),
			common: z.boolean(),
			meaningOk: z.boolean(),
			readingOk: z.boolean(),
			note: text()
		})
	)
});

const GENERATE_SYSTEM = [
	`You list the common partners of ONE Japanese word for a learner (${LEARNER_LEVEL}). A partner ` +
		'is a word that is often used right next to the target word in a fixed phrase. A program ' +
		'discards anything that breaks a rule below.',
	'BLANKS. Give one or two "slots". A slot is a short phrase with ONE gap where a PARTNER goes. The ' +
		'target word is always written out in "before" and/or "after", in the form it takes there; ' +
		'the gap never holds the target, and a partner is never written outside the gap. "before" and ' +
		'"after" are the text before and after the gap, each with its reading in hiragana (empty when ' +
		'empty). Examples, for other words: 約束 (noun): before 約束を, after empty, partners are verbs ' +
		'(守る, 破る); 逃す (verb): before empty, after を逃す, partners are nouns (チャンス, 機会); ' +
		'激しい (adjective): before 激しい, after empty, partners are nouns (雨, 運動). WRONG: for 激しい, ' +
		'"before empty, after 雨" leaves the target out. A particle the phrase needs belongs to the slot, ' +
		'so that before + partner + after reads as a natural phrase: 激しい with a partner in front is ' +
		'before empty, after が激しい (雨が激しい), never after 激しい alone (雨激しい). Take the most common ' +
		'slot for the word first; a ' +
		'second slot only if the word has another clearly common pattern.',
	'PARTNERS. For each slot give 6 to 8 different words that fill the gap in a natural, COMMON ' +
		'phrase, one you would hear often, not one that is merely grammatical. Never give an odd one ' +
		'to reach the number. A partner is written in the plain form that fits the gap as it is (a ' +
		'verb as 延ばす, not 延ばした), and never contains the target word. Choose partners that mean ' +
		'clearly different things.',
	'For each partner: "text", "kana" (hiragana, katakana words stay katakana, no romaji), "gloss" ' +
		'(what the partner word alone means in this phrase, 1 to 3 English words, like "extend") ' +
		'and "meaning" (the whole phrase in natural English, short, like "extend the deadline"). No ' +
		'Japanese in English fields.',
	UNTRUSTED_INPUT_NOTE
].join('\n');

export function partnersPrompt(card: WordCard, avoid: string[]): { system: string; user: string } {
	const senses = card.senses.map((s) => `${s.id}. ${s.gloss}`).join('\n');
	const user = [
		'The target word and its senses:',
		tagUntrusted(`${card.target} (${card.reading})\n${senses}`),
		'Phrases the learner has already seen (do not repeat):',
		tagUntrusted(avoid.join('\n') || '(none)')
	].join('\n');
	return { system: GENERATE_SYSTEM, user };
}

const CHECK_SYSTEM = [
	'You are a careful native-level Japanese reader checking collocations for a learner. Each item ' +
		'is a Japanese phrase with its reading, the English meaning of the whole phrase, and the ' +
		'English gloss of the partner word in it.',
	'"natural": is the phrase natural, correct Japanese? Any doubt means false.',
	'"common": is it a phrase a native speaker would use or hear OFTEN, not just a possible ' +
		'combination, and not stiff or rare? Any doubt means false.',
	'"meaningOk": does the English meaning say what the phrase means, and does the gloss say what the ' +
		'partner word contributes, with no Japanese in either?',
	'"readingOk": is the reading right for the whole phrase?',
	'"note": at most 12 words.',
	'Return one result per item, with "item" = the item number.',
	UNTRUSTED_INPUT_NOTE
].join('\n');

export function partnersCheckPrompt(
	card: WordCard,
	phrases: PartnerPhrase[]
): { system: string; user: string } {
	const items = phrases
		.map((p, i) =>
			[
				`Item ${i + 1}`,
				`Phrase: ${p.phrase.text}`,
				`Reading: ${p.phrase.kana}`,
				`Meaning: ${p.meaning}`,
				`Gloss of ${p.partner.text}: ${p.gloss}`
			].join('\n')
		)
		.join('\n\n');
	return {
		system: CHECK_SYSTEM,
		user: `Target word: ${tagUntrusted(card.target)}\n\n${tagUntrusted(items)}`
	};
}
