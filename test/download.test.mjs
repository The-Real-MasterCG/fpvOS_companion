// A firmware download the network fails is tried again; what a server
// answered, and a wrong file, are not (download.js). Made-up bytes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { downloadFile, RETRY_WAITS_MS } from '../download.js';

const bytes = Uint8Array.from({ length: 5000 }, (_, i) => (i * 7) & 0xff);
const sha256 = createHash('sha256').update(bytes).digest('hex');
const failed = () => { throw new TypeError('Failed to fetch'); };
const answer = (data = bytes) => () => new Response(data);
// the network goes after the first bytes came
const cut = () => new Response(new ReadableStream({
  start(c) { c.enqueue(bytes.slice(0, 1000)); },
  pull(c) { c.error(new TypeError('network error')); },
}));
// each fetch does the next of `does`, the last one from then on
function network(...does) {
  const net = { asked: 0, fetch: async (url, init) => { net.init = init; return does[Math.min(net.asked++, does.length - 1)](); } };
  return net;
}
const get = (net, options = {}) => downloadFile('https://example.test/fpvos.fwu',
  { name: 'fpvos.fwu', size: bytes.length, sha256, waits: [1, 1, 1], fetch: net.fetch, ...options });

test('one or two failed requests, then the file', async () => {
  for (const failures of [1, 2]) {
    const net = network(...Array(failures).fill(failed), answer());
    const said = [];
    const file = await get(net, { onRetry: ({ error, attempt, attempts }) => said.push(`${error.message} ${attempt}/${attempts}`) });
    assert.equal(net.asked, failures + 1);
    assert.deepEqual(said, ['Failed to fetch 2/4', 'Failed to fetch 3/4'].slice(0, failures));
    assert.equal(file.name, 'fpvos.fwu');
    assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes);
  }
});

test('cut in the middle: started over, nothing kept of the first try', async () => {
  const net = network(cut, answer()), fracs = [];
  const file = await get(net, { onProgress: (f) => fracs.push(f) });
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes);
  assert.deepEqual(fracs, [0, 0.2, 0, 1]);
});

test('gives up after the last try, with the network\'s own error', async () => {
  const net = network(failed);
  await assert.rejects(get(net), /^TypeError: Failed to fetch$/);
  assert.equal(net.asked, 4);
  const total = RETRY_WAITS_MS.reduce((a, b) => a + b, 0);
  assert.ok(total >= 10000 && total <= 30000, `${total} ms of waits`);
});

test('a server\'s answer is not asked for again', async () => {
  for (const status of [404, 500]) {
    const net = network(() => new Response('no', { status }));
    await assert.rejects(get(net), new RegExp(`the server answered ${status}`));
    assert.equal(net.asked, 1);
  }
});

test('a wrong size or SHA-256 is refused, not asked for again, after a retry too', async () => {
  const changed = bytes.slice(); changed[10] ^= 1;
  let net = network(answer(changed));
  await assert.rejects(get(net), /SHA-256/);
  assert.equal(net.asked, 1);
  net = network(answer(bytes.slice(0, 100)));
  await assert.rejects(get(net), /stopped short/);
  assert.equal(net.asked, 1);
  net = network(failed, answer(changed));
  await assert.rejects(get(net), /SHA-256/);
  assert.equal(net.asked, 2);
});

test('cancelled during the wait: at once, and nothing more asked', async () => {
  const ctl = new AbortController(), net = network(failed, answer());
  const t0 = Date.now();
  await assert.rejects(get(net, { waits: [60000], signal: ctl.signal, onRetry: () => setTimeout(() => ctl.abort(), 10) }),
    { name: 'AbortError', message: 'Cancelled.' });
  assert.ok(Date.now() - t0 < 5000);
  assert.equal(net.asked, 1);
});

test('cancelled during a request: not taken for a network failure', async () => {
  const ctl = new AbortController(), net = network(() => { ctl.abort(); failed(); }, answer());
  await assert.rejects(get(net, { signal: ctl.signal, onRetry: () => assert.fail('tried again') }), { name: 'AbortError' });
  assert.equal(net.asked, 1);
  assert.equal(net.init.signal, ctl.signal);
  await assert.rejects(get(net, { signal: ctl.signal }), { name: 'AbortError' });   // cancelled before
  assert.equal(net.asked, 1);
});
