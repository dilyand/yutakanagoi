import { z } from 'zod';
import { UNTRUSTED_INPUT_NOTE, tagUntrusted } from '$lib/server/claude-shared';
import type { WordCard } from '$lib/target-practice/types';
import { brokenSentence } from '$lib/target-practice/word/fix-items';
import type { FixCandidate, FixPlan } from '$lib/target-practice/word/fix-items';
import { LEARNER_LEVEL } from './prompts';

/**
 * Find and fix's two prompts: write correct sentences in parts, then check them.
 * Neither model is asked for a mistake; code makes it afterwards.
 */

const text = () => z.string();

export const FixResult = z.object({
	sentences: z.array(
		z.object({
			n: z.number().int(),
			chunks: z.array(z.object({ text: text(), kana: text() })),
			english: text(),
			particlePart: text(),
			otherBase: text(),
			otherBaseKana: text(),
			otherForm: text()
		})
	)
});

export const CheckResult = z.object({
	results: z.array(
		z.object({
			item: z.number().int(),
			natural: z.boolean(),
			faithful: z.boolean(),
			brokenOk: z.boolean(),
			why: text(),
			note: text()
		})
	)
});

const GENERATE_SYSTEM = [
	`You write practice sentences for a Japanese learner (${LEARNER_LEVEL}) drilling ONE target ` +
		'word. You are told for each sentence which sense of the word to use and the exact form of the ' +
		'word. A program discards any sentence that breaks a rule below.',
	'SENTENCES.',
	'- A natural, correct, everyday sentence of about 15 to 40 characters, from a real situation.',
	'- It contains the given form exactly once, exactly as given. Do not attach anything to the ' +
		'form that turns it into another form (no いる, ら, り or い straight after it unless it is ' +
		'a separate part).',
	'- When told the form ends the sentence, nothing but punctuation follows it.',
	'EVERY sentence also contains both of these, whatever else it is about, because the learner ' +
		'must not be able to tell from a sentence what is going to be changed in it:',
	'- A noun directly followed by one of the particles を, に, で, が or へ, as a part of its own ' +
		'(論文を, 学校に). Write that part exactly in "particlePart". A particle that is only part of a ' +
		'longer phrase (には, でも, からの) does not count.',
	'- A second inflecting word: a plain verb or い-adjective that is NOT the target, as a part of ' +
		'its own, in one of these forms. Verbs: ta (past, 食べた), te (て-form, 食べて), masu (polite, ' +
		'食べます), tai (want to, 食べたい), conditional_tara (食べたら). い-adjectives: past (高かった), ' +
		'polite_past (高かったです), te (高くて). Give its dictionary form in "otherBase" (食べる), its ' +
		'reading in "otherBaseKana" (たべる) and the form id from the list in "otherForm". The form stands alone as its ' +
		'part, never with a negative or anything else after it (出たい, not 出たくなかった), and it is never a ' +
		'negative form. No する-verbs ' +
		'made from a noun (勉強する), no ある, いる, する, くる, and no 〜ている forms.',
	'PARTS. "chunks" is the sentence cut into 3 to 8 parts, in order, each a short phrase (a word ' +
		'with its particle or ending). Joined together they are exactly the sentence.',
	'- The given form is a part of its own, except that a sentence-final particle or から, ので, ' +
		'けど, が may stay with it. A following noun or verb is always a separate part.',
	'- Punctuation stays at the end of the part before it.',
	'- Each part\'s "kana" is that part in hiragana (katakana words stay katakana), with the same ' +
		'punctuation. No kanji, no romaji.',
	'"english" is the natural English meaning of the sentence, one sentence.',
	'"n" is the number of the sentence you were asked for.',
	UNTRUSTED_INPUT_NOTE
].join('\n');

export function fixPrompt(
	card: WordCard,
	plan: FixPlan[],
	avoid: string[]
): { system: string; user: string } {
	const senses = card.senses.map((s) => `${s.id}. ${s.gloss}`).join('\n');
	const wanted = plan
		.map(
			(p) =>
				`Sentence ${p.n}: sense ${p.senseId}, form ${p.error.right}` +
				(p.error.finalOnly ? ' (it ends the sentence)' : '')
		)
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

const CHECK_SYSTEM = [
	'You are a careful native-level Japanese reader checking practice sentences for a learner. Each ' +
		'item has a Japanese sentence and an English translation. The learner will be told that the ' +
		'translation is what the sentence means.',
	'"natural": is the sentence natural, grammatical Japanese that a native speaker would say, with ' +
		'the target word used correctly? Any doubt means false.',
	'"faithful": does the English say what the Japanese says, adding and losing nothing that ' +
		'matters? "he", "she" or "they" for a subject the Japanese leaves out is fine.',
	'Some items also show a "Changed" sentence: the same sentence with ONE part deliberately ' +
		'broken (the part shown after "Changed part"). For those, "brokenOk" is true only if the ' +
		'changed sentence is definitely wrong: a native speaker would not say it in any context, ' +
		'no reading of it makes it fine (a different particle that is also fine with a slightly ' +
		'different meaning makes it false), and the changed part is the ONLY thing wrong in it, ' +
		'the target word included. For an item with no "Changed" sentence, brokenOk is true.',
	'"why": only for an item whose changed part is a particle: one short English sentence saying ' +
		'which particle belongs there and what it marks here, at most 20 words, naming the right ' +
		'particle. Empty for every other item.',
	'"note": at most 12 words.',
	'Return one result per item, with "item" = the item number.',
	UNTRUSTED_INPUT_NOTE
].join('\n');

export function checkPrompt(
	card: WordCard,
	candidates: FixCandidate[]
): { system: string; user: string } {
	const items = candidates
		.map(({ item }, i) =>
			[
				`Item ${i + 1}`,
				`Sentence: ${item.sentence}`,
				`English: ${item.english}`,
				...(item.mistake === 'target'
					? []
					: [
							`Changed: ${brokenSentence(item)}`,
							`Changed part: ${item.chunks[item.wrong].text} (was ${item.key.text})`
						])
			].join('\n')
		)
		.join('\n\n');
	return {
		system: CHECK_SYSTEM,
		user: `Target word: ${tagUntrusted(card.target)}\n\n${tagUntrusted(items)}`
	};
}
