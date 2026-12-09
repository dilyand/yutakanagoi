import type { GradeInput } from '../grade';
import { hasJapaneseScript, normalizeAnswer } from '../normalize';
import type { WordCard } from '../types';
import { shuffle } from './reading-items';
import type { Rng } from './reading-items';
import type { Dropped } from './sense-items';
import { usesWord } from './translate-items';

/**
 * Situation reply (design doc §0.3): a message arrives in Japanese, an English line
 * says what the learner wants to get across and in what tone, and they write the
 * reply using the word. A model writes the scenario and example replies, another
 * checks them; code checks what code can. Pure.
 */

export interface SituationItem {
	id: string;
	drill: 'situation';
	kind: 'situation';
	/** The word, as the card gives it. */
	target: string;
	senseId: number;
	gloss: string;
	/** The message the learner answers, in Japanese. */
	message: string;
	/** What to get across, and the tone, in English; never any wording. */
	intent: string;
	/** Replies that do the task, using the word. */
	examples: string[];
	/** A reply must contain one of these (the word's stems) to count as an answer. */
	needs: string[];
	spare?: boolean;
}

export interface SituationSet {
	items: SituationItem[];
	spares: SituationItem[];
}

export interface SituationPlan {
	n: number;
	senseId: number;
}

/** One is played; two more are written in case the first does not pass (a scenario is often dropped). */
export const SITUATION_COUNT = 1;
const WRITTEN = SITUATION_COUNT + 2;
/** The English line must say which tone the reply takes; it is part of the task. */
const TONE = /\b(?:casual|casually|polite|politely)\b/i;
const MAX_MESSAGE = 90;
const MAX_INTENT = 220;
const MAX_REPLY = 70;
const MAX_EXAMPLES = 2;

export function planSituation(card: WordCard, rng: Rng, first = 1): SituationPlan[] {
	const senses = shuffle(card.senses, rng);
	return Array.from({ length: WRITTEN }, (_, i) => ({
		n: first + i,
		senseId: senses[i % senses.length].id
	}));
}

export interface RawSituation {
	n: number;
	message: string;
	intent: string;
	answers: string[];
}

/** A checked scenario still carrying its place in the plan. */
export interface SituationCandidate {
	n: number;
	item: SituationItem;
}

/** The intent with the word itself taken out: what is left must be plain English. */
function withoutWord(intent: string, card: WordCard, needs: string[]): string {
	return [card.target, card.reading, ...needs].reduce((text, w) => text.split(w).join(' '), intent);
}

export function checkSituation(
	card: WordCard,
	plan: SituationPlan[],
	raw: RawSituation[],
	needs: string[],
	avoid: string[]
): { candidates: SituationCandidate[]; dropped: Dropped[] } {
	const seen = new Set(avoid.map(normalizeAnswer));
	const candidates: SituationCandidate[] = [];
	const dropped: Dropped[] = [];
	for (const slot of plan) {
		const written = raw.find((r) => r.n === slot.n);
		const message = written?.message.trim() ?? '';
		const intent = written?.intent.trim() ?? '';
		const examples = [...new Set((written?.answers ?? []).map((a) => a.trim()))].filter(
			(a) => hasJapaneseScript(a) && a.length <= MAX_REPLY && usesWord(needs, a)
		);
		const problem = !written
			? 'not_written'
			: !hasJapaneseScript(message) || message.length > MAX_MESSAGE
				? 'message'
				: // Said in English only: any Japanese in it could be a wording to copy.
					intent === '' ||
					  intent.length > MAX_INTENT ||
					  hasJapaneseScript(withoutWord(intent, card, needs))
					? 'intent'
					: !TONE.test(intent)
						? 'tone'
						: examples.length === 0
							? 'no_example_uses_word'
							: seen.has(normalizeAnswer(message))
								? 'repeated_message'
								: null;
		if (problem || !written) {
			dropped.push({ n: slot.n, reason: problem ?? 'not_written' });
			continue;
		}
		seen.add(normalizeAnswer(message));
		const sense = card.senses.find((s) => s.id === slot.senseId) ?? card.senses[0];
		candidates.push({
			n: slot.n,
			item: {
				id: `s${slot.n}`,
				drill: 'situation',
				kind: 'situation',
				target: card.target,
				senseId: sense.id,
				gloss: sense.gloss,
				message,
				intent,
				examples: examples.slice(0, MAX_EXAMPLES),
				needs
			}
		});
	}
	return { candidates, dropped };
}

/** The checker's verdict on the scenario it was given as number `item` (from 1). */
export interface SituationChecked {
	item: number;
	/** The message is natural Japanese in a believable situation. */
	natural: boolean;
	/** A reply that gets the intent across with the word, in the sense and tone, is a natural thing to say. */
	fits: boolean;
	/** Numbers (from 1) of the example replies that are not acceptable. */
	badAnswers: number[];
	note: string;
}

/** Keeps what the checker confirms, without the example replies it rejects. */
export function applySituationChecks(
	candidates: SituationCandidate[],
	results: SituationChecked[]
): { kept: SituationCandidate[]; dropped: Dropped[] } {
	const kept: SituationCandidate[] = [];
	const dropped: Dropped[] = [];
	candidates.forEach((candidate, i) => {
		const result = results.find((r) => r.item === i + 1);
		const examples = candidate.item.examples.filter((_, e) => !result?.badAnswers.includes(e + 1));
		if (!result?.natural || !result.fits || examples.length === 0) {
			dropped.push({
				n: candidate.n,
				reason: result
					? `checker: natural ${result.natural}, fits ${result.fits}, good replies ${examples.length} (${result.note})`
					: 'checker: no answer'
			});
			return;
		}
		kept.push({ ...candidate, item: { ...candidate.item, examples } });
	});
	return { kept, dropped };
}

/** The first scenario that passed is played; the rest are not needed (no comebacks). */
export function situationSet(kept: SituationCandidate[]): SituationSet {
	return { items: kept.slice(0, SITUATION_COUNT).map((c) => c.item), spares: [] };
}

/** What the learner is asked, as one block (also the grader's task). */
export function situationTask(item: SituationItem): string {
	return `Reply to this message, using ${item.target} in the sense “${item.gloss}”. ` + item.intent;
}

/** `missing_word` and `short` are not tries; `check` goes to the grader. */
export function checkSituationReply(
	item: SituationItem,
	answer: string
): 'short' | 'missing_word' | 'check' {
	if (!hasJapaneseScript(answer)) return 'short';
	return usesWord(item.needs, answer) ? 'check' : 'missing_word';
}

export function situationGradeInput(item: SituationItem, learnerAnswer: string): GradeInput {
	return {
		mode: 'use',
		instruction:
			`${situationTask(item)} The message to reply to: ${item.message} ` +
			'The tone named above is part of the task: a clearly different tone is not correct.',
		sentence: '',
		expected: item.examples,
		free: false,
		learnerAnswer,
		splitCorrection: true,
		outright: true
	};
}

/** For "Another round": the message and replies are not written again. */
export function shownScenario(item: SituationItem): string[] {
	return [item.message];
}
