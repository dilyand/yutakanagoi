import { describe, expect, it } from 'vitest';
import type { DictionaryEntry } from '../dictionary';
import type { WordCard } from '../types';
import {
	buildReadingItems,
	compoundForms,
	compoundHeads,
	gradeReading,
	hasReadingDrill,
	spellingsToCheck,
	targetForms
} from './reading-items';
import type { ReadingForm, ReadingItem } from './reading-items';
import { card, entry, seeded } from './test-support';

const GROUPS = { えい: '影映英', きょう: '響境強', きかん: '', こ: '子' };

const KIKAN = entry(1, '期間', 'きかん', ['n'], ['period', 'term']);
const KIKAN_HOMOPHONES = [
	entry(2, '機関', 'きかん', ['n'], ['engine', 'organ']),
	entry(3, '帰還', 'きかん', ['n'], ['return home']),
	entry(4, '季刊', 'きかん', ['n'], ['quarterly publication']),
	entry(5, '旗艦', 'きかん', ['n'], ['flagship'], { common: false }),
	entry(6, '帰期', 'きかん', ['n'], ['term of return'])
];
const EIKYOU = entry(10, '影響', 'えいきょう', ['n', 'vs'], ['influence', 'effect']);
const KIBISHII = entry(20, '厳しい', 'きびしい', ['adj-i'], ['severe', 'strict']);

function build(
	wordCard: WordCard,
	own: DictionaryEntry,
	{
		forms = targetForms(wordCard, own, []),
		homophones = [] as DictionaryEntry[],
		realWords = new Set<string>(),
		avoid = [] as string[],
		seed = 1
	} = {}
) {
	return buildReadingItems({
		card: wordCard,
		entry: own,
		forms,
		homophones,
		realWords,
		groups: GROUPS,
		avoid,
		rng: seeded(seed)
	});
}

const spellOf = (items: ReadingItem[]) => items.find((i) => i.kind === 'spell')!;
const texts = (item: ReadingItem) => item.options.map((o) => o.text).sort();

describe('which words get the drill', () => {
	it('needs kanji, and a meaning not usually written in kana', () => {
		expect(hasReadingDrill(card('期間', 'きかん', 'period'), KIKAN)).toBe(true);
		const kudasai = entry(7, '下さい', 'ください', ['exp'], ['please'], { misc: ['uk'] });
		expect(hasReadingDrill(card('下さい', 'ください', 'please'), kudasai)).toBe(false);
		const kana = entry(8, '有る', 'ある', ['v5r-i'], ['to be']);
		expect(hasReadingDrill(card('ある', 'ある', 'to be'), kana)).toBe(false);
	});
});

describe('forms', () => {
	it('conjugates an い-adjective and a verb, keeping the dictionary form', () => {
		const forms = targetForms(card('厳しい', 'きびしい', 'severe'), KIBISHII, []);
		expect(forms.map((f) => f.surface)).toContain('厳しい');
		expect(forms.find((f) => f.label === 'past')).toMatchObject({
			surface: '厳しかった',
			reading: 'きびしかった'
		});
	});

	it('gives a する-noun just the する form', () => {
		const forms = targetForms(card('影響', 'えいきょう', 'influence'), EIKYOU, []);
		expect(forms.map((f) => f.surface)).toEqual(['影響', '影響する']);
	});

	it('takes card forms only when the dictionary has them as words that read the same way', () => {
		const wordCard = card('影響', 'えいきょう', 'influence', [
			'影響力 — influential power',
			'影響を受ける — to be affected',
			'影絵 — shadow picture'
		]);
		expect(compoundHeads(wordCard)).toEqual(['影響力', '影響を受ける', '影絵']);
		const forms = compoundForms(wordCard, [
			entry(11, '影響力', 'えいきょうりょく', ['n'], ['influential power']),
			entry(12, '影絵', 'かげえ', ['n'], ['shadow picture'])
		]);
		expect(forms.map((f) => [f.surface, f.reading])).toEqual([['影響力', 'えいきょうりょく']]);
	});
});

