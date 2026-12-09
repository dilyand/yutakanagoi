import type { GradeInput } from '../grade';
import { hasJapaneseScript, normalizeAnswer } from '../normalize';
import type { WordCard } from '../types';
import { isKanaLine } from '../validate-items';
import type { ErrorPattern } from './error-patterns';
import { shuffle } from './reading-items';
import type { Rng } from './reading-items';
import type { Dropped } from './sense-items';

/**
 * Find and fix (design doc §0.3): a sentence with one part broken; the learner
 * taps it and types it right. Code decides which form each sentence uses, a
 * model writes the sentence in parts, a second model checks it, and code breaks
 * it from the error table. Pure: the model calls are the server's.
 */

export interface Chunk {
	text: string;
	kana: string;
}

/**
 * Where the mistake is. Picked by code before the sentence is written, and the
 * writer is never told: every sentence carries everything any kind needs, so what
 * a sentence looks like says nothing about where its mistake is.
 */
export type Mistake = 'target' | 'particle' | 'other';

export interface FixItem {
	id: string;
	/** Not shown; the target itself is only sometimes the wrong part. */
	mistake: Mistake;
	drill: 'fix';
	kind: 'fix';
	english: string;
	/** The correct sentence, and its reading. */
	sentence: string;
	kana: string;
	/** The sentence as shown, in tappable parts, one of them broken. */
	chunks: Chunk[];
	/** Which part is broken. */
	wrong: number;
	/** What that part should be. */
	key: Chunk;
	/** The wrong form inside the broken part. */
	broken: string;
	/** Answers that need no grader: the part, the form alone, or the whole sentence. */
	accepted: string[];
	why: string;
	spare?: boolean;
}

export interface FixSet {
	items: FixItem[];
	spares: FixItem[];
}

export const FIX_COUNT = 2;
const SPARES = 1;

/**
 * What a particle may be swapped for. Only particles with an alternative that is
 * wrong in most sentences; the review model confirms each one, since に for を (or
 * the reverse) is sometimes fine.
 */
export const PARTICLE_SWAPS: Record<string, string[]> = {
	を: ['に', 'で'],
	に: ['を', 'で'],
	で: ['を', 'に'],
	が: ['を', 'に'],
	へ: ['を', 'で']
};

/** One sentence to be written. */
export interface FixPlan {
	n: number;
	senseId: number;
	/** The target's form the sentence uses, and its error (used when `mistake` is 'target'). */
	error: ErrorPattern;
	mistake: Mistake;
	/** Picks among the options (which swap, which error) once the sentence is written. */
	pick: number;
}

const MISTAKES: Mistake[] = ['target', 'particle', 'other'];

/**
 * A kind for each sentence, at random. The two that are played are never both on
 * the target: that is the giveaway this drill is meant to avoid.
 */
function mistakesFor(count: number, rng: Rng): Mistake[] {
	const draw = () => MISTAKES[Math.floor(rng() * MISTAKES.length)];
	const kinds = Array.from({ length: count }, draw);
	if (kinds[0] === 'target' && kinds[1] === 'target') kinds[1] = rng() < 0.5 ? 'particle' : 'other';
	return kinds;
}

/**
 * Spreads the sentences over different forms, over the card's senses, and over
 * the table's kinds of mistake (so the broken part is not always, say, the one with っ).
 */
export function planFix(card: WordCard, errors: ErrorPattern[], rng: Rng): FixPlan[] {
	if (errors.length === 0) return [];
	const forms = shuffle([...new Set(errors.map((e) => e.formId))], rng);
	const senses = shuffle(card.senses, rng);
	const offset = Math.floor(rng() * 2);
	const kinds = mistakesFor(FIX_COUNT + SPARES, rng);
	return kinds.map((mistake, i) => {
		const ofForm = errors.filter((e) => e.formId === forms[i % forms.length]);
		return {
			n: i + 1,
			senseId: senses[i % senses.length].id,
			error: ofForm[(offset + i) % ofForm.length],
			mistake,
			pick: Math.floor(rng() * 1000)
		};
	});
}

export interface RawFix {
	n: number;
	chunks: Chunk[];
	english: string;
	/** The part holding a noun and its particle, as written; for a particle mistake. */
	particlePart?: string;
	/** A second inflecting word and the form it takes in the sentence; for an 'other' mistake. */
	otherBase?: string;
	otherBaseKana?: string;
	otherForm?: string;
}

