<script lang="ts">
	import { ITEM_FLAG_REASONS, flagItemPayload } from '$lib/target-practice/flags';
	import type { LearnerResponse } from '$lib/target-practice/flags';
	import { targetKey } from '$lib/target-practice/lookup';
	import { currentWordItem } from '$lib/target-practice/word/session';
	import type { ResultInput, WordSession } from '$lib/target-practice/word/session';
	import FlagButton from '../FlagButton.svelte';
	import ReadingItem from './ReadingItem.svelte';
	import SenseItem from './SenseItem.svelte';

	// The current item of a Word session, with its running count, flag and "End
	// session". All state lives in `session` (word/session.ts).
	let {
		session,
		onResult,
		onFinish
	}: {
		session: WordSession;
		onResult: (result: ResultInput) => void;
		onFinish: () => void;
	} = $props();

	const BADGES = { sense: 'Meaning', reading: 'Reading' };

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
			{:else}
				<ReadingItem
					{item}
					onDone={onResult}
					onReport={(value) => (response = { id: item!.id, value })}
				/>
			{/if}
			<FlagButton
				type="word"
				targetKey={targetKey(session.card)}
				phase={item.drill}
				item={flagItemPayload(item, response?.id === item.id ? response.value : null)}
				reasons={ITEM_FLAG_REASONS}
			/>
		</div>
	{/key}
	<p class="cancel"><button onclick={onFinish}>End session</button></p>
{/if}
