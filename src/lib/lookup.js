// Drug lookups against public databases (RxNav from NLM, the FDA NDC directory). Only NDCs are sent.
import { parseBarcode } from './gs1.js';
import { candidates10, parseTypedNdc } from './ndc.js';

const RXNAV = 'https://rxnav.nlm.nih.gov/REST';
const OPENFDA = 'https://api.fda.gov/drug';

const TIMEOUT_MS = 10_000; // weak Wi-Fi in a stock room must not leave a lookup hanging for ever

async function getJson(url, { notFoundOk = true } = {}) {
  const res = await fetch(url, { signal: globalThis.AbortSignal?.timeout?.(TIMEOUT_MS) });
  if (res.status === 404 && notFoundOk) return null; // openFDA answers "no matches" with 404
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res.json();
}

/** A lookup error in plain words: no connection, no answer in time, or whatever the server said. */
export function lookupErrorMessage(e) {
  if (globalThis.navigator?.onLine === false) return 'No connection. Looking a drug up needs the internet.';
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return 'The drug databases did not answer in time. Check the connection and try again.';
  if (e instanceof TypeError) return 'The drug databases could not be reached. Check the connection and try again.';
  return `Lookup failed: ${e?.message ?? e}`;
}

const q = (s) => `"${s}"`;
const or = (terms) => terms.map(encodeURIComponent).join('+');

export async function rxnavStatus(ndc11) {
  const j = await getJson(`${RXNAV}/ndcstatus.json?ndc=${ndc11}`);
  const s = j?.ndcStatus;
  if (!s || s.status === 'UNKNOWN') return null;
  const hist = s.ndcHistory ?? [];
  return {
    status: s.status, // ACTIVE, OBSOLETE, ALIEN (in RxNorm sources but not an RxNorm NDC)
    rxcui: s.rxcui || hist.at(-1)?.activeRxcui || hist.at(-1)?.originalRxcui || '',
    conceptName: s.conceptName,
    lastSeen: hist.at(-1)?.endDate ?? '', // YYYYMM of the latest RxNorm release that listed it
  };
}

export async function rxnavProperties(ndc11) {
  const j = await getJson(`${RXNAV}/ndcproperties.json?id=${ndc11}&ndcstatus=ALL`);
  const p = j?.ndcPropertyList?.ndcProperty?.[0];
  if (!p) return null;
  const prop = {};
  for (const c of p.propertyConceptList?.propertyConcept ?? []) (prop[c.propName] ??= []).push(c.propValue);
  return {
    ndc10: p.ndc10,
    product: p.ndc9,
    rxcui: p.rxcui,
    packaging: p.packagingList?.packaging ?? [],
    labeler: prop.LABELER?.[0] ?? '',
    labelType: prop.LABEL_TYPE?.[0] ?? '',
    marketingCategory: prop.MARKETING_CATEGORY?.[0] ?? '',
    marketingStatus: prop.MARKETING_STATUS?.[0] ?? '',
    marketingStart: prop.MARKETING_EFFECTIVE_TIME_LOW?.[0] ?? '',
    marketingEnd: prop.MARKETING_EFFECTIVE_TIME_HIGH?.[0] ?? '',
    dcsa: prop.DCSA?.[0] ?? '',
    splSetId: p.splSetIdItem || prop.SPL_SET_ID?.[0] || '',
  };
}

/** openFDA NDC directory entries for any of the given package NDCs (hyphenated 10-digit form). */
export async function fdaNdcByPackages(packages) {
  const j = await getJson(`${OPENFDA}/ndc.json?search=${or(packages.map((p) => `packaging.package_ndc:${q(p)}`))}&limit=10`);
  return j?.results ?? [];
}

export async function fdaNdcByProduct(product) {
  const j = await getJson(`${OPENFDA}/ndc.json?search=product_ndc:${encodeURIComponent(q(product))}&limit=1`);
  return j?.results?.[0] ?? null;
}

/**
 * Which of the candidate readings exist. Asks RxNav for each 11-digit form and the FDA directory for the
 * hyphenated forms in one query. Returns the candidates that matched, each with what was found.
 * One source failing is tolerated when the other finds the drug. Throws when nothing was found and a source
 * could not be asked, because then "not found" is not known.
 */
export async function resolveCandidates(candidates) {
  let failure = null;
  const failed = (empty) => (e) => {
    failure = e;
    return empty;
  };
  const [statuses, fda] = await Promise.all([
    Promise.all(candidates.map((c) => rxnavStatus(c.ndc11).catch(failed(null)))),
    fdaNdcByPackages(candidates.map((c) => c.ndc10)).catch(failed([])),
  ]);
  const hits = candidates
    .map((c, i) => {
      const fdaHit = fda.find((r) => (r.packaging ?? []).some((p) => p.package_ndc === c.ndc10));
      return { ...c, rxnav: statuses[i], fda: fdaHit ?? null };
    })
    .filter((c) => c.rxnav || c.fda);
  if (!hits.length && failure) throw failure;
  // Readings of an 11-digit NDC share that number, so RxNav confirms them all (00409669502 is both 0409-6695-02
  // and 00409-6695-2). Keep the one the FDA directory lists, else the 10-digit form RxNav itself reports.
  const out = [];
  for (const ndc11 of [...new Set(hits.map((h) => h.ndc11))]) {
    const same = hits.filter((h) => h.ndc11 === ndc11);
    if (same.length === 1) {
      out.push(same[0]);
      continue;
    }
    const listed = same.filter((h) => h.fda);
    if (listed.length) {
      out.push(...listed);
      continue;
    }
    const props = await rxnavProperties(ndc11).catch(() => null);
    out.push(same.find((h) => h.ndc10 === props?.ndc10) ?? same[0]);
  }
  return out;
}

