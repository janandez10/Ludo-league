-- =====================================================================
-- Ludo League — database setup
-- Paste this whole file into Supabase → SQL Editor → New query → Run.
-- Safe to run again: it replaces functions and skips what already exists.
-- =====================================================================

-- ---------- Tables ----------------------------------------------------

create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  username    text not null unique check (username ~ '^[A-Za-z0-9_]{3,20}$'),
  coins       integer not null default 500 check (coins >= 0),
  points      integer not null default 0,
  wins        integer not null default 0,
  losses      integer not null default 0,
  games       integer not null default 0,
  avatar      text not null default '🦁',
  last_daily  timestamptz,
  last_offline timestamptz,
  created_at  timestamptz not null default now()
);

create table if not exists public.matches (
  id          uuid primary key default gen_random_uuid(),
  host        uuid not null references public.profiles (id) on delete cascade,
  guest       uuid not null references public.profiles (id) on delete cascade,
  stake       integer not null check (stake in (200, 500, 1000, 2000)),
  status      text not null default 'pending'
              check (status in ('pending', 'active', 'finished', 'declined', 'cancelled')),
  winner      uuid references public.profiles (id),
  host_beat   timestamptz,
  guest_beat  timestamptz,
  created_at  timestamptz not null default now(),
  finished_at timestamptz
);

create table if not exists public.coin_log (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  amount     integer not null,
  reason     text not null,
  created_at timestamptz not null default now()
);

create index if not exists matches_finished_idx on public.matches (finished_at desc) where status = 'finished';
create index if not exists profiles_points_idx on public.profiles (points desc);

-- ---------- Row level security ---------------------------------------
-- Players can read each other's public profile (for leaderboards and the lobby)
-- but every change goes through the functions below, never direct writes.

alter table public.profiles enable row level security;
alter table public.matches  enable row level security;
alter table public.coin_log enable row level security;

drop policy if exists "profiles readable" on public.profiles;
create policy "profiles readable" on public.profiles for select to authenticated using (true);

drop policy if exists "own matches" on public.matches;
create policy "own matches" on public.matches for select to authenticated
  using (auth.uid() in (host, guest));

drop policy if exists "own coin log" on public.coin_log;
create policy "own coin log" on public.coin_log for select to authenticated
  using (auth.uid() = user_id);

-- ---------- New user → profile ---------------------------------------

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  wanted text := coalesce(new.raw_user_meta_data ->> 'username', '');
begin
  if wanted !~ '^[A-Za-z0-9_]{3,20}$' or exists (select 1 from profiles where lower(username) = lower(wanted)) then
    wanted := 'player' || substr(replace(new.id::text, '-', ''), 1, 8);
  end if;
  insert into profiles (id, username) values (new.id, wanted);
  insert into coin_log (user_id, amount, reason) values (new.id, 500, 'welcome bonus');
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Helper functions -----------------------------------------

create or replace function public.username_available(name text)
returns boolean language sql security definer set search_path = public stable as $$
  select name ~ '^[A-Za-z0-9_]{3,20}$'
     and not exists (select 1 from profiles where lower(username) = lower(name));
$$;

