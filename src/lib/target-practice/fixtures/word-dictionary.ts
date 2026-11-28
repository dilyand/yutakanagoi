import type { DictSense } from '../dictionary';
import type { WordCard } from '../types';

/**
 * A Word card as its two inputs: the dictionary senses the prompt lists (one per
 * card sense, here) and the body citing them, as checkCardResult takes it (on the
 * wire the senses are named slots, see schemas.ts). Building the card from these
 * gives the fixture card back.
 */
export function dictionarySensesFor(card: WordCard): DictSense[] {
	return card.senses.map((s) => ({ pos: ['adj-i'], misc: [], glosses: [s.gloss] }));
}

export function wordModelBody(card: WordCard): Record<string, unknown> {
	return {
		reading: card.reading,
		rule: card.rule,
		modelSentences: card.modelSentences,
		senses: card.senses.map((s, i) => ({ senseNumbers: [i + 1], example: s.example })),
		forms: card.forms
	};
}

/** The same body as the model sends it, senses in their named slots. */
export function wordWireBody(card: WordCard): Record<string, unknown> {
	const [first, second, third, fourth] = wordModelBody(card).senses as object[];
	const slots = Object.entries({ first, second, third, fourth }).filter(([, s]) => s);
	return { ...wordModelBody(card), senses: Object.fromEntries(slots) };
}
