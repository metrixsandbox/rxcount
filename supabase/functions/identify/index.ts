// Supabase Edge Function: reads a photo of pharmacy stock (a shelf, a bin, a package or a label) with Claude and
// returns what it sees as a list the app shows for a person to confirm. The Anthropic API key stays here, on the
// server; the phone never has it.
//
// Sent with `bin` (a bin from the app's bin list) it does one narrower job instead: it counts how many of
// that bin's product are in the photo and gives a range, for checking the bin against its PAR.
// Sent with `shelf` (several pockets, each with its own product) it counts every pocket from the one photo.
// Sent with `layout: true` it lists the products kept in the place photographed, to set its pockets up.
//
// Deploy:  supabase functions deploy identify
// Secret:  supabase secrets set ANTHROPIC_API_KEY=sk-ant-...

import Anthropic from "npm:@anthropic-ai/sdk@^1.25.0";
import { zodOutputFormat } from "npm:@anthropic-ai/sdk@^1.25.0/helpers/zod";
import { z } from "npm:zod@^4";
import { createClient } from "npm:@supabase/supabase-js@^2";
import { type Example, pickExamples } from "./rank.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const MAX_IMAGE_BASE64 = 6_000_000; // about 4.5 MB of JPEG; the app sends well under 1 MB
const MAX_EXAMPLES = 4; // each example is another image for Claude to read, so a few good ones beat many

