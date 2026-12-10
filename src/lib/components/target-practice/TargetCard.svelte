<script lang="ts">
	import type { Card, WordSense } from '$lib/target-practice/types';
	import { PAGE_TITLES, SENSES_ON_MAIN_PAGE, cardPages } from '$lib/target-practice/card-pages';
	import JaText from './JaText.svelte';

	// The Notice phase (design doc §4): the confirmed card plus its model
	// sentences, ungraded, shown one section at a time so each fits on one screen.
	// The card schema carries no kana line, so these sentences have no reading
	// toggle (accepted for 3.3.0; the flag button is the error path).
	let { card }: { card: Card } = $props();

	let index = $state(0);
	let pages = $derived(cardPages(card));
	let position = $derived(Math.min(index, pages.length - 1));
	let page = $derived(pages[position]);
	let title = $derived(PAGE_TITLES[page]);
</script>

{#snippet senses(list: WordSense[], first: number)}
	<ol class="tp-senses" start={first}>
		{#each list as sense (sense.id)}
			<li>
				<strong>{sense.gloss}</strong>
				<span class="tp-sense-example"><JaText text={sense.example} /></span>
			</li>
		{/each}
	</ol>
{/snippet}

{#snippet lessCommon(count: number)}
	{#if count > 0}
		<p class="subtitle">Some less common senses are not covered.</p>
	{/if}
{/snippet}

<div class="card tp-target-card">
	<div class="tp-target-head">
		<p class="tp-target"><JaText text={card.target} /></p>
		{#if 'reading' in card}<p class="tp-target-reading"><JaText text={card.reading} /></p>{/if}
	</div>

	{#if pages.length > 1}
		<nav class="tp-card-nav" aria-label="Card sections">
			<button type="button" onclick={() => (index = position - 1)} disabled={position === 0}>
				‹ Prev
			</button>
			<span class="tp-card-position">{position + 1} / {pages.length}</span>
			<button
				type="button"
				onclick={() => (index = position + 1)}
				disabled={position === pages.length - 1}
			>
				Next ›
			</button>
		</nav>
	{/if}

	{#if page === 'compare' && card.type === 'word' && card.readingContrast}
		<p class="subtitle">Compare with <JaText text={card.readingContrast.reading} /></p>
	{:else if title}
		<p class="subtitle">{title}</p>
	{/if}

	{#if page === 'main'}
		<p class="tp-rule">{card.rule}</p>

		{#if card.type === 'grammar'}
			<dl class="tp-facts">
				<dt>Form</dt>
				<dd>{card.form}</dd>
				<dt>Use</dt>
				{#each card.uses as use (use.id)}
					<dd>{use.gloss}</dd>
				{/each}
				<dt>Watch out</dt>
				<dd>{card.watchOut}</dd>
			</dl>
		{:else if card.type === 'word'}
			{@render senses(card.senses.slice(0, SENSES_ON_MAIN_PAGE), 1)}
			{#if card.senses.length <= SENSES_ON_MAIN_PAGE}
				{@render lessCommon(card.lessCommonSenses)}
			{/if}
		{/if}
	{:else if page === 'moreSenses' && card.type === 'word'}
		{@render senses(card.senses.slice(SENSES_ON_MAIN_PAGE), SENSES_ON_MAIN_PAGE + 1)}
		{@render lessCommon(card.lessCommonSenses)}
	{:else if page === 'compare' && card.type === 'word' && card.readingContrast}
		<p class="tp-rule">{card.readingContrast.note}</p>
	{:else if page === 'forms' && card.type === 'word'}
		<ul class="tp-forms">
			{#each card.forms as entry (entry)}
				<!-- "form — gloss"; cards stored before glosses existed are just the form. -->
				{@const [form, ...gloss] = entry.split(' — ')}
				<li>
					<JaText text={form} />
					{#if gloss.length > 0}<span class="tp-form-gloss">— {gloss.join(' — ')}</span>{/if}
				</li>
			{/each}
		</ul>
	{:else if page === 'sentences'}
		<ul class="tp-model-sentences">
			{#each card.modelSentences as sentence (sentence)}
				<li><JaText text={sentence} /></li>
			{/each}
		</ul>
	{/if}
</div>
