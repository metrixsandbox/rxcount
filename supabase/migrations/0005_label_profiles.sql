-- What the label reader has learned, shared by every phone. One row per product ("n:00409490234"), per
-- manufacturer ("l:00409", the labeler part of the NDC) and one for the overall score ("g:all").
create table public.label_profiles (
  key text primary key check (key ~ '^(n:\d{11}|l:\d{5}|g:all)$'),
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.label_profiles enable row level security;
create policy "read" on public.label_profiles for select to authenticated using (true);
create policy "add" on public.label_profiles for insert to authenticated with check (true);
create policy "change" on public.label_profiles for update to authenticated using (true) with check (true);
revoke all on public.label_profiles from anon;
revoke delete, truncate on public.label_profiles from authenticated;
grant select, insert, update on public.label_profiles to authenticated;
