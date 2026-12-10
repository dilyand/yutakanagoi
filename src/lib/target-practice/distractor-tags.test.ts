import { describe, expect, it } from 'vitest';
import { allowedTagNames, isRequiredTag, parseTag, tagProblem, TYPE_TAGS } from './distractor-tags';
import { TARGET_TYPES } from './types';

describe('parseTag', () => {
	it('splits name and param on the first colon only', () => {
		expect(parseTag('other_compound:解説')).toEqual({ name: 'other_compound', param: '解説' });
		expect(parseTag('misread_similar_pattern:ても〜なくても')).toEqual({
			name: 'misread_similar_pattern',
			param: 'ても〜なくても'
		});
		expect(parseTag('context')).toEqual({ name: 'context' });
		expect(parseTag('a:b:c')).toEqual({ name: 'a', param: 'b:c' });
	});
});

describe('tag tables', () => {
	it('every phase-based type has at least one required tag', () => {
		for (const t of TARGET_TYPES.filter((t) => t !== 'word')) {
			expect(TYPE_TAGS[t].required.length).toBeGreaterThan(0);
		}
	});

	it('gives a Word only the generic tags (it has its own session)', () => {
		expect(allowedTagNames('word')).toEqual(['context', 'opposite', 'unrelated']);
	});

	it('generic tags are allowed everywhere', () => {
		for (const t of TARGET_TYPES) {
			for (const g of ['context', 'opposite', 'unrelated']) {
				expect(allowedTagNames(t)).toContain(g);
			}
		}
	});

	it("rejects another type's required tag", () => {
		expect(tagProblem('word', 'wrong_side')).toMatch(/not allowed for word/);
		expect(tagProblem('contrast', 'other_reading')).toMatch(/not allowed for contrast/);
	});

	it('accepts a tag with or without a param', () => {
		expect(tagProblem('kanji', 'other_compound')).toBeNull();
		expect(tagProblem('kanji', 'other_compound:解説')).toBeNull();
	});

	it('knows which tags satisfy the Understand requirement', () => {
		expect(isRequiredTag('kanji', 'other_reading')).toBe(true);
		expect(isRequiredTag('kanji', 'lookalike')).toBe(false);
		expect(isRequiredTag('grammar', 'context')).toBe(false);
	});
});
