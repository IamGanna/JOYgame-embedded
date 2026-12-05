begin;

create table public.races (
  id uuid primary key,
  track_id text not null,
  rules_version integer not null check (rules_version = 1),
  winner smallint not null check (winner in (1, 2)),
  elapsed_time double precision not null check (elapsed_time > 0 and elapsed_time <= 86400),
  submission_hash text not null check (submission_hash ~ '^[0-9a-f]{64}$'),
  completed_at timestamptz not null default now()
);

create table public.race_players (
  race_id uuid not null references public.races(id) on delete cascade,
  player_id smallint not null check (player_id in (1, 2)),
  name text not null check (length(name) between 1 and 40),
  completed_laps smallint not null check (completed_laps between 0 and 3),
  finish_time double precision check (finish_time > 0 and finish_time <= 86400),
  best_lap_time double precision check (best_lap_time > 0 and best_lap_time <= 86400),
  lap_times double precision[] not null,
  primary key (race_id, player_id),
  check (cardinality(lap_times) = completed_laps),
  check ((completed_laps = 3) = (finish_time is not null)),
  check ((completed_laps > 0) = (best_lap_time is not null))
);

alter table public.races enable row level security;
alter table public.race_players enable row level security;
revoke all on public.races, public.race_players from anon, authenticated;
grant select, insert on public.races, public.race_players to service_role;

-- Called only by the trusted Node server. One call is one transaction.
-- A primary key also prevents duplicates across restarts and concurrent requests.
create function public.submit_race(p_result jsonb, p_hash text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  inserted_id uuid;
  existing_hash text;
  p jsonb;
begin
  insert into public.races(id, track_id, rules_version, winner, elapsed_time, submission_hash)
  values ((p_result->>'raceId')::uuid, p_result->>'trackId', (p_result->>'rulesVersion')::integer,
    (p_result->>'winner')::smallint, (p_result->>'elapsedTime')::double precision, p_hash)
  on conflict (id) do nothing returning id into inserted_id;

  if inserted_id is null then
    select submission_hash into existing_hash from public.races where id = (p_result->>'raceId')::uuid;
    if existing_hash = p_hash then return false; end if;
    raise exception 'Race ID already has different results' using errcode = '23505';
  end if;

  for p in select value from jsonb_array_elements(p_result->'players') loop
    insert into public.race_players(race_id, player_id, name, completed_laps, finish_time, best_lap_time, lap_times)
    values (inserted_id, (p->>'id')::smallint, p->>'name', (p->>'completedLaps')::smallint,
      (p->>'finishTime')::double precision, (p->>'bestLapTime')::double precision,
      array(select value::double precision from jsonb_array_elements_text(p->'lapTimes')));
  end loop;
  return true;
end;
$$;
revoke all on function public.submit_race(jsonb, text) from public, anon, authenticated;
grant execute on function public.submit_race(jsonb, text) to service_role;

-- Leaderboard entries are completed three-lap races, not verified user accounts.
create view public.race_leaderboard with (security_invoker = true) as
select r.id as race_id, r.track_id, r.rules_version, r.completed_at,
  p.player_id, p.name as player_name, p.finish_time, p.best_lap_time
from public.races r join public.race_players p on p.race_id = r.id
where p.completed_laps = 3 and p.finish_time is not null;
revoke all on public.race_leaderboard from public, anon, authenticated;
grant select on public.race_leaderboard to service_role;

commit;
