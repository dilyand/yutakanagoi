import { NO_ROMAJI_NOTE, UNTRUSTED_INPUT_NOTE, tagUntrusted } from '$lib/server/claude-shared';
import { MAX_CANDIDATES } from '$lib/target-practice/lookup';
import type { ConfirmedTarget } from '$lib/target-practice/lookup';
import type { DictSense, ReadingContrast } from '$lib/target-practice/dictionary';
import type { TargetType } from '$lib/target-practice/types';

/**
 * Prompts for target practice's lookup step (candidate picker + target card).
 * Prompt text lives here, apart from the call plumbing in lookup.ts, so the
 * generation prompts in a later slice can share LEARNER_LEVEL and be tuned in
 * the same place. Learner-supplied and client-round-tripped text (the input,
 * and a candidate's reading/gloss) always goes in <untrusted> tags; a Word's
 * dictionary senses are read by the server and go in as they are.
 */

/**
 * The one level knob (design doc §6): no per-session setting. Matches the app's
 * master word list, so unknown kanji in example sentences stay rare.
 */
export const LEARNER_LEVEL =
	'Write every Japanese example sentence for an intermediate learner: use vocabulary from roughly ' +
	'the 2000 most frequent Japanese words, apart from the target itself, so unfamiliar kanji stay rare.';

const TYPE_LABEL: Record<TargetType, string> = {
	word: 'a single Japanese word',
	kanji: 'a single kanji character',
	set_phrase:
		'a set phrase: a fixed expression with no open slot, proverbs included (not a 四字熟語)',
	grammar: 'a grammar pattern: a form with an open slot, written with 〜',
	contrast: 'two items to tell apart (a pair of words, patterns or phrases)'
};

// --- Candidate step ------------------------------------------------------

const CANDIDATE_SCOPE: Partial<Record<TargetType, string>> = {
	grammar:
		'The learner wants to study one Japanese grammar pattern, described in English. List the ' +
		'patterns they most plausibly mean, most common first, including the closest confusable ' +
		'ones when the description fits several ("whether or not" → 〜かどうか, 〜ても〜なくても). ' +
		'Write each target in 〜 notation, with 〜 where the open slot is and any optional part in ' +
		'ASCII parentheses (〜(よ)うとする). Never return a single vocabulary word or a full sentence.'
};

export function candidatePrompt(type: TargetType, input: string): { system: string; user: string } {
	const scope = CANDIDATE_SCOPE[type];
	if (!scope) throw new Error(`The candidate step does not apply to ${type}`);
	return {
		system:
			`${scope} ` +
			`Return at most ${MAX_CANDIDATES} candidates, each distinct. For each: "target" (Japanese), ` +
			'"reading" (the whole target in hiragana — katakana only for katakana words; keep 〜 where ' +
			'the slot is, and spell optional parts out in full), and "gloss" (English, under 12 words, ' +
			'specific enough to tell the candidates apart). Only list things you are confident exist; ' +
			'never invent one to reach a count. If nothing fits, return an empty list. ' +
			`${NO_ROMAJI_NOTE} ${UNTRUSTED_INPUT_NOTE}`,
		user: `Input: ${tagUntrusted(input)}`
	};
}

// --- Card step -----------------------------------------------------------

const CARD_COMMON =
	'You write the target card a Japanese learner reads before drilling one target. Every later ' +
	'exercise is generated from this card, so accuracy matters more than completeness: include only ' +
	'what you are confident is correct, and no more than the limits below. ' +
	'Write English fields in English and Japanese fields in Japanese. Readings are kana only. ' +
	`${LEARNER_LEVEL} ` +
	'The target is given exactly as the learner confirmed it. Never change it, respell it, or ' +
	'substitute a different word that happens to share its reading or kanji; if a reading or ' +
	'meaning is supplied, it tells you which word is meant — conform to it. ' +
	'"rule" is a one-line takeaway in English (under 25 words) that the learner will see again at ' +
	'the end of the session. Each "modelSentences" entry is a natural Japanese sentence that ' +
	'contains the target (in whatever inflected form fits), with no English. ' +
	'Each type covers one kind of thing, and the learner chose the type; if the target is not that ' +
	'kind of thing (see the decline rules for this type below), do not write a card for it. ' +
	'Decline instead, even though you could stretch the card to fit: return "reason" (one English ' +
	'sentence) and "suggestedType" — the type that fits, from word, kanji, set_phrase, grammar, ' +
	'contrast, or none if no type fits. Never decline just because a target is unusual, archaic or ' +
	'hard, or because a word appears in an inflected form.';

