// Runs the label reader's recogniser off the page, so the camera view stays smooth while a frame is read.
// Messages in: {id, type: 'load', base} and {id, type: 'read', pic, profile, options}. Out: {id, result} or
// {id, error}.
import { load, readPicture } from './pp.js';

let base = null;
let last = Promise.resolve(); // one picture at a time

self.onmessage = ({ data: { id, type, pic, profile, options, ...rest } }) => {
  const job = async () => {
    if (type === 'load') {
      base = rest.base;
      await load(base);
      return true;
    }
    return readPicture(pic, profile, { ...options, base });
  };
  last = last.then(job).then(
    (result) => self.postMessage({ id, result }),
    (e) => self.postMessage({ id, error: String(e?.message ?? e) }),
  );
};
