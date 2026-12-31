-- A pocket of a shelf has edges a person drew on a photo of the shelf: where the pocket is in the picture,
-- as fractions of its width and height: {"x": 0.52, "y": 0.4, "w": 0.4, "h": 0.2}. The edges are drawn on
-- each count photo so that the products in one drawer are told apart by place, not only by their labels.
alter table public.bins add column region jsonb;
