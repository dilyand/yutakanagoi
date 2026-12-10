import { conjugate } from '../conjugation-engine';
import { getFormLabel } from '../conjugation-forms';
import type { WordClass } from '../conjugation-word-list';
import type { GrammarAttachment, HostClass } from './types';

/**
 * The attachment table as something a person can read: sentences built from one sample word
 * per host class with the conjugation engine (shown to the reviewer, and as examples on the
 * card), and a plain-English line per class for the card screen.
 */

/** The sample word per host class, and what the card screen calls the class. */
const SAMPLE: Record<HostClass, { word: string; wordClass: WordClass; label: string }> = {
	verb: { word: '食べる', wordClass: 'ichidan', label: 'verb' },
	iAdjective: { word: '高い', wordClass: 'i_adjective', label: 'い-adjective' },
	naAdjective: { word: '静か', wordClass: 'copula', label: 'な-adjective' },
	noun: { word: '学生', wordClass: 'copula', label: 'noun' }
};

const NONPAST_IDS: Record<HostClass, string[]> = {
	verb: ['nai'],
	iAdjective: ['negative'],
	naAdjective: ['negative'],
	noun: ['negative']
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
		if (connector === 'nai_stem') return [conjugate(word, wordClass, 'nai').replace(/ない$/, '')];
		if (connector === 'nonpast') {
			const first = isCopula ? `${word}だ` : word;
			return [first, ...NONPAST_IDS[hostClass].map((id) => conjugate(word, wordClass, id))];
		}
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

/**
 * The pattern written after a host form: its first 〜 slot is replaced by the host. A pattern
 * that itself starts with the て/た its connector ends in (〜てしまう after the て-form, 〜たことがある
 * after the た-form) takes that kana from the host, so it is not written twice.
 */
function joined(target: string, host: string, connector: string): string {
	const at = target.indexOf('〜');
	if (at === -1) return `${host}${target}`;
	const after = target.slice(at + 1);
	const doubled =
		(connector === 'te' && /[てで]$/.test(host) && /^[てで]/.test(after)) ||
		(connector === 'ta' && /[ただ]$/.test(host) && /^[ただ]/.test(after));
	return `${target.slice(0, at)}${host}${doubled ? after.slice(1) : after}`;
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
				(forms
					? forms.map((f) => joined(target, f, cell.connector)).join(' / ')
					: '(cannot be shown)')
		);
	}
	return lines;
}

const HOST_ORDER = ['verb', 'iAdjective', 'naAdjective', 'noun'] as const;

/** How a connector is said to the learner. */
function connectorLabel(hostClass: HostClass, connector: string, insert: string): string {
	const bare = hostClass === 'naAdjective' || hostClass === 'noun';
	if (connector === 'dict') return 'dictionary form';
	if (connector === 'plain') return 'plain form (present, past or negative)';
	if (connector === 'nonpast') return 'present or negative form';
	if (connector === 'nai_stem') return 'negative stem (the form before ない)';
	if (connector === 'masu_stem') return 'ます-stem';
	if (connector === 'stem') {
		if (!bare) return 'stem, without the い';
		return insert ? `the word + ${insert}` : 'the bare word';
	}
	return getFormLabel(SAMPLE[hostClass].wordClass, connector);
}

/** One row per host class the pattern follows, for the card screen: label, how it connects, an example. */
export function attachmentRows(
	target: string,
	attachment: GrammarAttachment
): { label: string; how: string; example: string }[] {
	const rows: { label: string; how: string; example: string }[] = [];
	for (const hostClass of HOST_ORDER) {
		const cell = attachment[hostClass];
		if (!cell) continue;
		const forms = hostForms(hostClass, cell.connector, cell.insert);
		if (!forms) continue;
		rows.push({
			label: SAMPLE[hostClass].label,
			how: connectorLabel(hostClass, cell.connector, cell.insert),
			example: joined(target, forms[0], cell.connector)
		});
	}
	return rows;
}
