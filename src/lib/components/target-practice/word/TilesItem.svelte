<script lang="ts">
	import type { LearnerResponse } from '$lib/target-practice/flags';
	import type { GradeInput, GradeVerdict } from '$lib/target-practice/grade';
	import type { ResultInput } from '$lib/target-practice/word/session';
	import { gradeTiles, tileSentence, tilesGradeInput } from '$lib/target-practice/word/tile-items';
	import type { TileItem } from '$lib/target-practice/word/tile-items';
	import JaText from '../JaText.svelte';

	// One tiles item (design doc §0.4): no English until it is over, two tries,
	// tap to place and tap to take back (leaving a gap the next tap fills). A
	// listed order or a wrong form is settled here; any other order goes to the
	// grader.
	let {
		item,
		grade,
		onDone,
		onReport
	}: {
		item: TileItem;
		grade: (input: GradeInput) => Promise<GradeVerdict | null>;
		onDone: (result: ResultInput) => void;
		/** Tells the flag button what was answered, so a flag carries it. */
		onReport: (response: LearnerResponse) => void;
	} = $props();

	/** Pool indices in the answer row; null is the gap a taken-back tile left. */
	let row = $state<(number | null)[]>([]);
	/** The first try that failed, and what was wrong with it. */
	let tried = $state<{ answer: string; problem: string } | null>(null);
	/** Why the last Check was not a try. */
	let note = $state('');
	let usedDecoy = $state(false);
	let checking = $state(false);
	let showReading = $state(false);
	let finished = $state<{
		outcome: ResultInput['outcome'];
		answer: string;
		problem: string;
	} | null>(null);

	let placed = $derived(row.filter((i): i is number => i !== null));
	let sentence = $derived(tileSentence(item, placed).join(''));

	function place(index: number) {
		note = '';
		const gap = row.indexOf(null);
		row = gap < 0 ? [...row, index] : row.map((v, i) => (i === gap ? index : v));
	}

	function takeBack(at: number) {
		note = '';
		const next = row.map((v, i) => (i === at ? null : v));
		while (next.length > 0 && next.at(-1) === null) next.pop();
		row = next;
	}

	function finish(
		outcome: ResultInput['outcome'],
		answer: string,
		problem = '',
		graderFeedback?: string
	) {
		finished = { outcome, answer, problem };
		onReport({ answer, outcome, graderFeedback, attempts: tried ? 2 : 1 });
	}

	function miss(answer: string, problem: string, graderFeedback?: string) {
		if (tried) finish('wrong', answer, problem, graderFeedback);
		else tried = { answer, problem };
	}

	async function check() {
		if (checking || finished) return;
		const answer = sentence;
		if (answer === tried?.answer) {
			note = 'Change it before checking.';
			return;
		}
		const result = gradeTiles(item, placed);
		if (result.verdict === 'missing') note = 'Some pieces are still missing.';
		else if (result.verdict === 'correct') finish('correct', answer);
		else if (result.verdict === 'decoy') {
			usedDecoy = true;
			miss(answer, `「${result.tile}」 isn't a correct form.`);
		} else if (result.verdict === 'misplaced') {
			miss(answer, `「${result.tile}」 is not in the right place.`);
		} else {
			checking = true;
			const graded = await grade(tilesGradeInput(item, placed));
			checking = false;
			if (finished) return;
			if (graded === null) finish('neutral', answer);
			else if (graded.correct) finish('correct', answer, '', graded.feedback);
			else miss(answer, graded.feedback, graded.feedback);
		}
	}

	// The wrong form's explanation names the right one, so it waits until now.
	let why = $derived(usedDecoy ? item.decoyWhy : (finished?.problem ?? ''));

	function result(): ResultInput {
		const { outcome, answer } = finished!;
		return { outcome, answer, ...(outcome === 'wrong' && why ? { feedback: why } : {}) };
	}
</script>

<p class="tp-instruction">Put the pieces in order. Leave out any wrong forms.</p>

{#snippet face(text: string, kana: string)}
	<span class="tp-tile-text" lang="ja">{text}</span>
	{#if showReading}<span class="ja-kana" lang="ja">{kana}</span>{/if}
{/snippet}

{#if !finished}
	<div class="tp-tiles-answer" aria-label="Your sentence">
		{#each item.parts.slice(0, item.before) as part (part.text)}
			<span class="tp-tile tp-tile--given">{@render face(part.text, part.kana)}</span>
		{/each}
		{#each row as index, at (at)}
			{#if index === null}
				<span class="tp-tile tp-tile--gap" aria-label="Empty place"></span>
			{:else}
				<button
					type="button"
					class="tp-tile tp-tile--placed"
					disabled={checking}
					onclick={() => takeBack(at)}
				>
					{@render face(item.pool[index].text, item.pool[index].kana)}
				</button>
			{/if}
		{/each}
		{#each item.parts.slice(item.parts.length - item.after) as part (part.text)}
			<span class="tp-tile tp-tile--given">{@render face(part.text, part.kana)}</span>
		{/each}
	</div>
	<div class="tp-tiles-bank">
		{#each item.pool as tile, index (index)}
			{#if !placed.includes(index)}
				<button type="button" class="tp-tile" disabled={checking} onclick={() => place(index)}>
					{@render face(tile.text, tile.kana)}
				</button>
			{/if}
		{/each}
	</div>
	<span class="ja-block">
		<button type="button" class="reading-toggle" onclick={() => (showReading = !showReading)}>
			{showReading ? 'Hide reading' : 'Show reading'}
		</button>
	</span>

	{#if note}<p class="hint-line">{note}</p>{/if}
	{#if tried}<div class="feedback-card feedback-card--incorrect">{tried.problem}</div>{/if}
	<button
		class="button-primary"
		onclick={check}
		disabled={checking || placed.length === 0 || placed.length < item.pool.length - 2}
	>
		{checking ? 'Checking…' : tried ? 'Check again' : 'Check'}
	</button>
	<button
		type="button"
		disabled={checking}
		onclick={() => finish('wrong', tried?.answer ?? '', tried?.problem)}>Show answer</button
	>
{:else}
	{#if finished.outcome === 'correct'}
		<div class="feedback-card feedback-card--correct">
			<span class="feedback-card__icon" aria-hidden="true">✓</span>Correct.
		</div>
	{:else}
		<div
			class="feedback-card"
			class:feedback-card--incorrect={finished.outcome === 'wrong'}
			role="status"
		>
			{#if finished.outcome === 'neutral'}
				<p class="tp-note">Couldn't check this one.</p>
			{:else}
				<span class="feedback-card__icon" aria-hidden="true">✕</span>
			{/if}
			{#if finished.answer}<p class="tp-note">
					Your order: <JaText text={finished.answer} />
				</p>{/if}
			{#if why}<p class="tp-note">{why}</p>{/if}
		</div>
	{/if}
	<p class="tp-sentence"><JaText text={item.sentence} /></p>
	<span class="ja-kana" lang="ja">{item.kana}</span>
	<p class="tp-note">{item.english}</p>
	<button class="button-primary" onclick={() => onDone(result())}>Next</button>
{/if}
