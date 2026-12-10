import { conjugate } from '../conjugation-engine';
import type { WordClass } from '../conjugation-word-list';
import type { GrammarAttachment, GrammarCard, HostClass } from './types';

/**
 * The pure side of the Grammar card review (design doc §0.6.3): rendering the
 * attachment table as concrete sentences the reviewer can judge, and applying
 * the reviewer's verdicts. A disputed field is DROPPED and the card kept; only a
 * disputed core (rule, form, watch-out, model sentences) or no use left fails it.
 */

// --- Showing the attachment table as examples -------------------------------

const SAMPLE: Record<HostClass, { word: string; wordClass: WordClass; label: string }> = {
	verb: { word: '食べる', wordClass: 'ichidan', label: 'verb' },
	iAdjective: { word: '高い', wordClass: 'i_adjective', label: 'い-adjective' },
	naAdjective: { word: '静か', wordClass: 'copula', label: 'な-adjective' },
	noun: { word: '学生', wordClass: 'copula', label: 'noun' }
};

const PLAIN_IDS: Record<HostClass, string[]> = {
	verb: ['ta', 'nai', 'nakatta'],
	iAdjective: ['past', 'negative', 'past_negative'],
	naAdjective: ['past', 'negative', 'past_negative'],
	noun: ['past', 'negative', 'past_negative']
};

/** The sample host written the way `connector` says. Null for a connector it can't build. */
function hostForms(hostClass: HostClass, connector: string, insert: string): string[] | null {
	const { word, wordClass } = SAMPLE[hostClass];
	const isCopula = wordClass === 'copula';
	try {
		if (connector === 'dict') return [word];
		if (connector === 'masu_stem') return [conjugate(word, wordClass, 'masu').replace(/ます$/, '')];
		if (connector === 'stem') return [isCopula ? `${word}${insert}` : word.slice(0, -1)];
		if (connector === 'plain') {
			const first = isCopula ? `${word}だ` : word;
			return [first, ...PLAIN_IDS[hostClass].map((id) => conjugate(word, wordClass, id))];
		}
		return [conjugate(word, wordClass, connector)];
	} catch {
		return null;
	}
}

/** The pattern written after a host form: its first 〜 slot is replaced by the host. */
function joined(target: string, host: string): string {
	return target.includes('〜') ? target.replace('〜', host) : `${host}${target}`;
}

/** One line per host class the table lists, with example sentences built from sample words. */
export function describeAttachment(target: string, attachment: GrammarAttachment): string[] {
	const lines: string[] = [];
	for (const [hostClass, sample] of Object.entries(SAMPLE) as [
		HostClass,
		(typeof SAMPLE)[HostClass]
	][]) {
		const cell = attachment[hostClass];
		if (!cell) {
			lines.push(`${sample.label}: does not attach`);
			continue;
		}
		const forms = hostForms(hostClass, cell.connector, cell.insert);
		lines.push(
			`${sample.label} (${cell.connector}${cell.insert ? `, insert ${cell.insert}` : ''}): ` +
				(forms ? forms.map((f) => joined(target, f)).join(' / ') : '(cannot be shown)')
		);
	}
	return lines;
}

// --- Applying the verdicts ---------------------------------------------------

/** One reviewer verdict. `n` is the 1-based position in the list the reviewer was shown. */
export interface Verdict {
	n: number;
	ok: boolean;
	why: string;
}

export interface GrammarReview {
	coreSound: boolean;
	coreProblem: string;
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
	if (!review.coreSound) {
		return { ok: false, problem: review.coreProblem || 'the review disputed the card' };
	}
	const dropped: string[] = [];
	const uses = keepPassed(card.uses, review.uses, 'use', (u) => String(u.id), dropped);
	if (uses.length === 0) return { ok: false, problem: 'the review disputed every use' };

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
 * the fields later drills are keyed on are removed rather than trusted unchecked.
 */
export function withoutUnreviewedFields(card: GrammarCard): GrammarCard {
	return {
		...card,
		attachment: null,
		register: null,
		neighbours: [],
		variants: [],
		restrictions: []
	};
}
