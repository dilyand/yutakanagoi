import { NO_ROMAJI_NOTE, UNTRUSTED_INPUT_NOTE, tagUntrusted } from '$lib/server/claude-shared';
import { describeAttachment } from '$lib/target-practice/grammar-attachment';
import type { GrammarCard } from '$lib/target-practice/types';

/**
 * The review of a freshly written Grammar card (design doc §0.6.3). No dictionary
 * grounds a grammar card, so the card is the root of trust for every drill built
 * on it; this is the second opinion from a stronger model than the one that wrote
 * it. The writer's mistakes are the ones a same-family reader skims past, so the
 * prompt is written to make the reviewer doubt.
 */

const ROLE =
	'You review the card a Japanese learner reads before drilling one grammar pattern. Every later ' +
	'exercise is generated from this card and the learner trusts it completely, so a wrong or ' +
	'doubtful claim teaches something false. A model wrote the card; you are the second opinion, ' +
	'and its mistakes are the kind a quick read misses.';

const RULES =
	'Judge each part below. Set ok to true only when you are confident a native Japanese teacher ' +
	'would sign off on it as written; with any real doubt, set ok to false and say why in one short ' +
	'English sentence. Do not rewrite anything, except the form line when part (1) says to. For the lists, give one verdict per entry, with n ' +
	"the entry's number as shown. The parts: " +
	'(1) CORE — "ruleSound": the rule is correct; if not, say what is wrong in "ruleProblem". ' +
	'"formSound": the form line is correct. It must give the right linking word for every kind ' +
	'of host word it mentions, and must not contradict itself. If it is not, say what is wrong in ' +
	'"formWhy" and, when you are sure of the right line, write it in "formFix": one short ' +
	'plain-English line in the same style (one clause per kind of host word, naming the exact ' +
	'linking word, with Japanese examples), covering only what you are sure of; otherwise leave ' +
	'"formFix" empty. Leave "formWhy" and "formFix" empty when the form line is sound. ' +
	'"watchOutSound": the watch-out is correct and makes ' +
	'sense to a learner; if it is garbled or wrong, set it to false (only the watch-out is then ' +
	'dropped). "modelSentences": one verdict per sentence; ok when it is correct, natural ' +
	'Japanese that really uses this pattern. A sentence that is merely not the most natural ' +
	'phrasing available is still ok; mark it not ok only when it is ungrammatical, sounds wrong ' +
	'to a native speaker, or does not really use the pattern (a disputed sentence is dropped from ' +
	'the card, so say what is wrong with it). ' +
	"(2) USES — each use's gloss is accurate and its example is natural and can ONLY be read as that " +
	'use (not as another use, nor as a neighbouring pattern). Each use must also be a genuinely ' +
	'different use of the pattern: the same use with a negative verb, another tense or another ' +
	'register is not a second use, so mark the extra one not ok. ' +
	'(3) NEIGHBOURS — each is a real pattern a learner plausibly confuses with the target, and its ' +
	'gloss and stated difference are accurate. ' +
	'(4) ATTACHMENT — the examples show how the pattern is attached to a sample verb, い-adjective, ' +
	'な-adjective and noun. "attachmentOk" is true only if every listed example is correct, natural ' +
	'Japanese, and no host class is marked "does not attach" when the pattern commonly follows it. ' +
	'(5) REGISTER — the level and medium are right for how the pattern is normally used. ' +
	'(6) VARIANTS — each is a real form of this same pattern, described correctly. ' +
	'(7) RESTRICTIONS — each is a true restriction, not merely a tendency.';

export function grammarReviewPrompt(card: GrammarCard): { system: string; user: string } {
	const numbered = <T>(list: T[], render: (item: T) => string) =>
		list.length === 0 ? ['(none)'] : list.map((item, i) => `${i + 1}. ${render(item)}`);
	const lines = [
		`Pattern: ${card.target} (${card.reading})`,
		`Rule: ${card.rule}`,
		`Form: ${card.form}`,
		`Watch out: ${card.watchOut}`,
		'Model sentences:',
		...numbered(card.modelSentences, (s) => s),
		'Uses:',
		...numbered(card.uses, (u) => `${u.gloss} — example: ${u.example}`),
		'Neighbours:',
		...numbered(
			card.neighbours,
			(n) => `${n.pattern} (${n.reading}) "${n.gloss}" — ${n.difference}`
		),
		'Attachment examples:',
		...(card.attachment ? describeAttachment(card.target, card.attachment) : ['(none given)']),
		`Register: ${card.register ? `${card.register.level}, ${card.register.medium}` : '(none given)'}`,
		'Variants:',
		...numbered(card.variants, (v) => `${v.text} — ${v.note}`),
		'Restrictions:',
		...numbered(card.restrictions, (r) => r)
	];
	return {
		system: [ROLE, RULES, NO_ROMAJI_NOTE, UNTRUSTED_INPUT_NOTE].join('\n\n'),
		user: `Card to review:\n${tagUntrusted(lines.join('\n'))}`
	};
}
