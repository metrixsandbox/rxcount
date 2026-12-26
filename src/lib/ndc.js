// NDC formats and conversions.
//
// An NDC is 10 digits in one of three segment layouts (labeler-product-package): 4-4-2, 5-3-2 or 5-4-1.
// Billing and most databases use the 11-digit 5-4-2 form, made by left-padding the short segment with a zero.
// A barcode carries only the 10 digits, without hyphens, so the layout (and the 11-digit form) is ambiguous
// until a database says which of the three candidates exists.

const LAYOUTS = [
  [4, 4, 2],
  [5, 3, 2],
  [5, 4, 1],
];

const digits = (s) => String(s ?? '').replace(/\D/g, '');

/** 11-digit NDC from segments of any valid layout: pads each segment to 5-4-2. */
export function to11(labeler, product, pkg) {
  return labeler.padStart(5, '0') + product.padStart(4, '0') + pkg.padStart(2, '0');
}

/** "01234-5678-90" from 11 digits. */
export function hyphen11(ndc11) {
  const d = digits(ndc11);
  return d.length === 11 ? `${d.slice(0, 5)}-${d.slice(5, 9)}-${d.slice(9)}` : '';
}

/**
 * The three readings of a 10-digit NDC with no hyphens.
 * Returns [{layout: '4-4-2', ndc10: '0409-4902-34', ndc11: '00409490234', product: '0409-4902'}, ...].
 */
export function candidates10(ndc10) {
  const d = digits(ndc10);
  if (d.length !== 10) return [];
  return LAYOUTS.map(([a, b]) => {
    const seg = [d.slice(0, a), d.slice(a, a + b), d.slice(a + b)];
    return {
      layout: LAYOUTS.find((l) => l[0] === seg[0].length && l[1] === seg[1].length).join('-'),
      ndc10: seg.join('-'),
      ndc11: to11(...seg),
      product: `${seg[0]}-${seg[1]}`,
    };
  });
}

/** One reading from 11 digits (5-4-2), mapped back to the 10-digit form when one segment has a leading pad zero. */
export function from11(ndc11) {
  const d = digits(ndc11);
  if (d.length !== 11) return null;
  const [l, p, k] = [d.slice(0, 5), d.slice(5, 9), d.slice(9)];
  // The 10-digit form drops exactly one pad zero; which one is ambiguous when several segments start with 0,
  // so give every possibility and let the lookup confirm.
  const options = [];
  if (l[0] === '0') options.push({ layout: '4-4-2', ndc10: `${l.slice(1)}-${p}-${k}`, product: `${l.slice(1)}-${p}` });
  if (p[0] === '0') options.push({ layout: '5-3-2', ndc10: `${l}-${p.slice(1)}-${k}`, product: `${l}-${p.slice(1)}` });
  if (k[0] === '0') options.push({ layout: '5-4-1', ndc10: `${l}-${p}-${k.slice(1)}`, product: `${l}-${p}` });
  return options.map((o) => ({ ...o, ndc11: d }));
}

/**
 * Reads what a person typed or pasted as an NDC.
 *   "0409-4902-34"  -> one candidate (hyphens settle the layout)
 *   "00409490234"   -> the 11-digit form; the 10-digit layout comes from the lookup
 *   "0409490234"    -> three candidates
 *   "0409-4902"     -> a product NDC (no package)
 * Returns {kind: 'package'|'product', candidates: [...]} or null.
 */
export function parseTypedNdc(text) {
  const s = String(text ?? '').trim();
  const parts = s.split(/[-\s]+/).filter(Boolean);
  if (parts.length === 3 && parts.every((x) => /^\d+$/.test(x))) {
    const layout = parts.map((x) => x.length).join('-');
    if (['4-4-2', '5-3-2', '5-4-1'].includes(layout)) {
      return { kind: 'package', candidates: [{ layout, ndc10: parts.join('-'), ndc11: to11(...parts), product: `${parts[0]}-${parts[1]}` }] };
    }
    if (layout === '5-4-2') {
      return { kind: 'package', candidates: from11(parts.join('')) };
    }
    return null;
  }
  if (parts.length === 2 && parts.every((x) => /^\d+$/.test(x))) {
    const layout = parts.map((x) => x.length).join('-');
    if (['4-4', '5-3', '5-4'].includes(layout)) return { kind: 'product', candidates: [{ layout, product: parts.join('-') }] };
    return null;
  }
  const d = digits(s);
  if (d.length !== s.replace(/[-\s]/g, '').length) return null; // letters or other characters
  if (d.length === 10) return { kind: 'package', candidates: candidates10(d) };
  if (d.length === 11) return { kind: 'package', candidates: from11(d) };
  return null;
}

/** GS1 mod-10 check digit for the digits before it. */
export function gs1CheckDigit(body) {
  const d = digits(body);
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    const n = Number(d[d.length - 1 - i]);
    sum += i % 2 === 0 ? n * 3 : n;
  }
  return String((10 - (sum % 10)) % 10);
}

/**
 * The NDC inside a GTIN. US drug GTINs carry the 10 NDC digits after the GS1 prefix "03":
 *   GTIN-14: indicator + "03" + NDC10 + check   (e.g. 0 03 0409490234 5)
 *   GTIN-12 (UPC-A): "3" + NDC10 + check
 * Returns {ndc10digits, checkOk} or null when the GTIN is not an NDC-based one.
 */
export function ndcFromGtin(gtin) {
  let d = digits(gtin);
  if (d.length === 12) d = '00' + d; // UPC-A
  if (d.length === 13) d = '0' + d; // EAN-13
  if (d.length !== 14) return null;
  if (d.slice(1, 3) !== '03') return null;
  return { ndc10digits: d.slice(3, 13), checkOk: gs1CheckDigit(d.slice(0, 13)) === d[13], indicator: d[0] };
}