describe('spelling items', () => {
	it('prefers real homophones, leaving out rare ones and ones that mean something close', () => {
		const { items } = build(card('期間', 'きかん', 'period; term'), KIKAN, {
			homophones: [KIKAN, ...KIKAN_HOMOPHONES]
		});
		const spell = spellOf(items);
		expect(texts(spell)).toEqual(['季刊', '帰還', '期間', '機関'].sort());
		expect(spell.prompt).toBe('きかん');
		expect(spell.gloss).toBe('period; term');
		expect(spell.options.find((o) => o.text === '帰還')?.why).toBe('帰還 means “return home”.');
	});

	it('without homophones, swaps same-sounding kanji so the answer is not the one in common', () => {
		const { items } = build(card('影響', 'えいきょう', 'influence'), EIKYOU);
		const options = spellOf(items).options.map((o) => o.text.replace('する', ''));
		expect(options).toHaveLength(4);
		expect(options).toContain('影響');
		for (const at of [0, 1]) {
			const used = options.map((o) => o[at]);
			expect(new Set(used).size).toBe(2);
			for (const char of new Set(used)) expect(used.filter((c) => c === char)).toHaveLength(2);
		}
	});

	it('never offers an invented spelling that is a real word', () => {
		const wordCard = card('影響', 'えいきょう', 'influence');
		const all = spellingsToCheck(targetForms(wordCard, EIKYOU, []), GROUPS);
		const realWords = new Set(all.filter((s) => s.includes('映') || s.includes('境')));
		const { items } = build(wordCard, EIKYOU, { realWords });
		for (const option of spellOf(items).options) {
			expect(option.text).not.toMatch(/[映境]/);
		}
	});

	it('breaks the okurigana of a word with no other source', () => {
		const forms = targetForms(card('厳しい', 'きびしい', 'severe'), KIBISHII, []).filter(
			(f) => f.label === 'past'
		);
		const { items } = build(card('厳しい', 'きびしい', 'severe'), KIBISHII, { forms });
		const spell = spellOf(items);
		expect(texts(spell)).toEqual(['厳しかった', '厳かった', '厳びしかった', '厳しいかった'].sort());
		// The form's source word would spell out the answer.
		expect(spell.note).toBe('past');
	});

	it('is not built with fewer than two wrong options', () => {
		const lone = entry(30, '学', 'まなぶ', ['n'], ['study']);
		const { items } = build(card('学', 'まなぶ', 'study'), lone);
		expect(items.map((i) => i.kind)).toEqual(['type']);
	});
});

describe('reading items', () => {
	const wordCard = card('厳しい', 'きびしい', 'severe');

	it('gives an inflecting word three items on three forms, with spares on others', () => {
		for (let seed = 1; seed <= 20; seed++) {
			const { items, spares } = build(wordCard, KIBISHII, { seed });
			expect(items.map((i) => i.kind).sort()).toEqual(['pick', 'spell', 'type']);
			expect(spares.length).toBeGreaterThan(0);
			const forms = [...items, ...spares].map((i) => i.form);
			expect(new Set(forms).size).toBe(forms.length);
			expect(spares.every((s) => s.spare)).toBe(true);
		}
	});

	it('offers wrong readings that keep the okurigana and are not readings of the word', () => {
		for (let seed = 1; seed <= 20; seed++) {
			const { items, spares } = build(wordCard, KIBISHII, { seed });
			for (const item of [...items, ...spares].filter((i) => i.kind === 'pick')) {
				const ending = item.form.slice('厳'.length);
				expect(item.options.length).toBeGreaterThanOrEqual(3);
				expect(item.options.filter((o) => o.correct).map((o) => o.text)).toEqual([item.answer]);
				for (const option of item.options) expect(option.text.endsWith(ending)).toBe(true);
			}
		}
	});

	it('asks a word that does not inflect about itself, without repeating a form', () => {
		const noun = card('期間', 'きかん', 'period');
		const { items } = build(noun, KIKAN, { homophones: KIKAN_HOMOPHONES });
		expect(items.map((i) => i.kind).sort()).toEqual(['spell', 'type']);
		expect(items.find((i) => i.kind === 'type')?.prompt).toBe('期間');
	});

	it('prefers forms not asked in an earlier round', () => {
		const forms = targetForms(wordCard, KIBISHII, []);
		const avoid = forms.slice(0, 3).map((f) => f.surface);
		const { items } = build(wordCard, KIBISHII, { avoid });
		for (const item of items) expect(avoid).not.toContain(item.form);
	});

	it('accepts both readings of a spelling when they share the meaning, and shows no gloss', () => {
		const iku = entry(40, '行く', ['いく', 'ゆく'], ['v5k-s'], ['to go']);
		const form = targetForms(card('行く', 'いく', 'to go'), iku, [])[0];
		expect(form.accepted).toEqual(['いく', 'ゆく']);
	});

	it('shows the meaning, and offers no such reading as wrong, when the spelling reads two ways', () => {
		const sakeru: DictionaryEntry = {
			...entry(50, '避ける', ['さける', 'よける'], ['v1'], []),
			senses: [
				{ pos: ['v1'], misc: [], glosses: ['to dodge'], appliesToKana: ['よける'] },
				{ pos: ['v1'], misc: [], glosses: ['to avoid'], appliesToKana: ['さける'] }
			]
		};
		const form: ReadingForm = targetForms(card('避ける', 'さける', 'to avoid'), sakeru, [])[0];
		expect(form.accepted).toEqual(['さける']);
		expect(form.valid).toContain('よける');
		const { items } = build(card('避ける', 'さける', 'to avoid'), sakeru, { forms: [form] });
		expect(items.find((i) => i.kind === 'type')?.gloss).toBe('to avoid');
	});
});

describe('gradeReading', () => {
	const item = { accepted: ['きびしい'] } as ReadingItem;

	it('takes the exact reading in either kana', () => {
		expect(gradeReading(item, 'きびしい')).toBe('correct');
		expect(gradeReading(item, ' キビシイ。')).toBe('correct');
		expect(gradeReading(item, 'きびし')).toBe('wrong');
	});

	it('does not count an answer converted to kanji', () => {
		expect(gradeReading(item, '厳しい')).toBe('has_kanji');
	});
});
