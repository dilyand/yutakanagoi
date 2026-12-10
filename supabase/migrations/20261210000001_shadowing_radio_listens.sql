-- Shadowing radio used to order its playlist from the drill's progress
-- (shadowing_state), so radio and drill were coupled. Radio now keeps its own
-- count of how many times each clip has been listened to, and plays the
-- least-listened clips first. One row per (user, clip); a clip with no row has
-- never been listened to (count 0).
--
-- No FK on chunk_id, the same as shadowing_state: re-ingesting a recording
-- mints new chunk ids, so rows for retired ids are simply left behind and
-- never matched again. The playlist only ever reads counts for the current
-- library's ids.
create table shadowing_radio_listens (
  id           bigint generated always as identity primary key,
  user_id      bigint not null references users (id),
  chunk_id     text not null,
  listen_count integer not null default 0 check (listen_count >= 0),
  updated_at   timestamptz not null default now(),
  unique (user_id, chunk_id)
);

grant select, insert, update, delete on shadowing_radio_listens to service_role;
alter table shadowing_radio_listens enable row level security;

-- One-time seed: start each clip at the number of times it has been drilled,
-- so clips you have practised most start further back in the radio queue.
-- Clips never drilled (and any ingested later) have no row, i.e. 0.
insert into shadowing_radio_listens (user_id, chunk_id, listen_count)
select user_id, chunk_id, count(*)
from shadowing_session_attempts
group by user_id, chunk_id;

-- Atomic +1 (supabase-js can't express `on conflict ... do update set x = x + 1`).
-- Only counts a clip that belongs to the user: the id comes from the client,
-- and an unknown or foreign id is silently ignored rather than creating a row.
create or replace function increment_shadowing_radio_listen(
	p_user_id bigint,
	p_chunk_id text
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
	insert into shadowing_radio_listens (user_id, chunk_id, listen_count)
	select p_user_id, p_chunk_id, 1
	where exists (
		select 1 from shadowing_chunks
		where user_id = p_user_id and chunk_id = p_chunk_id
	)
	on conflict (user_id, chunk_id) do update
	set listen_count = shadowing_radio_listens.listen_count + 1,
		updated_at = now();
end;
$$;

-- CREATE FUNCTION grants EXECUTE to PUBLIC by default; this is SECURITY
-- DEFINER, so revoke it (see 20260822010000) and leave service_role only.
revoke execute on function increment_shadowing_radio_listen(bigint, text) from public;
revoke execute on function increment_shadowing_radio_listen(bigint, text) from anon, authenticated;
grant execute on function increment_shadowing_radio_listen(bigint, text) to service_role;
