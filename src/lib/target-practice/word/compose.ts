import { normalizeAnswer } from '../normalize';
import type { Dropped } from './sense-items';
import { TILE_COUNT } from './tile-items';
import type { TileCandidate, TileItem } from './tile-items';
import { TRANSLATE_COUNT } from './translate-items';
import type { TranslateCandidate, TranslateItem } from './translate-items';

/**
 * Tiles and translate are written in one request and checked in one: what the
 * checker's answers do to the candidates, and how the survivors become sets.
 */

export type ComposeCandidate = TileCandidate | TranslateCandidate;

/** The checker's verdict on the item it was given as number `item` (from 1). */
export interface ComposeChecked {
	item: number;
	natural: boolean;
	faithful: boolean;
	/** Tiles: the pieces alone point to one meaning. True for translate. */
	oneMeaning: boolean;
	/** Numbers (from 1) of the other versions that are not acceptable. */
	badVersions: number[];
	note: string;
}

/**
 * Keeps what the checker confirms, without the other versions it rejects; an item
 * it did not answer for is dropped.
 */
export function applyComposeChecks(
	candidates: ComposeCandidate[],
	results: ComposeChecked[]
): { kept: ComposeCandidate[]; dropped: Dropped[] } {
	const kept: ComposeCandidate[] = [];
	const dropped: Dropped[] = [];
	candidates.forEach((candidate, i) => {
		const result = results.find((r) => r.item === i + 1);
		if (!result?.natural || !result.faithful || !result.oneMeaning) {
			dropped.push({
				n: candidate.n,
				reason: result
					? `checker: natural ${result.natural}, faithful ${result.faithful}, one meaning ${result.oneMeaning} (${result.note})`
					: 'checker: no answer'
			});
			return;
		}
		const bad = new Set(
			candidate.versions.filter((_, v) => result.badVersions.includes(v + 1)).map(normalizeAnswer)
		);
		const accepted = candidate.item.accepted.filter((a) => !bad.has(normalizeAnswer(a)));
		kept.push({ ...candidate, item: { ...candidate.item, accepted } } as ComposeCandidate);
	});
	return { kept, dropped };
}

export interface ComposeSet {
	tiles: { items: TileItem[]; spares: TileItem[] };
	translate: { items: TranslateItem[]; spares: TranslateItem[] };
}

function setOf<T extends TileItem | TranslateItem>(items: T[], count: number) {
	return {
		items: items.slice(0, count),
		spares: items.slice(count).map((item) => ({ ...item, spare: true }))
	};
}

export function composeSets(kept: ComposeCandidate[]): ComposeSet {
	const items = kept.map((c) => c.item);
	return {
		tiles: setOf(
			items.filter((i) => i.drill === 'tiles'),
			TILE_COUNT
		),
		translate: setOf(
			items.filter((i) => i.drill === 'translate'),
			TRANSLATE_COUNT
		)
	};
}