create or replace function public.add_coins(uid uuid, amt integer, why text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update profiles set coins = coins + amt where id = uid;
  insert into coin_log (user_id, amount, reason) values (uid, amt, why);
end $$;
revoke execute on function public.add_coins(uuid, integer, text) from public, anon, authenticated;

-- Daily free coins (once every 24 hours)
create or replace function public.claim_daily()
returns integer language plpgsql security definer set search_path = public as $$
declare me profiles;
begin
  select * into me from profiles where id = auth.uid() for update;
  if me.id is null then raise exception 'Not signed in'; end if;
  if me.last_daily is not null and me.last_daily > now() - interval '24 hours' then
    raise exception 'Come back in % for your next reward',
      to_char(me.last_daily + interval '24 hours' - now(), 'HH24"h "MI"m"');
  end if;
  update profiles set last_daily = now() where id = me.id;
  perform add_coins(me.id, 100, 'daily reward');
  return me.coins + 100;
end $$;

create or replace function public.set_avatar(a text)
returns void language sql security definer set search_path = public as $$
  update profiles set avatar = left(a, 8) where id = auth.uid();
$$;

-- Offline games against the computer (small reward, max once a minute)
create or replace function public.record_offline(won boolean)
returns void language plpgsql security definer set search_path = public as $$
declare me profiles;
begin
  select * into me from profiles where id = auth.uid() for update;
  if me.id is null then raise exception 'Not signed in'; end if;
  if me.last_offline is not null and me.last_offline > now() - interval '60 seconds' then return; end if;
  update profiles set last_offline = now(), games = games + 1,
    wins = wins + (case when won then 1 else 0 end),
    losses = losses + (case when won then 0 else 1 end),
    points = points + (case when won then 2 else 0 end)
  where id = me.id;
  if won then perform add_coins(me.id, 20, 'win vs computer'); end if;
end $$;

-- ---------- Online matches -------------------------------------------

create or replace function public.create_match(p_guest uuid, p_stake integer)
returns uuid language plpgsql security definer set search_path = public as $$
declare mid uuid; my_coins integer;
begin
  if p_guest = auth.uid() then raise exception 'You cannot invite yourself'; end if;
  select coins into my_coins from profiles where id = auth.uid();
  if my_coins is null then raise exception 'Not signed in'; end if;
  if my_coins < p_stake then raise exception 'Not enough coins for a % stake', p_stake; end if;
  update matches set status = 'cancelled' where host = auth.uid() and status = 'pending';
  insert into matches (host, guest, stake) values (auth.uid(), p_guest, p_stake) returning id into mid;
  return mid;
end $$;

create or replace function public.accept_match(p_id uuid)
returns matches language plpgsql security definer set search_path = public as $$
declare m matches; hc integer; gc integer;
begin
  select * into m from matches where id = p_id for update;
  if m.id is null or m.guest <> auth.uid() then raise exception 'Invite not found'; end if;
  if m.status <> 'pending' or m.created_at < now() - interval '2 minutes' then
    raise exception 'This invite has expired';
  end if;
  select coins into hc from profiles where id = m.host for update;
  select coins into gc from profiles where id = m.guest for update;
  if hc < m.stake then raise exception 'Your opponent no longer has enough coins'; end if;
  if gc < m.stake then raise exception 'You need % coins to accept', m.stake; end if;
  perform add_coins(m.host, -m.stake, 'stake');
  perform add_coins(m.guest, -m.stake, 'stake');
  update matches set status = 'active', host_beat = now(), guest_beat = now() where id = p_id returning * into m;
  return m;
end $$;

create or replace function public.decline_match(p_id uuid)
returns void language sql security definer set search_path = public as $$
  update matches set status = case when guest = auth.uid() then 'declined' else 'cancelled' end
  where id = p_id and status = 'pending' and auth.uid() in (host, guest);
$$;

create or replace function public.heartbeat(p_id uuid)
returns void language sql security definer set search_path = public as $$
  update matches set
    host_beat  = case when host  = auth.uid() then now() else host_beat end,
    guest_beat = case when guest = auth.uid() then now() else guest_beat end
  where id = p_id and status = 'active';
$$;

create or replace function public.settle(m matches, win uuid)
returns void language plpgsql security definer set search_path = public as $$
declare lose uuid := case when win = m.host then m.guest else m.host end;
begin
  update matches set status = 'finished', winner = win, finished_at = now() where id = m.id;
  perform add_coins(win, m.stake * 2, 'match win');
  update profiles set wins = wins + 1, games = games + 1, points = points + 10 + m.stake / 100 where id = win;
  update profiles set losses = losses + 1, games = games + 1 where id = lose;
end $$;
revoke execute on function public.settle(matches, uuid) from public, anon, authenticated;

-- Called by the losing player's app when the game ends (or when they leave).
create or replace function public.concede_match(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare m matches;
begin
  select * into m from matches where id = p_id for update;
  if m.id is null or auth.uid() not in (m.host, m.guest) then raise exception 'Match not found'; end if;
  if m.status <> 'active' then return; end if;
  perform settle(m, case when auth.uid() = m.host then m.guest else m.host end);
end $$;

-- Opponent's app stopped sending heartbeats for 60 s → you win.
create or replace function public.claim_abandoned(p_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare m matches; their_beat timestamptz;
begin
  select * into m from matches where id = p_id for update;
  if m.id is null or auth.uid() not in (m.host, m.guest) or m.status <> 'active' then return false; end if;
  their_beat := case when auth.uid() = m.host then m.guest_beat else m.host_beat end;
  if their_beat > now() - interval '60 seconds' then return false; end if;
  perform settle(m, auth.uid());
  return true;
end $$;

-- ---------- Leaderboards & news --------------------------------------

create or replace function public.standings_around()
returns table (rank bigint, username text, points integer, is_me boolean)
language sql security definer set search_path = public stable as $$
  with r as (
    select id, username, points, row_number() over (order by points desc, created_at) as rank from profiles
  ), me as (select rank from r where id = auth.uid())
  select r.rank, r.username, r.points, r.id = auth.uid()
  from r, me where r.rank between me.rank - 1 and me.rank + 1 order by r.rank;
$$;

create or replace function public.top_players(n integer default 50)
returns table (rank bigint, username text, points integer, avatar text)
language sql security definer set search_path = public stable as $$
  select row_number() over (order by points desc, created_at), username, points, avatar
  from profiles order by points desc, created_at limit least(n, 100);
$$;

create or replace function public.recent_wins()
returns table (winner text, loser text, stake integer, finished_at timestamptz)
language sql security definer set search_path = public stable as $$
  select w.username, l.username, m.stake, m.finished_at
  from matches m
  join profiles w on w.id = m.winner
  join profiles l on l.id = case when m.winner = m.host then m.guest else m.host end
  where m.status = 'finished' order by m.finished_at desc limit 10;
$$;

-- ---------- Season end (run by you, or schedule with pg_cron) --------
-- Pays the season bonuses in coins and resets everyone's points.
create or replace function public.end_season()
returns void language plpgsql security definer set search_path = public as $$
declare r record; prize integer;
begin
  for r in select id, row_number() over (order by points desc, created_at) as rk
           from profiles where points > 0 loop
    prize := case
      when r.rk = 1 then 30000 when r.rk = 2 then 20000 when r.rk = 3 then 10000
      when r.rk = 4 then 7000  when r.rk = 5 then 5000  when r.rk <= 10 then 3000
      when r.rk <= 15 then 2000 when r.rk <= 20 then 1500 when r.rk <= 30 then 1000
      when r.rk <= 50 then 500 else 0 end;
    if prize > 0 then perform add_coins(r.id, prize, 'season bonus #' || r.rk); end if;
  end loop;
  update profiles set points = 0 where points <> 0;
end $$;
revoke execute on function public.end_season() from public, anon, authenticated;

-- ---------- Permissions ----------------------------------------------
grant execute on function public.username_available(text) to anon, authenticated;
grant execute on function public.claim_daily(), public.set_avatar(text), public.record_offline(boolean),
  public.create_match(uuid, integer), public.accept_match(uuid), public.decline_match(uuid),
  public.heartbeat(uuid), public.concede_match(uuid), public.claim_abandoned(uuid),
  public.standings_around(), public.top_players(integer), public.recent_wins() to authenticated;
