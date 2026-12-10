import { apiGet, apiPost } from './api-client';
import type { FlagRequest } from '$lib/target-practice/flags';
import type { GenerateResponse, GenerationStage } from '$lib/target-practice/generation';
import type { GradeInput, GradeResponse } from '$lib/target-practice/grade';
import type { CandidatesResponse, CardResponse, RecentTarget } from '$lib/target-practice/lookup';
import type { Card, TargetType, WordCard } from '$lib/target-practice/types';
import type { ComposeSet } from '$lib/target-practice/word/compose';
import type { FixSet } from '$lib/target-practice/word/fix-items';
import type { PartnerSet } from '$lib/target-practice/word/partner-items';
import type { FreeSet } from '$lib/target-practice/word/free-items';
import type { ReadingSet } from '$lib/target-practice/word/reading-items';
import type { RegisterSet } from '$lib/target-practice/word/register-items';
import type { SituationSet } from '$lib/target-practice/word/situation-items';
import type { SenseSet } from '$lib/target-practice/word/sense-items';

/**
 * Typed wrappers over the /api/target routes (design doc §11). A usage-cap or
 * kill-switch hit comes back as a normal `{ status: 'limit' }` response, not an
 * error, so callers branch on `status` instead of catching.
 */

export function lookupCandidates(type: TargetType, input: string): Promise<CandidatesResponse> {
	return apiPost('/api/target/lookup/candidates', { type, input });
}

export function lookupCard(body: {
	type: TargetType;
	target: string;
	reading?: string;
	gloss?: string;
	entryId?: number;
}): Promise<CardResponse> {
	return apiPost('/api/target/lookup/card', body);
}

export async function fetchRecents(): Promise<RecentTarget[]> {
	const { recents } = await apiGet<{ recents: RecentTarget[] }>('/api/target/history');
	return recents;
}

export function deleteRecent(type: TargetType, targetKey: string): Promise<{ ok: true }> {
	return apiPost('/api/target/history/delete', { type, targetKey });
}

export function generate(body: {
	stage: GenerationStage;
	type: TargetType;
	card: Card;
	retry?: boolean;
	avoid?: string[];
}): Promise<GenerateResponse> {
	return apiPost('/api/target/generate', body);
}

export function grade(type: TargetType, card: Card, items: GradeInput[]): Promise<GradeResponse> {
	return apiPost('/api/target/grade', { type, card, items });
}

/** The Word session's sense in context items: written and checked by models. */
export function wordSense(card: WordCard, avoid: string[]): Promise<SenseSet> {
	return apiPost('/api/target/word/sense', { card, avoid });
}

/** The Word session's find-and-fix sentences: written and checked by models. */
export function wordFix(card: WordCard, avoid: string[]): Promise<FixSet> {
	return apiPost('/api/target/word/fix', { card, avoid });
}

/** The Word session's tiles and translate sentences: written and checked together. */
export function wordCompose(card: WordCard, avoid: string[]): Promise<ComposeSet> {
	return apiPost('/api/target/word/compose', { card, avoid });
}

/** The Word session's situation reply: a scenario written and checked by models. */
export function wordSituation(card: WordCard, avoid: string[]): Promise<SituationSet> {
	return apiPost('/api/target/word/situation', { card, avoid });
}

/** The Word session's register-fit question (only for a word with a register tag): written and checked by models. */
export function wordRegister(card: WordCard, avoid: string[]): Promise<RegisterSet> {
	return apiPost('/api/target/word/register', { card, avoid });
}

/** The Word session's collocation and rapid-round items: written and checked together. */
export function wordPartners(card: WordCard, avoid: string[]): Promise<PartnerSet> {
	return apiPost('/api/target/word/partners', { card, avoid });
}

/** The Word session's reading items and free-sentence item: built from the dictionary, no model call. */
export function wordReading(
	card: WordCard,
	avoid: string[]
): Promise<ReadingSet & { free: FreeSet }> {
	return apiPost('/api/target/word/reading', { card, avoid });
}

export function sendFlag(flag: FlagRequest): Promise<{ ok: true }> {
	return apiPost('/api/target/flag', flag);
}
