-- Deathrun Supabase schema
-- Run this in the Supabase SQL Editor (one time).

create table if not exists public.rooms (
  id text primary key,                         -- 5-letter room code
  name text not null,
  host_id text not null,
  host_name text not null,
  map_id text not null default 'candy',
  max_players integer not null default 4 check (max_players between 2 and 8),
  is_public boolean not null default true,
  status text not null default 'waiting' check (status in ('waiting', 'in game')),
  rounds integer not null default 5 check (rounds between 1 and 10),
  player_count integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.room_players (
  room_id text not null references public.rooms(id) on delete cascade,
  player_id text not null,
  name text not null,
  color text not null default '#ff5d8f',
  last_seen timestamptz not null default now(),
  primary key (room_id, player_id)
);

create index if not exists rooms_public_recent_idx
  on public.rooms (is_public, updated_at desc);
create index if not exists room_players_room_idx
  on public.room_players (room_id);

alter table public.rooms enable row level security;
alter table public.room_players enable row level security;

-- Demo-friendly policies: the anon key can manage lobby rows. For a production
-- game, replace these with authenticated users and stricter host checks.
drop policy if exists "rooms read" on public.rooms;
drop policy if exists "rooms insert" on public.rooms;
drop policy if exists "rooms update" on public.rooms;
drop policy if exists "rooms delete" on public.rooms;
create policy "rooms read" on public.rooms for select to anon using (true);
create policy "rooms insert" on public.rooms for insert to anon with check (true);
create policy "rooms update" on public.rooms for update to anon using (true) with check (true);
create policy "rooms delete" on public.rooms for delete to anon using (true);

drop policy if exists "players read" on public.room_players;
drop policy if exists "players insert" on public.room_players;
drop policy if exists "players update" on public.room_players;
drop policy if exists "players delete" on public.room_players;
create policy "players read" on public.room_players for select to anon using (true);
create policy "players insert" on public.room_players for insert to anon with check (true);
create policy "players update" on public.room_players for update to anon using (true) with check (true);
create policy "players delete" on public.room_players for delete to anon using (true);

grant usage on schema public to anon;
grant select, insert, update, delete on public.rooms to anon;
grant select, insert, update, delete on public.room_players to anon;

-- Realtime Broadcast and Presence are used for gameplay. They do not require
-- table replication. No service_role key is used by the game.
