import { describe, expect, it } from 'vitest';
import {
	buildCandidates,
	cardGlossFor,
	cardSensesFor,
	foldKey,
	glossFor,
	readingContrastFor,
	toDictionaryRow
} from './dictionary';
import type { DictForm, DictSense, DictionaryEntry, JmdictWord } from './dictionary';
import { validateCandidates } from './lookup';

// --- Fixtures ------------------------------------------------------------

function form(text: string, common = false, tags: string[] = [], appliesToKanji?: string[]) {
	return { text, common, tags, ...(appliesToKanji ? { appliesToKanji } : {}) } as DictForm;
}

function sense(glosses: string[], misc: string[] = [], appliesToKanji?: string[]): DictSense {
	return { pos: ['n'], misc, glosses, ...(appliesToKanji ? { appliesToKanji } : {}) };
}

function entry(
	id: number,
	kanji: DictForm[],
	kana: DictForm[],
	senses: DictSense[]
): DictionaryEntry {
	return {
		id,
		common: [...kanji, ...kana].some((f) => f.common),
		kanji,
		kana,
		senses
	};
}

const NINKI = entry(
	1367010,
	[form('人気', true)],
	[form('にんき', true)],
	[sense(['popularity', 'public favor']), sense(['condition (e.g. market)', 'tone'])]
);
const HITOKE = entry(
	1367020,
	[form('人気')],
	[form('ひとけ'), form('ひとげ')],
	[sense(['sign of life', 'human presence']), sense(['humanity', 'humaneness'])]
);
const JINKI = entry(
	2153960,
	[form('人気')],
	[form('じんき')],
	[sense(['prevailing mood of a locality'])]
);

const HASHI_BRIDGE = entry(1237410, [form('橋', true)], [form('はし', true)], [sense(['bridge'])]);
const HASHI_CHOPSTICKS = entry(
	1476410,
	[form('箸', true)],
	[form('はし', true)],
	[sense(['chopsticks'])]
);
// Common as くちばし; its はし reading is not common.
const HASHI_BEAK = entry(
	1565560,
	[form('嘴', true), form('觜')],
	[form('くちばし', true), form('はし')],
	[sense(['beak', 'bill'])]
);
const HASHI_END = entry(
	1581610,
	[form('端', true)],
	[form('はし', true), form('はじ', true)],
	[sense(['end (e.g. of street)', 'tip']), sense(['beginning', 'start']), sense(['odds and ends'])]
);

const TABERU = entry(
	1358280,
	[form('食べる', true), form('喰べる')],
	[form('たべる', true)],
	[sense(['to eat']), sense(['to live on (e.g. a salary)'])]
);
// Usually written in kana: kana input must not be "corrected" to the kanji.
const ARU = entry(
	1296400,
	[form('有る', true), form('在る', true)],
	[form('ある', true)],
	[sense(['to be', 'to exist'], ['uk']), sense(['to have'])]
);
const KIBISHII = entry(
	1262530,
	[form('厳しい', true), form('酷しい')],
	[form('きびしい', true)],
	[
		sense(['severe', 'strict', 'rigid']),
		sense(['hard (to do)', 'difficult']),
		sense(['intense (e.g. cold)', 'harsh'])
	]
);
const T_SHIRT = entry(
	2000001,
	[form('Ｔシャツ', true)],
	[form('ティーシャツ', true)],
	[sense(['T-shirt'])]
);

describe('foldKey', () => {
	it('folds fullwidth Latin like the input path does', () => {
		expect(foldKey('Ｔシャツ')).toBe('Tシャツ');
		expect(foldKey('食べる')).toBe('食べる');
	});
});

describe('toDictionaryRow', () => {
	const word: JmdictWord = {
		id: '1358280',
		kanji: [{ common: true, text: '食べる', tags: [] }],
		kana: [
			{ common: true, text: 'たべる', tags: [], appliesToKanji: ['*'] },
			{ common: false, text: 'タベル', tags: ['rk'], appliesToKanji: ['食べる'] }
		],
		sense: [
			{
				partOfSpeech: ['v1', 'vt'],
				appliesToKanji: ['*'],
				appliesToKana: ['*'],
				misc: [],
				gloss: [{ text: 'to eat' }]
			},
			{
				partOfSpeech: ['v1', 'vt'],
				appliesToKanji: ['食べる'],
				appliesToKana: ['たべる'],
				misc: [],
				gloss: [{ text: 'to live on' }, { text: 'to subsist on' }]
			}
		]
	};

	it('slims a jmdict-simplified word', () => {
		const row = toDictionaryRow(word, '2026-11-16');
		expect(row.id).toBe(1358280);
		expect(row.common).toBe(true);
		expect(row.dict_version).toBe('2026-11-16');
		expect(row.senses[0]).toEqual({ pos: ['v1', 'vt'], misc: [], glosses: ['to eat'] });
		expect(row.senses[1].appliesToKanji).toEqual(['食べる']);
	});

	it('omits the "applies to every form" marker but keeps real restrictions', () => {
		const row = toDictionaryRow(word, 'v');
		expect(row.kana[0]).not.toHaveProperty('appliesToKanji');
		expect(row.kana[1].appliesToKanji).toEqual(['食べる']);
		expect(row.senses[0]).not.toHaveProperty('appliesToKana');
		expect(row.senses[1].appliesToKana).toEqual(['たべる']);
	});

	it('keys the entry on every folded form, once each', () => {
		const row = toDictionaryRow(
			{
				...word,
				kanji: [{ common: false, text: 'Ｔシャツ', tags: [] }],
				kana: [{ common: false, text: 'Tシャツ', tags: [], appliesToKanji: ['*'] }]
			},
			'v'
		);
		expect(row.lookup_keys).toEqual(['Tシャツ']);
		expect(row.common).toBe(false);
	});
});

