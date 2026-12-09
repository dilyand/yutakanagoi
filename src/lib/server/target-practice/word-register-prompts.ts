import { z } from 'zod';
import { UNTRUSTED_INPUT_NOTE, tagUntrusted } from '$lib/server/claude-shared';
import type { WordCard } from '$lib/target-practice/types';
import { REGISTER_RULES } from '$lib/target-practice/word/register-items';
import type { RegisterCandidate, RegisterPlan } from '$lib/target-practice/word/register-items';
import { LEARNER_LEVEL } from './prompts';

/** The prompts for register fit: one writes the pairs, one checks them. */

const text = () => z.string();

export const RegisterResult = z.object({
	scenarios: z.array(
		z.object({
			n: z.number().int(),
			situation: text(),
			withTarget: text(),
			withTargetKana: text(),
			withOther: text(),
			withOtherKana: text(),
			equivalent: text()
		})
	)
});

export const RegisterCheckResult = z.object({
	results: z.array(
		z.object({
			item: z.number().int(),
			keyFits: z.boolean(),
			otherClashes: z.boolean(),
			sameButRegister: z.boolean(),
			note: text()
		})
	)
});

const GENERATE_SYSTEM = [
	`You write "which sentence fits the situation" practice items for a Japanese learner (${LEARNER_LEVEL}) ` +
		'drilling ONE target word whose dictionary entry marks a register (casual, slang, honorific, ' +
		'humble and so on). Each item is an English situation and two Japanese sentences that say the ' +
		'same thing and differ ONLY in the word that carries the register. A program discards any item ' +
		'that breaks a rule below, and a second reader checks the rest.',
	'For each scenario you are told the target word, the sense, what the dictionary says about its ' +
		'register, the kind of scene, and whether the target word is the sentence that FITS or the one ' +
		'that does NOT FIT.',
	'"situation": ONE or two English sentences (no Japanese characters at all) that set the scene so ' +
		'that the register is unmistakable: who is speaking to whom, and for a honorific or humble ' +
		'word whose action or belongings are meant. Describe the scene only; never say which word or ' +
		'which politeness level to choose.',
	'"withTarget": one natural Japanese sentence (up to about 40 characters) that uses the target ' +
		'word in the given sense. "withOther": the SAME sentence with the target word swapped for a ' +
		'word of the other register that means the same in that sense, and nothing else changed except ' +
		'what the swap needs grammatically (for a verb, its ending). Keep everything else identical, ' +
		'word for word, so only one short stretch differs.',
	'Both sentences must be natural Japanese in themselves. The one that does not fit the situation ' +
		'must be wrong ONLY because of its register, clearly (too casual, too rude, or the honorific ' +
		'or humble form pointed at the wrong person), never because it is ungrammatical.',
	'"equivalent": the other-register word of "withOther" on its own, in dictionary form ' +
		'(for example 参る for いらっしゃる, or 食べる for 召し上がる). It must not be the target word.',
	'"withTargetKana" and "withOtherKana": the whole sentence in hiragana, with punctuation, no ' +
		'kanji and no romaji.',
	'Use a different scene for each scenario, and do not reuse the sentences you are shown as already seen.',
	UNTRUSTED_INPUT_NOTE
].join('\n');

function instruction(p: RegisterPlan): string {
	const label = REGISTER_RULES[p.tag].label;
	const fit =
		p.polarity === 'fits'
			? 'The target word FITS the situation (so "withTarget" is the right sentence and "withOther" is clearly out of place).'
			: 'The target word does NOT FIT the situation (so "withTarget" is the one clearly out of place and "withOther" is right).';
	// A plain word to a boss is not CLEARLY wrong; an honorific or humble word pointed at the
	// wrong person is. Checked live: with plain alternatives, "fits" pairs were nearly all dropped.
	const direction =
		p.tag === 'hon'
			? ' Make "withOther" use the OPPOSITE-direction word, not merely a plainer one: the humble ' +
				'word for the same thing (for a family word like お父さん, the word for your own family, ' +
				'like 父), so that exactly one sentence points the respect at the right person.'
			: p.tag === 'hum'
				? ' Make "withOther" use the OPPOSITE-direction word, not merely a plainer one: the ' +
					'honorific word for the same action, so that exactly one sentence points the respect ' +
					'at the right person.'
				: '';
	return (
		`Scenario ${p.n}: sense ${p.senseId} (“${p.gloss}”); the dictionary marks it as ${label}. ` +
		`Kind of scene: ${p.scene}. ${fit}${direction}`
	);
}

export function registerPrompt(
	card: WordCard,
	plan: RegisterPlan[],
	avoid: string[]
): { system: string; user: string } {
	const user = [
		'The target word:',
		tagUntrusted(`${card.target} (${card.reading})`),
		'Sentences and situations the learner has already seen (do not reuse or lightly rephrase):',
		tagUntrusted(avoid.join('\n') || '(none)'),
		'Write these scenarios ("n" is the number given):',
		plan.map(instruction).join('\n')
	].join('\n');
	return { system: GENERATE_SYSTEM, user };
}

const CHECK_SYSTEM = [
	'You are a careful native-level Japanese reader checking practice items for a learner. Each ' +
		'item is an English situation, two Japanese sentences, a target word with its sense and the ' +
		'register the dictionary gives it, and which sentence is meant to be the right one. The ' +
		'learner will be told that answer is right.',
	'"keyFits": the sentence meant to be right is natural Japanese and a native speaker would say ' +
		'it in this situation. Any doubt means false.',
	'"otherClashes": the other sentence is natural Japanese in itself, yet CLEARLY wrong in this ' +
		'situation because of its register (too casual, too rude, too stiff, or an honorific or humble ' +
		'form aimed at the wrong person). False if a native speaker might well say it here, or if it is ' +
		'wrong for any other reason.',
	'"sameButRegister": the two sentences say the same thing and differ only in the register-bearing ' +
		'word (and the ending it needs), and the other sentence’s word really means the same as the ' +
		'target in the given sense. False otherwise.',
	'"note": at most 12 words.',
	'Return one result per item, with "item" = the item number.',
	UNTRUSTED_INPUT_NOTE
].join('\n');

export function registerCheckPrompt(
	card: WordCard,
	candidates: RegisterCandidate[]
): { system: string; user: string } {
	const items = candidates
		.map(({ item }, i) => {
			const right = item.options.findIndex((o) => o.correct) + 1;
			return [
				`Item ${i + 1}`,
				`Situation: ${item.situation}`,
				`Sentence 1: ${item.options[0].text}`,
				`Sentence 2: ${item.options[1].text}`,
				`Meant to be right: Sentence ${right}`,
				`Target word and sense: ${item.target}, “${item.gloss}”, marked ${REGISTER_RULES[item.tag].label} in the dictionary`
			].join('\n');
		})
		.join('\n\n');
	return {
		system: CHECK_SYSTEM,
		user: `Target word: ${tagUntrusted(card.target)}\n\n${tagUntrusted(items)}`
	};
}
