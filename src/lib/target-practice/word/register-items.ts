import type { DictSense, DictionaryEntry } from '../dictionary';
import { cardSensesFor } from '../dictionary';
import { hasJapaneseScript, normalizeAnswer } from '../normalize';
import type { WordCard } from '../types';
import { isKanaLine } from '../validate-items';
import { shuffle } from './reading-items';
import type { Rng } from './reading-items';
import type { Dropped } from './sense-items';
import { usesWord } from './translate-items';

/**
 * Register fit (design doc §0.3): an English situation and two near-identical
 * Japanese sentences that differ only in the register-bearing word; the learner
 * taps the one that fits. Only words whose dictionary entry carries a register tag
 * on a covered sense get one. WHICH sentence is right is decided by a table in
 * this file, never by the model: the model writes the scene and the two sentences,
 * a second model confirms the pair, and code checks what code can. Pure.
 */

export type RegisterTag = 'col' | 'sl' | 'fam' | 'vulg' | 'derog' | 'pol' | 'hon' | 'hum';
/** `fits`: the target is the right sentence. `clash`: the target is the wrong one. */
export type Polarity = 'fits' | 'clash';

export interface RegisterOption {
	text: string;
	/** The whole sentence in kana, shown on tap. */
	kana: string;
	correct: boolean;
}

export interface RegisterItem {
	id: string;
	drill: 'register';
	/** The polarity: a comeback after a miss prefers the same one. */
	kind: Polarity;
	/** The word, as the card gives it. */
	target: string;
	senseId: number;
	gloss: string;
	tag: RegisterTag;
	/** The situation, in English. */
	situation: string;
	/** Two sentences, in the order shown. */
	options: RegisterOption[];
	/** Why the right one is right: from the table and the word's gloss, never the model. */
	why: string;
	spare?: boolean;
}

export interface RegisterSet {
	items: RegisterItem[];
	/** Fresh items for after a miss. */
	spares: RegisterItem[];
}

// --- The table (hand-authored; this is where the key comes from) -----------------

interface TagRule {
	/** What the dictionary tag means, for the explanation. */
	label: string;
	polarities: Polarity[];
	/** Kinds of scene the writer is asked for, per polarity. */
	scenes: Partial<Record<Polarity, string[]>>;
	why: Record<Polarity, (t: string, g: string, e: string) => string>;
}

const FORMAL_PEOPLE = [
	'talking to your boss',
	'talking to a customer',
	'in a job interview',
	'talking to a teacher you do not know well'
];

/**
 * Casual tags are tested one way only: the target clashes in a formal situation. The
 * other way ("it fits among friends") never survived the second reader: the neutral
 * alternative is only a little stiff among friends, not clearly wrong (checked live, 0 of 2).
 * The cost: for these words the right answer is the sentence without the target.
 */
function casual(label: string): TagRule {
	return {
		label,
		polarities: ['clash'],
		scenes: { clash: FORMAL_PEOPLE },
		why: {
			fits: () => '',
			clash: (t, g, e) =>
				`「${t}」 (${g}) is ${label} in the dictionary: too casual for this situation, ` +
				`which calls for the neutral or polite 「${e}」.`
		}
	};
}

