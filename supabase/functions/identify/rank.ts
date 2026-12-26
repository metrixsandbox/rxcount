// Chooses which training examples to show next to a new photo.

export interface Example {
  id: string;
  label: string;
  quantity: number;
  unit: string;
  note: string | null;
  image_path: string;
  source: string;
  ai_quantity: number | null;
  created_at: string;
}

// Words that say nothing about which stock a photo shows.
const COMMON = new Set(["the", "and", "for", "with", "this", "that", "are", "from", "there", "some", "each", "per", "one", "two"]);

const words = (s: string) => new Set((s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length > 2 && !COMMON.has(w)));

/**
 * Up to `max` examples: the ones whose label or note shares the most words with what the counter said about
 * the photo come first, then the newest. With no hint the newest are used.
 */
export function pickExamples<T extends Pick<Example, "label" | "note" | "created_at">>(examples: T[], hint: string, max = 4): T[] {
  const want = words(hint);
  const score = (e: T) => {
    let n = 0;
    for (const w of words(`${e.label} ${e.note ?? ""}`)) if (want.has(w)) n++;
    return n;
  };
  return examples
    .map((e) => ({ e, s: score(e) }))
    .sort((a, b) => b.s - a.s || b.e.created_at.localeCompare(a.e.created_at))
    .slice(0, max)
    .map((x) => x.e);
}
