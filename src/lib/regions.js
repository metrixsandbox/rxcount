// Finds where print is in a picture, without reading it, so that each patch of print can be cut out, turned
// upright and read by itself. Text recognition is far better at a few lines that fill its picture than at a
// whole photo with a hand, a shelf and a barcode in it.

/**
 * Patches of the picture that look like print: [{x, y, w, h}] in pixels, nearest the centre first.
 * `pic` is a greyscale picture {data, width, height}. Print is where there are many sharp edges running both
 * ways close together; a barcode has them one way only, and a background out of focus has none.
 */
export function textRegions(pic, { max = 6 } = {}) {
  const { data, width: W, height: H } = pic;
  const c = Math.max(6, Math.round(Math.max(W, H) / 110)); // side of a cell, about half a letter height
  const gw = Math.floor(W / c), gh = Math.floor(H / c);
  if (gw < 4 || gh < 4) return [];
  // In each cell, the share of pixels that sit on an edge across and on an edge down.
  const score = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      let ex = 0, ey = 0;
      const yEnd = Math.min(H - 2, (gy + 1) * c), xEnd = Math.min(W - 2, (gx + 1) * c);
      for (let y = gy * c; y < yEnd; y++) {
        for (let x = gx * c, i = y * W + x; x < xEnd; x++, i++) {
          if (Math.abs(data[i] - data[i + 2]) > EDGE) ex++;
          if (Math.abs(data[i] - data[i + 2 * W]) > EDGE) ey++;
        }
      }
      score[gy * gw + gx] = Math.min(ex, ey) / (c * c);
    }
  }
  const on = new Uint8Array(gw * gh);
  for (let i = 0; i < on.length; i++) on[i] = score[i] >= DENSE ? 1 : 0;
  // Letters, the lines of one block, and a caption and its value ("LOT" and the number a little way along)
  // are joined by growing each cell by two all round.
  const grown = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    if (!on[y * gw + x]) continue;
    for (let dy = -GROW; dy <= GROW; dy++) for (let dx = -GROW; dx <= GROW; dx++) {
      const yy = y + dy, xx = x + dx;
      if (yy >= 0 && yy < gh && xx >= 0 && xx < gw) grown[yy * gw + xx] = 1;
    }
  }
  // Each connected patch of cells, with how many of its cells had print in them.
  const seen = new Uint8Array(gw * gh);
  const out = [];
  for (let start = 0; start < grown.length; start++) {
    if (!grown[start] || seen[start]) continue;
    let x0 = gw, y0 = gh, x1 = 0, y1 = 0, cells = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop(), x = i % gw, y = (i - x) / gw;
      if (on[i]) cells++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = y + dy, xx = x + dx, j = yy * gw + xx;
        if (yy >= 0 && yy < gh && xx >= 0 && xx < gw && grown[j] && !seen[j]) (seen[j] = 1), stack.push(j);
      }
    }
    const w = (x1 - x0 + 1) * c, h = (y1 - y0 + 1) * c;
    // Too small to be a lot or a date, or so large that reading the whole picture has already covered it.
    if (cells < 8 || Math.max(w, h) < 7 * c || (w > 0.8 * W && h > 0.5 * H) || (h > 0.8 * H && w > 0.5 * W)) continue;
    const off = Math.hypot((x0 * c + w / 2) / W - 0.5, (y0 * c + h / 2) / H - 0.5);
    out.push({ x: x0 * c, y: y0 * c, w, h, off });
  }
  return out.sort((a, b) => a.off - b.off).slice(0, max).map(({ off, ...r }) => r);
}
// A step in brightness over two pixels that counts as an edge, and the share of a cell's pixels that must be
// on edges both ways for the cell to count as print.
const EDGE = 28, DENSE = 0.07, GROW = 2;

/**
 * The part of a greyscale picture inside `box` ({x, y, w, h} in pixels, clipped to the picture), enlarged or
 * reduced by `scale` with smooth interpolation.
 */
export function cropPicture(pic, box, scale = 1) {
  const { data, width: W, height: H } = pic;
  const x0 = Math.max(0, Math.floor(box.x)), y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(W, Math.ceil(box.x + box.w)), y1 = Math.min(H, Math.ceil(box.y + box.h));
  const w = Math.max(1, Math.round((x1 - x0) * scale)), h = Math.max(1, Math.round((y1 - y0) * scale));
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(y1 - 1, y0 + (y + 0.5) / scale - 0.5), fy = Math.max(y0, Math.floor(sy)), ty = Math.max(0, sy - fy);
    const r0 = fy * W, r1 = Math.min(y1 - 1, fy + 1) * W;
    for (let x = 0; x < w; x++) {
      const sx = Math.min(x1 - 1, x0 + (x + 0.5) / scale - 0.5), fx = Math.max(x0, Math.floor(sx)), tx = Math.max(0, sx - fx);
      const nx = Math.min(x1 - 1, fx + 1);
      const top = data[r0 + fx] * (1 - tx) + data[r0 + nx] * tx, bottom = data[r1 + fx] * (1 - tx) + data[r1 + nx] * tx;
      out[y * w + x] = Math.round(top * (1 - ty) + bottom * ty);
    }
  }
  return { data: out, width: w, height: h, x: x0, y: y0, scale };
}

/**
 * A smaller copy of a grey picture, `scale` (under 1) times the size, each new pixel the average of the
 * pixels it covers, so fine print blurs rather than breaking up.
 */
export function shrinkPicture(pic, scale) {
  const width = Math.max(1, Math.round(pic.width * scale)), height = Math.max(1, Math.round(pic.height * scale));
  const data = new Uint8Array(width * height);
  const kx = pic.width / width, ky = pic.height / height;
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * ky), y1 = Math.max(y0 + 1, Math.min(pic.height, Math.floor((y + 1) * ky)));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * kx), x1 = Math.max(x0 + 1, Math.min(pic.width, Math.floor((x + 1) * kx)));
      let sum = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0, i = yy * pic.width + x0; xx < x1; xx++, i++) sum += pic.data[i];
      data[y * width + x] = Math.round(sum / ((y1 - y0) * (x1 - x0)));
    }
  }
  return { data, width, height };
}
