import type { SupabaseClient } from '@supabase/supabase-js';
import type { WordCard } from '$lib/target-practice/types';
import { freeSetFor } from '$lib/target-practice/word/free-items';
import type { FreeSet } from '$lib/target-practice/word/free-items';
import type { Rng } from '$lib/target-practice/word/reading-items';
import { errorsFor } from './word-fix';
import { wordEntries } from './word-reading';

/**
 * The free-sentence item: dictionary reads only, no model call. A word with no
 * dictionary entry is still asked for as itself.
 */
export async function freeSetForCard(
	supabase: SupabaseClient,
	card: WordCard,
	avoid: string[] = [],
	rng: Rng = Math.random
): Promise<FreeSet> {
	const found = await wordEntries(supabase, card);
	return freeSetFor(card, found.entry, await errorsFor(supabase, card, found), avoid, rng);
}
