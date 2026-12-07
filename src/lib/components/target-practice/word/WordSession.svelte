<script lang="ts">
	import { ITEM_FLAG_REASONS, flagItemPayload } from '$lib/target-practice/flags';
	import type { LearnerResponse } from '$lib/target-practice/flags';
	import { targetKey } from '$lib/target-practice/lookup';
	import { currentWordItem } from '$lib/target-practice/word/session';
	import type { ResultInput, WordSession } from '$lib/target-practice/word/session';
	import FlagButton from '../FlagButton.svelte';
	import ReadingItem from './ReadingItem.svelte';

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

	let item = $derived(currentWordItem(session));
	// Tied to the item it was given for, so the next item's flag starts clean.
	let response = $state<{ id: string; value: LearnerResponse } | null>(null);
</script>

{#if item}
	{#key `${session.round}:${session.pos}`}
		<div class="card">
			<div class="tp-item-head">
				<span class="badge">Reading</span>
				<span class="subtitle">{session.pos + 1} of {session.queue.length}</span>
			</div>
			<ReadingItem
				{item}
				onDone={onResult}
				onReport={(value) => (response = { id: item!.id, value })}
			/>
			<FlagButton
				type="word"
				targetKey={targetKey(session.card)}
				phase="reading"
				item={flagItemPayload(item, response?.id === item.id ? response.value : null)}
				reasons={ITEM_FLAG_REASONS}
			/>
		</div>
	{/key}
	<p class="cancel"><button onclick={onFinish}>End session</button></p>
{/if}
