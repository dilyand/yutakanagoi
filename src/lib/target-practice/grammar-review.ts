import { MIN_GRAMMAR_SENTENCES } from './grammar-card';
import type { GrammarCard } from './types';

/**
 * The pure side of the Grammar card review (design doc §0.6.3): rendering the
 * attachment table as concrete sentences the reviewer can judge, and applying
 * the reviewer's verdicts. A disputed field is DROPPED and the card kept; only a
 * disputed rule, a disputed form line the reviewer cannot correct, fewer than two model
 * sentences, or no use left fails it. A disputed form line it CAN correct is replaced by the correction.
 */

/** A corrected form line longer than this is not a one-line summary; it counts as no correction. */
const MAX_FORM_LENGTH = 400;

// --- Applying the verdicts ---------------------------------------------------

/** One reviewer verdict. `n` is the 1-based position in the list the reviewer was shown. */
export interface Verdict {
	n: number;
	ok: boolean;
	why: string;
}

export interface GrammarReview {
	ruleSound: boolean;
	ruleProblem: string;
	formSound: boolean;
	formWhy: string;
	formFix: string;
	watchOutSound: boolean;
	modelSentences: Verdict[];
	uses: Verdict[];
	neighbours: Verdict[];
	attachmentOk: boolean;
	attachmentWhy: string;
	registerOk: boolean;
	registerWhy: string;
	variants: Verdict[];
	restrictions: Verdict[];
}

export type ReviewOutcome =
	{ ok: true; card: GrammarCard; dropped: string[] } | { ok: false; problem: string };

/** The items of `list` the reviewer passed. A position with no verdict counts as not passed. */
function keepPassed<T>(
	list: T[],
	verdicts: Verdict[],
	name: string,
	label: (item: T) => string,
	dropped: string[]
): T[] {
	return list.filter((item, i) => {
		const verdict = verdicts.find((v) => v.n === i + 1);
		if (verdict?.ok === true) return true;
		dropped.push(`${name} ${label(item)}: ${verdict ? verdict.why || 'disputed' : 'not reviewed'}`);
		return false;
	});
}

export function applyGrammarReview(card: GrammarCard, review: GrammarReview): ReviewOutcome {
	if (!review.ruleSound) {
		return { ok: false, problem: review.ruleProblem || 'the review disputed the rule' };
	}
	const dropped: string[] = [];
	let form = card.form;
	if (!review.formSound) {
		const fix = review.formFix.trim();
		if (fix === '' || fix.length > MAX_FORM_LENGTH) {
			return { ok: false, problem: review.formWhy || 'the review disputed the form line' };
		}
		dropped.push(
			`form line corrected: "${card.form}" → "${fix}" (${review.formWhy || 'disputed'})`
		);
		form = fix;
	}
	const sentenceDrops: string[] = [];
	const modelSentences = keepPassed(
		card.modelSentences,
		review.modelSentences,
		'model sentence',
		(s) => s,
		sentenceDrops
	);
	if (modelSentences.length < MIN_GRAMMAR_SENTENCES) {
		return { ok: false, problem: `too few model sentences passed: ${sentenceDrops.join('; ')}` };
	}
	dropped.push(...sentenceDrops);
	const uses = keepPassed(card.uses, review.uses, 'use', (u) => String(u.id), dropped);
	if (uses.length === 0) return { ok: false, problem: 'the review disputed every use' };

	let watchOut = card.watchOut;
	if (!review.watchOutSound && watchOut !== '') {
		dropped.push('watch-out: disputed');
		watchOut = '';
	}
	let attachment = card.attachment;
	if (attachment && !review.attachmentOk) {
		dropped.push(`attachment: ${review.attachmentWhy || 'disputed'}`);
		attachment = null;
	}
	let register = card.register;
	if (register && !review.registerOk) {
		dropped.push(`register: ${review.registerWhy || 'disputed'}`);
		register = null;
	}
	return {
		ok: true,
		dropped,
		card: {
			...card,
			form,
			watchOut,
			modelSentences,
			uses,
			attachment,
			register,
			neighbours: keepPassed(
				card.neighbours,
				review.neighbours,
				'neighbour',
				(n) => n.pattern,
				dropped
			),
			variants: keepPassed(card.variants, review.variants, 'variant', (v) => v.text, dropped),
			restrictions: keepPassed(
				card.restrictions,
				review.restrictions,
				'restriction',
				(r) => r,
				dropped
			)
		}
	};
}

/**
 * The card when the review could not run (model outage): the core and the uses stay,
 * the watch-out and the fields later drills are keyed on are removed rather than trusted unchecked.
 */
export function withoutUnreviewedFields(card: GrammarCard): GrammarCard {
	return {
		...card,
		watchOut: '',
		attachment: null,
		register: null,
		neighbours: [],
		variants: [],
		restrictions: []
	};
}