describe('glossFor', () => {
	it('uses the first sense only, so weaker later senses stay out of the card grounding', () => {
		expect(glossFor(KIBISHII.senses)).toBe('severe; strict; rigid');
		expect(
			glossFor([
				sense(['deadline', 'closing', 'cut-off']),
				sense(['closing (a door)']),
				sense(['cofferdam'])
			])
		).toBe('deadline; closing; cut-off');
	});

	it('takes at most three glosses', () => {
		expect(glossFor([sense(['a', 'b', 'c', 'd'])])).toBe('a; b; c');
	});

	it('drops whole trailing parts to stay under the length limit', () => {
		const long = 'x'.repeat(60);
		expect(glossFor([sense([long, `${long}2`, 'short'])])).toBe(long);
	});

	it('skips repeated glosses', () => {
		expect(glossFor([sense(['bridge', 'bridge'])])).toBe('bridge');
	});

	it('is empty when there are no glosses', () => {
		expect(glossFor([])).toBe('');
		expect(glossFor([sense([])])).toBe('');
	});
});

describe('buildCandidates', () => {
	it('lists homographs common first, then the uncommon ones, with their own readings', () => {
		const result = buildCandidates('人気', [JINKI, HITOKE, NINKI]);
		expect(result.map((c) => c.reading)).toEqual(['にんき', 'ひとけ', 'じんき']);
		expect(result[0]).toEqual({
			target: '人気',
			reading: 'にんき',
			gloss: 'popularity; public favor',
			entryId: NINKI.id
		});
	});

	it('shows kana input as the usual kanji spelling', () => {
		expect(buildCandidates('たべる', [TABERU])).toEqual([
			{ target: '食べる', reading: 'たべる', gloss: 'to eat', entryId: TABERU.id }
		]);
	});

	it('keeps a usually-kana word in kana', () => {
		expect(buildCandidates('ある', [ARU])[0].target).toBe('ある');
	});

	it('does not pick a rare kanji form for kana input', () => {
		const rare = entry(
			1,
			[form('亦', false, ['rK']), form('又', true)],
			[form('また', true)],
			[sense(['again'])]
		);
		expect(buildCandidates('また', [rare])[0].target).toBe('又');
	});

	it('ranks by the matched form’s own commonness, not the entry’s', () => {
		const result = buildCandidates('はし', [HASHI_BEAK, HASHI_END, HASHI_BRIDGE, HASHI_CHOPSTICKS]);
		expect(result.map((c) => c.target)).toEqual(['橋', '箸', '端', '嘴']);
	});

	it('uses the typed kanji spelling, with the reading that belongs to it', () => {
		const result = buildCandidates('端', [HASHI_END]);
		expect(result).toEqual([
			{
				target: '端',
				reading: 'はし',
				gloss: 'end (e.g. of street); tip',
				entryId: HASHI_END.id
			}
		]);
	});

	it('matches ASCII input against the fullwidth form JMdict stores', () => {
		const result = buildCandidates('Tシャツ', [T_SHIRT]);
		expect(result).toEqual([
			{ target: 'Tシャツ', reading: 'ティーシャツ', gloss: 'T-shirt', entryId: T_SHIRT.id }
		]);
	});

	it('leaves out senses restricted to other kanji forms', () => {
		const mixed = entry(
			2,
			[form('厳めしい'), form('厳しい')],
			[form('いかめしい')],
			[sense(['stern', 'grave']), sense(['strict (e.g. security)'], [], ['厳しい'])]
		);
		const only = entry(
			4,
			[form('厳めしい'), form('厳しい')],
			[form('いかめしい')],
			[sense(['stern'], [], ['厳めしい']), sense(['strict (e.g. security)'], [], ['厳しい'])]
		);
		expect(buildCandidates('厳めしい', [mixed])[0].gloss).toBe('stern; grave');
		expect(buildCandidates('厳しい', [only])[0].gloss).toBe('strict (e.g. security)');
	});

	it('reads a restricted kana form only for the kanji it belongs to', () => {
		const beak = buildCandidates('觜', [
			entry(
				3,
				[form('嘴'), form('觜')],
				[form('くちばし', true, [], ['嘴']), form('はし')],
				[sense(['beak'])]
			)
		]);
		expect(beak[0].reading).toBe('はし');
	});

	it('prefers a hiragana reading when JMdict lists a katakana one first', () => {
		const ubu = entry(
			5,
			[form('初'), form('生')],
			[form('ウブ'), form('うぶ')],
			[sense(['inexperienced'])]
		);
		expect(buildCandidates('生', [ubu])[0].reading).toBe('うぶ');
	});

	it('returns nothing when no form matches', () => {
		expect(buildCandidates('ほげ', [TABERU])).toEqual([]);
	});

	it('produces candidates the shared candidate check accepts', () => {
		const { valid, dropped } = validateCandidates(
			'word',
			buildCandidates('はし', [HASHI_BEAK, HASHI_END, HASHI_BRIDGE, HASHI_CHOPSTICKS])
		);
		expect(dropped).toEqual([]);
		expect(valid.map((c) => c.target)).toEqual(['橋', '箸', '端', '嘴']);
	});
});

