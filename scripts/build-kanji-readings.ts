import { writeFileSync } from 'node:fs';
import { createAdminClient } from './lib/supabase-admin.ts';
import { buildReadingGroups } from '../src/lib/target-practice/word/kanji-align.ts';
import type { DictionaryEntry } from '../src/lib/target-practice/dictionary.ts';
import { withRetry } from '../src/lib/server/retry.ts';

// Works out which kanji share a reading, from the common two-kanji words in
// dictionary_entries (JMdict, CC BY-SA 4.0 — see README.md), and writes the
// result to the data file the reading drill builds its wrong options from.
// Read-only on the database. Re-run only after importing a newer dictionary.
//
// Usage: npx tsx --env-file=.env scripts/build-kanji-readings.ts

const OUT = 'src/lib/server/target-practice/kanji-readings.json';
const PAGE = 1000;

const supabase = createAdminClient();
const words: [string, string][] = [];
for (let from = 0; ; from += PAGE) {
	const { data, error } = await withRetry(() =>
		supabase
			.from('dictionary_entries')
			.select('kanji, kana')
			.eq('common', true)
			.order('id')
			.range(from, from + PAGE - 1)
	);
	if (error) throw error;
	const rows = (data ?? []) as Pick<DictionaryEntry, 'kanji' | 'kana'>[];
	for (const { kanji, kana } of rows) {
		if (kanji[0] && kana[0]) words.push([kanji[0].text, kana[0].text]);
	}
	if (rows.length < PAGE) break;
}

const groups = buildReadingGroups(words);
writeFileSync(OUT, `${JSON.stringify(groups, null, '\t')}\n`);
console.log(
	`${words.length} common words read; ${Object.keys(groups).length} readings written to ${OUT}`
);
