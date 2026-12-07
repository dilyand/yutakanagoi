<script lang="ts">
	import type { LearnerResponse } from '$lib/target-practice/flags';
	import { gradeReading } from '$lib/target-practice/word/reading-items';
	import type { ReadingItem } from '$lib/target-practice/word/reading-items';
	import type { ResultInput } from '$lib/target-practice/word/session';
	import JaText from '../JaText.svelte';

	// One reading item: one attempt, graded here (design doc §0.4). There is no
	// "Show reading" on these. An answer typed with kanji in it is the keyboard
	// converting, so it is not an attempt.
	let {
		item,
		onDone,
		onReport
	}: {
		item: ReadingItem;
		onDone: (result: ResultInput) => void;
		/** Tells the flag button what was answered, so a flag carries it. */
		onReport: (response: LearnerResponse) => void;
	} = $props();

	const INSTRUCTIONS = {
		type: 'Type the reading in kana.',
		pick: 'How is this read?',
		spell: 'Which spelling is it?'
	};

	let answer = $state('');
	let chosen = $state<number | null>(null);
	let kanjiNote = $state(false);
	let finished = $state<ResultInput | null>(null);

	function finish(result: ResultInput) {
		finished = result;
		onReport({ answer: result.answer, outcome: result.outcome, attempts: 1 });
	}

	function submit() {
		const text = answer.trim();
		if (!text || finished) return;
		const verdict = gradeReading(item, text);
		kanjiNote = verdict === 'has_kanji';
		if (verdict !== 'has_kanji') finish({ outcome: verdict, answer: text });
	}

	function choose(index: number) {
		chosen = index;
		const option = item.options[index];
		finish({
			outcome: option.correct ? 'correct' : 'wrong',
			answer: option.text,
			feedback: option.correct ? undefined : option.why
		});
	}
</script>

<p class="tp-instruction">{INSTRUCTIONS[item.kind]}</p>
<p class="tp-sentence"><JaText text={item.prompt} /></p>
{#if item.note}<p class="subtitle">{item.note}</p>{/if}
{#if item.gloss}<p class="tp-cue">{item.gloss}</p>{/if}

{#if item.kind === 'type'}
	<div class="field">
		<input
			type="text"
			lang="ja"
			autocomplete="off"
			autocapitalize="off"
			spellcheck="false"
			aria-label="Your answer"
			bind:value={answer}
			disabled={finished !== null}
			onkeydown={(e) => e.key === 'Enter' && !e.isComposing && submit()}
		/>
	</div>
	{#if kanjiNote && !finished}
		<p class="hint-line">Type it in kana, without converting to kanji.</p>
	{/if}
{:else}
	<div class="tp-options">
		{#each item.options as option, i (i)}
			<button
				type="button"
				class="tp-option"
				class:tp-option--correct={finished !== null && option.correct}
				class:tp-option--wrong={chosen === i && !option.correct}
				disabled={finished !== null}
				onclick={() => choose(i)}
			>
				<JaText text={option.text} />
			</button>
		{/each}
	</div>
{/if}

{#if finished}
	{#if finished.outcome === 'correct'}
		<div class="feedback-card feedback-card--correct">
			<span class="feedback-card__icon" aria-hidden="true">✓</span>Correct.
		</div>
	{:else}
		<div class="feedback-card feedback-card--incorrect">
			<span class="feedback-card__icon" aria-hidden="true">✕</span>
			{#if finished.answer}<p class="tp-note">
					You answered: <JaText text={finished.answer} />
				</p>{/if}
			<p class="tp-note">Answer: <JaText text={item.answer} /></p>
			{#if finished.feedback}<p class="tp-note">{finished.feedback}</p>{/if}
		</div>
	{/if}
	<button class="button-primary" onclick={() => onDone(finished!)}>Next</button>
{:else if item.kind === 'type'}
	<button class="button-primary" onclick={submit} disabled={answer.trim() === ''}>Check</button>
	<button type="button" onclick={() => finish({ outcome: 'wrong', answer: '' })}>Show answer</button
	>
{/if}
