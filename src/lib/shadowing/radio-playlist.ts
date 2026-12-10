/** Structural subset of the server's ChunkLibraryEntry — kept local so this stays a pure, client-importable module. */
export interface RadioLibraryEntry {
	chunkId: string;
}

/**
 * The full-library listening order for radio mode: every chunk exactly
 * once, least-listened first. Chunks with no entry in `listenCounts` have
 * never been listened to (0). Chunks with equal counts come in a random
 * order (a Fisher-Yates shuffle, then a stable sort by count), so a fresh
 * library doesn't always start with the same clip.
 *
 * Independent of the shadowing drill: nothing here reads drill progress.
 * `random` is injectable for tests.
 */
export function orderRadioPlaylist(
	library: RadioLibraryEntry[],
	listenCounts: ReadonlyMap<string, number>,
	random: () => number = Math.random
): string[] {
	const ids = library.map((entry) => entry.chunkId);
	for (let i = ids.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		[ids[i], ids[j]] = [ids[j], ids[i]];
	}
	// Array.prototype.sort is stable, so the shuffle survives within a count.
	return ids.sort((a, b) => (listenCounts.get(a) ?? 0) - (listenCounts.get(b) ?? 0));
}
