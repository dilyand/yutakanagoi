<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { LearnerResponse } from '$lib/target-practice/flags';
	import type { GradeInput, GradeVerdict } from '$lib/target-practice/grade';
	import { normalizeAnswer } from '$lib/target-practice/normalize';
	import type { ResultInput } from '$lib/target-practice/word/session';
	import JaText from '../JaText.svelte';

	/** What a local check says about an answer before any grader sees it. */
	export type Precheck =
		| { kind: 'ok' }
		/** Not a try: the learner is told why and nothing is spent. */
		| { kind: 'note'; note: string }
		/** A try that fails without the grader; `why` waits until the item is over. */
		| { kind: 'miss'; problem: string; why?: string };

	// The writing screen for answers the learner composes (design doc §0.4, the revise
	// screen): a text box, two tries, the grader's problem line between them and the
	// correction only once it is over. The task above and what follows the result are
	// the caller's, so situation reply and free sentence share this.
	let {
		precheck,
		gradeInput,
		grade,
		onDone,
		onReport,
		task,
		after,
		label = 'Your sentence'
	}: {
		precheck: (text: string) => Precheck;
		gradeInput: (text: string) => GradeInput;
		grade: (input: GradeInput) => Promise<GradeVerdict | null>;
		onDone: (result: ResultInput) => void;
		onReport: (response: LearnerResponse) => void;
		/** The task, above the box. */
		task: Snippet;
		/** What to show under the result once the item is finished. */
		after: Snippet;
		/** What the box is called. */
		label?: string;
	} = $props();

	let answer = $state('');
	/** The first answer that failed, and what was said about it. */
	let tried = $state<{ answer: string; problem: string; correction: string } | null>(null);
	/** Why the last Check was not a try. */
	let note = $state('');
	let checking = $state(false);
	let finished = $state<{
		outcome: ResultInput['outcome'];
		answer: string;
		problem: string;
		correction: string;
	} | null>(null);

	function finish(
		outcome: ResultInput['outcome'],
		typed: string,
		problem = '',
		correction = '',
		graderFeedback?: string
	) {
		finished = { outcome, answer: typed, problem, correction };
		onReport({ answer: typed, outcome, graderFeedback, attempts: tried ? 2 : 1 });
	}

	/** A failed try: the first one gets another go, the second ends the item. */
	function fail(text: string, problem: string, correction: string, why = '') {
		if (tried)
			return finish('wrong', text, [problem, why].filter(Boolean).join(' '), correction, problem);
		tried = { answer: text, problem, correction };
	}

	async function submit() {
		const text = answer.trim();
		if (!text || checking || finished) return;
		if (tried && normalizeAnswer(text) === normalizeAnswer(tried.answer)) {
			note = 'Change it before checking.';
			return;
		}
		const local = precheck(text);
		note = local.kind === 'note' ? local.note : '';
		if (local.kind === 'note') return;
		if (local.kind === 'miss') return fail(text, local.problem, '', local.why);
		checking = true;
		const graded = await grade(gradeInput(text));
		checking = false;
		if (finished) return;
		if (graded === null) finish('neutral', text);
		else if (graded.correct) finish('correct', text, '', '', graded.feedback);
		else fail(text, graded.feedback, graded.correction ?? '');
	}

	function result(): ResultInput {
		const { outcome, answer: typed, problem, correction } = finished!;
		const feedback = [problem, correction && `Corrected: ${correction}`].filter(Boolean).join(' ');
		return { outcome, answer: typed, ...(outcome === 'wrong' && feedback ? { feedback } : {}) };
	}
</script>

{@render task()}

{#if !finished}
	<label class="field">
		<span>{label}</span>
		<textarea
			rows="3"
			lang="ja"
			autocomplete="off"
			autocapitalize="off"
			spellcheck="false"
			bind:value={answer}
			disabled={checking}
			oninput={() => (note = '')}
			onkeydown={(e) => {
				if (e.key !== 'Enter' || e.isComposing) return;
				e.preventDefault();
				submit();
			}}></textarea>
	</label>
	{#if note}<p class="hint-line">{note}</p>{/if}
	{#if tried}<div class="feedback-card feedback-card--incorrect">{tried.problem}</div>{/if}
	<button class="button-primary" onclick={submit} disabled={checking || answer.trim() === ''}>
		{checking ? 'Checking…' : tried ? 'Check again' : 'Check'}
	</button>
	<button
		type="button"
		disabled={checking}
		onclick={() => finish('wrong', tried?.answer ?? '', tried?.problem, tried?.correction)}
		>Show answer</button
	>
{:else}
	{#if finished.outcome === 'correct'}
		<div class="feedback-card feedback-card--correct">
			<span class="feedback-card__icon" aria-hidden="true">✓</span>Correct.
		</div>
	{:else}
		<div
			class="feedback-card"
			class:feedback-card--incorrect={finished.outcome === 'wrong'}
			role="status"
		>
			{#if finished.outcome === 'neutral'}
				<p class="tp-note">Couldn't check this one.</p>
			{:else}
				<span class="feedback-card__icon" aria-hidden="true">✕</span>
			{/if}
			{#if finished.answer}<p class="tp-note">
					You answered: <JaText text={finished.answer} />
				</p>{/if}
			{#if finished.problem}<p class="tp-note">{finished.problem}</p>{/if}
			{#if finished.correction}<p class="tp-note">
					Your sentence, corrected: <JaText text={finished.correction} />
				</p>{/if}
		</div>
	{/if}
	{@render after()}
	<button class="button-primary" onclick={() => onDone(result())}>Next</button>
{/if}
