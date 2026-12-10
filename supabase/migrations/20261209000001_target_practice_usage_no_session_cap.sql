-- Target practice no longer caps sessions per day: with two users and a session
-- or two a day, the only way to burn credit is a bug, and the output-token
-- ceiling (plus the lookup cap) already catches that. The `sessions` counter
-- stays, as a record of use.
--
-- Same signature as 20261017000003, so this is additive: code that still passes
-- a number keeps being capped, and a NULL p_session_cap now means "no cap".
-- (Without it, `sessions < NULL` is never true and every session start would be
-- refused.) Apply to a database BEFORE deploying the code that passes NULL.
-- Grants are unchanged: create or replace keeps them.
create or replace function reserve_target_practice_usage(
	p_user_id bigint,
	p_kind text,
	p_session_cap integer,
	p_lookup_cap integer,
	p_output_ceiling bigint
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
	v_day date := (now() at time zone 'utc')::date;
begin
	if p_kind not in ('session', 'lookup', 'ceiling') then
		raise exception 'invalid usage kind: %', p_kind;
	end if;

	insert into target_practice_usage (user_id, day)
	values (p_user_id, v_day)
	on conflict (user_id, day) do nothing;

	update target_practice_usage
	set sessions = sessions + (p_kind = 'session')::int,
	    lookups  = lookups  + (p_kind = 'lookup')::int
	where user_id = p_user_id
	  and day = v_day
	  and output_tokens < p_output_ceiling
	  and (p_kind <> 'session' or p_session_cap is null or sessions < p_session_cap)
	  and (p_kind <> 'lookup'  or lookups  < p_lookup_cap);

	return found;
end;
$$;
