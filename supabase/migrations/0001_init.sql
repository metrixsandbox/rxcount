-- RxCount: one pharmacy, shared by everyone who signs in.
--
-- A count is a list of entries. Entries are never edited or deleted: a mistake is voided (voided_at is set) and
-- counted again, so the table is its own audit trail. Totals are sums of the entries that are not voided.

create extension if not exists pgcrypto;

create table public.locations (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- What the app has learned about each package NDC (from RxNorm and the FDA NDC directory).
create table public.items (
  ndc11 text primary key check (ndc11 ~ '^\d{11}$'),
  ndc10 text,
  name text not null,
  strength text,
  form text,
  labeler text,
  package_description text,
  updated_at timestamptz not null default now()
);

-- One inventory event: "Annual inventory 2027", "Fridge cycle count, week 3".
create table public.count_sessions (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  started_at timestamptz not null default now(),
  closed_at timestamptz,
  created_by uuid default auth.uid() references auth.users (id)
);

create table public.count_entries (
  id uuid primary key,
  session_id uuid not null references public.count_sessions (id),
  location_id uuid references public.locations (id),
  ndc11 text check (ndc11 ~ '^\d{11}$'),
  description text, -- for things with no readable NDC
  lot text,
  expiry date,
  qty numeric not null check (qty >= 0),
  unit text not null check (unit in ('package', 'each')),
  method text not null check (method in ('scan', 'manual', 'pill_count', 'photo_ai')),
  note text,
  counted_by uuid not null default auth.uid() references auth.users (id),
  counted_by_name text,
  counted_at timestamptz not null,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references auth.users (id),
  check (ndc11 is not null or description is not null)
);

create index count_entries_session on public.count_entries (session_id, location_id);
create index count_entries_ndc on public.count_entries (ndc11);

-- An update may only void an entry; everything else stays as counted.
create function public.count_entries_void_only() returns trigger
language plpgsql as $$
begin
  if (to_jsonb(new) - 'voided_at' - 'voided_by') is distinct from (to_jsonb(old) - 'voided_at' - 'voided_by') then
    raise exception 'count entries cannot be edited: void the entry and count again';
  end if;
  if old.voided_at is not null and new.voided_at is distinct from old.voided_at then
    raise exception 'this entry is already voided';
  end if;
  new.voided_by := auth.uid();
  return new;
end $$;

create trigger count_entries_void_only before update on public.count_entries
  for each row execute function public.count_entries_void_only();

-- Totals per session, location, drug, lot and unit.
create view public.session_totals with (security_invoker = true) as
select
  e.session_id,
  e.location_id,
  l.name as location,
  e.ndc11,
  coalesce(i.name, e.description) as name,
  i.strength,
  i.form,
  i.package_description,
  e.lot,
  e.expiry,
  e.unit,
  sum(e.qty) as qty,
  count(*) as entries,
  max(e.counted_at) as last_counted_at
from public.count_entries e
left join public.locations l on l.id = e.location_id
left join public.items i on i.ndc11 = e.ndc11
where e.voided_at is null
group by e.session_id, e.location_id, l.name, e.ndc11, coalesce(i.name, e.description), i.strength, i.form,
  i.package_description, e.lot, e.expiry, e.unit;

-- Access: anyone signed in can read and count. Nobody can delete. Sign-ups should be turned off in the
-- dashboard (Authentication > Sign In / Providers) so that only people you invite have accounts.
alter table public.locations enable row level security;
alter table public.items enable row level security;
alter table public.count_sessions enable row level security;
alter table public.count_entries enable row level security;

create policy "read" on public.locations for select to authenticated using (true);
create policy "add" on public.locations for insert to authenticated with check (true);
create policy "change" on public.locations for update to authenticated using (true) with check (true);

create policy "read" on public.items for select to authenticated using (true);
create policy "add" on public.items for insert to authenticated with check (true);
create policy "change" on public.items for update to authenticated using (true) with check (true);

create policy "read" on public.count_sessions for select to authenticated using (true);
create policy "add" on public.count_sessions for insert to authenticated with check (true);
create policy "change" on public.count_sessions for update to authenticated using (true) with check (true);

create policy "read" on public.count_entries for select to authenticated using (true);
create policy "add own" on public.count_entries for insert to authenticated with check (counted_by = auth.uid());
create policy "void" on public.count_entries for update to authenticated using (true) with check (true);

revoke all on public.locations, public.items, public.count_sessions, public.count_entries, public.session_totals from anon;
