import { describe, expect, it } from 'vitest';
import {
	MAX_CANDIDATES,
	checkCardResult,
	confirmTarget,
	targetKey,
	validateCandidates,
	wordSensesFrom
} from './lookup';
import type { ConfirmedTarget, ModelCardResult } from './lookup';
import {
	contrastKimeruKimaru,
	grammarKakadouka,
	kanjiKai,
	setPhraseOtsukaresama,
	wordKibishii
} from './fixtures';
import { dictionarySensesFor, wordModelBody } from './fixtures/word-dictionary';
import { grammarModelBody } from './fixtures/grammar-wire';
import type { DictSense } from './dictionary';
import type { Card } from './types';

const c = (target: string, reading: string, gloss: string) => ({ target, reading, gloss });

describe('validateCandidates', () => {
	it('keeps valid candidates in order, trimming and normalising', () => {
		const { valid, dropped } = validateCandidates('grammar', [
			c('～かどうか', 'かどうか', ' whether or not '),
			c('〜ても〜なくても', 'ても〜なくても', 'regardless of whether')
		]);
		expect(dropped).toEqual([]);
		expect(valid).toEqual([
			c('〜かどうか', 'かどうか', 'whether or not'),
			c('〜ても〜なくても', 'ても〜なくても', 'regardless of whether')
		]);
	});

	it('accepts patterns with optional-part parentheses', () => {
		expect(
			validateCandidates('grammar', [c('〜(よ)うとする', '〜ようとする', 'try to')]).valid
		).toHaveLength(1);
	});

	it('keeps homographs that differ only by reading, and drops exact duplicates', () => {
		const { valid, dropped } = validateCandidates('word', [
			c('人気', 'にんき', 'popularity'),
			c('人気', 'ひとけ', 'signs of people'),
			c('人気', 'ニンキ', 'popularity again')
		]);
		expect(valid.map((v) => v.reading)).toEqual(['にんき', 'ひとけ']);
		expect(dropped).toEqual([{ index: 2, reason: 'duplicate candidate' }]);
	});

	it('drops targets that are not valid Japanese input for the type', () => {
		const { valid, dropped } = validateCandidates('word', [
			c('run', 'ran', 'to run'), // English target
			c('走る 速い', 'はしる', 'two words'),
			c('走る', 'はしる', 'to run')
		]);
		expect(valid.map((v) => v.target)).toEqual(['走る']);
		expect(dropped).toHaveLength(2);
	});

	it('drops non-kana readings, non-English glosses and malformed entries', () => {
		const { valid, dropped } = validateCandidates('word', [
			c('走る', 'hashiru', 'to run'),
			c('走る', 'はしる', '走る'),
			c('走る', 'はしる', 'x'.repeat(101)),
			{ target: '走る', reading: 'はしる' },
			null,
			c('走る', 'はしる', 'to run')
		]);
		expect(valid).toEqual([c('走る', 'はしる', 'to run')]);
		expect(dropped.map((d) => d.index)).toEqual([0, 1, 2, 3, 4]);
	});

	it('keeps a Word candidate’s dictionary entry id, and only a Word’s', () => {
		const candidate = { ...c('走る', 'はしる', 'to run'), entryId: 1402540 };
		expect(validateCandidates('word', [candidate]).valid).toEqual([candidate]);
		expect(validateCandidates('word', [{ ...candidate, entryId: '1' }]).valid).toEqual([
			c('走る', 'はしる', 'to run')
		]);
		const pattern = { ...c('〜かどうか', 'かどうか', 'whether'), entryId: 1 };
		expect(validateCandidates('grammar', [pattern]).valid[0]).not.toHaveProperty('entryId');
	});

	it(`caps the list at ${MAX_CANDIDATES}`, () => {
		const many = ['生', '生き', '生む', '生える', '生かす'].map((t, i) =>
			c(t, `かな${'あ'.repeat(i + 1)}`, 'x')
		);
		expect(validateCandidates('word', many).valid).toHaveLength(MAX_CANDIDATES);
	});
});

