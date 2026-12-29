-- Bin counts: how many were in a bin when someone looked, for reordering against PAR. A count is either a
-- person's own ('hand') or an estimate from a photo that the person accepted ('photo'), which keeps its range.
-- Counts are only ever added; the newest count of a bin is what is on hand.

create table public.bin_counts (
  id uuid primary key,
  bin_id uuid not null references public.bins (id),
  qty numeric not null check (qty >= 0),
  unit text not null,
  method text not null check (method in ('hand', 'photo')),
  low numeric,                      -- for 'photo': the range the estimate came with; high may be unknown
  high numeric,
  ai_qty numeric,                   -- what the photo estimate said, whatever the person then saved
  ai_low numeric,
  ai_high numeric,
  ai_exact boolean,
  ai_model text,
  note text,
  counted_by uuid not null default auth.uid() references auth.users (id),
  counted_by_name text,
  counted_at timestamptz not null,  -- the phone's clock: the moment of counting
  created_at timestamptz not null default now()
);

create index bin_counts_bin on public.bin_counts (bin_id, counted_at desc);

alter table public.bin_counts enable row level security;
create policy "read" on public.bin_counts for select to authenticated using (public.is_staff());
create policy "add own" on public.bin_counts for insert to authenticated with check (public.is_staff() and counted_by = auth.uid());

revoke all on public.bin_counts from anon;
revoke update, delete, truncate on public.bin_counts from authenticated;
grant select, insert on public.bin_counts to authenticated;

-- A bin photographed and then counted by hand is a teaching example for that bin: the next estimate of the
-- same bin is shown it. Bins are counted in more units than packages and single items.
alter table public.quantity_examples add column bin_id uuid references public.bins (id);
alter table public.quantity_examples drop constraint if exists quantity_examples_unit_check;
alter table public.quantity_examples add constraint quantity_examples_unit_check check (char_length(unit) between 1 and 20);
alter table public.quantity_examples drop constraint if exists quantity_examples_source_check;
alter table public.quantity_examples add constraint quantity_examples_source_check check (source in ('taught', 'correction', 'bin_count'));
create index quantity_examples_bin on public.quantity_examples (bin_id, created_at desc) where active;
