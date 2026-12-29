// Counts loose tablets or capsules in a photo taken from above on a plain tray or counting mat.
//
// Method: the tray colour is taken from the border of the picture; every pixel is scored by how far its colour
// is from the tray; Otsu's method picks the cut between "tray" and "pill"; touching pixels are grouped into
// blobs. The size of one pill is taken from the smaller blobs, and a blob much larger than that is counted as
// several touching pills (area divided by one pill's area). The result is an estimate: the screen shows a dot
// per blob so a person can correct it before saving.
//
// Works on anything shaped like ImageData ({data: RGBA bytes, width, height}), so it runs in tests without a browser.

const MAX_SIDE = 640;

/** Nearest-neighbour shrink so the longer side is at most MAX_SIDE. Returns {data, width, height, scale}. */
export function downscale(img, maxSide = MAX_SIDE) {
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  if (scale === 1) return { data: img.data, width: img.width, height: img.height, scale: 1 };
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(img.height - 1, Math.floor(y / scale));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(img.width - 1, Math.floor(x / scale));
      const s = (sy * img.width + sx) * 4;
      const d = (y * width + x) * 4;
      data[d] = img.data[s];
      data[d + 1] = img.data[s + 1];
      data[d + 2] = img.data[s + 2];
      data[d + 3] = 255;
    }
  }
  return { data, width, height, scale };
}

const median = (arr) => {
  const a = Array.from(arr).sort((x, y) => x - y);
  return a.length ? a[a.length >> 1] : 0;
};

/** Median colour of a frame around the edge of the picture: the tray. */
function borderColour({ data, width, height }) {
  const band = Math.max(2, Math.round(Math.min(width, height) * 0.03));
  const r = [], g = [], b = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x >= band && x < width - band && y >= band && y < height - band) {
        x = width - band - 1; // jump across the middle of the row
        continue;
      }
      const i = (y * width + x) * 4;
      r.push(data[i]);
      g.push(data[i + 1]);
      b.push(data[i + 2]);
    }
  }
  return [median(r), median(g), median(b)];
}

/** Otsu's threshold for a byte image. */
export function otsu(values) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < values.length; i++) hist[values[i]]++;
  const total = values.length;
  let sumAll = 0;
  for (let t = 0; t < 256; t++) sumAll += t * hist[t];
  let wB = 0, sumB = 0, best = 0, bestVar = -1;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const v = wB * wF * (mB - mF) * (mB - mF);
    if (v > bestVar) {
      bestVar = v;
      best = t;
    }
  }
  return best;
}

function boxBlur(src, width, height) {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          sum += src[yy * width + xx];
          n++;
        }
      }
      out[y * width + x] = sum / n;
    }
  }
  return out;
}

/** Erode (keep = all 4 neighbours set) or dilate (any neighbour set) a 0/1 mask. */
function morph(mask, width, height, erode) {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const c = mask[i], l = x > 0 ? mask[i - 1] : 0, r = x < width - 1 ? mask[i + 1] : 0;
      const u = y > 0 ? mask[i - width] : 0, d = y < height - 1 ? mask[i + width] : 0;
      out[i] = erode ? (c && l && r && u && d ? 1 : 0) : c || l || r || u || d ? 1 : 0;
    }
  }
  return out;
}

