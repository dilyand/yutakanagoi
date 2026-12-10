import type { Fixture } from './build';
import type { WordCard } from '../types';

/** A3 — Word, 厳しい. Senses: 1 strict, 2 harsh/severe, 3 tough/unlikely. */
const card: WordCard = {
	ok: true,
	type: 'word',
	target: '厳しい',
	reading: 'きびしい',
	rule: 'Ask what is being described: a person or rule (strict), weather or criticism (harsh), or a situation or chance (tough, unlikely).',
	modelSentences: ['この学校は規則が厳しい。', '社長から厳しい批判を受けた。'],
	senses: [
		{ id: 1, gloss: 'strict (people, rules)', example: '先生は厳しい。' },
		{
			id: 2,
			gloss: 'harsh, severe (weather, criticism, reality)',
			example: '厳しい寒さが続いている。'
		},
		{
			id: 3,
			gloss: 'tough, unlikely (situations, chances)',
			example: '今の状況では、合格は厳しい。'
		}
	],
	forms: [
		'厳しくない — not strict / not harsh',
		'厳しかった — was strict, was harsh, was tough',
		'厳しく — strictly, harshly (adverb: 厳しく叱る)'
	],
	lessCommonSenses: 0
};

/**
 * A card-only fixture: a Word is practised by its own session, so there are no phase items
 * (the Appendix A items for 厳しい went with the phase-based Word path). Not in `allFixtures`.
 */
export const wordKibishii: Fixture = {
	name: 'A3 word 厳しい',
	card,
	items: []
};