export const REGISTER_RULES: Record<RegisterTag, TagRule> = {
	col: casual('colloquial'),
	sl: casual('slang'),
	fam: casual('familiar'),
	vulg: casual('vulgar'),
	derog: {
		label: 'derogatory',
		polarities: ['clash'],
		scenes: {
			clash: [
				'talking to your boss',
				'talking to a customer',
				'speaking directly to the person the word would describe'
			]
		},
		why: {
			fits: () => '',
			clash: (t, g, e) =>
				`「${t}」 (${g}) is derogatory in the dictionary: rude in this situation. ` +
				`The neutral word is 「${e}」.`
		}
	},
	pol: {
		label: 'polite',
		polarities: ['fits'],
		scenes: {
			fits: ['talking to a customer', 'talking to your boss', 'a phone call with a stranger']
		},
		why: {
			fits: (t, g, e) =>
				`「${t}」 (${g}) is a polite expression in the dictionary; this situation calls ` +
				`for polite speech, and the plain 「${e}」 is too blunt.`,
			clash: () => ''
		}
	},
	hon: {
		label: 'honorific',
		polarities: ['fits', 'clash'],
		scenes: {
			fits: [
				'speaking politely about what a customer or your boss does or has',
				'asking a senior colleague politely about what they do'
			],
			clash: [
				'speaking politely to a customer about YOUR OWN action',
				'speaking politely to an outsider about YOUR OWN family or belongings'
			]
		},
		why: {
			fits: (t, g, e) =>
				`「${t}」 (${g}) is honorific: it raises the other person, so it is for what THEY ` +
				`do or have. 「${e}」 is the humble counterpart, which lowers your own side, so it is ` +
				`wrong for them.`,
			clash: (t, g, e) =>
				`「${t}」 (${g}) is honorific: it raises the other person, never your own side. ` +
				`For yourself the word is 「${e}」.`
		}
	},
	hum: {
		label: 'humble',
		polarities: ['fits', 'clash'],
		scenes: {
			fits: [
				'speaking politely to a customer about YOUR OWN action',
				'speaking politely to your boss about YOUR OWN action'
			],
			clash: [
				'speaking politely about what a customer or your boss does',
				'asking a senior colleague politely about what they do'
			]
		},
		why: {
			fits: (t, g, e) =>
				`「${t}」 (${g}) is humble: it lowers YOUR OWN action toward the other person. ` +
				`「${e}」 is the honorific counterpart, which raises the other person, so it is ` +
				`wrong for your own action.`,
			clash: (t, g, e) =>
				`「${t}」 (${g}) is humble: only for your own actions, never the other person's. ` +
				`For them the word is 「${e}」.`
		}
	}
};

/** When a sense carries several tags, the first of these is the one that is tested. */
const TAG_PRIORITY: RegisterTag[] = ['hon', 'hum', 'derog', 'vulg', 'sl', 'fam', 'col', 'pol'];

/**
 * Whether a tagged sense can make a clear-cut pair. Honorific and humble words
 * always can; informal ones only as a single word (not a grammar fragment like
 * てる or んす); polite ones only as a fixed expression (お茶 and お金 are neutral
 * in casual speech, so nothing about them clashes).
 */
function usableAs(tag: RegisterTag, pos: string[]): boolean {
	if (tag === 'hon' || tag === 'hum') return true;
	if (tag === 'pol') return pos.includes('exp');
	if (pos.some((p) => ['exp', 'int', 'conj', 'suf', 'n-suf', 'pref', 'ctr'].includes(p))) {
		return false;
	}
	return pos.some(
		(p) =>
			['n', 'n-adv', 'n-t', 'adv', 'pn'].includes(p) || p.startsWith('v') || p.startsWith('adj-')
	);
}

function tagOf(sense: DictSense): RegisterTag | null {
	const tag = TAG_PRIORITY.find((t) => sense.misc.includes(t));
	return tag && usableAs(tag, sense.pos) ? tag : null;
}

export interface RegisterSense {
	senseId: number;
	gloss: string;
	tag: RegisterTag;
}

/**
 * The card's senses that carry a register tag (see `usableAs`). The card's senses
 * quote the dictionary's first gloss of each sense they cover, which is how a
 * tagged dictionary sense finds its card sense.
 */
export function registerSenses(card: WordCard, entry: DictionaryEntry | null): RegisterSense[] {
	const listed = entry ? cardSensesFor(entry, card.target, card.reading) : null;
	if (!listed) return [];
	const found = new Map<number, RegisterSense>();
	for (const dict of listed) {
		const tag = tagOf(dict);
		const first = dict.glosses[0]?.trim();
		if (!tag || !first) continue;
		const own = card.senses.find((s) => s.gloss.split(';').some((g) => g.trim() === first));
		if (own && !found.has(own.id)) found.set(own.id, { senseId: own.id, gloss: own.gloss, tag });
	}
	return [...found.values()];
}

// --- Planning -----------------------------------------------------------------------

