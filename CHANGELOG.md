# Changelog

For what belongs here vs. `CLAUDE.md` vs. Claude Code's local memory, see
CLAUDE.md's "Keeping this doc useful" section. Short version: this file
records what shipped and why, briefly — current behavior lives in
`CLAUDE.md`, deep session-specific detail lives in memory.

## 3.3.3 — Contracted causative-passive accepted in the conjugation drill

The conjugation drill now accepts the contracted causative-passive of a godan
verb (願わされる, 願わされた) as well as the long form (願わせられる), without
asking the model. Before, the short form was left to the model-based leniency
check, which accepted or rejected it inconsistently, and the hint and example
were built from the long form. す-verbs (話さされる is avoided) and
ichidan/する/来る have no contracted form, so nothing changes for them.

## 3.3.2 — JMdict acknowledgement on every screen

The footer now carries the acknowledgement the EDRDG licence asks for wherever
dictionary material is shown: dictionary data comes from JMdict, the property
of the Electronic Dictionary Research and Development Group, used under their
licence, with links to the JMdict project page, EDRDG and the licence. Before,
only the README and the word picker credited it, and word cards and drills show
dictionary senses too.

## 3.3.1 — Radio plays the least-listened clips first

Shadowing radio no longer takes its order from the drill's progress. It keeps
its own listen count per clip (`shadowing_radio_listens`) and, each time it
fetches a playlist, plays the least-listened clips first, ties in random
order. A clip is counted once its last repeat finishes. Counts start from how
often each clip has been drilled. Radio still never changes the drill's
progress.

## 3.3.0 — Target practice (Word)

A new activity: name one word, confirm which one was meant, and drill it in a
short generated session of varied exercises — sense in context, reading,
find & fix, collocation, tiles, translate, register fit, a timed rapid round,
a situation reply and a free sentence — with one end screen of what to review.
It is learner-led: no spaced repetition and no progress state, only a list of
recent targets to relaunch. Word lookup reads a slimmed JMdict copy
(`dictionary_entries`, loaded by `npm run dictionary:import`) instead of asking
a model, so finding a word costs nothing; every exercise sentence is written
by one model, checked by a stronger one and by code, and anything that fails
is dropped rather than shown.

Cost is bounded by a per-user daily circuit breaker (15 lookups and 60k output
tokens a day, no session cap) and a `TARGET_PRACTICE_ENABLED` kill switch; it
is there to stop a bug burning credit, not to meter use. New tables
`target_practice_history`, `target_practice_flags`, `target_practice_usage`
and `dictionary_entries` (all additive); a flag button on every item feeds
prompt tuning. Grammar is built on the older phase-based path but not offered
yet, and the Kanji, Set phrase and Contrast types have no session.

## 3.2.0 — Shadowing radio

