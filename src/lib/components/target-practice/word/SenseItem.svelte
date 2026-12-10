<script lang="ts">
	import type { LearnerResponse } from '$lib/target-practice/flags';
	import type { SenseItem } from '$lib/target-practice/word/sense-items';
	import type { ResultInput } from '$lib/target-practice/word/session';
	import JaText from '../JaText.svelte';

	// One sense in context item: one attempt, graded here (design doc §0.4). The
	// sentence's reading is behind "Show reading", before and after answering.
	let {
		item,
		target,
		onDone,
		onReport
	}: {
		item: SenseItem;
		target: string;
		onDone: (result: ResultInput) => void;
		/** Tells the flag button what was answered, so a flag carries it. */
		onReport: (response: LearnerResponse) => void;
	} = $props();

	let chosen = $state<number | null>(null);
	let answer = $derived(item.options.find((o) => o.correct)?.text ?? '');
	let result = $derived.by((): ResultInput | null => {
		if (chosen === null) return null;
		const option = item.options[chosen];
		return {
			outcome: option.correct ? 'correct' : 'wrong',
			answer: option.text,
			feedback: option.correct ? undefined : option.why
		};
	});

	function choose(index: number) {
		chosen = index;
		const option = item.options[index];
		onReport({ answer: option.text, outcome: option.correct ? 'correct' : 'wrong', attempts: 1 });
	}
</script>

<p class="tp-instruction">
	{#if item.kind === 'which'}
		Which meaning of <JaText text={target} /> is used here?
	{:else}
		What does this sentence say?
	{/if}
</p>
<p class="tp-sentence"><JaText text={item.sentence} kana={item.kana} focus={item.focus} /></p>

<div class="tp-options">
	{#each item.options as option, i (i)}
		<button
			type="button"
			class="tp-option"
			class:tp-option--correct={result !== null && option.correct}
			class:tp-option--wrong={chosen === i && !option.correct}
			disabled={result !== null}
			onclick={() => choose(i)}
		>
			{option.text}
		</button>
	{/each}
</div>

{#if result}
	{#if result.outcome === 'correct'}
		<div class="feedback-card feedback-card--correct">
			<span class="feedback-card__icon" aria-hidden="true">✓</span>Correct.
		</div>
	{:else}
		<div class="feedback-card feedback-card--incorrect">
			<span class="feedback-card__icon" aria-hidden="true">✕</span>
			<p class="tp-note">You answered: {result.answer}</p>
			<p class="tp-note">Answer: {answer}</p>
			{#if result.feedback}<p class="tp-note">{result.feedback}</p>{/if}
		</div>
	{/if}
	{#if item.kind === 'which'}<p class="tp-cue">{item.english}</p>{/if}
	<button class="button-primary" onclick={() => onDone(result!)}>Next</button>
{/if}
