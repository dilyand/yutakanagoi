# Supabase schema

Versioned SQL migrations for the drill app's data store live in
`supabase/migrations/`. This directory was set up with `supabase init`
(Supabase CLI); `supabase/config.toml` configures the local dev stack.

## Environments

There are two real (non-local) Supabase projects:

- **Production** (`suibcyizndchihpzaodc`) — the real vocab list and drill
  progress. Vercel's Production environment variables point here.
- **Staging/preview** (`vlvndoglveivlxejjuzn`) — a throwaway project seeded
  with a copy of the same vocab list and progress, used so that testing a
  Preview deployment (e.g. installing it on a phone and playing through
  drill sessions) can never corrupt real progress. Vercel's Preview
  environment variables point here instead. If this project ever needs
  re-seeding (schema changes, fresh copy of progress), `link` the CLI to it
  and re-run the migration scripts below against it — same process as
  production, different project ref.

## Applying migrations

**Local development** (requires Docker):

```sh
npx supabase start   # spins up local Postgres + stack, applies all migrations
npx supabase stop    # tears it down
npx supabase db reset  # drops and re-applies all migrations from scratch
```

**Against a real Supabase project:**

```sh
npx supabase link --project-ref <project-ref>   # SUPABASE_ACCESS_TOKEN must be set
npx supabase db push
```

`supabase/.temp/project-ref` records whichever project is currently linked.
If you need to point the CLI at a different project temporarily (e.g. to
re-seed a staging project), `link` to it, run your commands, then `link`
back to the production ref — it's just a local pointer, safe to switch.

**Before trusting any constraint documentation in this file (including the
Schema section below) as current, verify it directly against the live
database rather than just reading migration files by hand** — migration
files are the intended source of truth, but the only way to know for
certain there's no undocumented drift (a manual change made directly in the
Supabase dashboard/SQL editor, or in some tool that isn't this repo) is to
ask the live database itself:

```sh
npx supabase link --project-ref <project-ref>
npx supabase db diff --linked --schema public   # read-only; "No schema changes found" = no drift
```

Run this against both `suibcyizndchihpzaodc` (production) and
`vlvndoglveivlxejjuzn` (staging) — remember to `link` back to whichever
project you started on afterward, since it's a shared local pointer, not
per-command. Confirmed **zero drift on both** as of 2026-07-08, right before
writing this note and the constraint documentation below — every FK/unique
constraint documented in this file was cross-checked against the live
schema, not just inferred from reading `.sql` files.

## Schema