const CARD_DECLINE: Record<TargetType, string> = {
	word:
		'Decline for WORD if the target is a fixed expression, greeting, idiom or proverb ' +
		'(お疲れ様です, 猿も木から落ちる → set_phrase), or a pattern with an open slot (→ grammar).',
	kanji: 'Decline for KANJI if the target is not a single kanji character (→ word).',
	set_phrase:
		'Decline for SET PHRASE if the target is a single ordinary word (食べる → word), or a ' +
		'pattern with an open slot (→ grammar).',
	grammar:
		'Decline for GRAMMAR if the target is a single ordinary word (食べる → word), or a fixed ' +
		'expression with no open slot (→ set_phrase).',
	contrast: 'Decline for CONTRAST as described at the end of the CONTRAST card rules.'
};

const CARD_FIELDS: Record<TargetType, string> = {
	word:
		'WORD card. "reading": the whole word in kana. The message lists the senses of the word from ' +
		'the JMdict dictionary, numbered, with JMdict part-of-speech and usage codes in brackets; ' +
		'that list is the only source of what the word means. The bracketed codes are only for your ' +
		'information: never quote them in anything you write; where the grammar matters, say it in ' +
		'plain English. "senses": the main senses, most common ' +
		'first, in "first", then "second", "third" and "fourth" as far as the word needs them; from a ' +
		'long list, take the most useful and leave the others out. You do not write their meanings. ' +
		'Each entry has ' +
		'"senseNumbers", the numbers of the listed senses it covers — usually one; group numbers only ' +
		'when a learner would treat them as one meaning — and a Japanese "example" sentence. Use only ' +
		'numbers on the list, and never use a number twice, within an entry or across entries. Leave ' +
		'out rare, technical or narrow senses instead of grouping them in to cover more. Write each ' +
		'example for that specific sense (the first number, if you group several), so that the word ' +
		'in that sentence cannot be read in any other listed sense. ' +
		'"forms": 2 to 5 common inflected or derived forms, each written as the form, ' +
		'then " — ", then a short English gloss that says what the form means or when it is used ' +
		'(厳しくない — not strict; 厳しかった — was strict / was harsh; 厳しく — strictly, harshly (adverb)). ' +
		'"modelSentences": 2 or 3, spread across the senses on the card.',
	kanji:
		'KANJI card. "meaning": the core meaning in a few English words. "readings": the common ' +
		'readings, kana only, each with "kana" (the kun reading is the stem only — と, not と(く)), ' +
		'"kind" ("on" or "kun"), "okurigana" (kun readings only, when there is one: く), and "rare". ' +
		'Mark at most one reading "rare": a real reading used in only a few words (ゲ in 解熱); every ' +
		'other reading is not rare. "compounds": 5 to 7 common words that contain the kanji, each ' +
		'with kana "reading" and a short English "gloss". "modelSentences": 2 or 3, using common ' +
		'compounds.',
	set_phrase:
		'SET PHRASE card. "reading": the whole phrase in kana. "meaning": what it says or does, in ' +
		'English. "uses": 1 to 3 short descriptions of when it is used. "variants": up to 3 related ' +
		'forms (casual, past, polite…), each with "text" and an English "note". "register": one ' +
		'line on politeness and who it suits. "watchOuts": up to 3 common mistakes or look-alikes ' +
		'(for a greeting, the phrase learners confuse it with). "modelSentences": 2 or 3 short ' +
		'lines of dialogue or text where it is used.',
	grammar:
		'GRAMMAR card. "reading": the pattern in kana (〜 optional). "form": how it attaches, ' +
		'including nouns and な-adjectives where they differ. "use": what it expresses and how it is ' +
		'typically used, in one or two sentences. "watchOut": the most common misunderstanding or ' +
		'look-alike pattern. "neighbours": 1 to 3 closest confusable patterns in 〜 notation. ' +
		'"modelSentences": 2 or 3.',
	contrast:
		'CONTRAST card. "sides": exactly two entries in the order given, each with "form" copied ' +
		'exactly from the input, kana "reading", and an English "meaning" focused on how it differs. ' +
		'"axis": the one dimension the pair differs on, in a sentence. "rule": a one-line decision ' +
		'rule for choosing between them. "commonMistake": the most common learner error, with a ' +
		'wrong example marked ✗. "minimalPair": exactly two sentences, one per side in the order ' +
		'given, identical except for the contrast. "contrastKind": "transitivity_pair" (a transitive ' +
		'and intransitive pair), "near_synonym", "grammar" (two patterns), or "similar_kanji" (two ' +
		'look-alike kanji; classify honestly, this kind is not supported yet). "modelSentences": 2 or ' +
		'3, mixing both sides. Decline (suggestedType "none") if the two items are not the same ' +
		'kind of thing (a word against a pattern) or are not something a learner would confuse, ' +
		'so there is nothing sensible to tell apart.'
};

