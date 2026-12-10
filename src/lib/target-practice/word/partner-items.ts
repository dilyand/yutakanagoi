import { hasJapaneseScript, normalizeAnswer } from '../normalize';
import { isKanaLine } from '../validate-items';
import { shuffle } from './reading-items';
import type { Rng } from './reading-items';
import type { Dropped } from './sense-items';
import { usesWord } from './translate-items';

/**
 * Partners of a word (design doc §0.3): a model writes a few blanks, each the
 * word with one gap (締め切りを＿＿), and common words that fill each; a second
 * model checks them. Collocation matching and the rapid round are then built from
 * that list by code, so every option is a verified real phrase and nothing is ever
 * declared wrong. Pure: the model calls are the server's.
 */

export interface Piece {
	text: string;
	kana: string;
}

/** One verified phrase: the word's blank with one partner in it. */
export interface PartnerPhrase {
	id: string;
	/** Which blank it fills; phrases in one blank fit the same frame. */
	slot: number;
	frame: Piece;
	partner: Piece;
	/** The partner word alone in English ("extend"). */
	gloss: string;
	/** The whole phrase in English ("extend the deadline"). */
	meaning: string;
	phrase: Piece;
}

export interface RawPartners {
	slots: {
		before: Piece;
		after: Piece;
		partners: { text: string; kana: string; gloss: string; meaning: string }[];
	}[];
}

export const MAX_SLOTS = 2;
const MAX_PER_SLOT = 8;
const MAX_PHRASE = 30;
const BLANK = '＿＿';

const isEnglish = (text: string) => text.trim() !== '' && !hasJapaneseScript(text);

/** Empty is fine (nothing before the gap); otherwise it must be kana. */
const readsRight = (piece: Piece) =>
	piece.text.trim() === '' ? piece.kana.trim() === '' : isKanaLine(piece.kana.trim());

/**
 * The model's partners that have the right shape, in order. `needs` are the word's
 * stems (the blank must contain the word); `avoid` are phrases already shown.
 */
export function checkPartners(
	raw: RawPartners,
	needs: string[],
	avoid: string[]
): { phrases: PartnerPhrase[]; dropped: Dropped[] } {
	const seenPhrases = new Set(avoid.map(normalizeAnswer));
	const seenPartners = new Set<string>();
	const phrases: PartnerPhrase[] = [];
	const dropped: Dropped[] = [];
	raw.slots.slice(0, MAX_SLOTS).forEach((slot, s) => {
		const before = { text: slot.before.text.trim(), kana: slot.before.kana.trim() };
		const after = { text: slot.after.text.trim(), kana: slot.after.kana.trim() };
		const frame = {
			text: `${before.text}${BLANK}${after.text}`,
			kana: `${before.kana}${BLANK}${after.kana}`
		};
		const slotProblem =
			!readsRight(before) || !readsRight(after)
				? 'frame_kana'
				: before.text === '' && after.text === ''
					? 'frame_empty'
					: !usesWord(needs, before.text + after.text)
						? 'frame_without_word'
						: null;
		if (slotProblem) {
			dropped.push({ n: s + 1, reason: `${slotProblem}: ${frame.text}` });
			return;
		}
		for (const p of slot.partners.slice(0, MAX_PER_SLOT)) {
			const partner = { text: p.text.trim(), kana: p.kana.trim() };
			const text = before.text + partner.text + after.text;
			const problem =
				!hasJapaneseScript(partner.text) || text.length > MAX_PHRASE
					? 'partner'
					: !isKanaLine(partner.kana)
						? 'partner_kana'
						: !isEnglish(p.gloss) || !isEnglish(p.meaning)
							? 'english'
							: needs.length > 0 && usesWord(needs, partner.text)
								? 'partner_contains_word'
								: seenPartners.has(normalizeAnswer(partner.text))
									? 'repeated_partner'
									: seenPhrases.has(normalizeAnswer(text))
										? 'repeated_phrase'
										: null;
			if (problem) {
				dropped.push({ n: phrases.length + dropped.length + 1, reason: `${problem}: ${text}` });
				continue;
			}
			seenPartners.add(normalizeAnswer(partner.text));
			phrases.push({
				id: `p${phrases.length + 1}`,
				slot: s,
				frame,
				partner,
				gloss: p.gloss.trim(),
				meaning: p.meaning.trim(),
				phrase: { text, kana: before.kana + partner.kana + after.kana }
			});
		}
	});
	return { phrases, dropped };
}

