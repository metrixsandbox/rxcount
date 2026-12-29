-- What a bin's stock is, beyond its name: the lot and expiry on hand, and how many single items are in each
-- thing that is counted (10 syringes in a box), so a count of boxes can also be read as a count of syringes.
alter table public.bins add column lot text;
alter table public.bins add column expiry date;
alter table public.bins add column per_pack numeric check (per_pack > 0);
