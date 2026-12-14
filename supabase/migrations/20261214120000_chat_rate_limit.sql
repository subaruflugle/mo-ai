-- Per-user rate limit for the mo-ai-chat edge function.
-- Stored in Postgres so it survives function restarts and is shared by every instance.

create table if not exists public.chat_rate_limits (
  user_id       uuid        not null references auth.users (id) on delete cascade,
  window_start  timestamptz not null,
  request_count integer     not null default 0,
  primary key (user_id, window_start)
);

-- No policies on purpose: clients can never read or write this table directly,
-- only through the security-definer function below.
alter table public.chat_rate_limits enable row level security;

create or replace function public.consume_chat_rate_limit(
  p_limit          integer default 12,
  p_window_seconds integer default 60
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user   uuid := auth.uid();
  v_window timestamptz;
  v_count  integer;
begin
  if v_user is null then
    return false;
  end if;

  p_limit := greatest(1, least(p_limit, 1000));
  p_window_seconds := greatest(1, least(p_window_seconds, 3600));
  v_window := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);

  insert into public.chat_rate_limits (user_id, window_start, request_count)
  values (v_user, v_window, 1)
  on conflict (user_id, window_start)
  do update set request_count = public.chat_rate_limits.request_count + 1
  returning request_count into v_count;

  -- Keep the table small: drop this user's old windows.
  delete from public.chat_rate_limits
  where user_id = v_user and window_start < v_window - interval '1 hour';

  return v_count <= p_limit;
end;
$$;

revoke all on function public.consume_chat_rate_limit(integer, integer) from public, anon;
grant execute on function public.consume_chat_rate_limit(integer, integer) to authenticated;
