<script lang="ts">
	import type { LearnerResponse } from '$lib/target-practice/flags';
	import type { GradeInput, GradeVerdict } from '$lib/target-practice/grade';
	import {
		checkSituationReply,
		situationGradeInput,
		situationTask
	} from '$lib/target-practice/word/situation-items';
	import type { SituationItem } from '$lib/target-practice/word/situation-items';
	import type { ResultInput } from '$lib/target-practice/word/session';
	import JaText from '../JaText.svelte';
	import RevisedAnswer from './RevisedAnswer.svelte';
	import type { Precheck } from './RevisedAnswer.svelte';

	// Situation reply (design doc §0.3): a message in Japanese, an English line for what
	// to get across, and the learner's reply. A reply without the word is not a try.
	let {
		item,
		grade,
		onDone,
		onReport
	}: {
		item: SituationItem;
		grade: (input: GradeInput) => Promise<GradeVerdict | null>;
		onDone: (result: ResultInput) => void;
		onReport: (response: LearnerResponse) => void;
	} = $props();

	function precheck(text: string): Precheck {
		const verdict = checkSituationReply(item, text);
		if (verdict === 'short') return { kind: 'note', note: 'Write your reply in Japanese.' };
		if (verdict === 'missing_word') {
			return { kind: 'note', note: `This doesn't use ${item.target}.` };
		}
		return { kind: 'ok' };
	}
</script>

<RevisedAnswer
	{precheck}
	gradeInput={(text) => situationGradeInput(item, text)}
	{grade}
	{onDone}
	{onReport}
	label="Your reply"
>
	{#snippet task()}
		<p class="tp-sentence"><JaText text={item.message} /></p>
		<p class="tp-instruction">{situationTask(item)}</p>
	{/snippet}
	{#snippet after()}
		<p class="subtitle">One example reply:</p>
		<p class="tp-sentence"><JaText text={item.examples[0]} /></p>
	{/snippet}
</RevisedAnswer>