function toBase64(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const Result = z.object({
  items: z.array(
    z.object({
      name: z.string().describe("Drug name as printed, generic first when both are shown"),
      strength: z.string().nullable().describe("For example '10 mg' or '50 mg/mL'"),
      form: z.string().nullable().describe("For example 'tablet', 'vial', 'premixed bag'"),
      ndc: z.string().nullable().describe("NDC exactly as printed, with hyphens, or null when it cannot be read"),
      lot: z.string().nullable(),
      expiry: z.string().nullable().describe("YYYY-MM-DD; use the last day of the month when only month and year are printed"),
      quantity: z.number().nullable().describe("How many of this item are visible, or null when it cannot be judged"),
      unit: z.enum(["package", "each"]).describe("'package' for bottles, cartons, vials, bags; 'each' for loose tablets or capsules"),
      quantity_is_exact: z.boolean().describe("True only when every unit was individually visible and counted"),
      confidence: z.enum(["high", "medium", "low"]),
      note: z.string().nullable().describe("What a person should check, in one short sentence, or null"),
    }),
  ),
  problems: z.array(z.string()).describe("Things that limit the reading: glare, blur, items hidden behind others"),
});

const SYSTEM = `You help pharmacy staff take inventory. Each photo shows medication stock: a shelf, a bin, a single package, or a label.

List each distinct product you can see (same drug, strength, form and package size is one product). For each, read what is printed and count the units that are visible.

Accuracy matters more than completeness, because a person confirms every line before it is saved and a wrong drug or strength is worse than a missing one:
- Copy the name, strength, NDC, lot and expiry only from text you can read in the photo. Where a field is not legible, return null for it. Never fill in an NDC from memory.
- Look-alike names and strengths are common on pharmacy shelves. When a label is partly hidden or blurred enough that two readings are possible, set confidence to low and say in the note which part to check.
- Count only units you can see. When units are stacked or hidden behind the front row, give the visible count, set quantity_is_exact to false, and say in the note that there may be more behind.
- A photo that shows a patient's name or other patient details: do not transcribe those details. Mention in problems that a patient label is in the photo.

Some requests begin with reference examples from this pharmacy: earlier photos with the quantity a person counted, and sometimes a note on how the stock is arranged. Use them to calibrate your quantity estimates for the new photo: how deep its shelves and bins are, how many units a full row or layer holds, how big the packages are. They are evidence about quantity only. Read the name, strength, NDC, lot and expiry from the new photo alone, and report only what the new photo shows. When an example clearly shows the same product in the same kind of container, say in the note that the estimate is based on it.

When the photo shows no medication, return an empty list and say what the photo shows in problems.`;

// --- Counting one bin against its PAR ---------------------------------------------------------------

// The larger model: counting what is stacked and hidden is where it earns its cost (a few cents a photo).
// Set the secret BIN_COUNT_MODEL to use another, for example claude-haiku-5-5 for a fraction of a cent.
const BIN_MODEL = Deno.env.get("BIN_COUNT_MODEL") || "claude-opus-5-6";
const MAX_BIN_EXAMPLES = 3;

const BinCount = z.object({
  count: z.number().nullable().describe("Best single estimate of how many units are in the bin, hidden ones included. Null when the photo cannot be counted."),
  low: z.number().nullable().describe("The fewest there could reasonably be. Null when count is null."),
  high: z.number().nullable().describe("The most there could reasonably be. Null when count is null."),
  exact: z.boolean().describe("True only when every unit is individually visible and nothing could be hidden underneath or behind"),
  basis: z.string().describe("One short sentence a person standing at the bin can check: what was counted and what was assumed"),
  retake: z.string().nullable().describe("When count is null: what photo would work, in one short sentence. Otherwise null."),
});

const BIN_SYSTEM = `You help pharmacy staff check stock against PAR levels, the amount of each product to keep on hand. Each request is one photo of one storage bin, taken by someone standing at it. The request says what the bin holds, so you are not identifying the product: you are working out how many units of it are in the bin.

Your number decides whether the bin is reordered. The person sees your estimate and its range before it is saved, and is asked to count by hand whenever the range reaches both sides of PAR. So an honest range matters more than a confident number. A range that is too narrow can hide a bin that has run low; a range that is too wide only costs someone a hand count.

How to count:
- Count in the unit the request names. When the unit is a box, case or pack, count those, not what is inside them; an opened one still counts as one.
- Start with the units you can make out one by one. Then work out what you cannot see: layers underneath, rows behind, units buried in a pile. Use what the photo shows about it: how deep the bin is, how big one unit is, how high the stock sits against the bin's sides, and whether the visible layer looks like the only one.
- count is your best estimate of everything in the bin, hidden units included. low and high are the range you would be surprised to find the true number outside of. Loose heaps of bags or wrapped items deserve a wide range; neat rows a narrow one.
- When every unit is individually visible and nothing could be underneath or behind, low, high and count are the same number and exact is true. An empty bin is 0, exact.
- Something in the bin that is plainly a different product is not counted; say so in basis.
- When the photo does not let you count this bin (it is too far away, shows several bins with none clearly the subject, or is blurred or dark), set count, low and high to null and say in retake what photo would work.
- basis is for the person at the bin: say what you counted and what you assumed, such as "2 rows of 5 visible, and the stack looks 2 deep". Keep it to one sentence.

Some requests begin with reference examples: earlier photos of this same bin, each with the number a person then counted by hand. They are the best evidence there is for how full this bin looks at a given count, so weigh them heavily, and where an earlier estimate was wrong, learn from which way it was wrong.

The photo may show a patient label. Do not transcribe anything from it.`;

interface Bin { id?: string; code?: string; name?: string; unit?: string; par?: number | null; full_qty?: number | null; note?: string | null }

const clip = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// deno-lint-ignore no-explicit-any
async function countBin(client: Anthropic, supabase: any, bin: Bin, image: string, mediaType: string, hint: string, fail: (e: unknown) => Response) {
  const name = clip(bin.name, 160);
  const unit = clip(bin.unit, 20) || "each";
  if (!name) return json({ error: "The bin has no contents named." }, 400);

  // Earlier photos of this same bin that a person then counted. Without the bin_id column (before migration
  // 0008) or with none taken yet there are simply no examples.
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  let examplesUsed = 0;
  if (bin.id && /^[0-9a-f-]{36}$/i.test(bin.id)) {
    const { data: examples } = await supabase.from("quantity_examples")
      .select("quantity, unit, note, image_path, ai_quantity, created_at")
      .eq("active", true).eq("bin_id", bin.id).order("created_at", { ascending: false }).limit(MAX_BIN_EXAMPLES);
    for (const ex of examples ?? []) {
      const { data: file } = await supabase.storage.from("examples").download(ex.image_path);
      if (!file) continue;
      examplesUsed++;
      const was = ex.ai_quantity != null && Number(ex.ai_quantity) !== Number(ex.quantity) ? ` The estimate from this photo was ${ex.ai_quantity}.` : "";
      content.push(
        { type: "text", text: `Reference example ${examplesUsed}: this bin on ${String(ex.created_at).slice(0, 10)}. Counted by hand: ${ex.quantity} (${ex.unit}).${was}${ex.note ? ` Staff note: ${clip(ex.note, 200)}` : ""}` },
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: toBase64(new Uint8Array(await file.arrayBuffer())) } },
      );
    }
  }

  const facts = [
    `Bin ${clip(bin.code, 40) || "(no code)"} holds: ${name}.`,
    `Count in: ${unit === "each" ? "single units (each vial, bag, syringe or carton as it is stocked)" : unit}.`,
    typeof bin.par === "number" ? `PAR for this bin is ${bin.par}.` : "",
    typeof bin.full_qty === "number" ? `When full the bin holds about ${bin.full_qty}.` : "",
    bin.note ? `Note on the bin: ${clip(bin.note, 200)}` : "",
    hint ? `Counter's note about this photo: ${hint}` : "",
  ].filter(Boolean).join("\n");
  content.push(
    { type: "text", text: examplesUsed ? "The new photo of the bin:" : "The photo of the bin:" },
    { type: "image", source: { type: "base64", media_type: mediaType as "image/jpeg", data: image } },
    { type: "text", text: facts },
  );

  try {
    const response = await client.beta.messages.parse({
      model: BIN_MODEL,
      max_tokens: 16000,
      // Thinking is always on for this model; effort decides how carefully it works through layers and rows.
      output_config: { effort: "high", format: zodOutputFormat(BinCount) },
      // Should the model's safety checks decline a photo, the request is retried on the model Anthropic
      // recommends instead of failing. The small model has no such fallback and must not be sent the parameter.
      ...(BIN_MODEL.includes("haiku") ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
      system: BIN_SYSTEM,
      messages: [{ role: "user", content }],
    });
    if (response.stop_reason === "refusal") return json({ error: "The photo could not be processed. Count this bin by hand." }, 422);
    // The reply did not come out in the agreed shape. Asking again usually works.
    if ((response.stop_reason as string) === "schema_enforcement_failed") return json({ error: "The estimate did not come through. Try again, or count this bin by hand." }, 502);
    if (response.stop_reason !== "end_turn" || !response.parsed_output) return json({ error: "The estimate was cut short. Try again, or count this bin by hand." }, 422);
    return json({ ...response.parsed_output, model: response.model, examples_used: examplesUsed });
  } catch (error) {
    // A reply that is not readable JSON is thrown by the SDK as a plain error, not an API error.
    if (!(error instanceof Anthropic.APIError)) {
      console.error(error);
      return json({ error: "The estimate did not come through. Try again, or count this bin by hand." }, 502);
    }
    return fail(error);
  }
}

