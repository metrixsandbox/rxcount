// Draws the 2D code for a printed label. The encoder (zxing-cpp, the same library that reads barcodes) ships
// with the app and is only loaded when labels are first shown.
let writer;

/** The QR code for `text` as an SVG picture, ready to be put on the page. */
export async function qrSvg(text) {
  writer ??= Promise.all([import('zxing-wasm/writer'), import('zxing-wasm/writer/zxing_writer.wasm?url')]).then(([m, wasm]) => {
    m.prepareZXingModule({ overrides: { locateFile: (path, prefix) => (path.endsWith('.wasm') ? wasm.default : prefix + path) } });
    return m;
  });
  const { writeBarcode } = await writer;
  const r = await writeBarcode(text, { format: 'QRCode', ecLevel: 'M', withQuietZones: true });
  if (r.error || !r.svg) throw new Error(r.error || 'the code could not be drawn');
  // The picture comes with a fixed size in modules and a document heading. For the page: no heading, and a
  // viewBox in place of the size, so that it fills whatever box the label gives it. crispEdges keeps the
  // modules sharp when a printer scales them.
  return r.svg
    .slice(r.svg.indexOf('<svg'))
    .replace(/<svg width="(\d+)" height="(\d+)"/, '<svg viewBox="0 0 $1 $2" shape-rendering="crispEdges"');
}
