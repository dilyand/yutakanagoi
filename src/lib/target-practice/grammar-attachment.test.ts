import { describe, expect, it } from 'vitest';
import { attachmentRows, describeAttachment } from './grammar-attachment';
import { grammarKakadouka } from './fixtures';
import type { GrammarCard } from './types';

const card = grammarKakadouka.card as GrammarCard;

describe('describeAttachment', () => {
	it('shows each listed host class as sentences built from sample words', () => {
		const lines = describeAttachment(card.target, card.attachment!);
		expect(lines).toEqual([
			'verb (plain): 食べるかどうか / 食べたかどうか / 食べないかどうか / 食べなかったかどうか',
			'い-adjective (plain): 高いかどうか / 高かったかどうか / 高くないかどうか / 高くなかったかどうか',
			'な-adjective (stem): 静かかどうか',
			'noun (stem): 学生かどうか'
		]);
	});

	it('shows an insert, a stem and a class the pattern does not follow', () => {
		const lines = describeAttachment('〜のに', {
			verb: { connector: 'masu_stem', insert: '' },
			iAdjective: { connector: 'stem', insert: '' },
			naAdjective: { connector: 'stem', insert: 'な' },
			noun: null
		});
		expect(lines).toEqual([
			'verb (masu_stem): 食べのに',
			'い-adjective (stem): 高のに',
			'な-adjective (stem, insert な): 静かなのに',
			'noun: does not attach'
		]);
	});

	it('uses the engine for named forms', () => {
		const lines = describeAttachment('〜ば', {
			verb: { connector: 'volitional', insert: '' },
			iAdjective: { connector: 'adverbial', insert: '' },
			naAdjective: null,
			noun: null
		});
		expect(lines[0]).toBe('verb (volitional): 食べようば');
		expect(lines[1]).toBe('い-adjective (adverbial): 高くば');
	});
});

describe('attachmentRows', () => {
	it('gives one plain-English row per class the pattern follows', () => {
		expect(attachmentRows(card.target, card.attachment!)).toEqual([
			{ label: 'verb', how: 'plain form (present, past or negative)', example: '食べるかどうか' },
			{
				label: 'い-adjective',
				how: 'plain form (present, past or negative)',
				example: '高いかどうか'
			},
			{ label: 'な-adjective', how: 'the bare word', example: '静かかどうか' },
			{ label: 'noun', how: 'the bare word', example: '学生かどうか' }
		]);
	});

	it('names an insert, a stem and an engine form, and skips a class it does not follow', () => {
		expect(
			attachmentRows('〜のに', {
				verb: { connector: 'ta', insert: '' },
				iAdjective: { connector: 'stem', insert: '' },
				naAdjective: { connector: 'stem', insert: 'な' },
				noun: null
			})
		).toEqual([
			{ label: 'verb', how: 'past', example: '食べたのに' },
			{ label: 'い-adjective', how: 'stem, without the い', example: '高のに' },
			{ label: 'な-adjective', how: 'the word + な', example: '静かなのに' }
		]);
	});
});