const MAX_SENTENCE = 60;
const MAX_CHUNKS = 10;
/** With fewer, finding the broken part is close to a guess. */
const MIN_CHUNKS = 3;
/** What may share the broken part with the form: nothing that makes it another form. */
export const TAIL = /^(?:よね|よ|ね|から|ので|けど|のに|が|し)?[。、！？!?…]*$/;
const PUNCTUATION = /^[。、！？!?…]*$/;

const join = (chunks: Chunk[], key: keyof Chunk) => chunks.map((c) => c[key]).join('');

/** A part that is only punctuation is not something to tap: it joins the one before. */
export function withoutLoosePunctuation(chunks: Chunk[]): Chunk[] {
	return chunks.reduce<Chunk[]>((out, c) => {
		const last = out.at(-1);
		if (last && PUNCTUATION.test(c.text)) {
			out[out.length - 1] = { text: last.text + c.text, kana: last.kana + c.kana };
		} else out.push(c);
		return out;
	}, []);
}

/** The chunks with those the form spans merged into one, and which one that is. */
export function isolate(chunks: Chunk[], form: string): { chunks: Chunk[]; at: number } | null {
	const sentence = join(chunks, 'text');
	const start = sentence.indexOf(form);
	if (start < 0 || sentence.indexOf(form, start + 1) >= 0) return null;
	let from = 0;
	let offset = 0;
	while (offset + chunks[from].text.length <= start) offset += chunks[from++].text.length;
	// The form must begin its part: 受け取った is not a use of 取った.
	if (offset !== start) return null;
	let to = from;
	let length = 0;
	while (length < form.length) length += chunks[to++].text.length;
	const merged = { text: join(chunks.slice(from, to), 'text'), kana: '' };
	merged.kana = join(chunks.slice(from, to), 'kana');
	return { chunks: [...chunks.slice(0, from), merged, ...chunks.slice(to)], at: from };
}

/** The part broken, and what the item needs to be graded; or why it cannot be made. */
interface Broken {
	chunks: Chunk[];
	at: number;
	key: Chunk;
	broken: string;
	accepted: string[];
	why: string;
}

/** The target's own form, replaced by its wrong form. */
function breakTarget(found: { chunks: Chunk[]; at: number }, plan: FixPlan): Broken | string {
	const { error } = plan;
	const key = found.chunks[found.at];
	const tail = key.text.slice(error.right.length);
	const brokenPart = {
		text: error.wrong + tail,
		kana: error.wrongReading + key.kana.slice(error.rightReading.length)
	};
	return {
		chunks: found.chunks.map((c, i) => (i === found.at ? brokenPart : c)),
		at: found.at,
		key,
		broken: error.wrong,
		accepted: [error.right, error.rightReading],
		why: error.why
	};
}

const trailingPunctuation = (text: string) => text.match(/[。、！？!?…]*$/)![0];
const withoutPunctuation = (text: string) =>
	text.slice(0, text.length - trailingPunctuation(text).length);

/** One noun's particle, swapped for one that does not fit. */
function breakParticle(
	found: { chunks: Chunk[]; at: number },
	plan: FixPlan,
	raw: RawFix
): Broken | string {
	const tagged = withoutPunctuation((raw.particlePart ?? '').trim());
	if (!tagged) return 'no_particle_part';
	const matches = found.chunks.flatMap((c, i) =>
		withoutPunctuation(c.text) === tagged ? [i] : []
	);
	if (matches.length !== 1) return `particle_part: ${tagged}`;
	const at = matches[0];
	if (at === found.at) return 'particle_part_is_target';
	const key = found.chunks[at];
	const bare = withoutPunctuation(key.text);
	const bareKana = withoutPunctuation(key.kana);
	const particle = Object.keys(PARTICLE_SWAPS).find((p) => bare.endsWith(p));
	if (!particle || bare.length <= particle.length) return `particle_unknown: ${key.text}`;
	if (!bareKana.endsWith(particle) || bareKana.length <= particle.length)
		return `particle_kana: ${key.kana}`;
	const options = PARTICLE_SWAPS[particle];
	const swap = options[plan.pick % options.length];
	const replace = (text: string, punctuation: string) =>
		text.slice(0, text.length - particle.length) + swap + punctuation;
	const brokenPart = {
		text: replace(bare, trailingPunctuation(key.text)),
		kana: replace(bareKana, trailingPunctuation(key.kana))
	};
	return {
		chunks: found.chunks.map((c, i) => (i === at ? brokenPart : c)),
		at,
		key,
		broken: swap,
		accepted: [particle],
		why: `The particle here is 「${particle}」, not 「${swap}」.`
	};
}