// --- A shelf, drawer or bin that holds several products, each in its own pocket -------------------------

const MAX_POCKETS = 24;

const Layout = z.object({
  pockets: z.array(z.object({
    n: z.number().nullable().describe("The number of the outline this product is in, when the photo has numbered outlines. Otherwise null."),
    name: z.string().describe("The product as printed on it: drug name, then strength or size, such as 'Rituxan (rituximab) 500 mg/50 mL'"),
    spot: z.string().describe("Where it sits as the photo is held, in a few words a person can find it by: 'back left', 'front row', 'right column, middle'"),
    unit: z.enum(["each", "box", "vial", "bag", "pack", "kit"]).describe("What a person would count there: 'box' for cartons, 'vial' or 'bag' for loose ones, 'each' for anything else"),
    per_pack: z.number().nullable().describe("How many single items one box holds, only when printed on it ('10 x 5 mL' is 10). Otherwise null."),
    arrangement: z.string().describe("How the stock sits, for whoever counts it later: 'cartons on end in one layer, 6 across', 'flat, stacked 2 or 3 deep', 'loose vials'"),
    visible: z.number().nullable().describe("How many of that unit are there now, as well as can be told. Null when it cannot be judged."),
  })),
  problems: z.array(z.string()).describe("What limits the reading: glare, labels facing away, products that could not be named"),
});