describe('confirmTarget', () => {
	it('accepts a Word with its reading and entry id, ignoring the picker gloss', () => {
		expect(
			confirmTarget('word', {
				target: '人気',
				reading: ' ひとけ ',
				gloss: 'signs of people',
				entryId: 1367020
			})
		).toEqual({
			ok: true,
			confirmed: { type: 'word', target: '人気', reading: 'ひとけ', entryId: 1367020 }
		});
	});

	it('refuses a Word without both a reading and a usable entry id', () => {
		for (const input of [
			{ target: '人気' },
			{ target: '人気', reading: 'ひとけ' },
			{ target: '人気', entryId: 1 },
			{ target: '人気', reading: 'ひとけ', entryId: 0 },
			{ target: '人気', reading: 'ひとけ', entryId: 1.5 }
		]) {
			expect(confirmTarget('word', input)).toEqual({
				ok: false,
				message: 'Look the word up and pick it from the dictionary first.'
			});
		}
	});

	it('accepts a Grammar target with the candidate reading and gloss', () => {
		expect(
			confirmTarget('grammar', { target: '〜かどうか', reading: 'かどうか', gloss: 'whether' })
		).toEqual({
			ok: true,
			confirmed: { type: 'grammar', target: '〜かどうか', reading: 'かどうか', gloss: 'whether' }
		});
	});

	it('rejects English targets and invalid input for the type', () => {
		expect(confirmTarget('word', { target: 'deadline' }).ok).toBe(false);
		expect(confirmTarget('kanji', { target: '理解' }).ok).toBe(false);
		expect(confirmTarget('word', { target: '' }).ok).toBe(false);
	});

	it('carries a Contrast pair as typed', () => {
		expect(confirmTarget('contrast', { target: '決める / 決まる' })).toEqual({
			ok: true,
			confirmed: { type: 'contrast', target: '決める vs 決まる', sides: ['決める', '決まる'] }
		});
	});

	it('bounds the untrusted reading and gloss, and only allows them on Word/Grammar', () => {
		expect(confirmTarget('word', { target: '走る', reading: 'run', entryId: 1 }).ok).toBe(false);
		expect(confirmTarget('grammar', { target: '〜から', gloss: '走る' }).ok).toBe(false);
		expect(confirmTarget('grammar', { target: '〜から', gloss: 'x'.repeat(101) }).ok).toBe(false);
		expect(
			confirmTarget('set_phrase', { target: 'お疲れ様です', reading: 'おつかれさまです' }).ok
		).toBe(false);
	});
});

// The fixtures are valid cards by construction. Strip what the server adds
// back (ok/type/target) and feed them through as if they were the model's
// output: the round trip must reproduce them exactly.
function asModelResult(card: Card): ModelCardResult {
	const { ok: _ok, type: _type, target: _target, ...body } = card; // eslint-disable-line @typescript-eslint/no-unused-vars
	// A Word's model output cites dictionary senses instead of stating them.
	if (card.type === 'grammar') return { ok: true, card: grammarModelBody(card) };
	return { ok: true, card: card.type === 'word' ? wordModelBody(card) : body };
}

/** The dictionary senses listed for a card (none but a Word has any). */
function listedFor(card: Card): DictSense[] {
	return card.type === 'word' ? dictionarySensesFor(card) : [];
}

function confirmedFor(card: Card): ConfirmedTarget {
	if (card.type === 'contrast') {
		const sides: [string, string] = [card.sides[0].form, card.sides[1].form];
		return { type: 'contrast', target: card.target, sides };
	}
	return { type: card.type, target: card.target };
}

