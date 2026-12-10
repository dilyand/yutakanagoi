<script lang="ts">
	import { ITEM_FLAG_REASONS, flagItemPayload } from '$lib/target-practice/flags';
	import type { LearnerResponse } from '$lib/target-practice/flags';
	import { targetKey } from '$lib/target-practice/lookup';
	import type { GradeInput, GradeVerdict } from '$lib/target-practice/grade';
	import { currentWordItem } from '$lib/target-practice/word/session';
	import type { ResultInput, WordSession } from '$lib/target-practice/word/session';
	import FlagButton from '../FlagButton.svelte';
	import CollocationItem from './CollocationItem.svelte';
	import FixItem from './FixItem.svelte';
	import FreeItem from './FreeItem.svelte';
	import RapidItem from './RapidItem.svelte';
	import ReadingItem from './ReadingItem.svelte';
	import RegisterItem from './RegisterItem.svelte';
	import SenseItem from './SenseItem.svelte';
	import SituationItem from './SituationItem.svelte';
	import TilesItem from './TilesItem.svelte';
	import TranslateItem from './TranslateItem.svelte';

	// The current item of a Word session, with its running count, flag and "End
	// session". All state lives in `session` (word/session.ts).
	let {
		session,
		grade,
		onResult,
		onFinish
	}: {
		session: WordSession;
		grade: (input: GradeInput) => Promise<GradeVerdict | null>;
		onResult: (result: ResultInput) => void;
		onFinish: () => void;
	} = $props();

	const BADGES = {
		sense: 'Meaning',
		reading: 'Reading',
		fix: 'Find and fix',
		tiles: 'Tiles',
		translate: 'Translate',
		register: 'Register',
		collocation: 'Partner',
		rapid: 'Rapid round',
		free: 'Your sentence',
		situation: 'Situation'
	};

	let item = $derived(currentWordItem(session));
	// Tied to the item it was given for, so the next item's flag starts clean.
	let response = $state<{ id: string; value: LearnerResponse } | null>(null);

	// A new item must not open scrolled to where the last one's Next button was.
	const toTop = (item: HTMLElement) => item.ownerDocument.defaultView?.scrollTo(0, 0);
</script>

{#if item}
	{#key `${session.round}:${session.pos}`}
		<div class="card" use:toTop>
			<div class="tp-item-head">
				<span class="badge">{BADGES[item.drill]}</span>
				<span class="subtitle">{session.pos + 1} of {session.queue.length}</span>
			</div>
			{#if item.drill === 'sense'}
				<SenseItem
					{item}
					target={session.card.target}
					onDone={onResult}
					onReport={(value) => (response = { id: item!.id, value })}
				/>
			{:else if item.drill === 'fix'}
				<FixItem
					{item}
					{grade}
					onDone={onResult}
					onReport={(value) => (response = { id: item!.id, value })}
				/>
			{:else if item.drill === 'collocation'}
				<CollocationItem
					{item}
					onDone={onResult}
					onReport={(value) => (response = { id: item!.id, value })}
				/>
			{:else if item.drill === 'rapid'}
				<RapidItem {item} targetKey={targetKey(session.card)} onDone={onResult} />
			{:else if item.drill === 'tiles'}
				<TilesItem
					{item}
					{grade}
					onDone={onResult}
					onReport={(value) => (response = { id: item!.id, value })}
				/>
			{:else if item.drill === 'translate'}
				<TranslateItem
					{item}
					{grade}
					onDone={onResult}
					onReport={(value) => (response = { id: item!.id, value })}
				/>
			{:else if item.drill === 'register'}
				<RegisterItem
					{item}
					onDone={onResult}
					onReport={(value) => (response = { id: item!.id, value })}
				/>
			{:else if item.drill === 'situation'}
				<SituationItem
					{item}
					{grade}
					onDone={onResult}
					onReport={(value) => (response = { id: item!.id, value })}
				/>
			{:else if item.drill === 'free'}
				<FreeItem
					{item}
					{grade}
					onDone={onResult}
					onReport={(value) => (response = { id: item!.id, value })}
				/>
			{:else}
				<ReadingItem
					{item}
					onDone={onResult}
					onReport={(value) => (response = { id: item!.id, value })}
				/>
			{/if}
			{#if item.drill !== 'rapid'}
				<FlagButton
					type="word"
					targetKey={targetKey(session.card)}
					phase={item.drill}
					item={flagItemPayload(item, response?.id === item.id ? response.value : null)}
					reasons={ITEM_FLAG_REASONS}
				/>
			{/if}
		</div>
	{/key}
	<p class="cancel"><button onclick={onFinish}>End session</button></p>
{:else if session.at === 'waiting'}
	<div class="card">
		<p><span class="spinner" aria-hidden="true"></span>Getting the last questions…</p>
	</div>
	<p class="cancel"><button onclick={onFinish}>End session</button></p>
{/if}