const LAYOUT_SYSTEM = `You help pharmacy staff set up stock counting. The photo shows one storage place that holds several different products: a drawer, a divided bin, a tray or a shelf. Each product has its own pocket or its own patch of the space, and it stays there; only the amount changes. Your list becomes the map of that place, which a person corrects and then uses for every later count.

List each distinct product once (same drug, strength, form and package size is one product), in reading order: back to front, left to right, as the photo is held.
- Name a product only from text you can read on it. Look-alike names and strengths are common; when a label is turned away or too small to read, name what can be read, say "strength not legible" in the name, and add a line to problems. Never guess a strength.
- Leave out what belongs to a neighbouring shelf, bin or drawer at the edge of the photo, and loose paperwork.
- A typed or handwritten label on a pocket names what belongs there even when the pocket is empty: list it with visible 0.
- Supplies (flush syringes, tubing sets, IV bags) are listed like drugs.
- spot must let a person find the pocket; arrangement must say what is hard to see from above, such as how many layers deep the stock sits.
- visible is a count of what is there now in the unit you chose; an opened box counts as one box.

The photo may show a patient label. Do not transcribe anything from it.`;

const ShelfCount = z.object({
  pockets: z.array(z.object({
    n: z.number().describe("The pocket's number in the request's list"),
    count: z.number().nullable().describe("Best estimate of how many units are in this pocket, hidden ones included. Null when it cannot be counted from this photo."),
    low: z.number().nullable().describe("The fewest there could reasonably be. Null when count is null."),
    high: z.number().nullable().describe("The most there could reasonably be. Null when count is null."),
    exact: z.boolean().describe("True only when every unit is individually visible and nothing could be underneath or behind"),
    basis: z.string().describe("One short sentence a person at the shelf can check: what was counted and what was assumed"),
    retake: z.string().nullable().describe("When count is null: why, in a few words. Otherwise null."),
  })),
  other: z.string().nullable().describe("Stock in the photo that belongs to none of the listed pockets, named in one sentence. Otherwise null."),
  retake: z.string().nullable().describe("When no pocket could be counted: what photo would work. Otherwise null."),
});