describe('checkCardResult', () => {
	it.each([grammarKakadouka, contrastKimeruKimaru, wordKibishii, kanjiKai, setPhraseOtsukaresama])(
		'round-trips the $name fixture card',
		({ card }) => {
			expect(checkCardResult(asModelResult(card), confirmedFor(card), listedFor(card))).toEqual({
				status: 'ok',
				card
			});
		}
	);

	it('takes the target from the confirmed pick, not the model', () => {
		const { card } = wordKibishii;
		const result = asModelResult(card) as { ok: true; card: Record<string, unknown> };
		result.card.target = '厳しい!!';
		const checked = checkCardResult(result, confirmedFor(card), listedFor(card));
		expect(checked.status === 'ok' && checked.card.target).toBe(card.target);
	});

	it('turns an ok:false result into a rejection with the suggested type', () => {
		const rejected = checkCardResult(
			{ ok: false, reason: 'This is a set phrase.', suggestedType: 'set_phrase' },
			{ type: 'word', target: 'お疲れ様です' }
		);
		expect(rejected).toEqual({
			status: 'rejected',
			reason: 'This is a set phrase.',
			suggestedType: 'set_phrase'
		});
	});

	it('treats suggestedType "none" and the current type as no suggestion', () => {
		for (const suggestedType of ['none', 'word']) {
			const rejected = checkCardResult(
				{ ok: false, reason: 'No.', suggestedType },
				{ type: 'word', target: 'お疲れ様です' }
			);
			expect(rejected).toEqual({ status: 'rejected', reason: 'No.', suggestedType: undefined });
		}
	});

	it('rejects a similar_kanji Contrast as not supported', () => {
		const result = asModelResult(contrastKimeruKimaru.card) as {
			ok: true;
			card: Record<string, unknown>;
		};
		result.card.contrastKind = 'similar_kanji';
		const checked = checkCardResult(result, confirmedFor(contrastKimeruKimaru.card));
		expect(checked).toMatchObject({
			status: 'rejected',
			reason: expect.stringMatching(/not supported/)
		});
	});

	it('flags a card whose reading differs from the confirmed candidate', () => {
		const { card } = wordKibishii;
		const checked = checkCardResult(
			asModelResult(card),
			{ ...confirmedFor(card), reading: 'ひとけ' },
			listedFor(card)
		);
		expect(checked).toMatchObject({
			status: 'invalid',
			problems: [expect.stringMatching(/differs from the confirmed/)]
		});
	});

	it('compares readings across hiragana/katakana and pattern marks', () => {
		const { card } = grammarKakadouka;
		const confirmed = { ...confirmedFor(card), reading: '〜カドウカ' };
		expect(checkCardResult(asModelResult(card), confirmed).status).toBe('ok');
	});

	it('flags a Contrast whose sides are swapped or replaced', () => {
		const { card } = contrastKimeruKimaru;
		const base = confirmedFor(card);
		const swapped = { ...base, sides: [base.sides![1], base.sides![0]] as [string, string] };
		expect(checkCardResult(asModelResult(card), swapped).status).toBe('invalid');
	});

	it('reports schema-level problems from validateCard as invalid', () => {
		const result = asModelResult(grammarKakadouka.card) as {
			ok: true;
			card: Record<string, unknown>;
		};
		result.card.form = '';
		expect(checkCardResult(result, confirmedFor(grammarKakadouka.card)).status).toBe('invalid');
	});

	/** A Word card result whose model senses are replaced by `picks`. */
	function wordWith(picks: { senseNumbers: number[]; example: string }[], listed: DictSense[]) {
		const { card } = wordKibishii;
		const result = asModelResult(card) as { ok: true; card: Record<string, unknown> };
		result.card.senses = picks;
		return checkCardResult(result, confirmedFor(card), listed);
	}
	const listed: DictSense[] = ['strict', 'harsh', 'tough', 'intense', 'stern'].map((g) => ({
		pos: ['adj-i'],
		misc: [],
		glosses: [g, `${g} (also)`]
	}));
	const pick = (...senseNumbers: number[]) => ({ senseNumbers, example: '先生は厳しい。' });

	it('writes a Word’s glosses from the cited senses and counts the rest itself', () => {
		const checked = wordWith([pick(3, 5), pick(1)], listed);
		expect(checked.status === 'ok' && checked.card).toMatchObject({
			senses: [
				{ id: 1, gloss: 'tough; stern', example: '先生は厳しい。' },
				{ id: 2, gloss: 'strict; strict (also)', example: '先生は厳しい。' }
			],
			lessCommonSenses: 2
		});
	});

	it('refuses more than four Word senses, or one without a Japanese example', () => {
		expect(
			wordWith(
				[1, 2, 3, 4, 5].map((n) => pick(n)),
				listed
			).status
		).toBe('invalid');
		expect(wordWith([{ senseNumbers: [1], example: 'strict' }], listed).status).toBe('invalid');
	});

	it('keeps the first four of a Word’s model sentences instead of refusing the card', () => {
		const { card } = wordKibishii;
		const result = asModelResult(card) as { ok: true; card: Record<string, unknown> };
		const sentences = ['一', '二', '三', '四', '五'].map((n) => `厳しい例文${n}。`);
		result.card.modelSentences = sentences;
		const checked = checkCardResult(result, confirmedFor(card), listedFor(card));
		expect(checked.status === 'ok' && checked.card.modelSentences).toEqual(sentences.slice(0, 4));
	});

	describe('a Word’s comparison with its other reading', () => {
		const contrast = { reading: 'よける', shared: [], otherOnly: [] };
		const withNote = (readingContrast: unknown, offered: boolean) => {
			const { card } = wordKibishii;
			const result = asModelResult(card) as { ok: true; card: Record<string, unknown> };
			result.card.readingContrast = readingContrast;
			const checked = checkCardResult(
				result,
				confirmedFor(card),
				listedFor(card),
				offered ? contrast : null
			);
			return checked.status === 'ok' && checked.card.type === 'word' ? checked.card : null;
		};

		it('keeps a usable note with the dictionary’s reading, trimmed', () => {
			expect(withNote('  さける: a situation. よける: a thing.  ', true)?.readingContrast).toEqual({
				reading: 'よける',
				note: 'さける: a situation. よける: a thing.'
			});
		});

		it('drops one the dictionary did not offer', () => {
			expect(withNote('They differ.', false)?.readingContrast).toBeUndefined();
		});

		it('drops a missing, non-English or overlong note without failing the card', () => {
			for (const note of [undefined, '', '   ', 42, 'さけるとよける', 'x'.repeat(301)]) {
				const card = withNote(note, true);
				expect(card).not.toBeNull();
				expect(card?.readingContrast).toBeUndefined();
			}
		});
	});

	it('refuses a Word card citing a sense that is not listed', () => {
		expect(wordWith([pick(6)], listed)).toEqual({
			status: 'invalid',
			problems: ['sense 1 cites 6, not on the list of 5']
		});
	});
});