A new hands-free activity (a minor bump rather than a major one like the
earlier activities: a read-only mode over the shadowing library, no schema
change). It plays every clip in the shadowing library,
most-due first, each repeated N times (stepper, default 3) with a ~1s gap,
and starts over with a fresh pass until stopped. It is read-only — no
progress, no session rows — so what you hear in radio never changes what the
drill schedules. Includes Flag, a 0.75x toggle that (unlike the drill's)
persists across clips, and lock-screen/headphone controls via Media Session
(play/pause/stop/next-clip).

Built so a long run survives a locked phone: the gap is a second `<audio>`
playing a silent clip (not a timer), with that silence looping across any
real wait, and both elements are unlocked inside the Start tap. Signed audio
URLs are fetched just-in-time because a long pass could outlast their 2h TTL.
`fetchChunkDetailsWithSignedUrls` now also applies the verified/unflagged
serving gate itself, since the new clips endpoint takes client-supplied ids.
Locked-screen/background behaviour on iOS is reasoned, not device-tested.

## 3.1.0 — Drop shadowing drill's audio chunking; whole-recording drill items

`ingest/` no longer cuts a recording into sentence-level chunks
(boundary detection, per-chunk fades, content-match/attack/distinctness/
coverage verification, and the manual chunk-grouping step all removed).
Chunk-cutting consistently cost more time to tend (boundary tuning,
re-cuts, listening review) than it saved in drill granularity, so a whole
recording is now the drill unit: `ingest:transcribe` → proofread transcript
and fill kana/translation for the whole recording → `ingest:publish`,
which now publishes exactly one `shadowing_chunks` row (no DB schema
change — `chunking_version` is kept as a plain publish-generation counter).
Progress tracking is now per-recording rather than per-sentence, an
accepted trade-off. See `ingest/README.md`'s "No audio chunking" section.

Added pause/resume and a seek bar to the drill's audio player
(`ShadowingDrillActivity.svelte`) — recordings can now run well past the
~20s the old chunk-era player was designed for, and the previous Play/
Replay-only control (always restarting from 0) no longer covered a
40-90s+ clip.

Production's `shadowing_recordings`/`shadowing_chunks`/`shadowing_state`/
`shadowing_sessions`/`shadowing_session_attempts` and the `shadowing-audio`
Storage bucket were wiped and re-ingested fresh with the new tool — no
prior progress or chunk-era audio was worth preserving through this
pivot.

## 3.0.1 — Fix hellotalk-words duplicate list, atomic list creation, vocab drill back button

`hellotalk-words` was hand-typed before `deriveListName` existed (2.1.0),
so it never matched what that function derives from `HelloTalk.xml`
("hello-talk") — every re-upload of that file was doomed to create a new
list rather than update the real one. Combined with `createWordList`'s
non-atomic two-step insert, a failed/retried upload left a 233-word orphan
list behind in production with zero drill history, while the real list (97
words, 28 sessions) went untouched. Recovered in production (deleted the
orphan, renamed the real list to `hello-talk` so future uploads correctly
match it — see `scripts/fix-hellotalk-duplicate-list.ts`) and fixed at the
root: `createWordList` now creates a list and its words in one transaction
(`create_word_list`, a new Postgres function), so a partial failure can no
longer leave an orphaned list behind.

Also fixed a missing "Back to activities" button on vocab drill's
list-choice screen — the only activity sub-screen that didn't have one.

## 3.0.0 — Add shadowing drill, yutakanagoi's third activity

Plays a short chunk of real Japanese speech, the user repeats it back, no
speech recognition or grading — repetition practice on authentic audio
rather than generic listening material. Ships as two separate pieces:

- `ingest/` — a local command-line tool (not part of the app; no version
  bump or CHANGELOG entry of its own going forward) that turns an audio
  recording into verified, chunked, transcribed, translated rows in the
  database: convert → whisper transcription → transcript-guided automatic
  chunk boundaries → cut/fade/verify every chunk (content-match
  cross-correlation, no-cut-on-an-attack, fades-applied, distinctness,
  coverage — five checks, any failure aborts before anything publishes) →
  upload. See `ingest/README.md` for the command reference and
  `ingest/PROMPT.md` for the agent-driven runbook that ties the pipeline's
  two manual editing steps (punctuation restoration, kana/translation)
  together with the mechanical commands.
- The drill itself — per-user chunk library (like vocab's word lists, not
  shared like conjugation's registry), reusing `drill-algorithm.ts`'s
  `selectDrillWords` unmodified by treating `chunk_id` as an opaque word,
  same pattern conjugation's `cell_id` already established (box transitions
  are shadowing's own `applyShadowingOutcome`, not the shared binary
  `applyOutcome` — it only reuses `drill-algorithm.ts`'s `nextBox4Streak`).
  No rating question to answer — the Leitner rating
  is derived from how far up the in-app hint ladder (Japanese text → kana
  → English) the user climbed before advancing (`src/lib/shadowing/rating.ts`),
  since there's no correct/incorrect signal to grade shadowing against.
  Playback is always user-initiated, never automatic. A chunk can be
  flagged in-app as broken/unusable; flagging excludes it from future
  sessions without affecting other progress, and `ingest:flagged` lists
  flagged chunks for later triage.

## 2.2.3 — Fix vocab drill sessions shrinking well below 10 cards on small lists

Reported as sessions ending after 5-9 cards instead of 10, only on the
`hellotalk-words` list, never on the ~2000-word frequency list. Root cause:
`selectDrillWords` (`src/lib/drill-algorithm.ts`) fills a session with due
review words, then pads remaining slots with never-before-seen words —
but once a list is fully introduced (no untracked words left) and its due
count drops because words have matured into sparsely-due high boxes,
there was no further fallback, so the session just came back short.
Confirmed against production: `hellotalk-words` (97 words) has 0
untracked words left and 85 of 97 (87%) already in box 4, whose 16+
session interval means only a handful are due on any given day — the
2000-word list never hits this in practice because it always has enough
untracked words to pad every session for a very long time.

Fixed by adding a third fallback tier: once due review and new-word
introduction both run dry, remaining slots are filled with not-yet-due
words, closest-to-due first (including box 4, previously never pulled in
early — see CLAUDE.md's session algorithm spec, step 5). This trades a
small amount of early review for never landing on a session shorter than
the requested size once the reason is "nothing left to review yet," which
is a better trade than silently truncating.

## 2.2.2 — Fix hellotalk-words corruption, add inline word editing

Two bugs found in the `hellotalk-words` list: AnkiApp lets a card's
Japanese field carry a furigana reading override using doubled corner
brackets (e.g. `過ぎる「「すぎる」」`), which `parseAnkiAppDeck`
(`src/lib/ankiapp-deck-parser.ts`) was taking verbatim instead of
stripping — fixed going forward, plus a one-off DB correction
(`scripts/fix-hellotalk-words-corrections.ts`) for the 3 already-corrupted
rows in both the QA and production databases. Separately, `連れて` was a
genuine mis-entry in the source deck and should have been `につれて` —
corrected by the same script.

Since a DB script is a heavier fix than a rare mistake like this deserves,
also added a lighter-weight path for next time: an inconspicuous edit icon
on the vocab drill card itself (available whenever the word block is
shown, including through the correct/incorrect/sentence-feedback phases —
the explanation shown there is often exactly what reveals a word was
wrong) lets a word be corrected in place mid-session. Backed by a new
`renameListWord` (`src/lib/server/user-list-repository.ts`) and
`POST /api/lists/words/edit`, reusing the same composite-FK-safe rename
dance `scrub-master-list-cleanup.ts` already established (`word_state`/
`vocab_session_attempts` have no `ON UPDATE CASCADE`, so a rename can't be
a plain `UPDATE`). If the edit happens after an attempt was already
recorded this session (editing off the feedback, not just before
guessing), the session's own not-yet-persisted bookkeeping is rewritten
too, so `/api/session/complete` doesn't try to write history for a word
`list_words` no longer has.

Also fixes an unrelated bug found while testing: `scripts/add-user.ts`
inserted a `users` row with only a username, but `password_hash` has been
`NOT NULL` since the 2.2.0 auth cutover — every invocation failed. Now
requires a password argument up front (hashed the same way
`set-password.ts` already does), so there's no window where a freshly
created user exists but can't log in.

## 2.2.1 — Fix conjugation drill permanently capping which forms are ever introduced

Investigating why polite forms (ます/です) never appeared in testing turned
up a structural bug, not a filter or exclusion: `selectDrillWords` only
introduces new cells once due-review count drops below the 10-item session
limit, and box 4's interval was flat at 16 sessions — so once `N` cells are
introduced, steady-state review demand alone (`N/16`/session) saturates the
limit at exactly `N = 160`. Conjugation's registry has 319 cells, and
masu/desu/polite-family forms sit at indices 91–282 in the introduction
order, so a well-performing user's new-cell introduction permanently
plateaus at 160/319 and never reaches the back half — confirmed by
simulation, not just theory. Fixed with two complementary changes to
`src/lib/drill-algorithm.ts`, both shared by vocab and conjugation drill
(vocab's bundled master list is ~2000 words, well past the same `limit * 16`
ceiling, so it was equally exposed even though it hadn't been the one
reported): an opt-in `minNewSlots` parameter on `selectDrillWords` reserves
session slots for never-before-seen items regardless of due-review backlog
— but only as many as actually remain untracked, so the reservation drops
away once a list/registry is fully introduced instead of wasting capacity
forever — and box 4's interval now grows by one session per additional
correct review while a word stays at box 4 (16, 17, 18, ...; resets to 16
if it ever drops out), easing long-run review pressure instead of staying
flat forever. Both session-start endpoints now pass the same
`MIN_NEW_SLOTS_PER_SESSION` (3), and both `word_state` and
`conjugation_state` gained a `box4_streak` column (additive migration,
defaults existing rows to 0 — no retroactive change to current due dates).

## 2.2.0 — Per-user authentication, replacing the shared passphrase

Previously every user unlocked the app with the same `APP_SHARED_SECRET`
passphrase, then picked which of the 2 accounts they were from an
unauthenticated dropdown — any holder of that one passphrase could act as
either user by passing a different id. Replaced with real per-user login:
each user now has their own username + password (set out-of-band via the
new `npm run set-password`, same manual-provisioning model as
`npm run add-user`), verified server-side and backed by an httpOnly
session cookie. Every route that needs identity now derives it from that
verified session instead of trusting a client-supplied `userId`, closing
the gap the old model left open. See CLAUDE.md's Architecture and
Operating conventions sections for the new design.

## 2.1.3 — Fix ambiguous English gloss producing an ungrammatical example sentence

Follow-up to 2.1.2's meaning-grounding fix, found while spot-checking that
fix against every other reading-collision pair in `conjugation-word-list.ts`.
撃つ ("to shoot," a gun) was glossed simply as `'to shoot'` — ambiguous in
English between the weapon and photography senses — so the now-meaning-
grounded prompt correctly avoided confusing it with 打つ ("to hit") but, in
most runs, took the English word's photography idiom instead and generated
sentences like カメラでその景色をうった ("I shot that scenery with a
camera"), which isn't actually valid Japanese (the real verb for taking a
photo is 撮る, not 打つ/撃つ). Fixed by narrowing 撃つ's gloss to
`'to shoot (a gun)'` — the grounding mechanism itself was working correctly;
the underlying English gloss was the ambiguous part. Verified live: 5/5 runs
after the fix produced correct weapon-related sentences.

## 2.1.2 — Fix conjugation-example sentences generated for the wrong word

Reported via a screenshot: drilling まう (舞う, "to dance") produced the
example sentence 宿題をまった。("I finished the homework.") — the model had
generated a sentence for a different verb (most likely 待つ "to wait") that
happens to share the same kana past-tense reading, まった. An earlier fix
(`conjugation_hint` grounding, see the 2.0.0 entry) covered the hint path but
never extended to `conjugation_example`, which sent the model only a bare
kana word and conjugated form with no way to disambiguate homophones — and
the retry safety net only checked that the kana substring appeared, which
both words in a colliding pair equally satisfy.

Fixed by passing the word's `meaning` (already stored on every
`ConjugationWord` and already displayed on the drill card) through to the
`conjugation_example` prompt as grounding, with an explicit instruction not
to re-derive the word from its reading alone. Verified live against both the
reported まう/舞う case and a second known collision pair (むく: "to peel"
vs. "to face") — same kana conjugated form, correct sentence content for
each given meaning, across multiple runs.

## 2.1.1 — Font-size control now scales the whole card, not just the word

The A-/A+ text-size control only ever grew the main word: `--font-size-small`
and `--font-size-tiny` (used by readings, meanings, target-form/translation
text, and badges) were defined in `rem`, which always resolves against the
root `<html>` element — and nothing sets that element's font-size, so it
stayed pinned at the browser default regardless of the control. Only
`--font-size-word` happened to work, since it's in `em` and inherits from
`body`, which the control does drive. Switched both tokens to `em` so
reading/meaning/target-form/translation text now scales together with the
word. Card padding/gaps/border-radius are untouched by design — scaling
those too risked pushing un-wrapped control rows off a narrow phone's
viewport at the largest setting.

Chrome that isn't drill content stays deliberately static instead, via new
`--font-size-small-static`/`--font-size-tiny-static` tokens (same default
pixel values as their scaling counterparts, just anchored to the untouched
root so they never move): the passphrase gate's "Lock" button, the card's
prompt/cell number (top-left) and attempt tracker (top-right) badges, the
app footer, and the A-/A+ buttons' own label text all stay a fixed size
across the whole range.

Also moved the default (`DEFAULT_FONT_SIZE_PX`,
`src/lib/client/font-size.ts`) from `18` to `28` — the middle of the
11-step `FONT_SIZES_PX` range, not the near-bottom step it was sitting at.
A first-time visitor now has equal headroom to size text up or down.

## 2.1.0 — AnkiApp deck import for vocab drill lists

Word list uploads previously only accepted one-word-per-line `.txt`/`.md`
files; importing a deck exported from AnkiApp (a flashcard app) meant
manually converting its XML export first — done once, by hand, for the
`hellotalk-words` list. Now permanent: uploading a `.xml` file runs it
through `parseAnkiAppDeck()` (`src/lib/ankiapp-deck-parser.ts`), which reads
each card's `<japanese>` field via the browser's native `DOMParser` and
discards the `Meaning` field (meanings always come from Claude at drill
time, never from the source list). Parsing stays entirely client-side, so
`/api/lists/upload` and its schema are unchanged — both `.txt`/`.md` and
`.xml` uploads converge on the same `words: string[]` shape, and the
database has no record of which format a list originated from.

Also normalized list naming: names are now kebab-cased from the uploaded
filename (`HelloTalk.xml` → `hello-talk`), not just extension-stripped —
applies to all uploads, not only `.xml` ones. No production backfill
needed, since existing list names were already lowercase-hyphenated by
coincidence of how they were originally typed.

Also fixed a pre-existing gap in the update-conflict flow surfaced while
verifying this release on a Preview deployment: confirming an update
(`ListSelector.svelte`'s `confirmUpdate`) navigated straight into the list
with no indication of how many words were actually added, so a merge that
silently added 0 words looked identical to one that added several. Now
shows an explicit "Added N words" / "already up to date" message with a
"Continue" button before proceeding.

## 2.0.3 — support updating an existing word list

Third of the cleanup patch series (issue #28). Re-uploading a filename that
matched an existing list used to be rejected outright (409), to protect
that list's Leitner progress — but that also blocked the common case of
re-uploading a maintained frequency list that's grown since it was first
uploaded. Added `updateWordList` (`user-list-repository.ts`): additive
only, new words are appended past the list's current max `frequency_rank`,
existing words/progress are never touched, removal/reordering are
out of scope. The upload endpoint takes an `update` flag to opt into this
path; the UI surfaces the previous silent 409 as an explicit "update this
list instead?" confirmation (`ListSelector.svelte`) rather than silently
upserting, so a wrong-file re-upload can still be caught before it merges.

Also stripped the file extension from list names — it's an artifact of the
upload mechanism (nothing is ever stored as a file; the browser parses it
client-side into a word array), not part of a list's identity, and would
only get more misleading once other file types are supported. Stripped
client-side for new uploads/updates; `scripts/strip-list-name-extensions.ts`
backfilled the 3 existing rows on staging and production.

## 2.0.2 — conjugation word list cleanup + downsizing

Second of the cleanup patch series. `conjugation-word-list.ts` inherited the
same data-quality problems 2.0.1 fixed in the master vocab list (it was
generated from the pre-cleanup version of that file) — cross-referencing
confirmed 96 of 2.0.1's 130 changed words were still present here, 42 of
them actively drillable. Fixed those, plus a handful of additional
kana/kanji duplicate pairs of the same lexeme found during this pass
(ゆく/行く, 訊く/聞く, 気がつく/気づく, ほしい/欲しい, やってくる/やって来る)
and one colloquial contraction masquerading as a dictionary verb (ちまう).

At the same time, reshaped the list from "full frequency-ranked pool with a
down-sample flag" (593 of 1697 words drillable) to a small, deliberately
curated set per word class (320 words total): top ~30 per verb class plus
a guaranteed-inclusion set of canonical textbook verbs/adjectives that a
pure frequency cutoff would otherwise exclude (e.g. 食べる, 寝る, 起きる),
30 new suru-compound entries built from scratch (the file previously had
only する itself), copula kept exactly at its existing 30 hand-picked
な-adjectives (verified all still correct, no expansion), kuru deduplicated
to 2 entries. The now-fully-vestigial `included` field (down-sampling no
longer happens at this layer) was dropped from the type, `pickWordForCell`,
and the tests. Deleted `scripts/classify-conjugation-words.ts` (called the
metered Anthropic API for classification — this pass used Claude Code
subagents directly instead, never the API) since its output shape no
longer matches the new schema. No DB migration needed — confirmed via
`supabase/README.md`'s conjugation-tables section — progress is keyed on
`(word_class, form_id)` cells, never on word text.

## 2.0.1 — master word list data-quality cleanup

First of a planned series of patch releases working through existing open
issues/tech debt before starting a third activity. Closes #25:
`japanese-2000-most-frequent-words.md` had 130 corrupt/duplicate/archaic
entries removed and 2 replaced with their standard spelling (2000 → 1870
words), via three rounds of parallel Claude Code subagent classification
plus independent verification. Categories: corrupt/truncated fragments,
bare kana on'yomi readings that are never standalone words, nonstandard
okurigana, kana/kanji duplicate pairs of a word already listed elsewhere,
and one obscure personal name. Removed the dead `KNOWN_BAD_SOURCE_ENTRIES`
workaround from `scripts/classify-conjugation-words.ts` and the stale
`scripts/migrate-legacy-user-list.ts` (queried pre-1.2.0 table names).
Deleted `vocab-state.md` (a frozen, functionally-dead 0.1.0 progress
snapshot with no forward-looking value, unlike the word list). Added
`scripts/scrub-master-list-cleanup.ts` to apply the same word-level diff to
the DB, run against staging and production. `supabase/README.md`'s Schema
section now documents every FK/unique constraint explicitly, discovered
live while building that script. A related cleanup of
`conjugation-word-list.ts` (which has the same problems, generated from
the pre-cleanup word list) is queued for 2.0.2.

## 2.0.0 — conjugation drills (second activity)

Added a second drill activity alongside vocab drill: conjugation practice
across verb/adjective classes and forms. Progress tracked per
`(word_class, form_id)` cell rather than per word, since a frequency-ranked
word list contains far more words than distinct conjugation patterns.
Grading tries an exact deterministic match first (`conjugation-engine.ts`),
falling through to Claude only for leniency checks, wrong-answer hints, and
success-path examples. Word readings/meanings and translation QA for all
593 drillable words were done via Claude Code subagents, not the metered
API.

## 1.2.0 — table rename (prep for conjugation drills)

Renamed `sessions`/`session_attempts` to `vocab_sessions`/
`vocab_session_attempts` — the bare names carried no vocab-specific token,
so once conjugation drills added their own `conjugation_sessions` table
the old names would have misleadingly read as shared/generic. Pure rename,
no semantics changed — but Postgres doesn't auto-rename constraints,
indexes, or identity sequences along with a table, so those needed
explicit renames too.

## 1.1.0 — activity-picker scaffolding

Prepared the app to support more than one activity. Added the
`ACTIVITIES` registry (`src/lib/activities.ts`) and `ActivityPicker.svelte`;
moved all vocab-drill state/logic out of `+page.svelte` and into
`VocabDrillActivity.svelte`, leaving `+page.svelte` as a thin
user-then-activity-picker shell. No DB schema changes — existing tables
stayed exactly as they were, since nothing yet justified guessing at a
future activity's shape.

## 1.0.0 — pre-1.0 hardening

Closed the remaining gaps from a pre-1.0 review: rate limiting extended to
the session start/complete routes (both write to Supabase and
`session/start` bumps `session_index`, so an unbounded retry loop there was
a real stability risk). Added `.github/workflows/ci.yml` (lint/check/test
on every PR and push to `main`). Added test coverage for the
auth/ownership boundary itself. Added `Strict-Transport-Security` and
`Permissions-Policy` headers, and a "Lock" button on the passphrase gate.

## 0.6.0 — stability and security hardening

A full codebase review turned up: zero server-side logging, zero rate
limiting, no retries around Supabase calls, a non-constant-time secret
comparison, and a real IDOR (`listId`/`userId` were fully client-supplied
with no ownership binding — Supabase's RLS gave no protection since every
route uses the service-role key). All fixed: constant-time secret compare,
per-IP rate limiting, `verifyListOwnership` on every list-scoped route,
`withRetry` around Supabase calls, structured error logging to both
console and a new `error_events` table. A hand-rolled CSP header shipped
initially and broke hydration in the real Vercel build (not reproducible
against `vite dev`) — fixed by moving CSP into `vite.config.ts`'s
`sveltekit({ csp })` option instead, which lets SvelteKit generate a
matching per-request nonce automatically.

## 0.5.0 — LLM prompt hardening

Hardened the app's only LLM integration (`claude-evaluate.ts`). Free-typed
learner text is now wrapped in `<untrusted>` tags with an explicit
instruction not to treat it as commands. Added length caps on graded text
and uploaded word lists. Added an explicit 20s timeout on the Anthropic
client (previously the SDK default of 10 minutes could hang the UI
indefinitely). Ran a live Sonnet-vs-Haiku comparison before moving
`explain_word` to Haiku; `grade_answer`/`evaluate_sentence` stayed on
Sonnet since Haiku graded a loosely-phrased-but-correct answer as wrong. A
follow-up pass fixed two grading bugs (rejecting naturally-subject-omitted
sentences, marking unnatural-but-grammatical sentences unacceptable
instead of suggesting a rewrite) and pinned feedback language to
lower-intermediate Japanese via an explicit grammar-jargon denylist.

## 0.4.0 — word-picking algorithm overhaul

Fixed several issues in the due-word selection algorithm: a word answered
correctly on its true first exposure now jumps straight to box 4 instead
of crawling through boxes 1-3; an incorrect answer on an already-tracked
word steps the box down by 1 instead of resetting to 0; due-word selection
became round-robin across boxes 0-4 instead of a strict box-ascending sort,
so a large box-0 backlog can't starve box 1-4 reviews; same-box ties now
break deterministically. Confined entirely to the pure functions in
`drill-algorithm.ts`, no schema/UI changes.

## 0.3.0 — UI/UX polish

A full design pass over what had been almost entirely unstyled: a
CSS-custom-property design-token system with light/dark themes, a
slate/indigo/emerald/rose palette, the target word as a framed card, a
fixed-position action-button slot so layout doesn't shift during grading,
WCAG-AA-passing contrast throughout, and the self-maintaining footer. No
functionality or schema changes.

## 0.2.2 — remove dead 0.1.0 migration scripts

Removed `migrate-vocab-master.ts`/`migrate-vocab-state.ts`/
`parse-vocab-files.ts` once their target table (`vocab_master`) was
dropped by 0.2.0's finalize migration.

## 0.2.1 — pin vite

Pinned `vite` to an exact `8.0.16` (not a caret range): 8.1.x's default
Rolldown-based dependency optimizer misresolves the project root when run
inside a git worktree, breaking `dev`/`build`/`vitest`.

## 0.2.0 — multi-user, multi-list

Added `users`/`word_lists`/`list_words`; scoped `word_state`/`sessions`/
`session_attempts` by `list_id` instead of a single global vocabulary
(per-list `session_index`, not global). Two real users migrated in:
`dilyan` (original data owner, real historical progress) and `vanya`
(fresh account, own copy of the same starter list).

## 0.1.0 — initial scaffold

Scaffolded the SvelteKit PWA, added the one-time data migration scripts
that seeded a single global vocabulary/progress from
`japanese-2000-most-frequent-words.md`/`vocab-state.md` into Supabase,
built the deterministic drill algorithm module, and added the Claude API
proxy for grading/explaining/sentence evaluation.