/** Groups set pixels that touch (4-neighbour) into blobs: [{area, cx, cy, x0, y0, x1, y1}]. */
export function components(mask, width, height) {
  const seen = new Uint8Array(mask.length);
  const stack = new Int32Array(mask.length);
  const blobs = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    let top = 0;
    stack[top++] = start;
    seen[start] = 1;
    let area = 0, sx = 0, sy = 0, x0 = width, y0 = height, x1 = 0, y1 = 0;
    while (top) {
      const i = stack[--top];
      const x = i % width, y = (i / width) | 0;
      area++;
      sx += x;
      sy += y;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (x > 0 && mask[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack[top++] = i - 1; }
      if (x < width - 1 && mask[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack[top++] = i + 1; }
      if (y > 0 && mask[i - width] && !seen[i - width]) { seen[i - width] = 1; stack[top++] = i - width; }
      if (y < height - 1 && mask[i + width] && !seen[i + width]) { seen[i + width] = 1; stack[top++] = i + width; }
    }
    blobs.push({ area, cx: sx / area, cy: sy / area, x0, y0, x1, y1 });
  }
  return blobs;
}

/**
 * The area of one pill, from blob areas. Single pills are the smallest real blobs, so take the median of the
 * blobs no bigger than 1.6 times the lower-quartile area; clumps of two or more fall outside that.
 */
export function unitArea(areas) {
  if (!areas.length) return 0;
  const a = [...areas].sort((x, y) => x - y);
  const q1 = a[Math.floor((a.length - 1) * 0.25)];
  return median(a.filter((v) => v <= q1 * 1.6));
}

/**
 * Counts pills. Returns {
 *   count, blobs: [{x, y, n, area}] in the coordinates of the picture passed in,
 *   unit (pixels per pill, in the shrunken picture), radius (of one pill, in the picture passed in), warnings: [...]
 * }.
 */
export function countPills(image) {
  const img = downscale(image);
  const { data, width, height, scale } = img;
  const px = width * height;
  const [br, bg, bb] = borderColour(img);

  // Colour distance from the tray, scaled into a byte.
  const dist = new Uint8Array(px);
  for (let i = 0; i < px; i++) {
    const dr = data[i * 4] - br, dg = data[i * 4 + 1] - bg, db = data[i * 4 + 2] - bb;
    dist[i] = Math.min(255, Math.sqrt(dr * dr + dg * dg + db * db) * 0.6);
  }
  const smooth = boxBlur(dist, width, height);
  const warnings = [];
  const t = otsu(smooth);
  // With nothing on the tray Otsu still splits the noise in two; require real contrast.
  if (t < 12) return { count: 0, blobs: [], unit: 0, warnings: ['Nothing stands out from the background. Use a plain tray that contrasts with the tablets.'] };

  let mask = new Uint8Array(px);
  let set = 0;
  for (let i = 0; i < px; i++) if (smooth[i] > t) { mask[i] = 1; set++; }
  if (set > px * 0.6) warnings.push('More than half the picture reads as tablets. Check the tray fills the edges of the photo.');
  mask = morph(morph(mask, width, height, true), width, height, false); // open: drop specks, break thin bridges

  const minArea = Math.max(12, px * 0.0002);
  let blobs = components(mask, width, height).filter((b) => b.area >= minArea);
  const unit = unitArea(blobs.map((b) => b.area));
  blobs = blobs.filter((b) => b.area >= unit * 0.35); // crumbs, glare spots, printed marks
  const band = 1;
  let clumps = 0, cut = 0;
  // One object covering a fifth of the picture is not a tablet: usually the tray itself, photographed with
  // the counter showing around it, so the counter was taken for the background.
  if (blobs.some((b) => b.area > px * 0.2)) warnings.push('A large part of the picture reads as one object. Move closer so the tray fills the whole photo.');
  const out = blobs.map((b) => {
    const n = Math.max(1, Math.round(b.area / unit));
    if (n > 1) clumps++;
    if (b.x0 <= band || b.y0 <= band || b.x1 >= width - 1 - band || b.y1 >= height - 1 - band) cut++;
    return { x: b.cx / scale, y: b.cy / scale, n, area: b.area };
  });
  if (clumps) warnings.push(`${clumps} group${clumps === 1 ? '' : 's'} of touching tablets counted by size. Spread them apart for an exact count.`);
  if (cut) warnings.push(`${cut} tablet${cut === 1 ? ' is' : 's are'} cut off by the edge of the photo.`);
  return { count: out.reduce((s, b) => s + b.n, 0), blobs: out, unit, radius: Math.sqrt(unit / Math.PI) / scale, warnings };
}