/** The checker's verdict on the phrase it was given as number `item` (from 1). */
export interface PartnerChecked {
	item: number;
	natural: boolean;
	common: boolean;
	meaningOk: boolean;
	readingOk: boolean;
	note: string;
}

/** Keeps what the checker confirms on every count; a phrase it did not answer for is dropped. */
export function applyPartnerChecks(
	phrases: PartnerPhrase[],
	results: PartnerChecked[]
): { kept: PartnerPhrase[]; dropped: Dropped[] } {
	const kept: PartnerPhrase[] = [];
	const dropped: Dropped[] = [];
	phrases.forEach((phrase, i) => {
		const r = results.find((x) => x.item === i + 1);
		if (r?.natural && r.common && r.meaningOk && r.readingOk) kept.push(phrase);
		else
			dropped.push({
				n: i + 1,
				reason: r
					? `checker: natural ${r.natural}, common ${r.common}, meaning ${r.meaningOk}, reading ${r.readingOk} (${r.note}): ${phrase.phrase.text}`
					: `checker: no answer: ${phrase.phrase.text}`
			});
	});
	return { kept, dropped };
}

// --- Word overlap ------------------------------------------------------------

const FILLER = new Set(['to', 'the', 'a', 'an', 'of', 'be', 'one', 'ones', 'oneself', 'something']);

/** The content words of an English gloss, lightly stemmed. */
function words(text: string): Set<string> {
	return new Set(
		text
			.toLowerCase()
			.split(/[^a-z]+/)
			.filter((w) => w !== '' && !FILLER.has(w))
			.map((w) => w.replace(/(ing|ed|es|s)$/, ''))
	);
}

/** True when two glosses share a content word: they would not be told apart. */
export function glossesOverlap(a: string, b: string): boolean {
	const other = words(b);
	return [...words(a)].some((w) => other.has(w));
}

// --- Collocation matching ------------------------------------------------------

export interface CollocationOption {
	text: string;
	kana: string;
	/** The whole phrase with this partner, for what a miss shows. */
	phrase: Piece;
	meaning: string;
	correct: boolean;
}

export interface CollocationItem {
	id: string;
	drill: 'collocation';
	kind: 'collocation';
	frame: Piece;
	/** What the right partner makes the phrase mean. */
	meaning: string;
	options: CollocationOption[];
	spare?: boolean;
}

export const COLLOCATION_COUNT = 2;
const SPARE_COUNT = 1;
const MIN_OPTIONS = 3;
const MAX_OPTIONS = 4;

const optionOf = (p: PartnerPhrase, correct: boolean): CollocationOption => ({
	text: p.partner.text,
	kana: p.partner.kana,
	phrase: p.phrase,
	meaning: p.meaning,
	correct
});

export interface PartnerSet {
	collocation: { items: CollocationItem[]; spares: CollocationItem[] };
	rapid: { items: RapidItem[]; spares: RapidItem[] };
}

/**
 * Items for up to three answers (two and a spare). An answer is kept out of every
 * other item (its phrase would hand over the answer), and its options are other
 * phrases of the same blank whose glosses do not overlap its own. Returns the
 * answers it used, so the rapid round leaves them out.
 */
