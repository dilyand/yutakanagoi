<script lang="ts">
	import type { LearnerResponse } from '$lib/target-practice/flags';
	import type { GradeInput, GradeVerdict } from '$lib/target-practice/grade';
	import { normalizeAnswer } from '$lib/target-practice/normalize';
	import { fixGradeInput, gradeFix } from '$lib/target-practice/word/fix-items';
	import type { FixItem } from '$lib/target-practice/word/fix-items';
	import type { ResultInput } from '$lib/target-practice/word/session';
	import JaText from '../JaText.svelte';

	// One find-and-fix item (design doc §0.4): find the wrong part, then type it
	// right, with two tries at each. Correct only when found AND fixed; an answer
	// no exact match settles goes to the grader.
	let {
		item,
		grade,
		onDone,
		onReport
	}: {
		item: FixItem;
		grade: (input: GradeInput) => Promise<GradeVerdict | null>;
		onDone: (result: ResultInput) => void;
		/** Tells the flag button what was answered, so a flag carries it. */
		onReport: (response: LearnerResponse) => void;
	} = $props();

	/** Wrong parts tapped; the second one gives the answer away. */
	let missed = $state<number[]>([]);
	let found = $state(false);
	let answer = $state('');
	/** The last answer that counted as a try, and what the grader said about it. */
	let tried = $state<{ answer: string; problem: string } | null>(null);
	let unchanged = $state(false);
	let checking = $state(false);
	let showReading = $state(false);
	let finished = $state<{ outcome: ResultInput['outcome']; answer: string } | null>(null);

	const spotted = () => missed.length < 2;

	function tap(index: number) {
		if (index === item.wrong) {
			found = true;
			return;
		}
		missed = [...missed, index];
		if (!spotted()) found = true;
	}

	function finish(outcome: ResultInput['outcome'], typed: string, graderFeedback?: string) {
		// Not finding the part is a miss whatever was typed afterwards.
		finished = { outcome: spotted() ? outcome : 'wrong', answer: typed };
		onReport({
			answer: typed,
			outcome: finished.outcome,
			graderFeedback,
			attempts: tried ? 2 : 1
		});
	}

	async function submit() {
		const text = answer.trim();
		if (!text || checking || finished) return;
		const verdict = gradeFix(item, text);
		// Neither the part as shown nor the same answer again is a try.
		unchanged =
			verdict === 'unchanged' ||
			(tried !== null && normalizeAnswer(text) === normalizeAnswer(tried.answer));
		if (unchanged) return;
		if (verdict === 'correct') return finish('correct', text);
		checking = true;
		const graded = await grade(fixGradeInput(item, text));
		checking = false;
		if (finished) return;
		if (graded === null) finish('neutral', text);
		else if (graded.correct) finish('correct', text, graded.feedback);
		else if (tried) finish('wrong', text, graded.feedback);
		else tried = { answer: text, problem: graded.feedback };
	}

	function result(): ResultInput {
		const { outcome, answer: typed } = finished!;
		const note = spotted() ? '' : "You didn't spot the wrong part. ";
		return { outcome, answer: typed, feedback: note + item.why };
	}
</script>

<p class="tp-instruction">One part is wrong. {found ? 'Fix it.' : 'Tap it.'}</p>
<p class="tp-cue">{item.english}</p>

{#if !finished}
	<div class="tp-parts" lang="ja">
		{#each item.chunks as chunk, i (i)}
			<button
				type="button"
				class="tp-part"
				class:tp-part--wrong={found && i === item.wrong}
				disabled={found || missed.includes(i)}
				onclick={() => tap(i)}>{chunk.text}</button
			>
		{/each}
	</div>
	<span class="ja-block">
		<button type="button" class="reading-toggle" onclick={() => (showReading = !showReading)}>
			{showReading ? 'Hide reading' : 'Show reading'}
		</button>
		{#if showReading}
			<span class="ja-kana" lang="ja">{item.chunks.map((c) => c.kana).join(' ')}</span>
		{/if}
	</span>

	{#if !found && missed.length > 0}
		<p class="hint-line">That part is fine.</p>
	{:else if !spotted() && !tried}
		<p class="hint-line">This is the wrong part.</p>
	{/if}

	{#if found}
		<label class="field">
			<span>Rewrite <span lang="ja">{item.chunks[item.wrong].text}</span> correctly</span>
			<input
				type="text"
				lang="ja"
				autocomplete="off"
				autocapitalize="off"
				spellcheck="false"
				bind:value={answer}
				disabled={checking}
				onkeydown={(e) => e.key === 'Enter' && !e.isComposing && submit()}
			/>
		</label>
		{#if unchanged}<p class="hint-line">Change it before checking.</p>{/if}
		{#if tried}
			<div class="feedback-card feedback-card--incorrect">{tried.problem}</div>
		{/if}
		<button class="button-primary" onclick={submit} disabled={checking || answer.trim() === ''}>
			{checking ? 'Checking…' : tried ? 'Check again' : 'Check'}
		</button>
	{/if}
	<button type="button" onclick={() => finish('wrong', '')} disabled={checking}>Show answer</button>
{:else}
	<p class="tp-sentence"><JaText text={item.sentence} focus={item.key.text} /></p>
	<span class="ja-kana" lang="ja">{item.kana}</span>
	{#if finished.outcome === 'correct'}
		<div class="feedback-card feedback-card--correct">
			<span class="feedback-card__icon" aria-hidden="true">✓</span>Correct.
			<p class="tp-note">{item.why}</p>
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
			{#if !spotted()}<p class="tp-note">You didn't spot the wrong part.</p>{/if}
			<p class="tp-note">Answer: <JaText text={item.key.text} /></p>
			<p class="tp-note">{item.why}</p>
		</div>
	{/if}
	<button class="button-primary" onclick={() => onDone(result())}>Next</button>
{/if}
