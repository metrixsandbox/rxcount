-- Until now every rule said "anyone signed in". That makes the sign-up switch in the dashboard the only thing
-- between a stranger and the whole inventory. From here on an account must also be on the staff list.
--
-- To add a colleague after they have an account (SQL editor in the dashboard):
--   insert into public.staff (user_id, note) select id, 'Name' from auth.users where email = 'them@example.org';
-- To remove one:
--   delete from public.staff where user_id = (select id from auth.users where email = 'them@example.org');

create table public.staff (
  user_id uuid primary key references auth.users (id) on delete cascade,
  note text,
  added_at timestamptz not null default now()
);

-- No rules on purpose: the list can be read and changed only from the SQL editor, never through the app.
alter table public.staff enable row level security;
revoke all on public.staff from anon, authenticated;

-- The account that set the project up is the first member of staff.
insert into public.staff (user_id, note)
select id, 'first account' from auth.users order by created_at limit 1;

create function public.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.staff where user_id = (select auth.uid()));
$$;
revoke all on function public.is_staff() from public, anon;
grant execute on function public.is_staff() to authenticated;

-- Every rule: staff only.
alter policy "read" on public.locations using (public.is_staff());
alter policy "add" on public.locations with check (public.is_staff());
alter policy "change" on public.locations using (public.is_staff()) with check (public.is_staff());

alter policy "read" on public.items using (public.is_staff());
alter policy "add" on public.items with check (public.is_staff());
alter policy "change" on public.items using (public.is_staff()) with check (public.is_staff());

alter policy "read" on public.count_sessions using (public.is_staff());
alter policy "add" on public.count_sessions with check (public.is_staff());
alter policy "change" on public.count_sessions using (public.is_staff()) with check (public.is_staff());

alter policy "read" on public.count_entries using (public.is_staff());
alter policy "add own" on public.count_entries with check (public.is_staff() and counted_by = auth.uid());
alter policy "void" on public.count_entries using (public.is_staff()) with check (public.is_staff());

alter policy "read" on public.quantity_examples using (public.is_staff());
alter policy "add own" on public.quantity_examples with check (public.is_staff() and created_by = auth.uid());
alter policy "change" on public.quantity_examples using (public.is_staff()) with check (public.is_staff());

alter policy "read" on public.label_profiles using (public.is_staff());
alter policy "add" on public.label_profiles with check (public.is_staff());
alter policy "change" on public.label_profiles using (public.is_staff()) with check (public.is_staff());

alter policy "examples read" on storage.objects using (bucket_id = 'examples' and public.is_staff());
alter policy "examples add" on storage.objects with check (bucket_id = 'examples' and public.is_staff());

-- Who and when are written by the server, not taken from the phone. counted_at stays the phone's: it is the
-- moment of counting, which may be hours before an offline phone gets to send it.
create function public.count_entries_stamp() returns trigger
language plpgsql as $$
begin
  new.created_at := now();
  new.counted_by := coalesce(auth.uid(), new.counted_by);
  if new.voided_at is null then
    new.voided_by := null;
  else -- voided on the phone before it was ever sent
    new.voided_at := now();
    new.voided_by := auth.uid();
  end if;
  return new;
end $$;

create trigger count_entries_stamp before insert on public.count_entries
  for each row execute function public.count_entries_stamp();

-- Voiding: the time and the person are recorded once, at the moment of voiding, and cannot be rewritten by a
-- later update that changes nothing.
create or replace function public.count_entries_void_only() returns trigger
language plpgsql as $$
begin
  if (to_jsonb(new) - 'voided_at' - 'voided_by') is distinct from (to_jsonb(old) - 'voided_at' - 'voided_by') then
    raise exception 'count entries cannot be edited: void the entry and count again';
  end if;
  if old.voided_at is not null then
    if new.voided_at is distinct from old.voided_at then
      raise exception 'this entry is already voided';
    end if;
    new.voided_by := old.voided_by;
  elsif new.voided_at is not null then
    new.voided_at := now();
    new.voided_by := auth.uid();
  else
    new.voided_by := null;
  end if;
  return new;
end $$;

-- An entry stores only the NDC; the name printed on the cart list comes from items. Once an NDC has its
-- description it is kept, so that changing it cannot relabel entries already counted. The update is skipped
-- rather than refused, because phones re-send items they already know.
create function public.items_keep() returns trigger
language plpgsql as $$
begin
  return null;
end $$;

create trigger items_keep before update on public.items
  for each row execute function public.items_keep();

-- A closed count keeps its name and its dates, and nobody can take over who started a count. Entries counted
-- before closing may still arrive from a phone that was offline, so entries are not blocked here.
create function public.count_sessions_keep() returns trigger
language plpgsql as $$
begin
  if old.closed_at is not null then
    return null;
  end if;
  new.created_by := old.created_by;
  new.started_at := old.started_at;
  return new;
end $$;

create trigger count_sessions_keep before update on public.count_sessions
  for each row execute function public.count_sessions_keep();

-- Training examples: the words are shown to the photo reader next to other people's photos, so keep them
-- short, and let an update do one thing only: retire an example.
alter table public.quantity_examples
  add constraint quantity_examples_label_short check (char_length(label) <= 200),
  add constraint quantity_examples_note_short check (note is null or char_length(note) <= 300);
revoke update on public.quantity_examples from authenticated;
grant update (active) on public.quantity_examples to authenticated;

alter table public.label_profiles
  add constraint label_profiles_small check (octet_length(data::text) <= 16000);
