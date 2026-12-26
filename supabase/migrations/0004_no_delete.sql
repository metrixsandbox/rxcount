-- Row-level security already has no delete rule, so deletes remove nothing. Take the permission away as well,
-- so that it stays that way if a rule is ever added by mistake.
revoke delete, truncate on public.locations, public.items, public.count_sessions, public.count_entries,
  public.quantity_examples from authenticated, anon;