describe('wordSensesFrom', () => {
	const listed: DictSense[] = [
		{ pos: ['n'], misc: [], glosses: ['one'] },
		{ pos: ['n'], misc: [], glosses: ['two'] }
	];
	const problems = (raw: unknown) => {
		const result = wordSensesFrom(raw, listed);
		return result.ok ? [] : result.problems;
	};

	it('needs at least one sense, each citing a number', () => {
		expect(problems(undefined)).toEqual(['senses must have at least one entry']);
		expect(problems([])).toEqual(['senses must have at least one entry']);
		expect(problems([{ senseNumbers: [], example: 'x' }])).toEqual([
			'sense 1 cites no dictionary sense'
		]);
		expect(problems([null])).toEqual(['sense 1 cites no dictionary sense']);
	});

	it('refuses numbers off the list', () => {
		for (const n of [0, 3, -1, 1.5, '1']) {
			expect(problems([{ senseNumbers: [n], example: 'x' }])).toEqual([
				`sense 1 cites ${n}, not on the list of 2`
			]);
		}
	});

	it('refuses a number used twice, within a sense or across them', () => {
		expect(problems([{ senseNumbers: [1, 1], example: 'x' }])).toEqual([
			'dictionary sense 1 is cited twice'
		]);
		expect(
			problems([
				{ senseNumbers: [2], example: 'x' },
				{ senseNumbers: [2], example: 'y' }
			])
		).toEqual(['dictionary sense 2 is cited twice']);
	});

	it('leaves nothing over when every sense is cited', () => {
		expect(wordSensesFrom([{ senseNumbers: [1, 2], example: 'x' }], listed)).toMatchObject({
			ok: true,
			lessCommonSenses: 0
		});
	});
});

describe('targetKey', () => {
	it('is the target for every type but Word', () => {
		expect(targetKey(grammarKakadouka.card)).toBe('〜かどうか');
		expect(targetKey(kanjiKai.card)).toBe('解');
		expect(targetKey(setPhraseOtsukaresama.card)).toBe('お疲れ様です');
		expect(targetKey(contrastKimeruKimaru.card)).toBe('決める vs 決まる');
	});

	it('adds the reading for Word so homographs get separate rows', () => {
		expect(targetKey(wordKibishii.card)).toBe('厳しい|きびしい');
		const other = { ...wordKibishii.card, reading: 'ヒトケ' };
		expect(targetKey(other)).toBe('厳しい|ひとけ');
	});
});
