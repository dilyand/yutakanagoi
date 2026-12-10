import type { SupabaseClient } from '@supabase/supabase-js';
import { logError } from '$lib/server/logger';
import { withRetry } from '$lib/server/retry';
import { cardSensesFor, foldKey } from '$lib/target-practice/dictionary';
import type { DictionaryEntry } from '$lib/target-practice/dictionary';
import type { WordCard } from '$lib/target-practice/types';
import {
	buildReadingItems,
	compoundForms,
	compoundHeads,
	hasReadingDrill,
	spellingsToCheck,
	targetForms
} from '$lib/target-practice/word/reading-items';
import type { ReadingSet, Rng } from '$lib/target-practice/word/reading-items';
import groups from './kanji-readings.json';

/**
 * The dictionary reads behind the reading drill. No model call anywhere: the
 * items come from the dictionary, the conjugation engine and the kanji readings
 * worked out ahead of time (kanji-readings.json).
 */

const ENTRY_COLUMNS = 'id, common, kanji, kana, senses';
const MAX_ENTRIES = 40;
const MAX_HOMOPHONE_ENTRIES = 300;
/** Keys per request: they travel in the URL, percent-encoded. */
const CHECK_CHUNK = 60;

// Keeps anything that is not plain script out of the array filters.
const SAFE_KEY = /^[\p{L}\p{N}]+$/u;

const keys = (list: string[]) => [...new Set(list.map(foldKey))].filter((k) => SAFE_KEY.test(k));

async function entriesFor(
	supabase: SupabaseClient,
	wanted: string[],
	{ commonOnly = false, limit = MAX_ENTRIES } = {}
): Promise<DictionaryEntry[]> {
	const lookup = keys(wanted);
	if (lookup.length === 0) return [];
	const { data, error } = await withRetry(() => {
		let query = supabase
			.from('dictionary_entries')
			.select(ENTRY_COLUMNS)
			.overlaps('lookup_keys', lookup);
		if (commonOnly) query = query.eq('common', true);
		return query.order('common', { ascending: false }).order('id').limit(limit);
	});
	if (error) throw error;
	return (data ?? []) as DictionaryEntry[];
}

/** Which of `spellings` the dictionary has as a written form of anything. */
export async function dictionaryWords(
	supabase: SupabaseClient,
	spellings: string[]
): Promise<Set<string>> {
	const wanted = keys(spellings);
	const found = new Set<string>();
	for (let from = 0; from < wanted.length; from += CHECK_CHUNK) {
		const chunk = wanted.slice(from, from + CHECK_CHUNK);
		const { data, error } = await withRetry(() =>
			supabase.from('dictionary_entries').select('lookup_keys').overlaps('lookup_keys', chunk)
		);
		if (error) throw error;
		for (const row of (data ?? []) as { lookup_keys: string[] }[]) {
			for (const key of row.lookup_keys) found.add(key);
		}
	}
	return found;
}

/**
 * The card's own dictionary entry. The card does not carry its id, so it is the
 * entry with this spelling and reading; where several have both, the one whose
 * glosses the card's senses quote.
 */
function entryFor(card: WordCard, entries: DictionaryEntry[]): DictionaryEntry | null {
	const quoted = card.senses.flatMap((s) => s.gloss.split(';').map((g) => g.trim()));
	const matches = entries
		.filter((e) => cardSensesFor(e, card.target, card.reading) !== null)
		.map((entry) => {
			const own = new Set(entry.senses.flatMap((s) => s.glosses.map((g) => g.trim())));
			return { entry, score: quoted.filter((g) => own.has(g)).length };
		})
		.sort((a, b) => b.score - a.score);
	return matches[0]?.entry ?? null;
}

/** The card's entry, and every entry written the same way: for find and fix. */
export async function wordEntries(
	supabase: SupabaseClient,
	card: WordCard
): Promise<{ entry: DictionaryEntry | null; sameSpelling: DictionaryEntry[] }> {
	const sameSpelling = await entriesFor(supabase, [card.target]);
	return { entry: entryFor(card, sameSpelling), sameSpelling };
}

/**
 * A word that is not a card: its entry (the one with this spelling and reading)
 * and every entry written the same way. For the second word in a find-and-fix sentence.
 */
export async function wordEntryFor(
	supabase: SupabaseClient,
	word: string,
	reading: string
): Promise<{ entry: DictionaryEntry | null; sameSpelling: DictionaryEntry[] }> {
	const sameSpelling = await entriesFor(supabase, [word]);
	const entry = sameSpelling.find((e) => cardSensesFor(e, word, reading) !== null) ?? null;
	return { entry, sameSpelling };
}

/** The card's dictionary entry, or null: for sense in context's word forms. */
export async function cardEntry(
	supabase: SupabaseClient,
	card: WordCard
): Promise<DictionaryEntry | null> {
	return entryFor(card, await entriesFor(supabase, [card.target]));
}

const EMPTY: ReadingSet = { items: [], spares: [] };

export async function readingSetFor(
	supabase: SupabaseClient,
	card: WordCard,
	avoid: string[] = [],
	rng: Rng = Math.random
): Promise<ReadingSet> {
	const sameSpelling = await entriesFor(supabase, [card.target]);
	const entry = entryFor(card, sameSpelling);
	if (!entry) {
		await logError('target-practice/word/reading', new Error('no matching dictionary entry'), {
			target: card.target,
			reading: card.reading
		});
		return EMPTY;
	}
	if (!hasReadingDrill(card, entry)) return EMPTY;

	const compounds = await entriesFor(supabase, compoundHeads(card));
	const forms = [
		...targetForms(
			card,
			entry,
			sameSpelling.filter((e) => e !== entry)
		),
		...compoundForms(card, compounds)
	];
	const [homophones, taken] = await Promise.all([
		entriesFor(
			supabase,
			forms.map((f) => f.base.reading),
			{ commonOnly: true, limit: MAX_HOMOPHONE_ENTRIES }
		),
		dictionaryWords(supabase, spellingsToCheck(forms, groups))
	]);
	return buildReadingItems({
		card,
		entry,
		forms,
		homophones,
		realWords: taken,
		groups,
		avoid,
		rng
	});
}
