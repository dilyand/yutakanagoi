<script lang="ts">
	import type { LearnerResponse } from '$lib/target-practice/flags';
	import type { GradeInput, GradeVerdict } from '$lib/target-practice/grade';
	import {
		checkFree,
		freeGradeInput,
		freeTask,
		wrongFormProblem,
		wrongFormWhy
	} from '$lib/target-practice/word/free-items';
	import type { FreeItem } from '$lib/target-practice/word/free-items';
	import type { ResultInput } from '$lib/target-practice/word/session';
	import JaText from '../JaText.svelte';
	import RevisedAnswer from './RevisedAnswer.svelte';
	import type { Precheck } from './RevisedAnswer.svelte';

	// Free sentence (design doc §0.3): the learner writes their own sentence in a form
	// and sense the session picked. A sentence without the word, or too short to be
	// one, is not a try; the word in another form is, and needs no grader.
	let {
		item,
		grade,
		onDone,
		onReport
	}: {
		item: FreeItem;
		grade: (input: GradeInput) => Promise<GradeVerdict | null>;
		onDone: (result: ResultInput) => void;
		onReport: (response: LearnerResponse) => void;
	} = $props();

	function precheck(text: string): Precheck {
		const verdict = checkFree(item, text);
		if (verdict === 'short') return { kind: 'note', note: 'Write a whole sentence.' };
		if (verdict === 'missing_word') {
			return { kind: 'note', note: `This doesn't use ${item.target}.` };
		}
		if (verdict === 'wrong_form') {
			return { kind: 'miss', problem: wrongFormProblem(item), why: wrongFormWhy(item, text) };
		}
		return { kind: 'ok' };
	}
</script>

<RevisedAnswer
	{precheck}
	gradeInput={(text) => freeGradeInput(item, text)}
	{grade}
	{onDone}
	{onReport}
>
	{#snippet task()}
		<p class="tp-instruction">{freeTask(item)}</p>
	{/snippet}
	{#snippet after()}
		<p class="subtitle">One example for this meaning:</p>
		<p class="tp-sentence"><JaText text={item.example} /></p>
	{/snippet}
</RevisedAnswer>
