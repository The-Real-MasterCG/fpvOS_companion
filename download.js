// A firmware file's download. A unit entering or leaving its USB network mode
// (its recovery coming up, a restart) changes this computer's networks, and a
// browser may then drop the requests under way, or fail new ones at once
// ("Failed to fetch"), though the internet is still there. So a download that
// the network failed is started over a few times, waiting longer each time.
// What a server answered (a 404) and a file that is not the one listed are
// not asked again: they would be the same.
//
// No browser-only APIs: the page and the Node tests share it.

import { verifyDownload } from './gist-catalog.js';

// Before each new try: 15 s in all, over the few seconds a network change takes.
export const RETRY_WAITS_MS = Object.freeze([1000, 2000, 3000, 4000, 5000]);

const cancelled = () => Object.assign(new Error('Cancelled.'), { name: 'AbortError' });
const pause = (ms, signal) => new Promise((resolve) => {
  const done = () => { clearTimeout(t); signal?.removeEventListener('abort', done); resolve(); };
  const t = setTimeout(done, ms);
  signal?.addEventListener('abort', done);
});

// The file, its size and SHA-256 checked as listed (the MD5 once opened).
//   onProgress(frac)  from 0 again at each try
//   onRetry({ error, attempt, attempts })  before the wait for try `attempt`
//   signal            ends it at once, a wait too, with an AbortError
export async function downloadFile(url, { name, size = 0, sha256 = null, signal = null, onProgress = () => {}, onRetry = () => {},
  waits = RETRY_WAITS_MS, fetch = globalThis.fetch } = {}) {
  const attempts = waits.length + 1;
  let parts;
  for (let attempt = 1; ; attempt++) {
    if (signal?.aborted) throw cancelled();
    let r = null;
    try {
      r = await fetch(url, { cache: 'no-cache', signal });
      if (r.ok) { parts = await readAll(r, size, onProgress); break; }
    } catch (e) {
      if (signal?.aborted) throw cancelled();
      if (attempt === attempts) throw e;
      onRetry({ error: e, attempt: attempt + 1, attempts });
      await pause(waits[attempt - 1], signal);
      continue;
    }
    throw new Error(`the server answered ${r.status}`);
  }
  const file = new File(parts, name);
  await verifyDownload(new Uint8Array(await file.arrayBuffer()), { size, sha256 });
  if (signal?.aborted) throw cancelled();
  return file;
}

async function readAll(r, size, onProgress) {
  const total = size || Number(r.headers.get('content-length')) || 0;
  const reader = r.body.getReader();
  const parts = [];
  onProgress(0);
  for (let got = 0; ;) {
    const { done, value } = await reader.read();
    if (done) return parts;
    parts.push(value);
    got += value.length;
    if (total) onProgress(Math.min(got / total, 1));
  }
}
