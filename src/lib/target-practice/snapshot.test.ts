import { describe, expect, it } from 'vitest';
import { grammarKakadouka } from './fixtures';
import { wordKibishii } from './fixtures/word-kibishii';
import { newSession } from './session';
import { SNAPSHOT_TTL_MS, isResumable, parseSnapshot, toSnapshot } from './snapshot';
import { BUILT_TYPES, GUIDANCE, isBuilt } from './input-guidance';
import { TARGET_TYPES } from './types';
import type { WordCard } from './types';
import { newWordSession } from './word/session';
import { validateTargetInput } from './input-validation';

const state = newSession(grammarKakadouka.card);

describe('snapshot', () => {
	it('round-trips for the same user within the TTL', () => {
		const raw = toSnapshot(state, 7, 1_000);
		expect(parseSnapshot(raw, 7, 1_000 + SNAPSHOT_TTL_MS)).toEqual(state);
	});

	it('is not offered when stale, for another user, or malformed', () => {
		const raw = toSnapshot(state, 7, 1_000);
		expect(parseSnapshot(raw, 7, 1_001 + SNAPSHOT_TTL_MS)).toBeNull();
		expect(parseSnapshot(raw, 8, 1_000)).toBeNull();
		expect(parseSnapshot('{nope', 7)).toBeNull();
		expect(parseSnapshot(null, 7)).toBeNull();
		expect(
			parseSnapshot(JSON.stringify({ v: 1, userId: 7, savedAt: 1, state: {} }), 7, 2)
		).toBeNull();
	});

	it('rejects a snapshot whose card no longer validates', () => {
		const bad = JSON.parse(toSnapshot(state, 7, 1_000));
		bad.state.card.rule = '';
		expect(parseSnapshot(JSON.stringify(bad), 7, 1_000)).toBeNull();
	});

	it('a finished session is not resumable', () => {
		expect(isResumable(state)).toBe(true);
		expect(isResumable({ ...state, at: 'done' })).toBe(false);
	});
});

describe('word snapshot', () => {
	const word = newWordSession(wordKibishii.card as WordCard);

	it('round-trips a Word session', () => {
		expect(parseSnapshot(toSnapshot(word, 7, 1_000), 7, 1_000)).toEqual(word);
		expect(isResumable({ ...word, at: 'done' })).toBe(false);
	});

	it('rejects one with a missing list, and a Word saved by the phase-based session', () => {
		const bad = JSON.parse(toSnapshot(word, 7, 1_000));
		delete bad.state.queue;
		expect(parseSnapshot(JSON.stringify(bad), 7, 1_000)).toBeNull();
		const old = toSnapshot(newSession(wordKibishii.card), 7, 1_000);
		expect(parseSnapshot(old, 7, 1_000)).toBeNull();
	});
});

describe('input guidance', () => {
	it('has guidance for every type, and only word is offered', () => {
		for (const t of TARGET_TYPES) expect(GUIDANCE[t].chips.length).toBeGreaterThan(0);
		expect([...BUILT_TYPES]).toEqual(['word']);
		expect(isBuilt('grammar')).toBe(false);
		expect(isBuilt('kanji')).toBe(false);
	});

	it('every example chip passes local validation for its type', () => {
		for (const t of TARGET_TYPES) {
			for (const chip of GUIDANCE[t].chips) {
				expect(validateTargetInput(t, chip), `${t}: ${chip}`).toMatchObject({ ok: true });
			}
		}
	});
});