function senseText(s: DictSense): string {
	return `[${[...s.pos, ...s.misc].join(', ')}] ${s.glosses.join('; ')}`;
}

/**
 * One numbered line per sense; the numbers are what the model cites. With a
 * second reading to compare, each line also says whether that reading has the
 * sense too.
 */
function senseList(senses: DictSense[], contrast: ReadingContrast | null): string[] {
	return senses.map((s, i) => {
		const mark = contrast
			? contrast.shared[i]
				? ` (${contrast.reading} has it too)`
				: ' (this reading only)'
			: '';
		return `${i + 1}. ${senseText(s)}${mark}`;
	});
}

/** What a Word card says about its other reading, when the dictionary splits the senses. */
function contrastInstruction(reading: string, other: string): string {
	return (
		`"readingContrast": this word has a second reading, ${other}; the message lists the senses ` +
		`only ${other} has and marks which listed senses ${reading} shares with it. Write one or ` +
		`two short English sentences (at most 200 characters) on when ${reading} is used and when ` +
		`${other} is, from those lists alone: add nothing they do not say, and name no word but the ` +
		'two readings. Where a sense is marked as shared, say so on its own, as something both ' +
		'readings can mean; never tie it to the sense you just described, and put what only one ' +
		'reading covers in its own sentence.'
	);
}

/**
 * `senses`: a Word's dictionary senses (see `cardSensesFor`); no other type has
 * any. `contrast`: a second reading of the Word to compare it with, if the
 * dictionary splits the senses between the two (see `readingContrastFor`).
 */
export function cardPrompt(
	confirmed: ConfirmedTarget,
	senses: DictSense[] = [],
	contrast: ReadingContrast | null = null
): { system: string; user: string } {
	const { type } = confirmed;
	const lines = [`Type: ${type} — ${TYPE_LABEL[type]}`];
	if (confirmed.sides) {
		lines.push(
			`Item 1 (side a): ${tagUntrusted(confirmed.sides[0])}`,
			`Item 2 (side b): ${tagUntrusted(confirmed.sides[1])}`
		);
	} else {
		lines.push(`Target: ${tagUntrusted(confirmed.target)}`);
	}
	if (confirmed.reading) lines.push(`Reading: ${tagUntrusted(confirmed.reading)}`);
	if (confirmed.gloss) lines.push(`Meaning: ${tagUntrusted(confirmed.gloss)}`);
	if (senses.length > 0) lines.push('Dictionary senses:', ...senseList(senses, contrast));
	const compare = type === 'word' && contrast !== null && confirmed.reading !== undefined;
	if (compare) {
		lines.push(
			`Senses only the other reading, ${contrast.reading}, has:`,
			...contrast.otherOnly.map((s) => `- ${senseText(s)}`)
		);
	}
	const fields =
		type !== 'word'
			? CARD_FIELDS[type]
			: compare
				? `${CARD_FIELDS.word} ${contrastInstruction(confirmed.reading!, contrast.reading)}`
				: CARD_FIELDS.word;

	return {
		system: `${CARD_COMMON} ${CARD_DECLINE[type]} ${fields} ${NO_ROMAJI_NOTE} ${UNTRUSTED_INPUT_NOTE}`,
		user: lines.join('\n')
	};
}
