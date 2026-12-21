import { describe, expect, it } from 'vitest';
import { cardPages } from './card-pages';
import { grammarKakadouka, kanjiKai, wordKibishii } from './fixtures';
import type { GrammarCard, WordCard } from './types';

describe('cardPages', () => {
	it('splits a Word card into its senses, forms and sentences', () => {
		expect(cardPages(wordKibishii.card)).toEqual(['main', 'moreSenses', 'forms', 'sentences']);
	});

	it('puts a reading comparison after the senses, when the card has one', () => {
		const card = wordKibishii.card as WordCard;
		const compared: WordCard = { ...card, readingContrast: { reading: 'よける', note: 'A note.' } };
		expect(cardPages(compared)).toEqual(['main', 'moreSenses', 'compare', 'forms', 'sentences']);
	});

	it('keeps a Word with two senses or fewer on one senses page', () => {
		const card = wordKibishii.card as WordCard;
		expect(cardPages({ ...card, senses: card.senses.slice(0, 2) })).toEqual([
			'main',
			'forms',
			'sentences'
		]);
	});

	it('leaves out a section the card has nothing for', () => {
		const card: WordCard = { ...(wordKibishii.card as WordCard), forms: [] };
		expect(cardPages(card)).toEqual(['main', 'moreSenses', 'sentences']);
		expect(cardPages({ ...card, senses: card.senses.slice(0, 1), modelSentences: [] })).toEqual([
			'main'
		]);
	});

	it('gives a Grammar card a page per part it has, the single use staying on the main page', () => {
		expect(cardPages(grammarKakadouka.card)).toEqual([
			'main',
			'attaches',
			'neighbours',
			'variants',
			'sentences'
		]);
	});

	it('gives a Grammar card with several uses a page for them, and leaves out the parts it lacks', () => {
		const card = grammarKakadouka.card as GrammarCard;
		const second = { id: 2, gloss: 'Another use.', example: '食べてしまった。' };
		const full = { ...card, uses: [...card.uses, second] };
		expect(cardPages(full).slice(0, 2)).toEqual(['main', 'uses']);
		const bare: GrammarCard = {
			...card,
			attachment: null,
			register: null,
			neighbours: [],
			variants: [],
			restrictions: []
		};
		expect(cardPages(bare)).toEqual(['main', 'sentences']);
		expect(cardPages({ ...bare, restrictions: ['Not after a past form.'] })).toEqual([
			'main',
			'attaches',
			'sentences'
		]);
	});

	it('gives the other types the rule, then the sentences', () => {
		expect(cardPages(kanjiKai.card)).toEqual(['main', 'sentences']);
	});
});