export function buildCollocation(
	phrases: PartnerPhrase[],
	rng: Rng
): { set: PartnerSet['collocation']; keys: PartnerPhrase[] } {
	const bySlot = new Map<number, PartnerPhrase[]>();
	for (const p of phrases) bySlot.set(p.slot, [...(bySlot.get(p.slot) ?? []), p]);

	const wanted = COLLOCATION_COUNT + SPARE_COUNT;
	const keys: PartnerPhrase[] = [];
	// The biggest blank first; it must leave at least two phrases that are not answers.
	for (const group of [...bySlot.values()].sort((a, b) => b.length - a.length)) {
		const take = Math.min(wanted - keys.length, group.length - (MIN_OPTIONS - 1));
		keys.push(...shuffle(group, rng).slice(0, Math.max(0, take)));
	}

	const built: CollocationItem[] = [];
	const used: PartnerPhrase[] = [];
	for (const key of keys) {
		const others = shuffle(
			(bySlot.get(key.slot) ?? []).filter(
				(p) => !keys.includes(p) && !glossesOverlap(p.gloss, key.gloss)
			),
			rng
		);
		// Two options that read alike in English could not be told apart.
		const options: PartnerPhrase[] = [];
		for (const p of others) {
			if (options.every((o) => !glossesOverlap(o.gloss, p.gloss))) options.push(p);
			if (options.length === MAX_OPTIONS - 1) break;
		}
		if (options.length < MIN_OPTIONS - 1) continue;
		used.push(key);
		built.push({
			id: `c${built.length + 1}`,
			drill: 'collocation',
			kind: 'collocation',
			frame: key.frame,
			meaning: key.meaning,
			options: shuffle([optionOf(key, true), ...options.map((p) => optionOf(p, false))], rng)
		});
	}
	const items = built.slice(0, COLLOCATION_COUNT);
	return {
		set: { items, spares: built.slice(items.length).map((i) => ({ ...i, spare: true })) },
		keys: used
	};
}

export function gradeCollocation(item: CollocationItem, chosen: number): boolean {
	return item.options[chosen]?.correct === true;
}

// --- Rapid round --------------------------------------------------------------

export interface RapidEntry {
	phrase: Piece;
	/** The two meanings on offer, in the order shown. */
	options: [string, string];
	/** Which of the two is right (0 or 1). */
	correct: 0 | 1;
	meaning: string;
}

export interface RapidItem {
	id: string;
	drill: 'rapid';
	kind: 'rapid';
	entries: RapidEntry[];
	spare?: boolean;
}

/** What one phrase of the round turned out to be, as stored with the result. */
export interface RapidAnswer {
	phrase: Piece;
	meaning: string;
	/** What was picked; null when time ran out. */
	picked: string | null;
	correct: boolean;
}

export const MIN_RAPID = 4;
export const MAX_RAPID = 8;

/**
 * The round: each phrase with its meaning and the meaning of another phrase whose
 * partner means something else. Fewer than MIN_RAPID usable phrases is no round.
 */
export function buildRapid(
	phrases: PartnerPhrase[],
	keys: PartnerPhrase[],
	rng: Rng
): PartnerSet['rapid'] {
	const pool = phrases.filter((p) => !keys.includes(p));
	const entries = shuffle(pool, rng).flatMap((p): RapidEntry[] => {
		const wrong = shuffle(pool, rng).find(
			(o) =>
				o !== p &&
				!glossesOverlap(o.gloss, p.gloss) &&
				normalizeAnswer(o.meaning) !== normalizeAnswer(p.meaning)
		);
		if (!wrong) return [];
		const rightFirst = rng() < 0.5;
		return [
			{
				phrase: p.phrase,
				meaning: p.meaning,
				options: rightFirst ? [p.meaning, wrong.meaning] : [wrong.meaning, p.meaning],
				correct: rightFirst ? 0 : 1
			}
		];
	});
	if (entries.length < MIN_RAPID) return { items: [], spares: [] };
	return {
		items: [{ id: 'p1', drill: 'rapid', kind: 'rapid', entries: entries.slice(0, MAX_RAPID) }],
		spares: []
	};
}

export function partnerSets(phrases: PartnerPhrase[], rng: Rng): PartnerSet {
	const { set, keys } = buildCollocation(phrases, rng);
	return { collocation: set, rapid: buildRapid(phrases, keys, rng) };
}

/** The phrases a round of items showed, so the next round writes others. */
export function shownPhrases(item: CollocationItem | RapidItem): string[] {
	return item.drill === 'collocation'
		? [item.options.find((o) => o.correct)?.phrase.text ?? '']
		: item.entries.map((e) => e.phrase.text);
}