const SHELF_SYSTEM = `You help pharmacy staff check stock against PAR levels, the amount of each product to keep on hand. Each request is one photo of one storage place (a drawer, a divided bin, a tray or a shelf) that holds several products, each in its own pocket. The request lists the pockets: what each holds, where it sits, what it is counted in, and how its stock is arranged. The products do not move between pockets; only the amounts change. You are working out how many are in each pocket now.

Your numbers decide what is reordered. The person sees each estimate with its range before saving, and counts a pocket by hand whenever its range reaches both sides of its PAR. An honest range matters more than a confident number: too narrow can hide a pocket that has run low; too wide only costs a hand count.

For every pocket in the list, in the list's order:
- Find it by where the list says it is and by what is printed on the stock there. A product found somewhere other than its listed spot still counts toward its pocket; say so in basis.
- Count in the pocket's unit. When that is a box, case or pack, count those, not what is inside; an opened one still counts as one. Loose single items lying beside the boxes are not boxes: leave them out of the count and mention them in basis.
- Start from the units you can make out one by one, then work out what you cannot see: layers underneath, rows behind. Use the pocket's listed arrangement, how tall one unit is against the container's sides, and whether the top layer looks like the only one. count includes the hidden units; low and high are the range you would be surprised to find the truth outside of.
- When every unit is individually visible and nothing could be underneath or behind, low, high and count are the same and exact is true. An empty pocket is 0, exact.
- When the pocket is out of the picture, covered, or too blurred to count, set count, low and high to null and say why in retake. Do not guess.
- basis is for the person standing there: "5 rows of 6 cartons on end, one layer", in one sentence.

Stock that plainly belongs to none of the pockets is not counted anywhere; name it in other. Neighbouring shelves and bins at the edges of the photo are not part of this request.

Some requests begin with reference examples: earlier photos of this same place, each with the numbers a person then counted by hand (and often the same numbered outlines). They are the best evidence there is for how a given amount looks here, so weigh them heavily.

The photo may show a patient label. Do not transcribe anything from it.`;

interface Pocket { outlined?: boolean; id?: string; code?: string; name?: string; unit?: string; par?: number | null; per_pack?: number | null; arrangement?: string | null; note?: string | null }