/** One is played and one is kept for a comeback; one more is written in case a pair is dropped. */
export const REGISTER_COUNT = 1;
const SPARES = 1;
const WRITTEN = REGISTER_COUNT + SPARES + 1;
const MAX_SITUATION = 220;
const MAX_SENTENCE = 60;
const MAX_EQUIVALENT = 24;
/** The part that differs between the two sentences, at most this long each. */
const MAX_DIFF = 14;

export interface RegisterPlan {
	n: number;
	senseId: number;
	gloss: string;
	tag: RegisterTag;
	polarity: Polarity;
	/** The kind of scene the writer is asked for. */
	scene: string;
}

/**
 * The scenes to ask for. The pairs that would be played (the item and its spare) use the
 * card's FIRST tagged sense, the one the dictionary lists first and the learner most
 * likely means; only the extra one in case of a drop goes to another tagged sense. Rare
 * senses ("to hear", "husband") are where most pairs failed their check. Polarities
 * alternate when the tag allows both, and kinds of scene vary, so the pairs differ.
 */
export function planRegister(senses: RegisterSense[], rng: Rng, first = 1): RegisterPlan[] {
	if (senses.length === 0) return [];
	const others = shuffle(senses.slice(1), rng);
	const start = rng() < 0.5 ? 0 : 1;
	return Array.from({ length: WRITTEN }, (_, i) => {
		const sense =
			i < REGISTER_COUNT + SPARES
				? senses[0]
				: (others[(i - REGISTER_COUNT - SPARES) % others.length] ?? senses[0]);
		const rule = REGISTER_RULES[sense.tag];
		const polarity = rule.polarities[(start + i) % rule.polarities.length];
		const scenes = rule.scenes[polarity]!;
		return {
			n: first + i,
			senseId: sense.senseId,
			gloss: sense.gloss,
			tag: sense.tag,
			polarity,
			scene: scenes[Math.floor(rng() * scenes.length)]
		};
	});
}

// --- Checking what was written --------------------------------------------------

export interface RawRegister {
	n: number;
	situation: string;
	/** The sentence with the target word. */
	withTarget: string;
	withTargetKana: string;
	/** The same sentence with the word of the other register. */
	withOther: string;
	withOtherKana: string;
	/** That other word on its own, for the explanation. */
	equivalent: string;
}

/** A checked pair still carrying its place in the plan. */
export interface RegisterCandidate {
	n: number;
	item: RegisterItem;
	/** The sentence the code says is right, and the one it says is wrong (for the checker). */
	key: string;
	wrong: string;
}

/**
 * Splits two sentences into what they share at the start and the end, and what
 * is left in the middle of each: one short span should be all that differs.
 */
export function diffSpans(a: string, b: string): { a: string; b: string; shared: number } {
	let start = 0;
	while (start < a.length && start < b.length && a[start] === b[start]) start++;
	let end = 0;
	while (
		end < a.length - start &&
		end < b.length - start &&
		a[a.length - 1 - end] === b[b.length - 1 - end]
	) {
		end++;
	}
	return {
		a: a.slice(start, a.length - end),
		b: b.slice(start, b.length - end),
		shared: start + end
	};
}

