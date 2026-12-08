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

export interface FixItem {
	id: string;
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

/** One sentence to be written. */
export interface FixPlan {
	n: number;
	senseId: number;
	error: ErrorPattern;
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
	return Array.from({ length: FIX_COUNT + SPARES }, (_, i) => {
		const ofForm = errors.filter((e) => e.formId === forms[i % forms.length]);
		return {
			n: i + 1,
			senseId: senses[i % senses.length].id,
			error: ofForm[(offset + i) % ofForm.length]
		};
	});
}

export interface RawFix {
	n: number;
	chunks: Chunk[];
	english: string;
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

function itemFor(plan: FixPlan, raw: RawFix, seen: Set<string>): FixItem | string {
	const { error } = plan;
	const parts = raw.chunks.map((c) => ({ text: c.text.trim(), kana: c.kana.trim() }));
	const sentence = join(parts, 'text');
	const kana = join(parts, 'kana');
	if (parts.length > MAX_CHUNKS || parts.some((c) => !c.text || !c.kana)) return 'chunks';
	if (!hasJapaneseScript(sentence) || sentence.length > MAX_SENTENCE) return 'sentence';
	if (!isKanaLine(kana)) return 'kana';
	if (!raw.english.trim() || hasJapaneseScript(raw.english)) return 'english';
	if (seen.has(normalizeAnswer(sentence))) return 'repeated_sentence';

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

	const brokenPart = {
		text: error.wrong + tail,
		kana: error.wrongReading + key.kana.slice(error.rightReading.length)
	};
	return {
		id: `f${plan.n}`,
		drill: 'fix',
		kind: 'fix',
		english: raw.english.trim(),
		sentence,
		kana,
		chunks: found.chunks.map((c, i) => (i === found.at ? brokenPart : c)),
		wrong: found.at,
		key,
		broken: error.wrong,
		accepted: [key.text, key.kana, error.right, error.rightReading, sentence, kana],
		why: error.why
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
	avoid: string[]
): { candidates: FixCandidate[]; dropped: Dropped[] } {
	const seen = new Set(avoid.map(normalizeAnswer));
	const candidates: FixCandidate[] = [];
	const dropped: Dropped[] = [];
	for (const slot of plan) {
		const written = raw.find((r) => r.n === slot.n);
		const item = written ? itemFor(slot, written, seen) : 'not_written';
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
		if (result?.natural && result.faithful) kept.push(candidate);
		else
			dropped.push({
				n: candidate.n,
				reason: result
					? `checker: natural ${result.natural}, faithful ${result.faithful} (${result.note})`
					: 'checker: no answer'
			});
	});
	return { kept, dropped };
}

export function fixSet(kept: FixCandidate[]): FixSet {
	const items = kept.slice(0, FIX_COUNT).map((c) => c.item);
	const spares = kept.slice(items.length).map((c) => ({ ...c.item, spare: true }));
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
