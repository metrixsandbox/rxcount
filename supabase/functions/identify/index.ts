// Supabase Edge Function: reads a photo of pharmacy stock (a shelf, a bin, a package or a label) with Claude and
// returns what it sees as a list the app shows for a person to confirm. The Anthropic API key stays here, on the
// server; the phone never has it.
//
// Deploy:  supabase functions deploy identify
// Secret:  supabase secrets set ANTHROPIC_API_KEY=sk-ant-...

import Anthropic from "npm:@anthropic-ai/sdk@^1.25.0";
import { betaZodOutputFormat } from "npm:@anthropic-ai/sdk@^1.25.0/helpers/beta/zod";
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

// For the "lot_expiry" task: one package, read only its lot number and expiry date.
const LotExpiry = z.object({
  lot: z.string().nullable().describe("Lot or batch number exactly as printed, or null when it cannot be read"),
  expiry: z.string().nullable().describe("Expiry as YYYY-MM-DD, or null when it cannot be read or its format is ambiguous"),
  expiry_as_printed: z.string().nullable().describe("The expiry text exactly as it appears on the package"),
  day_was_printed: z.boolean().describe("False when only a month and year are printed"),
  confidence: z.enum(["high", "medium", "low"]),
  note: z.string().nullable().describe("What a person should check, in one short sentence, or null"),
});

const LOT_SYSTEM = `You read the lot number and expiry date printed on one medication package for pharmacy inventory. A person checks your reading against the package before it is saved, and a wrong lot or date is worse than a blank one, because lots are how recalls are traced.

Lot: copy the characters exactly as printed after LOT, Lot No., Batch or (10). These are often dot-matrix, embossed or laser-etched, where 0 and O, 1 and I, 5 and S, 8 and B look alike. When a character could be read two ways, lower the confidence and name the character in the note. Do not include the label word itself.

Expiry: read the date after EXP, Expiry, Use by or (17), and also return it exactly as printed.
- Month and year only (03/2027, MAR 2027, 2027-03): use the last day of that month, and set day_was_printed to false.
- A six-digit GS1 date after (17) is YYMMDD.
- An all-numeric date with a day whose order cannot be told from the package (05/06/27 could be 5 June or 6 May): return null for expiry, keep expiry_as_printed, and say in the note that the order is ambiguous. US packages usually print month first, but do not assume it.
- A manufacturing date (MFG, MFD) is not the expiry.

When more than one package with different lots is in the photo, read the one nearest the centre and say so in the note. When the lot or the date is not visible or not legible, return null for it; never guess or complete a partly hidden value.`;

const SYSTEM = `You help pharmacy staff take inventory. Each photo shows medication stock: a shelf, a bin, a single package, or a label.

List each distinct product you can see (same drug, strength, form and package size is one product). For each, read what is printed and count the units that are visible.

Accuracy matters more than completeness, because a person confirms every line before it is saved and a wrong drug or strength is worse than a missing one:
- Copy the name, strength, NDC, lot and expiry only from text you can read in the photo. Where a field is not legible, return null for it. Never fill in an NDC from memory.
- Look-alike names and strengths are common on pharmacy shelves. When a label is partly hidden or blurred enough that two readings are possible, set confidence to low and say in the note which part to check.
- Count only units you can see. When units are stacked or hidden behind the front row, give the visible count, set quantity_is_exact to false, and say in the note that there may be more behind.
- A photo that shows a patient's name or other patient details: do not transcribe those details. Mention in problems that a patient label is in the photo.

Some requests begin with reference examples from this pharmacy: earlier photos with the quantity a person counted, and sometimes a note on how the stock is arranged. Use them to calibrate your quantity estimates for the new photo: how deep its shelves and bins are, how many units a full row or layer holds, how big the packages are. They are evidence about quantity only. Read the name, strength, NDC, lot and expiry from the new photo alone, and report only what the new photo shows. When an example clearly shows the same product in the same kind of container, say in the note that the estimate is based on it.

When the photo shows no medication, return an empty list and say what the photo shows in problems.`;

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

  let body: { image?: string; media_type?: string; hint?: string; use_examples?: boolean; task?: string };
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

  if (body.task === "lot_expiry") {
    try {
      const response = await client.beta.messages.parse({
        model: "claude-opus-5-5",
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: LOT_SYSTEM,
        messages: [{
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mediaType as "image/jpeg", data: image } },
            { type: "text", text: "Read the lot number and expiry date on this package." },
          ],
        }],
        output_config: { format: betaZodOutputFormat(LotExpiry) },
      });
      if (response.stop_reason !== "end_turn" || !response.parsed_output) {
        return json({ error: "The label could not be read. Type the lot and expiry instead." }, 422);
      }
      return json(response.parsed_output);
    } catch (error) {
      return fail(error);
    }
  }

  // Training examples: known amounts photographed by staff. A failure here only means an uncalibrated estimate.
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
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
    const response = await client.beta.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      // If a safety classifier declines the request, the API retries it on the model Anthropic recommends.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      messages: [{ role: "user", content }],
      output_config: { format: betaZodOutputFormat(Result) },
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
