<script lang="ts">
	import { brokenSentence } from '$lib/target-practice/word/fix-items';
	import { freeTask } from '$lib/target-practice/word/free-items';
	import { situationTask } from '$lib/target-practice/word/situation-items';
	import {
		rapidMisses,
		wordExtras,
		wordMisses,
		wordRapid,
		wordScore,
		wordUngraded
	} from '$lib/target-practice/word/session';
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
	let ungraded = $derived(wordUngraded(session));
	let missed = $derived(wordMisses(session));
	let rapid = $derived(wordRapid(session));
	let rapidMissed = $derived(rapidMisses(session));

	const TASKS = { type: 'Reading of', pick: 'Reading of', spell: 'Spelling of' };
	const SENSE_TASKS = { which: 'Which meaning?', says: 'What does it say?' };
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
	{#if ungraded > 0}
		<p class="subtitle">{ungraded} couldn't be checked (not scored)</p>
	{/if}
	{#if rapid}
		<p class="subtitle">Rapid round: {rapid.correct} / {rapid.total}</p>
	{/if}
	{#if session.load.collocation === 'failed'}
		<p class="subtitle">Partner questions were skipped: their phrases couldn't be written.</p>
	{/if}
	{#if session.load.fix === 'failed'}
		<p class="subtitle">Find and fix was skipped: its sentences couldn't be written.</p>
	{/if}
	{#if session.load.situation === 'failed'}
		<p class="subtitle">The situation reply was skipped: its scenario couldn't be written.</p>
	{/if}
	{#if session.load.register === 'failed'}
		<p class="subtitle">The register question was skipped: its sentences couldn't be written.</p>
	{/if}
	{#if session.load.tiles === 'failed'}
		<p class="subtitle">Tiles and translate were skipped: their sentences couldn't be written.</p>
	{/if}
	<p class="tp-rule"><strong>Takeaway:</strong> {session.card.rule}</p>
</div>

{#if missed.length > 0 || rapidMissed.length > 0}
	<div class="card">
		<h2 class="tp-title">To review</h2>
		<ul class="tp-missed">
			{#each missed as miss (miss.itemId)}
				<li>
					{#if miss.item.drill === 'sense'}
						<p class="tp-instruction">{SENSE_TASKS[miss.item.kind]}</p>
						<p><JaText text={miss.item.sentence} focus={miss.item.focus} /></p>
						<p class="subtitle">You answered: {miss.answer}</p>
						<p>Answer: {miss.item.options.find((o) => o.correct)?.text}</p>
						{#if miss.item.kind === 'which'}<p class="tp-note">{miss.item.english}</p>{/if}
					{:else if miss.item.drill === 'collocation'}
						<p class="tp-instruction">
							Which word fills the gap to mean “{miss.item.meaning}”?
						</p>
						<p><JaText text={miss.item.frame.text} /></p>
						<p class="subtitle">You answered: <JaText text={miss.answer} /></p>
						<p>
							Answer: <JaText text={miss.item.options.find((o) => o.correct)?.phrase.text ?? ''} />
						</p>
					{:else if miss.item.drill === 'tiles' || miss.item.drill === 'translate'}
						{#if miss.item.drill === 'tiles'}
							<p class="tp-instruction">Put in order</p>
						{:else}
							<p class="tp-instruction">Translate: {miss.item.english}</p>
						{/if}
						{#if miss.answer}
							<p class="subtitle">You answered: <JaText text={miss.answer} /></p>
						{/if}
						<p>Answer: <JaText text={miss.item.sentence} /></p>
						{#if miss.item.drill === 'tiles'}<p class="tp-note">{miss.item.english}</p>{/if}
					{:else if miss.item.drill === 'fix'}
						<p class="tp-instruction">Find and fix</p>
						<p>
							<JaText
								text={brokenSentence(miss.item)}
								focus={miss.item.chunks[miss.item.wrong].text}
							/>
						</p>
						{#if miss.answer}
							<p class="subtitle">You answered: <JaText text={miss.answer} /></p>
						{/if}
						<p>Answer: <JaText text={miss.item.sentence} focus={miss.item.key.text} /></p>
					{:else if miss.item.drill === 'register'}
						<p class="tp-instruction">Which sentence fits this situation?</p>
						<p class="tp-cue">{miss.item.situation}</p>
						<p class="subtitle">You answered: <JaText text={miss.answer} /></p>
						<p>Answer: <JaText text={miss.item.options.find((o) => o.correct)?.text ?? ''} /></p>
					{:else if miss.item.drill === 'situation'}
						<p class="tp-instruction">Reply to this message</p>
						<p><JaText text={miss.item.message} /></p>
						<p class="tp-note">{situationTask(miss.item)}</p>
						{#if miss.answer}
							<p class="subtitle">You answered: <JaText text={miss.answer} /></p>
						{/if}
						<p class="tp-note">One example reply: <JaText text={miss.item.examples[0]} /></p>
					{:else if miss.item.drill === 'free'}
						<p class="tp-instruction">{freeTask(miss.item)}</p>
						{#if miss.answer}
							<p class="subtitle">You answered: <JaText text={miss.answer} /></p>
						{/if}
						<p class="tp-note">One example: <JaText text={miss.item.example} /></p>
					{:else}
						<p class="tp-instruction">
							{TASKS[miss.item.kind]}
							<JaText text={miss.item.prompt} />{miss.item.gloss ? ` (${miss.item.gloss})` : ''}
						</p>
						{#if miss.answer}
							<p class="subtitle">You answered: <JaText text={miss.answer} /></p>
						{/if}
						<p>Answer: <JaText text={miss.item.answer} /></p>
					{/if}
					{#if miss.feedback}<p class="tp-note">{miss.feedback}</p>{/if}
				</li>
			{/each}
			{#each rapidMissed as a (a.phrase.text)}
				<li>
					<p class="tp-instruction">Rapid round</p>
					<p><JaText text={a.phrase.text} /></p>
					<p class="subtitle">{a.picked === null ? 'Too slow.' : `You picked: ${a.picked}`}</p>
					<p>Answer: {a.meaning}</p>
				</li>
			{/each}
		</ul>
	</div>
{/if}

<div class="card">
	<button class="button-primary" onclick={onAnotherRound}>Another round</button>
	<button onclick={onNewTarget}>New target</button>
</div>
