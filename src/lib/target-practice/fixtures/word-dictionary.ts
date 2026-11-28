import type { DictSense } from '../dictionary';
import type { WordCard } from '../types';

/**
 * A Word card as its two inputs: the dictionary senses the prompt lists (one per
 * card sense, here) and the body the model returns citing them. Building the
 * card from these gives the fixture card back.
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
