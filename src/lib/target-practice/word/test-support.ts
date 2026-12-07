import type { DictionaryEntry } from '../dictionary';
import type { WordCard } from '../types';
import type { Rng } from './reading-items';

/** Small stand-ins for dictionary entries and cards, shared by the reading drill's tests. */

export function entry(
	id: number,
	spelling: string | string[],
	reading: string | string[],
	pos: string[],
	glosses: string[],
	{ common = true, misc = [] as string[] } = {}
): DictionaryEntry {
	const forms = (v: string | string[]) =>
		[v].flat().map((text) => ({ text, common, tags: [] as string[] }));
	return {
		id,
		common,
		kanji: forms(spelling),
		kana: forms(reading),
		senses: [{ pos, misc, glosses }]
	};
}

export function card(
	target: string,
	reading: string,
	gloss: string,
	forms: string[] = []
): WordCard {
	return {
		ok: true,
		type: 'word',
		target,
		reading,
		rule: 'A rule.',
		modelSentences: ['これは文です。', 'これも文です。'],
		senses: [{ id: 1, gloss, example: `${target}の例です。` }],
		forms,
		lessCommonSenses: 0
	};
}

/** Deterministic "random" numbers, so a test sees the same shuffle each run. */
export function seeded(seed = 1): Rng {
	let state = seed;
	return () => {
		state = (state * 48271) % 2147483647;
		return (state - 1) / 2147483646;
	};
}