export function checkRegister(
	plan: RegisterPlan[],
	raw: RawRegister[],
	card: WordCard,
	needs: string[],
	avoid: string[],
	rng: Rng
): { candidates: RegisterCandidate[]; dropped: Dropped[] } {
	const seen = new Set(avoid.map(normalizeAnswer));
	const candidates: RegisterCandidate[] = [];
	const dropped: Dropped[] = [];
	for (const slot of plan) {
		const written = raw.find((r) => r.n === slot.n);
		if (!written) {
			dropped.push({ n: slot.n, reason: 'not_written' });
			continue;
		}
		const situation = written.situation.trim();
		const withTarget = written.withTarget.trim();
		const withOther = written.withOther.trim();
		const kanaTarget = written.withTargetKana.trim();
		const kanaOther = written.withOtherKana.trim();
		const equivalent = written.equivalent.trim();
		const diff = diffSpans(withTarget, withOther);
		const shortest = Math.min(withTarget.length, withOther.length);
		const problem =
			// English only: the situation must not hand over a sentence to copy.
			situation === '' || situation.length > MAX_SITUATION || hasJapaneseScript(situation)
				? 'situation'
				: !hasJapaneseScript(withTarget) ||
					  !hasJapaneseScript(withOther) ||
					  withTarget.length > MAX_SENTENCE ||
					  withOther.length > MAX_SENTENCE
					? 'sentence'
					: !kanaTarget || !kanaOther || !isKanaLine(kanaTarget) || !isKanaLine(kanaOther)
						? 'kana'
						: !usesWord(needs, withTarget)
							? 'target_missing'
							: usesWord(needs, withOther) || usesWord(needs, equivalent)
								? 'other_uses_target'
								: equivalent === '' || equivalent.length > MAX_EQUIVALENT
									? 'equivalent'
									: diff.a === '' ||
										  diff.b === '' ||
										  diff.a.length > MAX_DIFF ||
										  diff.b.length > MAX_DIFF ||
										  diff.shared < shortest * 0.4
										? 'not_one_span'
										: [situation, withTarget, withOther].some((s) => seen.has(normalizeAnswer(s)))
											? 'repeated'
											: null;
		if (problem) {
			dropped.push({ n: slot.n, reason: problem });
			continue;
		}
		seen.add(normalizeAnswer(situation));
		seen.add(normalizeAnswer(withTarget));
		seen.add(normalizeAnswer(withOther));

		const rule = REGISTER_RULES[slot.tag];
		const target = { text: withTarget, kana: kanaTarget, correct: slot.polarity === 'fits' };
		const other = { text: withOther, kana: kanaOther, correct: slot.polarity === 'clash' };
		const options = shuffle([target, other], rng);
		candidates.push({
			n: slot.n,
			key: target.correct ? withTarget : withOther,
			wrong: target.correct ? withOther : withTarget,
			item: {
				id: `g${slot.n}`,
				drill: 'register',
				kind: slot.polarity,
				target: card.target,
				senseId: slot.senseId,
				gloss: slot.gloss,
				tag: slot.tag,
				situation,
				options,
				why: rule.why[slot.polarity](card.target, slot.gloss, equivalent)
			}
		});
	}
	return { candidates, dropped };
}

/** The checker's verdict on the pair it was given as number `item` (from 1). */
export interface RegisterChecked {
	item: number;
	/** The sentence meant to be right is natural Japanese and fits the situation. */
	keyFits: boolean;
	/** The other is natural Japanese but clearly wrong for the situation. */
	otherClashes: boolean;
	/** The two differ only in the register-bearing word, and mean the same. */
	sameButRegister: boolean;
	note: string;
}

/** Keeps the pairs the checker confirms on every count; one it did not answer for is dropped. */
export function applyRegisterChecks(
	candidates: RegisterCandidate[],
	results: RegisterChecked[]
): { kept: RegisterCandidate[]; dropped: Dropped[] } {
	const kept: RegisterCandidate[] = [];
	const dropped: Dropped[] = [];
	candidates.forEach((candidate, i) => {
		const r = results.find((x) => x.item === i + 1);
		if (r?.keyFits && r.otherClashes && r.sameButRegister) {
			kept.push(candidate);
			return;
		}
		dropped.push({
			n: candidate.n,
			reason: r
				? `checker: key fits ${r.keyFits}, other clashes ${r.otherClashes}, same but register ${r.sameButRegister} (${r.note})`
				: 'checker: no answer'
		});
	});
	return { kept, dropped };
}

/** The first pair that passed is played; the next (of the same polarity if there is one) is the spare. */
export function registerSet(kept: RegisterCandidate[]): RegisterSet {
	const items = kept.slice(0, REGISTER_COUNT);
	const rest = kept.slice(REGISTER_COUNT);
	const first = items[0];
	const spare = first ? (rest.find((c) => c.item.kind === first.item.kind) ?? rest[0]) : undefined;
	return {
		items: items.map((c) => c.item),
		spares: spare ? [{ ...spare.item, spare: true }] : []
	};
}

/** For "Another round" and for telling two drills' sentences apart. */
export function shownRegister(item: RegisterItem): string[] {
	return [item.situation, ...item.options.map((o) => o.text)];
}
