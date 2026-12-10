import { describe, expect, it } from 'vitest';
import { alignReading, buildReadingGroups, readingsByKanji } from './kanji-align';

const WORDS: [string, string][] = [
	['影響', 'えいきょう'],
	['影像', 'えいぞう'],
	['影印', 'えいいん'],
	['反響', 'はんきょう'],
	['音響', 'おんきょう'],
	['教育', 'きょういく'],
	['教室', 'きょうしつ'],
	['教会', 'きょうかい'],
	['育児', 'いくじ'],
	['育成', 'いくせい'],
	['育毛', 'いくもう'],
	['室内', 'しつない'],
	['室長', 'しつちょう'],
	['室外', 'しつがい'],
	['会話', 'かいわ'],
	['会社', 'かいしゃ'],
	['会合', 'かいごう'],
	['反対', 'はんたい'],
	['反省', 'はんせい'],
	['ひと影', 'ひとかげ'],
	['今日', 'きょう']
];

const readings = (word: string, reading: string, groups = buildReadingGroups(WORDS)) =>
	alignReading(word, reading, readingsByKanji(groups))?.map((s) => s.reading) ?? null;

describe('buildReadingGroups', () => {
	it('keeps a reading three words agree on, grouping the kanji that share it', () => {
		const groups = buildReadingGroups(WORDS);
		expect([...groups['きょう']].sort()).toEqual(['教', '響']);
		expect(groups['えい']).toBe('影');
		expect(groups['はん']).toBe('反');
		expect(groups['ぞう']).toBeUndefined();
	});
});

describe('alignReading', () => {
	it('divides a reading over known kanji', () => {
		expect(readings('影響', 'えいきょう')).toEqual(['えい', 'きょう']);
	});

	it('lets one unknown kanji take what is left', () => {
		expect(readings('影像', 'えいぞう')).toEqual(['えい', 'ぞう']);
		expect(readings('厳しい', 'きびしい')).toEqual(['きび', 'し', 'い']);
	});

	it('guesses several kanji when kana pins each of them', () => {
		expect(readings('締め切り', 'しめきり')).toEqual(['し', 'め', 'き', 'り']);
	});

	it('gives up on two unknown kanji side by side, and on kana that do not match', () => {
		expect(readings('今日', 'きょう')).toBeNull();
		expect(readings('厳しい', 'きびしく')).toBeNull();
	});
});
