-- Training examples for photo estimates: a photo of a known amount, with the amount a person counted.
-- The identify function shows the most relevant ones to Claude next to each new photo, so its estimates are
-- calibrated to this pharmacy's bins, shelves and packaging.

create table public.quantity_examples (
  id uuid primary key,
  label text not null, -- what the photo shows: "ondansetron 4 mg/2 mL vials, blue bin"
  ndc11 text check (ndc11 ~ '^\d{11}$'),
  quantity numeric not null check (quantity >= 0),
  unit text not null check (unit in ('package', 'each')),
  note text, -- how to judge it: "3 rows deep, 5 across"
  image_path text not null, -- object name in the 'examples' storage bucket
  source text not null default 'taught' check (source in ('taught', 'correction')),
  ai_quantity numeric, -- for corrections: what the estimate was before a person fixed it
  active boolean not null default true,
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);

alter table public.quantity_examples enable row level security;
create policy "read" on public.quantity_examples for select to authenticated using (true);
create policy "add own" on public.quantity_examples for insert to authenticated with check (created_by = auth.uid());
create policy "change" on public.quantity_examples for update to authenticated using (true) with check (true);
revoke all on public.quantity_examples from anon;

-- The photos themselves: a private bucket that signed-in staff can read and add to.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('examples', 'examples', false, 2097152, array['image/jpeg'])
on conflict (id) do nothing;

create policy "examples read" on storage.objects for select to authenticated using (bucket_id = 'examples');
create policy "examples add" on storage.objects for insert to authenticated with check (bucket_id = 'examples');
