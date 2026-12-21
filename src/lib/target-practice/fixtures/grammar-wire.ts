import { HOST_CLASSES } from '../types';
import type { GrammarCard } from '../types';

/**
 * A Grammar card as the model sends it (also what `toModelCardResult` returns, since
 * a Grammar body is not reshaped on the way in): uses without ids, the attachment
 * table with "" for a class the pattern does not follow, every new field present.
 */
export function grammarModelBody(card: GrammarCard): Record<string, unknown> {
	const { ok: _ok, type: _type, target: _target, ...rest } = card; // eslint-disable-line @typescript-eslint/no-unused-vars
	const attachment = card.attachment;
	return {
		...rest,
		uses: card.uses.map(({ gloss, example }) => ({ gloss, example })),
		attachment: attachment
			? {
					fits: true,
					...Object.fromEntries(
						HOST_CLASSES.map((h) => [h, attachment[h] ?? { connector: '', insert: '' }])
					)
				}
			: {
					fits: false,
					...Object.fromEntries(HOST_CLASSES.map((h) => [h, { connector: '', insert: '' }]))
				},
		register: card.register ?? { level: '', medium: '' }
	};
}
