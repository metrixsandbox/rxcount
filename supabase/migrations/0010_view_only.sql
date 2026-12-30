-- View-only accounts: a pharmacist who looks at what is in stock and changes nothing. Until now everyone on
-- the staff list could add and change. From here on, adding and changing also needs view_only to be off.
-- Run after 0007 and 0008 (it changes their rules too).
--
-- To make an account view-only (SQL editor in the dashboard):
--   update public.staff set view_only = true where user_id = (select id from auth.users where email = 'them@example.org');
-- To add a new colleague as view-only in one go:
--   insert into public.staff (user_id, note, view_only) select id, 'Name', true from auth.users where email = 'them@example.org';
-- To let them count again:
--   update public.staff set view_only = false where user_id = (select id from auth.users where email = 'them@example.org');

alter table public.staff add column view_only boolean not null default false;

create function public.can_write() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.staff where user_id = (select auth.uid()) and not view_only);
$$;
revoke all on function public.can_write() from public, anon;
grant execute on function public.can_write() to authenticated;

-- What the app asks after sign-in, to show the right screens: 'write', 'view', or 'none' (not on the list).
create function public.my_access() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select case when view_only then 'view' else 'write' end from public.staff where user_id = (select auth.uid())), 'none');
$$;
revoke all on function public.my_access() from public, anon;
grant execute on function public.my_access() to authenticated;

-- Reading stays "staff"; every rule that adds or changes becomes "staff who may write".
alter policy "add" on public.locations with check (public.can_write());
alter policy "change" on public.locations using (public.can_write()) with check (public.can_write());

alter policy "add" on public.items with check (public.can_write());
alter policy "change" on public.items using (public.can_write()) with check (public.can_write());

alter policy "add" on public.count_sessions with check (public.can_write());
alter policy "change" on public.count_sessions using (public.can_write()) with check (public.can_write());

alter policy "add own" on public.count_entries with check (public.can_write() and counted_by = auth.uid());
alter policy "void" on public.count_entries using (public.can_write()) with check (public.can_write());

alter policy "add own" on public.quantity_examples with check (public.can_write() and created_by = auth.uid());
alter policy "change" on public.quantity_examples using (public.can_write()) with check (public.can_write());

alter policy "add" on public.label_profiles with check (public.can_write());
alter policy "change" on public.label_profiles using (public.can_write()) with check (public.can_write());

alter policy "add" on public.bins with check (public.can_write());
alter policy "change" on public.bins using (public.can_write()) with check (public.can_write());

alter policy "add own" on public.bin_counts with check (public.can_write() and counted_by = auth.uid());

alter policy "examples add" on storage.objects with check (bucket_id = 'examples' and public.can_write());