- `users` — one row per person using the app (`username`, unique).
  Created out-of-band via `scripts/add-user.ts`, never through the app
  itself. `password_hash` (scrypt, set via `scripts/set-password.ts`) is
  `NOT NULL` — added nullable as the additive step of the 2.2.0 auth
  cutover, backfilled per-user, then finalized once every row had a value
  (see CLAUDE.md's Operating conventions on staged production migrations).
- `sessions` — one row per active login (`user_id`, `token_hash` unique,
  `expires_at`). Only a SHA-256 hash of the session token is ever stored —
  see `src/lib/server/session.ts`. No `ON DELETE CASCADE` on `user_id`
  (matches every other FK in this schema), but the app has no user-delete
  path anyway. Nothing currently prunes expired rows; the table is small
  enough (2 users) that this hasn't mattered yet.
- `word_lists` — one row per uploaded/migrated word list (`user_id`, `name`).
  Private per user; `name` is the uploaded filename with its extension
  stripped (stripped client-side at upload time — the extension is an
  artifact of the upload mechanism, not part of the list's identity), unique
  per user.
  **Constraints:** `user_id` → `users(id)`; unique `(user_id, name)`.
- `list_words` — one row per word in a list (`list_id`, `word`,
  `frequency_rank`).
  **Constraints:** `list_id` → `word_lists(id)`; unique `(list_id, word)`
  **and** unique `(list_id, frequency_rank)` — the second one is easy to
  forget since most code only ever thinks in terms of `word`, but it means
  you can't insert a new spelling at a rank that's still occupied by the
  word it's replacing (see the migration gotchas below).
- `word_state` — one row per word that's been drilled at least once within a
  list (`list_id`, `word`, `box` 0-4, `last_session`, `box4_streak`).
  Progress is scoped to `(list_id, word)`, not shared across lists or users.
  `box4_streak` (default 0, added in 2.2.1) counts consecutive correct
  reviews since the word most recently entered box 4 — irrelevant/0 while
  `box < 4`, reset to 0 the instant it drops back out — and grows box 4's
  due interval by one session per review instead of it staying flat at 16
  forever. See `src/lib/drill-algorithm.ts`'s `effectiveInterval`/
  `nextBox4Streak`. **Constraints:** `list_id` → `word_lists(id)`; composite
  `(list_id, word)` → `list_words(list_id, word)` (not a plain FK on `word`
  alone — see below); unique `(list_id, word)`.
- `vocab_sessions` — one row per drill session (`list_id`, `session_index`,
  `started_at`, `completed_at`, `words_drilled`). `session_index` is a
  per-list counter (not global) — the due-word interval algorithm measures
  "sessions since last seen" for one list's own history, so mixing counters
  across lists would give wrong due-dates. See `src/lib/drill-algorithm.ts`
  and `CLAUDE.md`. **Constraints:** `list_id` → `word_lists(id)`; unique
  `(list_id, session_index)`.
- `vocab_session_attempts` — one row per word drilled per session
  (`session_id`, `list_id`, `word`, `correct`, box before/after, the user's
  answer). **Constraints:** `session_id` → `vocab_sessions(id)`; `list_id`
  → `word_lists(id)`; composite `(list_id, word)` → `list_words(list_id, word)`.
- `error_events` — one row per unexpected server-side error (route,
  message, stack, jsonb context), written best-effort by
  `src/lib/server/logger.ts` from `src/hooks.server.ts`'s `handleError` hook
  (and directly from `claude-evaluate.ts` for Claude API failures). Exists
  because Vercel's own function-log retention is short and this repo has no
  linked Vercel CLI session — read recent rows with `npm run logs:errors`
  (`scripts/read-error-log.ts`) instead of the Vercel dashboard. No FKs.
- `conjugation_state` — for the conjugation-drills activity. One row per
  `(user_id, cell_id)`, `box` 0-4, `last_session`, `box4_streak` — same
  box/interval/streak shape as `word_state` (see above), but keyed by
  `cell_id` (the opaque `"wordClass:formId"`
  string from `src/lib/conjugation-forms.ts`'s `cellId()`, e.g.
  `"godan_mu:causative_passive_past"`) instead of `word`, and with no
  `list_id` at all. Unlike vocab drill's per-user authored lists,
  conjugation drills work off one shared word-class/form registry —
  `src/lib/conjugation-word-list.ts` and `conjugation-forms.ts`, static code
  data, not a table, since it never changes per-user. See
  `src/lib/conjugation-engine.ts`. **Constraints:** `user_id` → `users(id)`;
  unique `(user_id, cell_id)`. `cell_id` has no FK — the registry it names
  is code, not a table.
- `conjugation_sessions` — one row per conjugation-drill session (`user_id`,
  `session_index`, `started_at`, `completed_at`, `cells_drilled`).
  `session_index` is a per-user counter (there's no list to scope it to).
  **Constraints:** `user_id` → `users(id)`; unique `(user_id, session_index)`.
- `conjugation_session_attempts` — one row per cell drilled per session
  (`session_id`, `user_id`, `cell_id`, `word` — the specific word shown for
  this cell this attempt, since the word isn't part of the progress state
  itself — `correct`, box before/after, the user's answer, `attempts_used`
  1-3). `attempts_used` records the hint-then-retry-up-to-3 interaction from
  the design; grading is still based on the first attempt only.
  **Constraints:** `session_id` → `conjugation_sessions(id)`; `user_id` →
  `users(id)`. No FK on `cell_id` (same reason as `conjugation_state`), and
  **no FK on `word` either** — it's a free-text historical record of what
  was actually shown for that attempt, not tied to any registry table (see
  the migration-gotchas note below for why this matters).

- `shadowing_recordings` — one row per ingested source audio file
  (`user_id`, `slug`, `duration_ms`, `source_audio_path`, `transcript`,
  `transcript_source` — `'supplied'` or `'asr'`, see below —
  `chunking_version`). Content is per-user (like `word_lists`), ingested
  out-of-band by the `ingest/` tool at the repo root — **not part of this
  app**, never deployed, no version bump on its own (see repo root
  CLAUDE.md). `unique (user_id, slug)`.
- `shadowing_chunks` — the drill unit (`recording_id`, `user_id`
  denormalized — see below, `chunk_index`, `chunk_id`, `audio_path`,
  `start_ms`/`duration_ms`, `transcript`/`kana`/`translation`,
  `verified_at`, `flagged_at`/`flag_note`). As of 3.1.0 a recording
  publishes as exactly **one** `shadowing_chunks` row — `chunk_index` is
  always `0`, and `audio_path` points at a transcoded, browser-compatible
  AAC/m4a playback copy rather than the recording's raw
  `source_audio_path` (ingest accepts whatever container/codec ffmpeg can
  read, and not every one of those decodes in every browser this app
  supports — see `ingest/README.md`'s "No audio chunking" section). `chunk_id` is still
  `'<slug>:<chunking_version>:<NN>'` (`NN` always `00` now) — the app only
  ever selects rows where `verified_at is not null and flagged_at is
null`, so a row still awaiting publish, or one flagged bad in-app, can't
  reach a session even if it somehow got inserted. **Constraints:**
  `recording_id` → `shadowing_recordings(id)`; `user_id` → `users(id)`;
  unique `(recording_id, chunk_index)` and unique `(user_id, chunk_id)`;
  composite `(recording_id, user_id)` → `shadowing_recordings(id, user_id)`
  (via a `unique (id, user_id)` on `shadowing_recordings`) — the
  denormalized `user_id` here can't drift from its recording's real owner,
  since the serving repository authorizes solely against this column
  before signing `audio_path` (see
  `20260822040000_shadowing_chunks_recording_owner_fkey.sql`).
- `shadowing_state` — for the shadowing-drill activity. One row per
  `(user_id, chunk_id)`, same box/interval/streak shape as `word_state` and
  `conjugation_state` above. **No FK on `chunk_id`** — see "Shadowing
  tables: the one deliberate exception" below.
- `shadowing_radio_listens` — for shadowing radio (3.3.1), independent of
  the drill's progress. One row per `(user_id, chunk_id)` holding
  `listen_count`; a clip with no row has been listened to 0 times. **No FK
  on `chunk_id`**, same as `shadowing_state` (a re-publish mints a new id,
  so the old row is orphaned and its count resets). Seeded once, at
  creation, from the number of `shadowing_session_attempts` per clip.
  RLS on, no policies (service-role only). `wipe_shadowing_data()` does not
  clear it — orphaned rows are never read, since the playlist only looks up
  counts for current library ids.
- `shadowing_sessions` / `shadowing_session_attempts` — same shape as the
  conjugation pair. Attempts additionally carry `hint_level` (0-3) and
  `rating` (`'easy'|'good'|'hard'|'very_hard'`) — the rating is derived from
  how far up the in-app hint ladder the user climbed before advancing (see
  `src/lib/shadowing/rating.ts`), not self-reported — plus `replays`, which
  doesn't affect grading but is recorded as a behavioral signal.
- `target_practice_history` / `target_practice_flags` / `target_practice_usage` —
  for the target-practice activity (5th activity, 3.3.0; design in the
  gitignored `notes/target-practice-design.md`). The activity is
  learner-led and keeps **no progress or Leitner state**; these three are
  its only tables. All plain FKs to `users(id)`, no `ON DELETE CASCADE`
  (same as everything else here), RLS enabled with no policies
  (service-role only). Applied before any code that uses them — purely
  additive.
  - `target_practice_history` — recent-targets list, PK
    `(user_id, type, target_key)`. `type` is one of `word|kanji|set_phrase|
grammar|contrast` (CHECK). `target_key` is the canonical resolved
    target (`〜かどうか`, not the learner's English phrasing); `card` is the
    stored target card (jsonb), so relaunching a recent target skips the
    candidate + card Claude calls. History only — no counts or scores.
    Written after generation succeeds (upsert bumps `last_practiced_at`),
    pruned to 30 rows per user by the repository on write — nothing in SQL
    enforces that cap.
  - `target_practice_flags` — flag-button reports (`type`, `target_key`,
    `phase`, `item` jsonb — null for a flag on the card —, `reason`,
    `note`). Read to tune generation prompts, not a per-item fix queue —
    `npm run logs:flags [-- <limit>]` prints the newest rows.
    `reason` is deliberately **unconstrained** so the vocabulary can change
    while prompts are tuned without a migration; `type` keeps its CHECK.
  - `target_practice_usage` — per-user, per-**UTC**-day circuit-breaker
    counters (`sessions`, `lookups`, `input_tokens`, `output_tokens`), PK
    `(user_id, day)`. Written only through the two RPCs below. Token totals
    double as a record of real daily spend for tuning the caps.

- `dictionary_entries` — a slimmed copy of JMdict for target practice's Word
  lookup (`20261123000001_dictionary_entries.sql`), replacing the Word
  candidate model call; the Word card's senses are also read from it, by entry
  id. **Reference data, not user data**: no `user_id`, no
  FK to `users`, RLS enabled with no policies (service-role only), purely
  additive. PK `id` is JMdict's `ent_seq`; `kanji`, `kana`, `senses` are
  jsonb (`{text, common, tags, appliesToKanji?}` / `{pos, misc, glosses,
appliesToKanji?, appliesToKana?}`; an omitted `appliesTo*` list restricts
  nothing); `lookup_keys` is the NFKC-folded text of every form
  (JMdict stores `Ｔシャツ` fullwidth, input is folded to `Tシャツ`) with a GIN
  index, queried as `lookup_keys @> array[$1]`; `dict_version` is the
  JMdict `dictDate` of the release that **last changed** the row, so one
  table normally holds several. ~219k rows, **~120-130 MB** with indexes —
  check the target project's size headroom before importing there. Loaded by
  `npm run dictionary:import -- <path to jmdict-eng-*.json>` (the
  jmdict-simplified English release; re-runnable: it writes only new and
  changed entries, then deletes entries the file no longer has; it retries
  failed requests, and a run that still stops can simply be repeated; point it
  at another environment with `npx tsx --env-file=.env.staging
scripts/import-dictionary.ts <path>`). Don't rewrite unchanged rows: one full
  rewrite grew the table about 1.8x, and it stayed that size. Not refreshed
  automatically. Licence and credit: see the root README.

### Shadowing Storage bucket

`shadowing-audio` — private, no RLS policies (same reasoning as every table:
this app has no Supabase Auth, so `auth.uid()`-based policies don't apply;
access is service-role only, gated server-side after the session cookie is
verified, same as DB access). Path scheme:

```
shadowing-audio/
  users/<user_id>/<slug>/v<chunking_version>/source.<ext>     # raw upload, archival only — extension matches the ingested file (m4a/mp3/wav/ogg)
  users/<user_id>/<slug>/v<chunking_version>/playback.m4a     # transcoded AAC/m4a copy — this is what audio_path points at
```

As of 3.1.0 these are the only two objects per version (down from a
source plus one cut/faded copy per chunk pre-3.1.0) — `ingest:publish`
always transcodes `playback.m4a` from the source, regardless of the
source's own format, the same guarantee the old per-chunk encode step
used to provide. The version is in the _path_ for both, not just
`chunk_id` — a re-publish's uploads can never touch anything a live
`shadowing_chunks` row, or the live recording row's `source_audio_path`,
still points at. Uploads happen before the DB swap runs, and only the
swap itself (see `publish_shadowing_recording` below)
repoints the recording row at the new version. The app never streams audio
itself — it mints short-lived signed URLs (`createSignedUrl`, ~2h TTL)
server-side and hands those to the client. Old versions' Storage objects
aren't deleted automatically on re-publish — a client that started a
session before the re-publish may still hold a signed URL into them.
`ingest:cleanup-old-versions` (see `ingest/README.md`) removes them, run
manually once no such session could still be active.

### RPCs in this schema, and why each exists

Most tables in this app are written straight through `supabase-js`
`.insert()`/`.update()`/`.upsert()` calls — these functions are the
exceptions, each needed for something a plain call can't express:

- **`publish_shadowing_recording`** — needs a single Postgres
  _transaction_ (below): three writes that must land together or not at
  all.
- **`upsert_shadowing_chunk_states`** (`20260822050000_shadowing_state_reject_stale_writes.sql`)
  — needs a _conditional_ write: `shadowing-repository.ts`'s
  `upsertChunkStates` calls it for every `session/complete`, doing an
  `insert ... on conflict (user_id, chunk_id) do update ... where
excluded.last_session > shadowing_state.last_session` so a session that
  completes late (after a concurrently-started later session already
  recorded newer progress on the same chunk) can't silently regress it —
  a plain `supabase-js` `.upsert()` has no way to express that `where`
  clause. See `src/routes/api/shadowing/session/start/+server.ts`'s
  `SessionAlreadyStartingError` comment for the concurrent-session
  scenario this guards against.
- **`increment_shadowing_radio_listen`** (`20261210000001_shadowing_radio_listens.sql`)
  — needs an atomic `+1` (`insert ... on conflict do update set
listen_count = listen_count + 1`), which a plain `supabase-js` `.upsert()`
  can't express. It also only counts a chunk that belongs to the given
  user, since the id comes from the client. `SECURITY DEFINER`, with
  `EXECUTE` revoked from `public`/`anon`/`authenticated`, service-role only.
- **`reserve_target_practice_usage`** / **`record_target_practice_tokens`**
  (`20261017000003_target_practice_usage.sql`) — target practice's cost
  guardrails (`src/lib/server/target-practice/usage.ts`, called through
  `claude-call.ts`'s `callClaude`, the one door every Claude call there goes
  through). `reserve_target_practice_usage(user, kind, session_cap,
lookup_cap, output_ceiling)` needs a _conditional_ write: it increments
  the counter for `kind` (`'session'`, `'lookup'`, or `'ceiling'` =
  consume nothing, just check) only if every cap still has room, and
  returns a boolean — as one `UPDATE ... WHERE`, so two tabs can't both
  read "4 of 5" and both proceed (exactly cap-many of N parallel calls
  succeed — verified with 12 parallel connections against cap 5). Every
  kind also requires today's `output_tokens < output_ceiling`, the real
  backstop. There is deliberately **no refund** path. The caps themselves
  (15 lookups and 60k output tokens a day; no session cap, so `session_cap`
  is passed as NULL, added by `20261209000001_target_practice_usage_no_session_cap.sql`
  — apply it before deploying code that passes NULL) are constants in
  `usage.ts`, passed in — change them there, not in SQL.
  `record_target_practice_tokens` is an additive upsert, so parallel calls
  (generation stages 1 and 2) can't lose each other's updates. Both compute
  the day as `(now() at time zone 'utc')::date` inside Postgres, so a
  skewed app-server clock can't shift a user's day boundary. Both are
  `security definer` with execute granted to `service_role` only, set in the
  same migration (template: `20260823000001_word_lists_create_atomic.sql`).

`ingest:publish`'s re-publish path (`ingest/cli/publish.ts`) has to update
the recording row, delete its previous `chunking_version`'s chunk rows, and
insert the new version's rows — three writes that must land together, since
a re-chunk's whole point is swapping one complete, working chunk set for
another. Doing that as three separate `supabase-js` calls left a real gap: a
failure between the delete and the insert left the recording with zero live
chunks until a manual retry. This function wraps all three writes in one
Postgres transaction (`security definer`, callable by `service_role` only,
same access model as every table) so the swap is all-or-nothing — call it
via `supabase.rpc('publish_shadowing_recording', {...})`, never by hand-
rolling the three writes again. First-time publish (no existing recording)
doesn't need this: there's no previous version to protect, and a failed
chunk insert there just leaves an empty recording row that self-heals on
the next `ingest:publish` run (it becomes `existingRecording` next time,
which goes through this transactional path).

### Migration gotchas: no FK here cascades

**None of the foreign keys above have `ON DELETE`/`ON UPDATE CASCADE`** —
every one is Postgres's default `NO ACTION`. This matters most for
`list_words`, since two other tables (`word_state`,
`vocab_session_attempts`) hold composite FKs into it on `(list_id, word)`,
not just a plain `list_id` FK:

- **Deleting a `list_words` row** fails with `violates foreign key
constraint ..._list_word_fkey` if any `word_state` or
  `vocab_session_attempts` row still has that exact `(list_id, word)` —
  delete those child rows first (order between the two children doesn't
  matter, only child-before-parent matters).
- **Renaming a word in place** (updating `list_words.word`, e.g. to fix a
  spelling) can't be done as a single `UPDATE`, and can't even be done as
  insert-new-row-then-repoint-then-delete-old-row at the _same_
  `frequency_rank`, because of the `(list_id, frequency_rank)` unique
  constraint above — the new row collides with the old one until the old
  one is gone. The working sequence is: insert the new spelling at a
  placeholder rank that can't collide (e.g. the negative of the real rank,
  since real ranks are always positive) → repoint `word_state`/
  `vocab_session_attempts` to the new spelling (now valid, since a
  `list_words` row for it exists) → delete the old spelling's row (now
  unreferenced) → update the new row's rank to the real value (now free).
  `scripts/scrub-master-list-cleanup.ts` is a worked, tested example of this
  exact dance — reuse its pattern rather than rediscovering it.
- This also means **a REMOVE-style cleanup of a word from a list requires
  deciding what happens to its `vocab_session_attempts` history** — you
  can't just leave it, since the FK forbids an orphaned reference. Either
  delete the history rows too, or don't remove the `list_words` row.

### Conjugation tables: no equivalent gotcha, checked and confirmed

**None of `conjugation_state`, `conjugation_sessions`, or
`conjugation_session_attempts` have any FK or unique constraint on word
text at all.** `conjugation_state` and `conjugation_session_attempts` key
on `cell_id` (`"wordClass:formId"`, e.g. `"godan_mu:causative_passive_past"`),
which has no FK to anything — the registry it names
(`conjugation-word-list.ts` + `conjugation-forms.ts`) is static code, not a
table. `conjugation_session_attempts.word` — the specific word actually
shown for that attempt — is a plain `not null text` column with **no FK at
all**, not even to `cell_id`'s (nonexistent) registry table.

Practical upshot: **removing or renaming an entry in
`conjugation-word-list.ts` needs no DB migration or scrub script.**
Progress (`conjugation_state`) is keyed on the class/form cell, not the
specific word, so it's completely unaffected by which words exist in the
static list. Historical `conjugation_session_attempts.word` values for a
since-removed word just sit there as an accurate record of what was shown
at the time — no FK forces a decision the way `vocab_session_attempts` did
for the vocab list.

### Shadowing tables: the one deliberate exception

`shadowing_state.chunk_id` has **no FK to `shadowing_chunks`**, even though
(unlike conjugation's static code registry) `shadowing_chunks` _is_ a real
table here. This predates 3.1.0's no-chunking pivot and is kept for the
same reason it was originally added: a re-publish is still expected to
happen (a corrected recording, a fixed transcript) and still mints a new
`chunk_id` (see below) — an FK would turn every re-publish into the same
four-step placeholder-rank dance `list_words` renames need (above).

`chunk_id` embeds the publish-generation counter
(`'<slug>:<chunking_version>:<NN>'`, `NN` always `00` since 3.1.0 — one
chunk per recording), so a re-publish mints an entirely new id.
**Accepted downside: progress for a recording resets when it's
re-published** — the old `shadowing_state` row for the previous version's
id simply becomes unreachable (never deleted, just orphaned data with no
FK to complain about). This is considered honest rather than lossy: the
recording changed, so the item the progress was tracked against no longer
exists.

## One-time data migrations, historical

These already ran, against real data, exactly once, and their scripts have
since been deleted — kept here only as a record of what happened and in
what order, not as something to re-run or copy as a template (the table
names below are the **pre-1.2.0** names; see the Schema section above for
current names).

- **0.1.0 cutover**: seeded a single global vocabulary/progress from
  `japanese-2000-most-frequent-words.md`/`vocab-state.md` into the
  (now-dropped) global `vocab_master` table, via `scripts/migrate-vocab-master.ts`
  and `scripts/migrate-vocab-state.ts`. Removed in 0.2.2 once `vocab_master`
  was dropped.
- **0.2.0 cutover** (multi-user/multi-list): added `users`/`word_lists`/
  `list_words` and scoped `word_state`/`sessions`/`session_attempts` by
  `list_id` instead of a single global vocabulary. Ran in three steps
  against a database that already had real 0.1.0 progress in it:
  1. `supabase/migrations/20260704000001_users_lists_additive.sql` — purely
     additive: created `users`/`word_lists`/`list_words`, and added nullable
     `list_id` columns (plus a surrogate `id` on `sessions`) to the existing
     tables. Safe to apply immediately; the app still ran against the old
     0.1.0 shape until the next steps happened.
  2. `scripts/migrate-legacy-user-list.ts` — created two users, gave each
     their own `japanese-2000-most-frequent-words.md` list seeded from the
     existing `vocab_master` table, and backfilled `list_id` (and
     `session_attempts.session_id`) on every existing `word_state`/
     `sessions`/`session_attempts` row onto the **primary** user's list —
     the **second** user got a fresh copy of the list with zero progress.
     Deleted in 2.0.1: it queried the pre-1.2.0 table names (`sessions`,
     `session_attempts`), so it would error immediately if run today, and
     there's no remaining legacy 0.1.0 data left for it to migrate anyway —
     keeping a script that's both unrunnable and stale-by-name around as a
     "template" risked someone copying broken table names into a future
     migration script rather than helping.
  3. `supabase/migrations/20260704000002_finalize_list_scoping.sql` —
     applied only after step 2 completed: enforced `list_id` not-null,
     swapped `sessions`' primary key from `session_index` to the surrogate
     `id`, replaced the old bare-`word` foreign keys with composite
     `(list_id, word)` ones, and dropped the now-unused `vocab_master` table.

Local dev (`npx supabase db reset`) applies all migrations to an empty
database, so none of this sequencing matters there — it only mattered for
the staging and production projects during the actual 0.2.0 cutover, which
is long past.

If a similar future cutover needs its own one-time migration script, follow
the _shape_ of the deleted `migrate-legacy-user-list.ts` (idempotent,
`--dry-run` support, usernames only ever passed as CLI args and never
hardcoded/committed) rather than resurrecting the file itself, since its
literal table/column references will be stale by the time anyone needs the
pattern again.
