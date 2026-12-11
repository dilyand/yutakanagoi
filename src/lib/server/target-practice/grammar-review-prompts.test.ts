import { describe, expect, it } from 'vitest';
import { grammarKakadouka } from '$lib/target-practice/fixtures';
import type { GrammarCard } from '$lib/target-practice/types';
import { grammarReviewPrompt } from './grammar-review-prompts';

const card = grammarKakadouka.card as GrammarCard;

describe('grammarReviewPrompt', () => {
	const { system, user } = grammarReviewPrompt(card);

	it('shows the card as numbered lists and the attachment as built sentences, inside untrusted tags', () => {
		expect(user).toContain('<untrusted');
		expect(user).toContain('1. Embeds a yes/no question');
		expect(user).toContain('2. 〜か否か');
		expect(user).toContain('verb (plain): 食べるかどうか / 食べたかどうか');
		expect(user).toContain('Register: neutral, both');
	});

	it('is written to doubt, and says what a disputed part costs', () => {
		expect(system).toContain('with any real doubt, set ok to false');
		expect(system).toContain('ONLY be read as that use');
	});

	it('says so plainly when a part is empty', () => {
		const bare = grammarReviewPrompt({
			...card,
			attachment: null,
			register: null,
			variants: [],
			restrictions: []
		});
		expect(bare.user).toContain('(none given)');
		expect(bare.user).toContain('Restrictions:\n(none)');
	});
});

describe('grammarReviewPrompt: model sentences', () => {
	const { system } = grammarReviewPrompt(grammarKakadouka.card as GrammarCard);

	it('asks for one verdict per model sentence, not for the core to cover them', () => {
		expect(system).toContain('"modelSentences": one verdict per sentence');
		expect(system).toContain('merely not the most natural');
		expect(system).not.toContain('and the model sentences are correct');
	});
});

describe('grammarReviewPrompt: form line', () => {
	const { system } = grammarReviewPrompt(grammarKakadouka.card as GrammarCard);

	it('asks for a verdict on the form line, and a correction only when sure', () => {
		expect(system).toContain('"formSound"');
		expect(system).toContain('"formFix"');
		expect(system).toContain('when you are sure of the right line');
		expect(system).toContain('except the form line');
	});
});
