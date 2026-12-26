-- New Supabase projects no longer give the API roles access to tables automatically, so say what signed-in
-- users may do. Row-level security (0001, 0002) still decides which rows. Nobody is granted DELETE.

grant usage on schema public to authenticated;
grant select, insert, update on public.locations, public.items, public.count_sessions, public.count_entries,
  public.quantity_examples to authenticated;
grant select on public.session_totals to authenticated;
