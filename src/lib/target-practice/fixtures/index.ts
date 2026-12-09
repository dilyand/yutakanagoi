import { contrastKimeruKimaru } from './contrast-kimeru-kimaru';
import { grammarKakadouka } from './grammar-kakadouka';
import { kanjiKai } from './kanji-kai';
import { setPhraseOtsukaresama } from './set-phrase-otsukaresama';
import { wordKibishii } from './word-kibishii';
import type { Fixture } from './build';

export type { Fixture } from './build';
export { contrastKimeruKimaru, grammarKakadouka, kanjiKai, setPhraseOtsukaresama, wordKibishii };

/**
 * The Appendix A sessions that still have phase items: golden fixtures for the validators and
 * eval cases for prompt tuning. `wordKibishii` is a card only (a Word has its own session).
 */
export const allFixtures: Fixture[] = [
	grammarKakadouka,
	contrastKimeruKimaru,
	kanjiKai,
	setPhraseOtsukaresama
];
