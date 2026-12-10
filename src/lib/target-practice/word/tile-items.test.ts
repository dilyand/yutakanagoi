import { describe, expect, it } from 'vitest';
import type { ErrorPattern } from './error-patterns';
import { checkTiles, gradeTiles, planTiles, tileSentence } from './tile-items';
import type { RawTiles, TileItem, TilePlan } from './tile-items';
import { card, seeded } from './test-support';

const wordCard = card('掛ける', 'かける', 'to make (a call)');

const error: ErrorPattern = {
	formId: 'ta',
	right: '掛けた',
	rightReading: 'かけた',
	wrong: '掛けった',
	wrongReading: 'かけった',
	why: 'The past of 掛ける is 掛けた.',
	mustNotBeWords: []
};

const plan: TilePlan = { n: 1, senseId: 1, form: '掛けた', errors: [error] };

const chunks = (...pairs: [string, string][]) => pairs.map(([text, kana]) => ({ text, kana }));

function raw(extra: Partial<RawTiles> = {}): RawTiles {
	return {
		n: 1,
		english: 'I called a friend yesterday.',
		chunks: chunks(
			['昨日、', 'きのう、'],
			['友達に', 'ともだちに'],
			['電話を', 'でんわを'],
			['掛けた。', 'かけた。']
		),
		otherOrders: ['友達に昨日電話を掛けた。'],
		...extra
	};
}

/** Asks for the most wrong tiles (the first number drawn), then shuffles normally. */
function most() {
	const rest = seeded();
	let first = true;
	return () => {
		const value = first ? 0.99 : rest();
		first = false;
		return value;
	};
}

function itemFrom(written: RawTiles, using: TilePlan = plan, rng = most()): TileItem {
	const { candidates, dropped } = checkTiles([using], [written], [], rng);
	expect(dropped).toEqual([]);
	return candidates[0].item;
}

/** Pool indices that place the pieces with these texts, in this order. */
const pick = (item: TileItem, ...texts: string[]) =>
	texts.map((t) => item.pool.findIndex((p) => p.text === t));

describe('planTiles', () => {
	it('asks for the forms the error table can break', () => {
		const [first] = planTiles(wordCard, ['掛ける'], [error], seeded());
		expect(first.form).toBe('掛けた');
		expect(first.errors).toEqual([error]);
	});

	it('uses any form, and no wrong tiles, for a word the table has nothing for', () => {
		const plans = planTiles(wordCard, ['締め切り'], [], seeded(), 4);
		expect(plans.map((p) => p.n)).toEqual([4, 5, 6]);
		expect(plans.every((p) => p.form === '締め切り' && p.errors.length === 0)).toBe(true);
	});
});

describe('checkTiles', () => {
	it('takes punctuation off the pieces and adds a wrong form', () => {
		const item = itemFrom(raw());
		expect(item.parts.map((p) => p.text)).toEqual(['昨日', '友達に', '電話を', '掛けた']);
		expect(item.sentence).toBe('昨日、友達に電話を掛けた。');
		expect(item.pool.filter((p) => p.decoy)).toEqual([
			{ text: '掛けった', kana: 'かけった', decoy: true }
		]);
		expect(item.decoyWhy).toBe(error.why);
		expect(item.accepted).toHaveLength(2);
		const shown = item.pool.filter((p) => !p.decoy).map((p) => p.text);
		expect(item.accepted).not.toContain(shown.join(''));
	});

	it('leaves out an order that is not made of the same pieces', () => {
		const item = itemFrom(raw({ otherOrders: ['昨日友達へ電話を掛けた'] }));
		expect(item.accepted).toEqual(['昨日友達に電話を掛けた']);
	});

	it('gives the start of a long sentence, and keeps the word to be placed', () => {
		const item = itemFrom(
			raw({
				chunks: chunks(
					['昨日の', 'きのうの'],
					['夜、', 'よる、'],
					['駅の', 'えきの'],
					['前で', 'まえで'],
					['友達に', 'ともだちに'],
					['長い', 'ながい'],
					['電話を', 'でんわを'],
					['掛けた', 'かけた']
				),
				otherOrders: []
			})
		);
		expect([item.before, item.after]).toEqual([2, 0]);
		expect(item.pool.filter((p) => !p.decoy)).toHaveLength(6);
	});

	it('drops what cannot be ordered', () => {
		const reasons = (written: RawTiles) =>
			checkTiles([plan], [written], [], most()).dropped[0].reason;
		expect(reasons(raw({ chunks: chunks(['友達に', 'ともだちに'], ['掛けた', 'かけた']) }))).toBe(
			'parts: 2'
		);
		expect(
			reasons(
				raw({
					chunks: chunks(
						['また', 'また'],
						['また', 'また'],
						['電話を', 'でんわを'],
						['掛けた', 'かけた']
					)
				})
			)
		).toBe('duplicate_pieces');
		expect(reasons(raw({ chunks: chunks(['電話を', 'でんわを']) }))).toBe('missing_form: 掛けた');
	});
});

describe('gradeTiles', () => {
	const item = itemFrom(raw());

	it('accepts a listed order', () => {
		const order = pick(item, '友達に', '昨日', '電話を', '掛けた');
		expect(gradeTiles(item, order)).toEqual({ verdict: 'correct' });
		expect(tileSentence(item, order).join('')).toBe('友達に昨日電話を掛けた');
	});

	it('rejects a wrong tile without asking anyone', () => {
		const order = pick(item, '昨日', '友達に', '電話を', '掛けった');
		expect(gradeTiles(item, order)).toEqual({ verdict: 'decoy', tile: '掛けった' });
	});

	it('reports a missing piece, and sends any other order to the grader', () => {
		expect(gradeTiles(item, pick(item, '昨日', '友達に'))).toEqual({ verdict: 'missing' });
		const order = pick(item, '電話を', '昨日', '友達に', '掛けた');
		expect(gradeTiles(item, order)).toEqual({ verdict: 'check' });
	});

	it('keeps a split-off piece right after its own', () => {
		const copula = itemFrom(
			raw({
				chunks: chunks(
					['これは', 'これは'],
					['父が', 'ちちが'],
					['掛けた', 'かけた'],
					['眼鏡', 'めがね'],
					['です', 'です']
				),
				otherOrders: []
			})
		);
		const order = pick(copula, 'これは', 'です', '父が', '掛けた', '眼鏡');
		expect(gradeTiles(copula, order)).toEqual({ verdict: 'misplaced', tile: 'です' });
	});
});
