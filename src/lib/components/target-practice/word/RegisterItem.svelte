<script lang="ts">
	import type { LearnerResponse } from '$lib/target-practice/flags';
	import type { RegisterItem } from '$lib/target-practice/word/register-items';
	import type { ResultInput } from '$lib/target-practice/word/session';
	import JaText from '../JaText.svelte';

	// One register-fit item (design doc §0.3): an English situation and two Japanese
	// sentences that differ only in the register-bearing word; tap the one that
	// fits. One attempt, graded here. The explanation comes from the register table
	// and the word's gloss (register-items.ts), never from a model.
	let {
		item,
		onDone,
		onReport
	}: {
		item: RegisterItem;
		onDone: (result: ResultInput) => void;
		/** Tells the flag button what was answered, so a flag carries it. */
		onReport: (response: LearnerResponse) => void;
	} = $props();

	let chosen = $state<number | null>(null);
	let showReading = $state(false);

	let right = $derived(item.options.find((o) => o.correct)!);
	let picked = $derived(chosen === null ? null : item.options[chosen]);

	function choose(index: number) {
		chosen = index;
		const option = item.options[index];
		onReport({ answer: option.text, outcome: option.correct ? 'correct' : 'wrong', attempts: 1 });
	}

	function result(): ResultInput {
		const option = picked!;
		return option.correct
			? { outcome: 'correct', answer: option.text }
			: { outcome: 'wrong', answer: option.text, feedback: item.why };
	}
</script>

<p class="tp-instruction">Which sentence fits this situation?</p>
<p>{item.situation}</p>

<div class="tp-options">
	{#each item.options as option, i (i)}
		<button
			type="button"
			class="tp-option"
			class:tp-option--correct={picked !== null && option.correct}
			class:tp-option--wrong={chosen === i && !option.correct}
			disabled={picked !== null}
			onclick={() => choose(i)}
		>
			<span lang="ja">{option.text}</span>
			{#if showReading}<span class="ja-kana" lang="ja">{option.kana}</span>{/if}
		</button>
	{/each}
</div>
<span class="ja-block">
	<button type="button" class="reading-toggle" onclick={() => (showReading = !showReading)}>
		{showReading ? 'Hide reading' : 'Show reading'}
	</button>
</span>

{#if picked}
	{#if picked.correct}
		<div class="feedback-card feedback-card--correct">
			<span class="feedback-card__icon" aria-hidden="true">✓</span>Correct.
		</div>
	{:else}
		<div class="feedback-card feedback-card--incorrect">
			<span class="feedback-card__icon" aria-hidden="true">✕</span>
			<p class="tp-note">You picked: <JaText text={picked.text} /></p>
			<p class="tp-note">Answer: <JaText text={right.text} /></p>
		</div>
	{/if}
	<p class="tp-note">{item.why}</p>
	<button class="button-primary" onclick={() => onDone(result())}>Next</button>
{/if}
