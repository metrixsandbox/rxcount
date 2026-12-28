// Photos from the phone camera: load one upright and shrink it.

/** Draws a photo file onto a new canvas, upright, with its longer side at most `maxSide`. */
export async function fileToCanvas(file, maxSide) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  return canvas;
}

/** JPEG bytes of a canvas as base64 (no "data:" prefix). */
export function canvasToBase64(canvas, quality = 0.85) {
  return canvas.toDataURL('image/jpeg', quality).split(',')[1];
}

/** A copy of a canvas with its longer side at most `maxSide`. */
export function shrinkCanvas(canvas, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(canvas.width, canvas.height));
  const out = document.createElement('canvas');
  out.width = Math.round(canvas.width * scale);
  out.height = Math.round(canvas.height * scale);
  out.getContext('2d').drawImage(canvas, 0, 0, out.width, out.height);
  return out;
}

export const canvasToJpeg = (canvas, quality = 0.8) =>
  new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('could not encode the photo'))), 'image/jpeg', quality));

/** Opens the back camera. Throws an error named NoCameraApi where the browser offers no camera at all. */
export function openCamera(width, height) {
  if (!globalThis.navigator?.mediaDevices?.getUserMedia) throw Object.assign(new Error('no camera access'), { name: 'NoCameraApi' });
  return navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: width }, height: { ideal: height } },
    audio: false,
  });
}

/** Why the camera did not start, in plain words. `instead` is what the person can do without it. */
export function cameraErrorMessage(e, instead = '') {
  const why =
    e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'Camera permission was refused. Allow the camera for this site in the browser settings, then try again.'
    : e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError' ? 'No camera was found on this device.'
    : e?.name === 'NotReadableError' || e?.name === 'AbortError' ? 'The camera is busy or did not respond. Close other apps that use the camera, then try again.'
    : e?.name === 'NoCameraApi' ? 'This browser cannot use the camera on this page (it needs a secure https address).'
    : `The camera could not start (${e?.name || e?.message || 'unknown reason'}).`;
  return instead ? `${why} ${instead}` : why;
}
