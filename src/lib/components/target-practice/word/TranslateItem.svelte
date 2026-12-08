<script lang="ts">
	import type { LearnerResponse } from '$lib/target-practice/flags';
	import type { GradeInput, GradeVerdict } from '$lib/target-practice/grade';
	import { normalizeAnswer } from '$lib/target-practice/normalize';
	import type { ResultInput } from '$lib/target-practice/word/session';
	import { gradeTranslate, translateGradeInput } from '$lib/target-practice/word/translate-items';
	import type { TranslateItem } from '$lib/target-practice/word/translate-items';
	import JaText from '../JaText.svelte';

	// One translate item (design doc §0.4, the revise screen): two tries, and the
	// correction only once it is over. An answer without the word is not a try.
	let {
		item,
		grade,
		onDone,
		onReport
	}: {
		item: TranslateItem;
		grade: (input: GradeInput) => Promise<GradeVerdict | null>;
		onDone: (result: ResultInput) => void;
		/** Tells the flag button what was answered, so a flag carries it. */
		onReport: (response: LearnerResponse) => void;
	} = $props();

	let answer = $state('');
	/** The first answer that failed, and what the grader said about it. */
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

	async function submit() {
		const text = answer.trim();
		if (!text || checking || finished) return;
		if (tried && normalizeAnswer(text) === normalizeAnswer(tried.answer)) {
			note = 'Change it before checking.';
			return;
		}
		const verdict = gradeTranslate(item, text);
		note = verdict === 'missing_word' ? `This doesn't use ${item.cue}.` : '';
		if (verdict === 'missing_word') return;
		if (verdict === 'correct') return finish('correct', text);
		checking = true;
		const graded = await grade(translateGradeInput(item, text));
		checking = false;
		if (finished) return;
		if (graded === null) finish('neutral', text);
		else if (graded.correct) finish('correct', text, '', '', graded.feedback);
		else if (tried)
			finish('wrong', text, graded.feedback, graded.correction ?? '', graded.feedback);
		else tried = { answer: text, problem: graded.feedback, correction: graded.correction ?? '' };
	}

	function result(): ResultInput {
		const { outcome, answer: typed, problem, correction } = finished!;
		const feedback = [problem, correction && `Corrected: ${correction}`].filter(Boolean).join(' ');
		return { outcome, answer: typed, ...(outcome === 'wrong' && feedback ? { feedback } : {}) };
	}
</script>

<p class="tp-instruction">Write it in Japanese, using <span lang="ja">{item.cue}</span>.</p>
<p class="tp-cue">{item.english}</p>

{#if !finished}
	<label class="field">
		<span>Your sentence</span>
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
	<p class="subtitle">One answer:</p>
	<p class="tp-sentence"><JaText text={item.sentence} /></p>
	<span class="ja-kana" lang="ja">{item.kana}</span>
	<button class="button-primary" onclick={() => onDone(result())}>Next</button>
{/if}