describe('cardGlossFor', () => {
	it('gives a single sense up to three of its glosses', () => {
		expect(cardGlossFor([sense(['severe', 'strict', 'rigid', 'stern'])])).toBe(
			'severe; strict; rigid'
		);
	});

	it('gives a group the first gloss of each, once', () => {
		expect(
			cardGlossFor([sense(['deadline', 'cut-off']), sense(['closing']), sense(['deadline'])])
		).toBe('deadline; closing');
	});
});

describe('readingContrastFor', () => {
	const only = (gloss: string, appliesToKana: string[], misc: string[] = []): DictSense => ({
		...sense([gloss], misc),
		appliesToKana
	});
	const glosses = (senses: DictSense[]) => senses.map((s) => s.glosses[0]);
	// 避ける: one entry, two readings, the senses split between them.
	const SAKERU = entry(
		20,
		[form('避ける', true)],
		[form('さける', true), form('よける', true)],
		[
			only('to avoid (physical contact with)', ['よける']),
			only('to avoid (situation)', ['さける']),
			sense(['to ward off']),
			only('to move out of the way', ['よける'])
		]
	);

	it('names the other reading and the senses only it has, and which listed senses both share', () => {
		const contrast = readingContrastFor(SAKERU, '避ける', 'さける');
		expect(contrast?.reading).toBe('よける');
		expect(glosses(contrast!.otherOnly)).toEqual([
			'to avoid (physical contact with)',
			'to move out of the way'
		]);
		// The さける card lists "to avoid (situation)" and "to ward off".
		expect(contrast?.shared).toEqual([false, true]);
	});

	it('works from the other side, and for a kana spelling', () => {
		const contrast = readingContrastFor(SAKERU, '避ける', 'よける');
		expect(contrast?.reading).toBe('さける');
		expect(glosses(contrast!.otherOnly)).toEqual(['to avoid (situation)']);
		// The よける card lists all three of its senses; only "to ward off" is shared.
		expect(contrast?.shared).toEqual([false, true, false]);
		expect(readingContrastFor(SAKERU, 'よける', 'よける')?.reading).toBe('さける');
	});

	it('offers nothing when no sense is split between the readings', () => {
		const same = entry(21, [form('A')], [form('あ'), form('い')], [sense(['x']), sense(['y'])]);
		expect(readingContrastFor(same, 'A', 'あ')).toBeNull();
	});

	it('offers nothing when one reading only has fewer senses than the other', () => {
		const narrow = entry(
			22,
			[form('A')],
			[form('あ'), form('い')],
			[sense(['x']), only('y', ['あ'])]
		);
		expect(readingContrastFor(narrow, 'A', 'あ')).toBeNull();
		expect(readingContrastFor(narrow, 'A', 'い')).toBeNull();
	});

	it('does not count archaic senses, or compare with a rare kana form', () => {
		const old = entry(
			23,
			[form('A')],
			[form('あ'), form('い')],
			[only('x', ['あ']), only('y (old)', ['い'], ['arch'])]
		);
		expect(readingContrastFor(old, 'A', 'あ')).toBeNull();
		const rare = entry(
			24,
			[form('A')],
			[form('あ'), form('い', false, ['rk'])],
			[only('x', ['あ']), only('y', ['い'])]
		);
		expect(readingContrastFor(rare, 'A', 'あ')).toBeNull();
	});

	it('picks the other reading with the most senses of its own', () => {
		const three = entry(
			25,
			[form('A')],
			[form('あ'), form('い'), form('う')],
			[only('x', ['あ']), only('y', ['い']), only('z1', ['う']), only('z2', ['う'])]
		);
		expect(readingContrastFor(three, 'A', 'あ')?.reading).toBe('う');
	});

	it('is null for a pair the entry does not have', () => {
		expect(readingContrastFor(SAKERU, '避ける', 'はける')).toBeNull();
		expect(readingContrastFor(SAKERU, '逃げる', 'さける')).toBeNull();
	});
});

