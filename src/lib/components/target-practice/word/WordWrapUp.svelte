<script lang="ts">
	import { wordExtras, wordMisses, wordScore } from '$lib/target-practice/word/session';
	import type { WordSession } from '$lib/target-practice/word/session';
	import JaText from '../JaText.svelte';

	// One total score (comebacks left out, and counted on their own line), the card's rule as the takeaway, each
	// miss with the task, both answers and why, and where to go next.
	let {
		session,
		onAnotherRound,
		onNewTarget
	}: {
		session: WordSession;
		onAnotherRound: () => void;
		onNewTarget: () => void;
	} = $props();

	let score = $derived(wordScore(session));
	let extras = $derived(wordExtras(session));
	let missed = $derived(wordMisses(session));

	const TASKS = { type: 'Reading of', pick: 'Reading of', spell: 'Spelling of' };
</script>

<div class="card">
	<h2 class="tp-title">{session.finishedEarly ? 'Session ended' : 'Session complete'}</h2>
	{#if score.total === 0}
		<p class="subtitle">No items were answered.</p>
	{:else}
		<p>{score.correct} / {score.total} correct</p>
	{/if}
	{#if extras.total > 0}
		<p class="subtitle">
			Plus {extras.total}
			{extras.total === 1 ? 'extra item after a miss' : 'extra items after misses'}: {extras.correct}
			correct (not scored)
		</p>
	{/if}
	<p class="tp-rule"><strong>Takeaway:</strong> {session.card.rule}</p>
</div>

{#if missed.length > 0}
	<div class="card">
		<h2 class="tp-title">To review</h2>
		<ul class="tp-missed">
			{#each missed as miss (miss.itemId)}
				<li>
					<p class="tp-instruction">
						{TASKS[miss.item.kind]}
						<JaText text={miss.item.prompt} />{miss.item.gloss ? ` (${miss.item.gloss})` : ''}
					</p>
					{#if miss.answer}
						<p class="subtitle">You answered: <JaText text={miss.answer} /></p>
					{/if}
					<p>Answer: <JaText text={miss.item.answer} /></p>
					{#if miss.feedback}<p class="tp-note">{miss.feedback}</p>{/if}
				</li>
			{/each}
		</ul>
	</div>
{/if}

<div class="card">
	<button class="button-primary" onclick={onAnotherRound}>Another round</button>
	<button onclick={onNewTarget}>New target</button>
</div>
