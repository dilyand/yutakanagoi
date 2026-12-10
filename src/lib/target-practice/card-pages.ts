import type { Card } from './types';

/**
 * The target card is shown one section at a time (Prev / Next), so each fits on
 * one screen. `main` is the rule and the type's own facts and is always first
 * (a Word's first two senses are on it; a phone screen holds the rule and two
 * senses, and a sense's gloss can run to several lines); the others are left out
 * when the card has nothing for them.
 */
export type CardPage =
	| 'main'
	| 'moreSenses'
	| 'compare'
	| 'forms'
	| 'uses'
	| 'attaches'
	| 'neighbours'
	| 'variants'
	| 'sentences';

export const SENSES_ON_MAIN_PAGE = 2;

export function cardPages(card: Card): CardPage[] {
	const pages: CardPage[] = ['main'];
	if (card.type === 'word') {
		if (card.senses.length > SENSES_ON_MAIN_PAGE) pages.push('moreSenses');
		if (card.readingContrast) pages.push('compare');
		if (card.forms.length > 0) pages.push('forms');
	}
	if (card.type === 'grammar') {
		// One use is shown on the main page; several get a page of their own.
		if (card.uses.length > 1) pages.push('uses');
		if (card.attachment || card.restrictions.length > 0) pages.push('attaches');
		if (card.neighbours.length > 0) pages.push('neighbours');
		if (card.register || card.variants.length > 0) pages.push('variants');
	}
	if (card.modelSentences.length > 0) pages.push('sentences');
	return pages;
}

/** A page's heading; `main` has none (the rule speaks for itself). */
export const PAGE_TITLES: Record<CardPage, string | null> = {
	main: null,
	moreSenses: 'More senses',
	compare: null, // the card names the other reading itself
	forms: 'Common forms',
	uses: 'Uses',
	attaches: 'How it attaches',
	neighbours: 'Compare with',
	variants: 'Register and variants',
	sentences: 'Example sentences'
};
