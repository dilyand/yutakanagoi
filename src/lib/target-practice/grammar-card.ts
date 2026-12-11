import { COPULA_FORMS, I_ADJECTIVE_FORMS, VERB_FORMS } from '../conjugation-forms';
import { hasJapaneseScript, hasLatinLetter, isKana } from './normalize';
import { HOST_CLASSES, REGISTER_LEVELS, REGISTER_MEDIA } from './types';
import type {
	AttachmentCell,
	GrammarAttachment,
	GrammarNeighbour,
	GrammarRegister,
	GrammarUse,
	HostClass
} from './types';

/**
 * The pure part of the Grammar card (design doc §0.6.3): the attachment table's
 * vocabulary and the cleaning of the model's optional fields. Everything here
 * takes `unknown` from a model and never throws. A field that is unusable is
 * DROPPED (null or an empty list), never a failed card: the drills that need it
 * are simply skipped. Only `uses` can fail a card, and that is validateCard's job.
 */

export const MIN_GRAMMAR_SENTENCES = 2;
export const MAX_GRAMMAR_SENTENCES = 3;
export const MAX_GRAMMAR_USES = 3;
export const MAX_GRAMMAR_NEIGHBOURS = 3;
export const MAX_GRAMMAR_VARIANTS = 3;
export const MAX_GRAMMAR_RESTRICTIONS = 3;
export const MAX_RESTRICTION_LENGTH = 200;

// --- Connectors ------------------------------------------------------------
//
// How the host word is written before the pattern. Engine form ids are the ones
// the conjugation engine can produce (so code can key an answer); the extras are
// the three things it has no id for. `plain` means any one of the plain forms
// (dictionary / past / negative / negative past), `nonpast` only the two non-past ones (dictionary /
// negative), each picked by Connect per item.

const ids = (forms: { id: string }[]) => forms.map((f) => f.id);

/** Every connector a host class accepts. Verbs: 食べる = dict, 食べ = masu_stem, 食べ/行か = nai_stem (the negative form without ない). い-adjectives: 高 = stem. */
export const CONNECTORS: Record<HostClass, string[]> = {
	verb: [...ids(VERB_FORMS), 'dict', 'plain', 'nonpast', 'masu_stem', 'nai_stem'],
	iAdjective: [...ids(I_ADJECTIVE_FORMS), 'dict', 'plain', 'nonpast', 'stem'],
	naAdjective: [...ids(COPULA_FORMS), 'stem', 'plain', 'nonpast'],
	noun: [...ids(COPULA_FORMS), 'stem', 'plain', 'nonpast']
};

/** The shorter list the card prompt offers (the model should reach for the everyday ones). */
export const PROMPT_CONNECTORS: Record<HostClass, string[]> = {
	verb: [
		'dict',
		'plain',
		'nonpast',
		'masu_stem',
		'nai_stem',
		'nai',
		'ta',
		'nakatta',
		'te',
		'nakute',
		'potential',
		'passive',
		'causative',
		'volitional',
		'conditional_ba',
		'conditional_tara',
		'imperative',
		'tai',
		'masu'
	],
	iAdjective: [
		'dict',
		'plain',
		'nonpast',
		'stem',
		'adverbial',
		'te',
		'negative',
		'past',
		'conditional_kereba'
	],
	naAdjective: [
		'stem',
		'plain',
		'nonpast',
		'negative',
		'past',
		'past_negative',
		'te',
		'conditional_nara'
	],
	noun: ['stem', 'plain', 'nonpast', 'negative', 'past', 'past_negative', 'te', 'conditional_nara']
};

export const INSERTS = ['', 'な', 'の', 'である'] as const;

/** Why a cell is unusable, or null when it is fine. */
function cellProblem(hostClass: HostClass, cell: AttachmentCell): string | null {
	if (!CONNECTORS[hostClass].includes(cell.connector)) {
		return `${hostClass}: unknown connector ${cell.connector}`;
	}
	if (!INSERTS.includes(cell.insert)) return `${hostClass}: unknown insert ${cell.insert}`;
	if (cell.insert !== '') {
		if (hostClass !== 'naAdjective' && hostClass !== 'noun') {
			return `${hostClass}: an insert only goes after a な-adjective or noun`;
		}
		if (cell.connector !== 'stem') return `${hostClass}: an insert needs the connector stem`;
	}
	return null;
}

// --- Cleaning the model's fields -------------------------------------------

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export function usesFrom(raw: unknown, dropped: string[]): GrammarUse[] {
	if (!Array.isArray(raw)) return [];
	const uses: GrammarUse[] = [];
	for (const entry of raw) {
		const gloss = text(isRec(entry) ? entry.gloss : '');
		const example = text(isRec(entry) ? entry.example : '');
		if (hasLatinLetter(gloss) && hasJapaneseScript(example)) {
			uses.push({ id: uses.length + 1, gloss, example });
		} else dropped.push('use: unusable gloss or example');
	}
	if (uses.length > MAX_GRAMMAR_USES) dropped.push(`uses: kept the first ${MAX_GRAMMAR_USES}`);
	return uses.slice(0, MAX_GRAMMAR_USES);
}

