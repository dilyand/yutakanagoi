import { describe, expect, it } from 'vitest';
import { inflect, inflectionFor } from './inflect';

const forms = (word: string, reading: string, pos: string[], formId: string) => {
	const inflection = inflectionFor(word, pos);
	return inflection ? inflect(word, reading, inflection, formId) : null;
};

describe('inflectionFor', () => {
	it('maps dictionary parts of speech to engine classes', () => {
		expect(inflectionFor('取る', ['v5r', 'vt'])).toEqual({ wordClass: 'godan_ru', suru: false });
		expect(inflectionFor('避ける', ['v1', 'vt'])).toEqual({ wordClass: 'ichidan', suru: false });
		expect(inflectionFor('厳しい', ['adj-i'])).toEqual({ wordClass: 'i_adjective', suru: false });
		expect(inflectionFor('準備', ['n', 'vs', 'vt'])).toEqual({ wordClass: 'suru', suru: true });
	});

	it('leaves alone what the engine would conjugate wrongly', () => {
		expect(inflectionFor('有る', ['v5r-i'])).toBeNull();
		expect(inflectionFor('下さる', ['v5aru'])).toBeNull();
		expect(inflectionFor('持って行く', ['v5k-s'])).toBeNull();
		expect(inflectionFor('格好いい', ['adj-ix'])).toBeNull();
		expect(inflectionFor('愛する', ['vs-s'])).toBeNull();
		expect(inflectionFor('締め切り', ['n'])).toBeNull();
		expect(inflectionFor('静か', ['adj-na'])).toBeNull();
	});
});

describe('inflect', () => {
	it('gives the reading the same change of ending as the spelling', () => {
		expect(forms('厳しい', 'きびしい', ['adj-i'], 'past')).toEqual({
			surface: '厳しかった',
			reading: 'きびしかった'
		});
		expect(forms('取る', 'とる', ['v5r'], 'ta')).toEqual({ surface: '取った', reading: 'とった' });
		expect(forms('行く', 'いく', ['v5k-s'], 'ta')).toEqual({
			surface: '行った',
			reading: 'いった'
		});
		expect(forms('避ける', 'よける', ['v1'], 'nai')).toEqual({
			surface: '避けない',
			reading: 'よけない'
		});
		expect(forms('準備', 'じゅんび', ['n', 'vs'], 'ta')).toEqual({
			surface: '準備した',
			reading: 'じゅんびした'
		});
	});

	it('conjugates the reading of 来る on its own', () => {
		expect(forms('来る', 'くる', ['vk'], 'nai')).toEqual({ surface: '来ない', reading: 'こない' });
	});

	it('gives nothing when the reading does not end as the spelling does', () => {
		expect(forms('取る', 'とり', ['v5r'], 'ta')).toBeNull();
	});
});