/**
 * Finished drug products whose generic or brand name starts with every word typed ("etomid", "amidate",
 * "sodium bicarb"). Returns {total, products: [{product_ndc, name, labeler, packages: [{ndc, description}]}]}.
 */
export async function searchByName(text) {
  const words = String(text).toLowerCase().match(/[a-z0-9.]+/g)?.filter((w) => w.length >= 2) ?? [];
  if (!words.length) return { total: 0, products: [] };
  const field = (f) => '(' + words.map((w) => `${f}:${w}*`).join('+AND+') + ')';
  const search = `${field('generic_name')}+${field('brand_name')}`;
  const j = await getJson(`${OPENFDA}/ndc.json?search=${search}&limit=500`);
  const products = (j?.results ?? [])
    .filter((r) => r.finished !== false && !/BULK/i.test(r.product_type ?? '') && (r.packaging ?? []).length)
    .map((r) => ({
      product_ndc: r.product_ndc,
      generic: r.generic_name ?? '',
      brand: r.brand_name ?? '',
      strength: (r.active_ingredients ?? []).map((a) => a.strength).join(' / '),
      form: (r.dosage_form ?? '').toLowerCase(),
      route: (r.route ?? []).join(', ').toLowerCase(),
      labeler: r.labeler_name ?? '',
      packages: (r.packaging ?? []).map((p) => ({ ndc: p.package_ndc, description: p.description ?? '' })),
      rx: /PRESCRIPTION/i.test(r.product_type ?? ''),
      ingredients: (r.active_ingredients ?? []).length || 1,
    }));
  // Prescription first, then names that start with what was typed, then single ingredients, then by name.
  const q = words.join(' ');
  const starts = (p) => p.generic.toLowerCase().startsWith(q) || p.brand.toLowerCase().startsWith(q);
  products.sort((a, b) => b.rx - a.rx || starts(b) - starts(a) || a.ingredients - b.ingredients ||
    a.generic.localeCompare(b.generic) || a.strength.localeCompare(b.strength) || a.labeler.localeCompare(b.labeler));
  return { total: j?.meta?.results?.total ?? products.length, products };
}

export function itemFromHit(hit) {
  const f = hit.fda;
  const pkg = f?.packaging?.find((p) => p.package_ndc === hit.ndc10);
  const generic = f?.generic_name ?? '';
  const brand = f?.brand_name ?? '';
  const name = f
    ? brand && brand.toLowerCase() !== generic.toLowerCase() ? `${generic} (${brand})` : generic || brand
    : hit.rxnav?.conceptName ?? '';
  return {
    ndc11: hit.ndc11,
    ndc10: hit.ndc10,
    name: name || `NDC ${hit.ndc10}`,
    strength: (f?.active_ingredients ?? []).map((a) => a.strength).join(' / '),
    form: (f?.dosage_form ?? '').toLowerCase(),
    labeler: f?.labeler_name ?? '',
    package_description: pkg?.description ?? '',
  };
}

/**
 * Reads a scanned barcode or typed NDC and finds the drug.
 * `known` maps ndc11 to items already on the device, so a drug seen before needs no network.
 * Returns {item, lot, expiry, warnings} | {unresolved: '0409490234', lot, expiry, warnings} | null (not an NDC).
 */
export async function identify(text, known = {}) {
  const bar = parseBarcode(text);
  let candidates, lot = null, expiry = null, warnings = [];
  if (bar) {
    if (!bar.ndc10digits) return { unresolved: null, lot: bar.lot, expiry: bar.expiry?.iso ?? null, warnings: bar.warnings, gtin: bar.gtin };
    candidates = candidates10(bar.ndc10digits);
    lot = bar.lot ?? null;
    expiry = bar.expiry?.iso ?? null;
    warnings = bar.warnings;
  } else {
    const typed = parseTypedNdc(text);
    if (!typed || typed.kind !== 'package') return null;
    candidates = typed.candidates;
  }
  const cached = candidates.map((c) => known[c.ndc11]).find(Boolean);
  if (cached) return { item: cached, lot, expiry, warnings };
  const digits = bar?.ndc10digits ?? candidates[0].ndc10.replace(/-/g, '');
  let hits;
  try {
    hits = await resolveCandidates(candidates);
  } catch (e) {
    const why = globalThis.navigator?.onLine === false ? 'No connection to look this NDC up.' : 'The drug databases could not be reached to look this NDC up.';
    return { unresolved: digits, lot, expiry, unreachable: true, warnings: [...warnings, `${why} Describe it below; the NDC digits are kept.`] };
  }
  if (!hits.length) return { unresolved: digits, lot, expiry, warnings: [...warnings, 'This NDC is not in RxNorm or the FDA directory.'] };
  if (hits.length > 1) warnings = [...warnings, `This number matches ${hits.length} NDCs; check the name against the package.`];
  return { item: itemFromHit(hits[0]), lot, expiry, warnings };
}
