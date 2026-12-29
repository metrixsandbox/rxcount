-- Bins: where stock is kept (a pocket in a fridge, a bin on a cart), what belongs in each, and its PAR, the
-- amount to keep on hand. The app prints a 2D label for each bin that carries the bin's id.
--
-- A bin is never deleted: one that is no longer used is marked inactive.

create table public.bins (
  id uuid primary key,
  location_id uuid references public.locations (id),
  code text not null,               -- as written on the shelf: "03-04-02"
  name text not null,               -- what is kept in it
  item_no text,                     -- the supplier's or the hospital's item number, when the bin label has one
  ndc11 text check (ndc11 ~ '^\d{11}$'),
  par numeric check (par >= 0),
  unit text not null default 'each', -- what PAR is counted in: each, box, case, bag
  full_qty numeric check (full_qty >= 0), -- how many the bin holds when full, for estimating from a photo
  arrangement text,                 -- how the stock sits: rows, stacked, loose
  note text,
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index bins_location on public.bins (location_id, code);

alter table public.bins enable row level security;
create policy "read" on public.bins for select to authenticated using (public.is_staff());
create policy "add" on public.bins for insert to authenticated with check (public.is_staff());
create policy "change" on public.bins for update to authenticated using (public.is_staff()) with check (public.is_staff());

revoke all on public.bins from anon;
revoke delete, truncate on public.bins from authenticated;
grant select, insert, update on public.bins to authenticated;
