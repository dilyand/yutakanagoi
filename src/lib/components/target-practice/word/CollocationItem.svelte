<script lang="ts">
	import type { LearnerResponse } from '$lib/target-practice/flags';
	import { gradeCollocation } from '$lib/target-practice/word/partner-items';
	import type { CollocationItem } from '$lib/target-practice/word/partner-items';
	import type { ResultInput } from '$lib/target-practice/word/session';
	import JaText from '../JaText.svelte';

	// One collocation item (design doc §0.3): which partner fills the gap to make
	// the phrase mean what the prompt says. One attempt, graded here. Every option
	// is a real partner, so a miss teaches the one that was picked.
	let {
		item,
		onDone,
		onReport
	}: {
		item: CollocationItem;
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
		const correct = gradeCollocation(item, index);
		onReport({
			answer: item.options[index].text,
			outcome: correct ? 'correct' : 'wrong',
			attempts: 1
		});
	}

	function result(): ResultInput {
		const option = picked!;
		return option.correct
			? { outcome: 'correct', answer: option.text }
			: {
					outcome: 'wrong',
					answer: option.text,
					feedback: `${option.phrase.text} means “${option.meaning}”.`
				};
	}
</script>

<p class="tp-instruction">Which word fills the gap to mean “{item.meaning}”?</p>
<p class="tp-sentence">
	<span class="ja-text" lang="ja">{item.frame.text}</span>
	{#if showReading}<span class="ja-kana" lang="ja">{item.frame.kana}</span>{/if}
</p>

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
			<p class="tp-note">
				You picked: <JaText text={picked.phrase.text} /> means “{picked.meaning}”.
			</p>
		</div>
	{/if}
	<p class="tp-sentence"><JaText text={right.phrase.text} focus={right.text} /></p>
	<span class="ja-kana" lang="ja">{right.phrase.kana}</span>
	<p class="tp-cue">{right.meaning}</p>
	<button class="button-primary" onclick={() => onDone(result())}>Next</button>
{/if}