describe('cardSensesFor', () => {
	const glosses = (senses: DictSense[] | null) => senses?.map((s) => s.glosses[0]) ?? null;
	const readingSense = (gloss: string, appliesToKana: string[]): DictSense => ({
		...sense([gloss]),
		appliesToKana
	});
	// Two spellings, two readings (one only for 開く), and senses tied to each.
	const AKU = entry(
		10,
		[form('開く', true), form('空く')],
		[form('あく', true), form('ひらく', false, [], ['開く'])],
		[
			sense(['to open']),
			readingSense('to bloom', ['ひらく']),
			sense(['to become vacant'], [], ['空く']),
			sense(['to hold (an event)'], [], ['開く'])
		]
	);

	it('lists every sense that applies to the spelling and the reading, in order', () => {
		expect(glosses(cardSensesFor(AKU, '開く', 'あく'))).toEqual(['to open', 'to hold (an event)']);
		expect(glosses(cardSensesFor(AKU, '開く', 'ひらく'))).toEqual([
			'to open',
			'to bloom',
			'to hold (an event)'
		]);
		expect(glosses(cardSensesFor(AKU, '空く', 'あく'))).toEqual(['to open', 'to become vacant']);
	});

	it('refuses a spelling or reading the entry does not have, and a pair that does not go together', () => {
		expect(cardSensesFor(AKU, '明く', 'あく')).toBeNull();
		expect(cardSensesFor(AKU, '開く', 'はく')).toBeNull();
		expect(cardSensesFor(AKU, '空く', 'ひらく')).toBeNull();
		// A kana spelling is its own reading.
		expect(cardSensesFor(AKU, 'あく', 'ひらく')).toBeNull();
	});

	it('gives a kana spelling the senses of every kanji its reading can be written with', () => {
		expect(glosses(cardSensesFor(AKU, 'ひらく', 'ひらく'))).toEqual([
			'to open',
			'to bloom',
			'to hold (an event)'
		]);
		expect(glosses(cardSensesFor(AKU, 'あく', 'あく'))).toEqual([
			'to open',
			'to become vacant',
			'to hold (an event)'
		]);
	});

	it('gives a word with no kanji all its senses', () => {
		const kanaOnly = entry(11, [], [form('どきどき')], [sense(['throbbing'])]);
		expect(glosses(cardSensesFor(kanaOnly, 'どきどき', 'どきどき'))).toEqual(['throbbing']);
	});

	it('matches fullwidth forms against folded input', () => {
		expect(cardSensesFor(T_SHIRT, 'Tシャツ', 'ティーシャツ')).toHaveLength(1);
	});

	it('leaves out archaic and obsolete senses', () => {
		const old = entry(
			12,
			[form('妻')],
			[form('つま')],
			[sense(['wife']), sense(['beloved'], ['arch']), sense(['spouse (old)'], ['obs'])]
		);
		expect(glosses(cardSensesFor(old, '妻', 'つま'))).toEqual(['wife']);
	});

	it('keeps all applicable senses when every one is archaic or obsolete', () => {
		const old = entry(
			13,
			[form('妹')],
			[form('いも')],
			[sense(['beloved'], ['arch']), sense(['wife (old)'], ['obs'])]
		);
		expect(glosses(cardSensesFor(old, '妹', 'いも'))).toEqual(['beloved', 'wife (old)']);
	});

	it('skips senses with no gloss, and returns null when nothing is left', () => {
		const blank = entry(14, [form('妹')], [form('いも')], [sense([])]);
		expect(cardSensesFor(blank, '妹', 'いも')).toBeNull();
	});

	it('accepts every candidate the picker builds', () => {
		for (const [typed, e] of [
			['開く', AKU],
			['ひらく', AKU],
			['ある', ARU],
			['Tシャツ', T_SHIRT]
		] as const) {
			for (const c of buildCandidates(typed, [e])) {
				expect(cardSensesFor(e, c.target, c.reading)).not.toBeNull();
			}
		}
	});
});
