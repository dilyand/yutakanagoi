import { NO_ROMAJI_NOTE, UNTRUSTED_INPUT_NOTE, tagUntrusted } from '$lib/server/claude-shared';
import { splitsCorrection } from '$lib/target-practice/grade';
import type { GradeInput } from '$lib/target-practice/grade';
import type { Card } from '$lib/target-practice/types';

/**
 * Prompt for the grade route (design doc §7): the typed-answer fallback and
 * Use-phase grading, list-shaped. The card is the grounding (so "uses the
 * target correctly" is judged against it, not the model's recall); the card,
 * the task text and the learner's answer all come from the client, so all of
 * it goes in <untrusted> tags.
 */

const ROLE =
	"You grade a Japanese learner's answers in a practice session on ONE target. The confirmed " +
	'target card is the only source of truth about the target. Grade each numbered item on its own ' +
	'and return exactly one result per item, in the same order. "correct" is true only when the ' +
	'answer is acceptable for the task; "feedback" is one or two sentences of English for the learner. ' +
	'Write the feedback in ENGLISH even though the learner answers in Japanese — never reply to the ' +
	'learner in Japanese; use Japanese script only to quote or correct their words, never romaji. ' +
	'Comment only on words the learner actually wrote: do not mention a particle or word that is not in their answer.';

// Found in the first Preview test run: a correct translation (早く話せば話すほど for "The
// faster you talk, the more …") was rejected as "redundant" because the model anchored on
// the item writer's accepted answer, which had left "faster" out — and a near-identical
// construction was accepted two items later. So the grader is told to judge against the
// TASK first, that the examples can be wrong or incomplete, and not to reject on style.
const ANCHOR_RULES =
	'The accepted / example answers were written by a different model and can be incomplete or ' +
	'wrong. First decide what the TASK requires — read its English wording and any Japanese sentence, ' +
	'and list the elements of the meaning that must come across (adverbs and degree words such as ' +
	'"faster", tense, who does what). Judge the learner against that, and only then compare with the ' +
	"examples. Never reject an answer for including a word the task's English asks for (an English " +
	'"faster" needs 早く or 速く even when the examples leave it out). Reject only when you are ' +
	'confident the answer is wrong for a reason you can state and check against the task; a matter of ' +
	'style or politeness alone is never a reason to reject — accept it and mention the preference. ' +
	'Never call a word "redundant", "unnecessary" or "odd", and add no style remarks to an answer you ' +
	'accept: comment only on actual errors (an accepted answer gets one sentence on why it works).';

const TYPED_RULES =
	'TYPED items: the learner typed an answer that did NOT exactly match the accepted answers. ' +
	'Decide whether it is nevertheless a correct answer to the task: same meaning, grammatical, natural, ' +
	'and using the target as the task requires. Accept legitimate variation (kana versus kanji spelling, ' +
	'politeness level, a synonym that fits, a different but valid word order). Reject an answer that is ' +
	'ungrammatical, changes the meaning, leaves out what the task asks for, or avoids the target. ' +
	'When rejecting, say in one sentence what is off WITHOUT writing out the full correct answer. ' +
	'When accepting, say in one sentence why it works.';

const USE_RULES =
	'USE items: the learner wrote a reply or sentence. It is correct when it does what the task asks, ' +
	'uses the target in its correct form and sense (judged against the card), and is grammatical and ' +
	'natural enough that a Japanese speaker would not object. The "example answers" are examples, not the ' +
	'only valid answers. For a "free" item (write your own sentence) any natural sentence that uses the ' +
	'target correctly is correct. Overlook small stylistic choices and typos that do not affect the ' +
	'target. The exception to overlooking style: when the task itself names a tone (casual or polite), ' +
	'that tone is part of the task, and a reply in a clearly different tone (plain casual forms to a ' +
	'boss when polite is asked, or stiff polite forms to a friend when casual is asked) is not ' +
	'correct, however good its Japanese. When it is not correct, say what is wrong and give a ' +
	'corrected version in Japanese script.';

export const TILES_RULES =
	'TILES items: the learner put given pieces of a sentence in order WITHOUT seeing the English. ' +
	'Their sentence is correct when it is natural, grammatical Japanese that means what the original ' +
	'means; a different natural word order is correct. When rejecting, say in one sentence what is ' +
	'wrong with their order.';

/** Shared with the second look. */
export const SPLIT_RULES =
	'Items marked "Keep the correction apart": the learner may get another try, so for a wrong answer ' +
	'"feedback" is ONE sentence naming what is wrong without giving the answer away: no corrected ' +
	'Japanese, no accepted answer, and nothing about what to remove, add, change, move or use ' +
	'instead. The corrected sentence goes in "correction" only (empty when the answer is ' +
	'acceptable). This replaces any other instruction about giving a correction.';

export const SPLIT_MARK = 'Keep the correction apart.';

/** One numbered item as the grader (and the reviewer) sees it. */
export function renderGradeItem(input: GradeInput, i: number): string {
	if (input.mode === 'tiles') {
		return [
			`Item ${i + 1} (TILES):`,
			`Original sentence: ${input.sentence}`,
			`Its meaning: ${input.english}`,
			`Learner's sentence: ${input.learnerAnswer}`,
			SPLIT_MARK
		].join('\n');
	}
	const task = [
		input.instruction && `Task: ${input.instruction}`,
		input.sentence && `Sentence: ${input.sentence}`
	].filter(Boolean);
	if (input.mode === 'typed') {
		if (input.cue) task.push(`Cue: ${input.cue}`);
		task.push(`Accepted answers: ${input.accepted.join(' / ')}`);
	} else {
		task.push(input.free ? 'This is a free "write your own sentence" item.' : '');
		if (input.expected.length > 0) task.push(`Example answers: ${input.expected.join(' / ')}`);
	}
	task.push(`Learner's answer: ${input.learnerAnswer}`);
	if (splitsCorrection(input)) task.push(SPLIT_MARK);
	return `Item ${i + 1} (${input.mode.toUpperCase()}):\n${task.filter(Boolean).join('\n')}`;
}

export function gradePrompt(card: Card, inputs: GradeInput[]): { system: string; user: string } {
	const modes = new Set(inputs.map((i) => i.mode));
	const system = [
		ROLE,
		ANCHOR_RULES,
		...(modes.has('typed') ? [TYPED_RULES] : []),
		...(modes.has('use') ? [USE_RULES] : []),
		...(modes.has('tiles') ? [TILES_RULES] : []),
		...(inputs.some(splitsCorrection) ? [SPLIT_RULES] : []),
		NO_ROMAJI_NOTE,
		UNTRUSTED_INPUT_NOTE
	].join('\n\n');

	const lines = inputs.map(renderGradeItem);

	const user =
		`Target card:\n${tagUntrusted(JSON.stringify(card))}\n\n` +
		`Items to grade:\n${tagUntrusted(lines.join('\n\n'))}\n\n` +
		`Return ${inputs.length} result${inputs.length === 1 ? '' : 's'}.`;
	return { system, user };
}