export function neighboursFrom(
	raw: unknown,
	target: string,
	dropped: string[]
): GrammarNeighbour[] {
	if (!Array.isArray(raw)) return [];
	const out: GrammarNeighbour[] = [];
	for (const entry of raw) {
		const e = isRec(entry) ? entry : {};
		const n = {
			pattern: text(e.pattern),
			reading: text(e.reading),
			gloss: text(e.gloss),
			difference: text(e.difference)
		};
		const usable =
			hasJapaneseScript(n.pattern) &&
			n.pattern !== target &&
			!out.some((o) => o.pattern === n.pattern) &&
			isKana(n.reading, { allowPatternMarks: true }) &&
			hasLatinLetter(n.gloss) &&
			hasLatinLetter(n.difference);
		if (usable) out.push(n);
		else dropped.push(`neighbour ${n.pattern || '(blank)'}: unusable`);
	}
	if (out.length > MAX_GRAMMAR_NEIGHBOURS) dropped.push('neighbours: kept the first three');
	return out.slice(0, MAX_GRAMMAR_NEIGHBOURS);
}

/**
 * The model's table, or null. `fits: false`, a cell with a connector or insert the
 * host class doesn't take, or no cell at all means the whole table is dropped: a
 * half-right table would key wrong Connect answers.
 */
export function attachmentFrom(raw: unknown, dropped: string[]): GrammarAttachment | null {
	if (!isRec(raw)) return null;
	if (raw.fits !== true) return null;
	const table = {} as GrammarAttachment;
	for (const hostClass of HOST_CLASSES) {
		const c = raw[hostClass];
		const connector = text(isRec(c) ? c.connector : '');
		if (connector === '') {
			table[hostClass] = null;
			continue;
		}
		const cell = { connector, insert: text(isRec(c) ? c.insert : '') } as AttachmentCell;
		const problem = cellProblem(hostClass, cell);
		if (problem) {
			dropped.push(`attachment: ${problem}`);
			return null;
		}
		table[hostClass] = cell;
	}
	if (HOST_CLASSES.every((h) => table[h] === null)) {
		dropped.push('attachment: no host class');
		return null;
	}
	return table;
}

export function registerFrom(raw: unknown, dropped: string[]): GrammarRegister | null {
	if (!isRec(raw)) return null;
	const level = REGISTER_LEVELS.find((l) => l === raw.level);
	const medium = REGISTER_MEDIA.find((m) => m === raw.medium);
	if (level && medium) return { level, medium };
	dropped.push('register: unusable');
	return null;
}

export function variantsFrom(
	raw: unknown,
	target: string,
	dropped: string[]
): { text: string; note: string }[] {
	if (!Array.isArray(raw)) return [];
	const out: { text: string; note: string }[] = [];
	for (const entry of raw) {
		const e = isRec(entry) ? entry : {};
		const v = { text: text(e.text), note: text(e.note) };
		if (hasJapaneseScript(v.text) && v.text !== target && hasLatinLetter(v.note)) out.push(v);
		else dropped.push(`variant ${v.text || '(blank)'}: unusable`);
	}
	return out.slice(0, MAX_GRAMMAR_VARIANTS);
}

export function restrictionsFrom(raw: unknown, dropped: string[]): string[] {
	if (!Array.isArray(raw)) return [];
	const out: string[] = [];
	for (const entry of raw) {
		const r = text(entry);
		if (hasLatinLetter(r) && r.length <= MAX_RESTRICTION_LENGTH) out.push(r);
		else dropped.push('restriction: unusable');
	}
	return out.slice(0, MAX_GRAMMAR_RESTRICTIONS);
}

/**
 * The model's Grammar body as the card's fields: ids assigned, unusable optional
 * fields dropped (and named in `dropped`, so the logs say what the prompt gets wrong).
 */
export function grammarFieldsFrom(body: Rec, target: string): { fields: Rec; dropped: string[] } {
	const dropped: string[] = [];
	return {
		fields: {
			...body,
			uses: usesFrom(body.uses, dropped),
			neighbours: neighboursFrom(body.neighbours, target, dropped),
			attachment: attachmentFrom(body.attachment, dropped),
			register: registerFrom(body.register, dropped),
			variants: variantsFrom(body.variants, target, dropped),
			restrictions: restrictionsFrom(body.restrictions, dropped)
		},
		dropped
	};
}
