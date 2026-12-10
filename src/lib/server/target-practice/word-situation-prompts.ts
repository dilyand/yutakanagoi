import { z } from 'zod';
import { UNTRUSTED_INPUT_NOTE, tagUntrusted } from '$lib/server/claude-shared';
import type { WordCard } from '$lib/target-practice/types';
import type { SituationCandidate, SituationPlan } from '$lib/target-practice/word/situation-items';
import { LEARNER_LEVEL } from './prompts';

/** The prompts for situation reply: one writes the scenarios, one checks them. */

const text = () => z.string();

export const SituationResult = z.object({
	scenarios: z.array(
		z.object({
			n: z.number().int(),
			message: text(),
			intent: text(),
			answers: z.array(text())
		})
	)
});

export const SituationCheckResult = z.object({
	results: z.array(
		z.object({
			item: z.number().int(),
			natural: z.boolean(),
			fits: z.boolean(),
			badAnswers: z.array(z.number().int()),
			note: text()
		})
	)
});

const GENERATE_SYSTEM = [
	`You write "reply to a situation" practice items for a Japanese learner (${LEARNER_LEVEL}) ` +
		'drilling ONE target word. For each scenario you are told which sense of the word to use. A ' +
		'program discards any scenario that breaks a rule below.',
	'THE LEARNER RECEIVES THE MESSAGE. They are the one who answers it, so the "intent" is what THEY ' +
		'say, from their own side: if the message thanks them, they accept thanks; if a senior asks ' +
		'them something, they are the junior; if a shop assistant asks, they are the customer. Never ' +
		"give the learner the other person's part.",
	'"message": a short message (one or two sentences, up to about 60 characters) that someone sends ' +
		'the learner, in a believable everyday situation: a friend, a colleague, a teacher, a shop. ' +
		'Natural Japanese in the register that person would use. It may use the target word or not.',
	'"intent": ONE English sentence (no Japanese characters at all, not even the target word) that ' +
		'says what the learner wants to get across in their reply, and the tone to use: casual (to a ' +
		'friend or family) or polite (to a colleague, teacher or stranger), using the word "casual" or ' +
		'"polite". Say WHAT to get across, ' +
		'never HOW to say it: no wording, grammar or word choices. Written so that a reply using the ' +
		'target word in the given sense is the natural thing to say. Example for 厳しい: "You are ' +
		'swamped; tell your friend the deadline tomorrow is going to be tough. Keep it casual."',
	'"answers": one or two example replies in Japanese, each one or two sentences, in the tone ' +
		'the intent asks for, each using the target word (any natural form of it) in the given sense, ' +
		'correct and natural. No romaji.',
	'Use a different kind of situation for each scenario. Do not reuse the earlier messages you are ' +
		'shown.',
	UNTRUSTED_INPUT_NOTE
].join('\n');

export function situationPrompt(
	card: WordCard,
	plan: SituationPlan[],
	avoid: string[]
): { system: string; user: string } {
	const senses = card.senses.map((s) => `${s.id}. ${s.gloss}`).join('\n');
	const wanted = plan.map((p) => `Scenario ${p.n}: sense ${p.senseId}`).join('\n');
	const user = [
		'The target word and its senses:',
		tagUntrusted(`${card.target} (${card.reading})\n${senses}`),
		'Messages and sentences the learner has already seen (do not reuse or lightly rephrase):',
		tagUntrusted(avoid.join('\n') || '(none)'),
		'Write these scenarios ("n" is the number given):',
		wanted
	].join('\n');
	return { system: GENERATE_SYSTEM, user };
}

const CHECK_SYSTEM = [
	'You are a careful native-level Japanese reader checking practice items for a learner. Each ' +
		'item is a message the learner will reply to, an English line saying what to get across and ' +
		'in what tone, a target word and sense, and numbered example replies. The learner will be ' +
		'told these are right.',
	'"natural": is the message natural Japanese that a native speaker would send in a believable ' +
		'situation? Any doubt means false.',
	'The learner is the person who RECEIVES the message and writes the reply; the English line is ' +
		'what the learner says. Check the roles: "fits" is false if the line gives the learner the ' +
		"other person's part.",
	'"fits": is the English line clear, and is a reply that gets it across using the target word in ' +
		'the given sense a natural thing for a native speaker to say to that message, in that tone? ' +
		'False when the word would feel forced, when the sense would be another one, or when the line ' +
		'is ambiguous or contradicts the message.',
	'"badAnswers": the numbers of the example replies that are not natural, misuse the word, use ' +
		'another sense, or are in a tone the English line does not ask for. Any doubt lists it.',
	'"note": at most 12 words.',
	'Return one result per item, with "item" = the item number.',
	UNTRUSTED_INPUT_NOTE
].join('\n');

export function situationCheckPrompt(
	card: WordCard,
	candidates: SituationCandidate[]
): { system: string; user: string } {
	const items = candidates
		.map(({ item }, i) =>
			[
				`Item ${i + 1}`,
				`Message: ${item.message}`,
				`English line: ${item.intent}`,
				`Target word and sense: ${item.target}, “${item.gloss}”`,
				...item.examples.map((a, n) => `Reply ${n + 1}: ${a}`)
			].join('\n')
		)
		.join('\n\n');
	return {
		system: CHECK_SYSTEM,
		user: `Target word: ${tagUntrusted(card.target)}\n\n${tagUntrusted(items)}`
	};
}