// deno-lint-ignore no-explicit-any
async function ask(client: Anthropic, system: string, format: any, content: Anthropic.Beta.BetaContentBlockParam[], extra: Record<string, unknown>, fail: (e: unknown) => Response) {
  const sorry = "Try again, or count by hand.";
  try {
    const response = await client.beta.messages.parse({
      model: BIN_MODEL,
      max_tokens: 16000,
      output_config: { effort: "high", format: zodOutputFormat(format) },
      ...(BIN_MODEL.includes("haiku") ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
      system,
      messages: [{ role: "user", content }],
    });
    if (response.stop_reason === "refusal") return json({ error: "The photo could not be processed. Count by hand." }, 422);
    if ((response.stop_reason as string) === "schema_enforcement_failed") return json({ error: `The reading did not come through. ${sorry}` }, 502);
    if (response.stop_reason !== "end_turn" || !response.parsed_output) return json({ error: `The reading was cut short. ${sorry}` }, 422);
    return json({ ...(response.parsed_output as Record<string, unknown>), model: response.model, ...extra });
  } catch (error) {
    if (!(error instanceof Anthropic.APIError)) {
      console.error(error);
      return json({ error: `The reading did not come through. ${sorry}` }, 502);
    }
    return fail(error);
  }
}

function findPockets(client: Anthropic, image: string, mediaType: string, hint: string, boxes: number, fail: (e: unknown) => Response) {
  const outlined = boxes > 0
    ? `A person has drawn ${boxes} numbered outline${boxes === 1 ? "" : "s"} on the photo in bright pink, each round one pocket. Give exactly one entry for each outline, with its number in n: the product kept inside that outline. Ignore everything outside the outlines. The outlines are drawn by hand and may cut a package at the edge; a package belongs to the outline most of it is in. An outline with nothing readable in it still gets an entry, named "not legible".`
    : "List the products kept here.";
  return ask(client, LAYOUT_SYSTEM, Layout, [
    { type: "text", text: "The photo of the storage place:" },
    { type: "image", source: { type: "base64", media_type: mediaType as "image/jpeg", data: image } },
    { type: "text", text: `${outlined}${hint ? `\nNote from the person setting it up: ${hint}` : ""}` },
  ], {}, fail);
}

// deno-lint-ignore no-explicit-any
async function countShelf(client: Anthropic, supabase: any, shelf: { code?: string; pockets?: Pocket[]; outlined?: boolean }, image: string, mediaType: string, hint: string, fail: (e: unknown) => Response) {
  const pockets = (Array.isArray(shelf.pockets) ? shelf.pockets : []).slice(0, MAX_POCKETS).filter((p) => clip(p?.name, 160));
  if (!pockets.length) return json({ error: "The shelf has no pockets listed." }, 400);

  // Earlier photos of this same shelf that a person then counted. Each is filed under one of its pockets.
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  let examplesUsed = 0;
  const ids = pockets.map((p) => p.id).filter((id): id is string => !!id && /^[0-9a-f-]{36}$/i.test(id));
  if (ids.length) {
    const { data: examples } = await supabase.from("quantity_examples")
      .select("note, image_path, created_at")
      .eq("active", true).in("bin_id", ids).like("label", "Shelf %").order("created_at", { ascending: false }).limit(MAX_BIN_EXAMPLES);
    for (const ex of examples ?? []) {
      const { data: file } = await supabase.storage.from("examples").download(ex.image_path);
      if (!file) continue;
      examplesUsed++;
      content.push(
        { type: "text", text: `Reference example ${examplesUsed}: this shelf on ${String(ex.created_at).slice(0, 10)}. Counted by hand: ${clip(ex.note, 1500)}` },
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: toBase64(new Uint8Array(await file.arrayBuffer())) } },
      );
    }
  }

  const lines = pockets.map((p, i) => [
    `${i + 1}. ${clip(p.code, 40)}: ${clip(p.name, 160)}.`,
    shelf.outlined ? (p.outlined ? `Outlined on the photo as ${i + 1}.` : "Not outlined.") : "",
    `Count in: ${clip(p.unit, 20) || "each"}.`,
    p.arrangement ? `Where and how it sits: ${clip(p.arrangement, 200)}.` : "",
    typeof p.per_pack === "number" ? `${p.per_pack} in each.` : "",
    typeof p.par === "number" ? `PAR ${p.par}.` : "",
    p.note ? `Note: ${clip(p.note, 120)}.` : "",
  ].filter(Boolean).join(" "));
  content.push(
    { type: "text", text: examplesUsed ? "The new photo of the shelf:" : "The photo of the shelf:" },
    { type: "image", source: { type: "base64", media_type: mediaType as "image/jpeg", data: image } },
    { type: "text", text: `Shelf ${clip(shelf.code, 40) || "(no code)"} has these pockets:\n${lines.join("\n")}${shelf.outlined ? "\nThe person counting has drawn a numbered outline in bright pink round each pocket on the new photo; the number is the pocket's number in this list. Count what is inside each outline. The outlines are drawn by hand: a unit that straddles one belongs to the pocket whose product it is, and a product lying wholly outside its outline is mentioned in basis, not counted." : ""}${hint ? `\nCounter's note about this photo: ${hint}` : ""}` },
  );
  return ask(client, SHELF_SYSTEM, ShelfCount, content, { examples_used: examplesUsed }, fail);
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  // Signed-in staff only: the anon key alone is not enough.
  const auth = req.headers.get("Authorization") ?? "";
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
  });
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData?.user) return json({ error: "Sign in to use photo identification." }, 401);
  // An account is not enough: it must be on the staff list (migration 0006).
  const { data: isStaff } = await supabase.rpc("is_staff");
  if (isStaff !== true) return json({ error: "This account is not on the staff list." }, 403);

  let body: { image?: string; media_type?: string; hint?: string; use_examples?: boolean; bin?: Bin; shelf?: { code?: string; pockets?: Pocket[]; outlined?: boolean }; layout?: boolean; boxes?: number };
  try {
    body = await req.json();
  } catch {
    return json({ error: "The request was not JSON." }, 400);
  }
  const image = body.image ?? "";
  const mediaType = body.media_type ?? "image/jpeg";
  if (!image) return json({ error: "No photo was sent." }, 400);
  if (image.length > MAX_IMAGE_BASE64) return json({ error: "The photo is too large." }, 413);
  if (!["image/jpeg", "image/png", "image/webp"].includes(mediaType)) return json({ error: "Unsupported image type." }, 400);
  const hint = (body.hint ?? "").slice(0, 300);

  if (!Deno.env.get("ANTHROPIC_API_KEY")) return json({ error: "The server has no ANTHROPIC_API_KEY set." }, 500);
  const client = new Anthropic();

  const fail = (error: unknown) => {
    if (error instanceof Anthropic.AuthenticationError) return json({ error: "The server's Anthropic API key was rejected." }, 500);
    if (error instanceof Anthropic.RateLimitError) return json({ error: "Too many photos at once. Wait a moment and try again." }, 429);
    if (error instanceof Anthropic.BadRequestError) return json({ error: `The photo was rejected: ${error.message}` }, 400);
    if (error instanceof Anthropic.APIError) return json({ error: `Claude API error ${error.status}.` }, 502);
    console.error(error);
    return json({ error: "Reading the photo failed." }, 500);
  };

  if (body.layout === true) return findPockets(client, image, mediaType, hint, Math.min(MAX_POCKETS, Math.max(0, Math.floor(Number(body.boxes) || 0))), fail);
  if (body.shelf && typeof body.shelf === "object") return countShelf(client, supabase, body.shelf, image, mediaType, hint, fail);
  if (body.bin && typeof body.bin === "object") return countBin(client, supabase, body.bin, image, mediaType, hint, fail);

  // Training examples: known amounts photographed by staff. A failure here only means an uncalibrated estimate.
  const content: Anthropic.ContentBlockParam[] = [];
  let examplesUsed = 0;
  if (body.use_examples !== false) {
    const { data: all } = await supabase.from("quantity_examples")
      .select("id, label, quantity, unit, note, image_path, source, ai_quantity, created_at")
      .eq("active", true).order("created_at", { ascending: false }).limit(200);
    for (const ex of pickExamples((all ?? []) as Example[], hint, MAX_EXAMPLES)) {
      const { data: file } = await supabase.storage.from("examples").download(ex.image_path);
      if (!file) continue;
      examplesUsed++;
      const corrected = ex.source === "correction" && ex.ai_quantity != null
        ? ` An earlier estimate of this photo was ${ex.ai_quantity}, which was wrong.`
        : "";
      content.push(
        { type: "text", text: `Reference example ${examplesUsed}: ${ex.label}. Counted by staff: ${ex.quantity} ${ex.unit === "package" ? "packages" : "individual units"}.${ex.note ? ` Staff note: ${ex.note}` : ""}${corrected}` },
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: toBase64(new Uint8Array(await file.arrayBuffer())) } },
      );
    }
  }
  const ask = hint ? `Counter's note about this photo: ${hint}` : "List the medication stock in this photo.";
  content.push(
    { type: "text", text: examplesUsed ? "The new photo to read:" : "The photo to read:" },
    { type: "image", source: { type: "base64", media_type: mediaType as "image/jpeg", data: image } },
    { type: "text", text: ask },
  );

  try {
    const response = await client.messages.parse({
      // The small, fast Claude model: a fraction of a cent per photo. Thinking is on by default and is what
      // lets it count rows and compare with the examples, so effort is set high rather than left at medium.
      model: "claude-haiku-5-5",
      max_tokens: 16000,
      output_config: { effort: "high", format: zodOutputFormat(Result) },
      system: SYSTEM,
      messages: [{ role: "user", content }],
    });

    if (response.stop_reason === "refusal") return json({ error: "The photo could not be processed. Count this one by hand." }, 422);
    if (response.stop_reason === "max_tokens" || !response.parsed_output) {
      return json({ error: "The reading was cut short. Photograph fewer items at a time." }, 422);
    }
    return json({ ...response.parsed_output, model: response.model, examples_used: examplesUsed });
  } catch (error) {
    return fail(error);
  }
});
