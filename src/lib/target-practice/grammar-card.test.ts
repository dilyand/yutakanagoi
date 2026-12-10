import { describe, expect, it } from 'vitest';
import {
	CONNECTORS,
	PROMPT_CONNECTORS,
	attachmentFrom,
	grammarFieldsFrom,
	neighboursFrom,
	registerFrom,
	usesFrom,
	variantsFrom
} from './grammar-card';
import { checkCardResult } from './lookup';
import { grammarKakadouka } from './fixtures';
import { grammarModelBody } from './fixtures/grammar-wire';
import { HOST_CLASSES } from './types';
import type { GrammarCard } from './types';

const card = grammarKakadouka.card as GrammarCard;
const none = { connector: '', insert: '' };
const table = (over: Record<string, unknown> = {}) => ({
	fits: true,
	verb: { connector: 'plain', insert: '' },
	iAdjective: none,
	naAdjective: { connector: 'stem', insert: 'な' },
	noun: none,
	...over
});

describe('connectors', () => {
	it('offers only ids the engine or the three extras can build, and the prompt list is a subset', () => {
		for (const h of HOST_CLASSES) {
			for (const c of PROMPT_CONNECTORS[h]) expect(CONNECTORS[h]).toContain(c);
		}
	});
});

describe('attachmentFrom', () => {
	it('builds the table, null for a class the pattern does not follow', () => {
		const dropped: string[] = [];
		expect(attachmentFrom(table(), dropped)).toEqual({
			verb: { connector: 'plain', insert: '' },
			iAdjective: null,
			naAdjective: { connector: 'stem', insert: 'な' },
			noun: null
		});
		expect(dropped).toEqual([]);
	});

	it('drops the whole table for fits:false, without a note', () => {
		const dropped: string[] = [];
		expect(attachmentFrom(table({ fits: false }), dropped)).toBeNull();
		expect(dropped).toEqual([]);
	});

	it.each([
		['a connector the class does not take', { verb: { connector: 'stem', insert: '' } }],
		['an unknown insert', { naAdjective: { connector: 'stem', insert: 'に' } }],
		['an insert on a verb', { verb: { connector: 'dict', insert: 'の' } }],
		['an insert without the stem connector', { noun: { connector: 'plain', insert: 'の' } }]
	])('drops the table for %s, and says why', (_name, over) => {
		const dropped: string[] = [];
		expect(attachmentFrom(table(over), dropped)).toBeNull();
		expect(dropped).toHaveLength(1);
	});

	it('drops a table with no host class at all', () => {
		const empty = table({ verb: none, naAdjective: none });
		expect(attachmentFrom(empty, [])).toBeNull();
	});
});

describe('the other fields', () => {
	it('numbers the uses, keeps three, drops unusable ones', () => {
		const dropped: string[] = [];
		const uses = usesFrom(
			[
				{ gloss: 'Finishing it.', example: '食べてしまった。' },
				{ gloss: '', example: '食べた。' },
				{ gloss: 'Regret.', example: '忘れてしまった。' },
				{ gloss: 'Third.', example: '行ってしまった。' },
				{ gloss: 'Fourth.', example: '来てしまった。' }
			],
			dropped
		);
		expect(uses.map((u) => u.id)).toEqual([1, 2, 3]);
		expect(dropped).toHaveLength(2);
	});

	it('keeps a neighbour with a kana reading and English text, not the target itself or a repeat', () => {
		const good = {
			pattern: '〜か否か',
			reading: 'かいなか',
			gloss: 'whether',
			difference: 'Stiffer.'
		};
		const out = neighboursFrom(
			[
				good,
				good,
				{ ...good, pattern: '〜かどうか' },
				{ ...good, pattern: '〜ても', reading: 'romaji' },
				{ ...good, pattern: '〜なら', difference: '' }
			],
			'〜かどうか',
			[]
		);
		expect(out).toEqual([good]);
	});

	it('takes register only from the two lists', () => {
		expect(registerFrom({ level: 'casual', medium: 'spoken' }, [])).toEqual({
			level: 'casual',
			medium: 'spoken'
		});
		expect(registerFrom({ level: 'rude', medium: 'spoken' }, [])).toBeNull();
		expect(registerFrom({ level: '', medium: '' }, [])).toBeNull();
	});

	it('keeps a variant with Japanese text and an English note, never the target itself', () => {
		const dropped: string[] = [];
		const out = variantsFrom(
			[
				{ text: '〜ちゃう', note: 'Casual contraction.' },
				{ text: '〜てしまう', note: 'Same.' },
				{ text: 'x', note: 'No Japanese.' }
			],
			'〜てしまう',
			dropped
		);
		expect(out).toEqual([{ text: '〜ちゃう', note: 'Casual contraction.' }]);
		expect(dropped).toHaveLength(2);
	});
});

describe('a Grammar card through checkCardResult', () => {
	const confirmed = { type: 'grammar' as const, target: card.target };

	it('keeps the card and names what was dropped', () => {
		const body = grammarModelBody(card);
		body.attachment = table({ verb: { connector: 'stem', insert: '' } });
		const checked = checkCardResult({ ok: true, card: body }, confirmed);
		expect(checked.status).toBe('ok');
		if (checked.status !== 'ok') return;
		expect((checked.card as GrammarCard).attachment).toBeNull();
		expect(checked.dropped).toEqual([expect.stringMatching(/^attachment:/)]);
	});

	it('fails a card with no usable use', () => {
		const body = { ...grammarModelBody(card), uses: [{ gloss: '', example: '' }] };
		expect(checkCardResult({ ok: true, card: body }, confirmed)).toMatchObject({
			status: 'invalid',
			problems: [expect.stringMatching(/uses must have/)]
		});
	});

	it('keeps the first three model sentences when the writer sends four', () => {
		const body = {
			...grammarModelBody(card),
			modelSentences: [...card.modelSentences, '四つ目の文です。']
		};
		const checked = checkCardResult({ ok: true, card: body }, confirmed);
		expect(checked.status === 'ok' && (checked.card as GrammarCard).modelSentences).toEqual(
			card.modelSentences
		);
	});

	it('accepts an empty watch-out', () => {
		const body = { ...grammarModelBody(card), watchOut: '' };
		expect(checkCardResult({ ok: true, card: body }, confirmed).status).toBe('ok');
	});

	it('rejects a card stored in the old shape', () => {
		const { uses: _uses, ...old } = card; // eslint-disable-line @typescript-eslint/no-unused-vars
		const stored = { ...old, use: 'Embeds a question.', neighbours: ['〜か否か'] };
		const checked = checkCardResult(
			{ ok: true, card: stored as Record<string, unknown> },
			confirmed
		);
		expect(checked.status).toBe('invalid');
	});

	it('grammarFieldsFrom leaves the fields the model has no say in alone', () => {
		const { fields } = grammarFieldsFrom(grammarModelBody(card), card.target);
		expect(fields.rule).toBe(card.rule);
		expect(fields.modelSentences).toEqual(card.modelSentences);
	});
});
