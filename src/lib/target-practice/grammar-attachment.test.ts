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

describe('connectors added after the first live check', () => {
	it('shows nonpast as the dictionary and negative forms only', () => {
		expect(
			describeAttachment('〜ようにする', {
				verb: { connector: 'nonpast', insert: '' },
				iAdjective: null,
				naAdjective: null,
				noun: null
			})[0]
		).toBe('verb (nonpast): 食べるようにする / 食べないようにする');
	});

	it('shows nai_stem as the negative form without ない', () => {
		expect(
			describeAttachment('〜ざるを得ない', {
				verb: { connector: 'nai_stem', insert: '' },
				iAdjective: null,
				naAdjective: null,
				noun: null
			})[0]
		).toBe('verb (nai_stem): 食べざるを得ない');
	});

	it('does not write a て or た twice when the pattern starts with the one the connector ends in', () => {
		const only = (connector: string) => ({
			verb: { connector, insert: '' as const },
			iAdjective: null,
			naAdjective: null,
			noun: null
		});
		expect(describeAttachment('〜てしまう', only('te'))[0]).toBe('verb (te): 食べてしまう');
		expect(describeAttachment('〜たことがある', only('ta'))[0]).toBe('verb (ta): 食べたことがある');
		expect(describeAttachment('〜ておく', only('te'))[0]).toBe('verb (te): 食べておく');
		// a pattern that does not start with it is joined as it is
		expect(describeAttachment('〜ながら', only('masu_stem'))[0]).toBe(
			'verb (masu_stem): 食べながら'
		);
	});
});
