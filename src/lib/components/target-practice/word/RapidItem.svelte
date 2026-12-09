<script lang="ts">
	import { onDestroy } from 'svelte';
	import { ITEM_FLAG_REASONS } from '$lib/target-practice/flags';
	import type { RapidAnswer, RapidItem } from '$lib/target-practice/word/partner-items';
	import type { ResultInput } from '$lib/target-practice/word/session';
	import FlagButton from '../FlagButton.svelte';
	import JaText from '../JaText.svelte';

	// The rapid round (design doc §0.4): short phrases, two meanings each, a few
	// seconds to pick. No feedback until the end; running out of time is a miss. The
	// bar pauses while the page is in the background. The round is not part of the
	// session's score; the end list has every phrase, misses first, and a flag for each.
	let {
		item,
		targetKey,
		onDone
	}: {
		item: RapidItem;
		targetKey: string;
		onDone: (result: ResultInput) => void;
	} = $props();

	/** Time to pick a meaning; a guess, to tune once it has been tried. */
	const SECONDS = 5;

	let stage = $state<'start' | 'play' | 'end'>('start');
	let index = $state(0);
	let answers = $state<RapidAnswer[]>([]);
	let paused = $state(false);

	let timer: ReturnType<typeof setTimeout> | undefined;
	let remaining = SECONDS * 1000;
	let startedAt = 0;

	let entry = $derived(item.entries[index]);

	function run() {
		clearTimeout(timer);
		startedAt = performance.now();
		timer = setTimeout(() => answer(null), remaining);
	}

	function begin() {
		stage = 'play';
		index = 0;
		answers = [];
		remaining = SECONDS * 1000;
		run();
	}

	function answer(picked: number | null) {
		clearTimeout(timer);
		const e = item.entries[index];
		answers = [
			...answers,
			{
				phrase: e.phrase,
				meaning: e.meaning,
				picked: picked === null ? null : e.options[picked],
				correct: picked === e.correct
			}
		];
		if (index + 1 < item.entries.length) {
			index += 1;
			remaining = SECONDS * 1000;
			run();
		} else stage = 'end';
	}

	function visibility() {
		if (stage !== 'play') return;
		if (document.hidden) {
			clearTimeout(timer);
			remaining = Math.max(0, remaining - (performance.now() - startedAt));
			paused = true;
		} else {
			paused = false;
			run();
		}
	}

	onDestroy(() => clearTimeout(timer));

	let score = $derived(answers.filter((a) => a.correct).length);
	let ordered = $derived([
		...answers.filter((a) => !a.correct),
		...answers.filter((a) => a.correct)
	]);
</script>

<svelte:document onvisibilitychange={visibility} />

{#if stage === 'start'}
	<p class="tp-instruction">Rapid round</p>
	<p class="tp-cue">
		{item.entries.length} phrases. Pick what each one means before the bar runs out.
	</p>
	<button class="button-primary" onclick={begin}>Start</button>
{:else if stage === 'play'}
	{#key index}
		<div class="tp-timer" aria-hidden="true">
			<div
				class="tp-timer__bar"
				class:tp-timer__bar--paused={paused}
				style:animation-duration="{SECONDS}s"
			></div>
		</div>
	{/key}
	<p class="subtitle">{index + 1} / {item.entries.length}</p>
	<p class="tp-sentence"><JaText text={entry.phrase.text} /></p>
	<div class="tp-options">
		{#each entry.options as option, i (i)}
			<button type="button" class="tp-option" onclick={() => answer(i)}>{option}</button>
		{/each}
	</div>
{:else}
	<p class="tp-instruction">Rapid round: {score} / {answers.length}</p>
	<ul class="tp-missed">
		{#each ordered as a (a.phrase.text)}
			<li>
				<p class="tp-sentence"><JaText text={a.phrase.text} /></p>
				<span class="ja-kana" lang="ja">{a.phrase.kana}</span>
				<p class="tp-note">{a.meaning}</p>
				{#if !a.correct}
					<p class="subtitle">{a.picked === null ? 'Too slow.' : `You picked: ${a.picked}`}</p>
				{/if}
				<FlagButton
					type="word"
					{targetKey}
					phase="rapid"
					item={{ phrase: a.phrase.text, meaning: a.meaning, picked: a.picked }}
					reasons={ITEM_FLAG_REASONS}
				/>
			</li>
		{/each}
	</ul>
	<button
		class="button-primary"
		onclick={() =>
			onDone({
				outcome: score === answers.length ? 'correct' : 'wrong',
				answer: '',
				rapid: answers
			})}>Next</button
	>
{/if}