/** A second inflecting word, written in a form the table has a mistake for. */
function breakOther(
	found: { chunks: Chunk[]; at: number },
	plan: FixPlan,
	raw: RawFix,
	others: ErrorPattern[]
): Broken | string {
	const ofForm = others.filter((e) => e.formId === (raw.otherForm ?? '').trim());
	if (ofForm.length === 0) return `other_word: ${raw.otherBase ?? ''} ${raw.otherForm ?? ''}`;
	const error = ofForm[plan.pick % ofForm.length];
	const target = found.chunks[found.at];
	const second = isolate(found.chunks, error.right);
	if (!second) return `missing_other_form: ${error.right}`;
	// Formed from the target's own part, or from parts around it, is no second word.
	if (!second.chunks.includes(target)) return 'other_overlaps_target';
	const key = second.chunks[second.at];
	const tail = key.text.slice(error.right.length);
	const allowed = error.finalOnly
		? PUNCTUATION.test(tail) && second.at === second.chunks.length - 1
		: TAIL.test(tail);
	if (!allowed) return `other_attached: ${key.text}`;
	if (!key.kana.startsWith(error.rightReading)) return `other_kana: ${key.kana}`;
	const brokenPart = {
		text: error.wrong + tail,
		kana: error.wrongReading + key.kana.slice(error.rightReading.length)
	};
	return {
		chunks: second.chunks.map((c, i) => (i === second.at ? brokenPart : c)),
		at: second.at,
		key,
		broken: error.wrong,
		accepted: [error.right, error.rightReading],
		why: error.why
	};
}

function itemFor(
	plan: FixPlan,
	raw: RawFix,
	seen: Set<string>,
	others: ErrorPattern[] = []
): FixItem | string {
	const { error } = plan;
	const parts = raw.chunks.map((c) => ({ text: c.text.trim(), kana: c.kana.trim() }));
	const sentence = join(parts, 'text');
	const kana = join(parts, 'kana');
	if (parts.length > MAX_CHUNKS || parts.some((c) => !c.text || !c.kana)) return 'chunks';
	if (!hasJapaneseScript(sentence) || sentence.length > MAX_SENTENCE) return 'sentence';
	if (!isKanaLine(kana)) return 'kana';
	if (!raw.english.trim() || hasJapaneseScript(raw.english)) return 'english';
	if (seen.has(normalizeAnswer(sentence))) return 'repeated_sentence';

	// The target's form is always checked, whatever is broken: it has to be there
	// and a part of its own, because tapping it is the wrong answer when it is fine.
	const found = isolate(withoutLoosePunctuation(parts), error.right);
	if (!found) return `missing_form: ${error.right}`;
	const key = found.chunks[found.at];
	const tail = key.text.slice(error.right.length);
	const allowed = error.finalOnly
		? PUNCTUATION.test(tail) && found.at === found.chunks.length - 1
		: TAIL.test(tail);
	if (!allowed) return `attached: ${key.text}`;
	if (found.chunks.length < MIN_CHUNKS) return 'too_few_parts';
	if (!key.kana.startsWith(error.rightReading)) return `form_kana: ${key.kana}`;

	const broken =
		plan.mistake === 'target'
			? breakTarget(found, plan)
			: plan.mistake === 'particle'
				? breakParticle(found, plan, raw)
				: breakOther(found, plan, raw, others);
	if (typeof broken === 'string') return broken;
	return {
		id: `f${plan.n}`,
		mistake: plan.mistake,
		drill: 'fix',
		kind: 'fix',
		english: raw.english.trim(),
		sentence,
		kana,
		chunks: broken.chunks,
		wrong: broken.at,
		key: broken.key,
		broken: broken.broken,
		accepted: [broken.key.text, broken.key.kana, ...broken.accepted, sentence, kana],
		why: broken.why
	};
}

/** A checked item still carrying its place in the plan. */
export interface FixCandidate {
	n: number;
	item: FixItem;
}

export function checkFix(
	plan: FixPlan[],
	raw: RawFix[],
	avoid: string[],
	/** The table's mistakes for each sentence's second word, by sentence number. */
	others: Map<number, ErrorPattern[]> = new Map()
): { candidates: FixCandidate[]; dropped: Dropped[] } {
	const seen = new Set(avoid.map(normalizeAnswer));
	const candidates: FixCandidate[] = [];
	const dropped: Dropped[] = [];
	for (const slot of plan) {
		const written = raw.find((r) => r.n === slot.n);
		const item = written ? itemFor(slot, written, seen, others.get(slot.n)) : 'not_written';
		if (typeof item === 'string') {
			dropped.push({ n: slot.n, reason: item });
			continue;
		}
		seen.add(normalizeAnswer(item.sentence));
		candidates.push({ n: slot.n, item });
	}
	return { candidates, dropped };
}

/** The checker's verdict on the sentence it was given as number `item` (from 1). */
export interface Checked {
	item: number;
	natural: boolean;
	faithful: boolean;
	/** For a changed sentence: it is certainly wrong, and the change is all that is. */
	brokenOk: boolean;
	/** For a changed particle: why it is the one that belongs. */
	why: string;
	note: string;
}

/** Keeps what the checker confirms; a sentence it did not answer for is dropped too. */
export function applyChecked(
	candidates: FixCandidate[],
	results: Checked[]
): { kept: FixCandidate[]; dropped: Dropped[] } {
	const kept: FixCandidate[] = [];
	const dropped: Dropped[] = [];
	candidates.forEach((candidate, i) => {
		const result = results.find((r) => r.item === i + 1);
		const changed = candidate.item.mistake !== 'target';
		if (result?.natural && result.faithful && (!changed || result.brokenOk)) {
			const why = candidate.item.mistake === 'particle' ? result.why.trim() : '';
			kept.push(why ? { ...candidate, item: { ...candidate.item, why } } : candidate);
		} else
			dropped.push({
				n: candidate.n,
				reason: result
					? `checker: natural ${result.natural}, faithful ${result.faithful}, broken ${result.brokenOk} (${result.note})`
					: 'checker: no answer'
			});
	});
	return { kept, dropped };
}

export function fixSet(kept: FixCandidate[]): FixSet {
	const order = [...kept];
	// A dropped sentence can leave both played items on the target, the giveaway
	// the plan avoids: bring in the first sentence with the mistake elsewhere.
	const onTarget = (c: FixCandidate) => c.item.mistake === 'target';
	if (order.length > FIX_COUNT && order.slice(0, FIX_COUNT).every(onTarget)) {
		const elsewhere = order.findIndex((c, i) => i >= FIX_COUNT && !onTarget(c));
		if (elsewhere >= 0) order.splice(FIX_COUNT - 1, 0, ...order.splice(elsewhere, 1));
	}
	const items = order.slice(0, FIX_COUNT).map((c) => c.item);
	const spares = order.slice(items.length).map((c) => ({ ...c.item, spare: true }));
	return { items, spares };
}

/** The sentence as it is shown, mistake and all. */
export function brokenSentence(item: FixItem): string {
	return join(item.chunks, 'text');
}

/** `unchanged` is not a try; `check` needs the grader. */
export function gradeFix(item: FixItem, answer: string): 'correct' | 'unchanged' | 'check' {
	const typed = normalizeAnswer(answer);
	if (item.accepted.some((a) => normalizeAnswer(a) === typed)) return 'correct';
	const part = item.chunks[item.wrong];
	const asShown = [part.text, part.kana, item.broken, brokenSentence(item)];
	return asShown.some((a) => normalizeAnswer(a) === typed) ? 'unchanged' : 'check';
}

/** The grade request for an answer no exact match settled. */
export function fixGradeInput(item: FixItem, learnerAnswer: string): GradeInput {
	return {
		mode: 'typed',
		instruction:
			`One part of the sentence is wrong: ${item.chunks[item.wrong].text}. The learner rewrote ` +
			'that part (or the whole sentence); judge the sentence with their text in its place.',
		sentence: brokenSentence(item),
		cue: item.english,
		answer: item.key.text,
		accepted: [item.key.text, item.key.kana],
		learnerAnswer,
		splitCorrection: true
	};
}
