// What the main process's requests to other servers share (Prompt Smith's language model, Civitai). No Electron; tested through
// tests/smith-main.test.js and tests/lookup.test.js.
'use strict';

// A response's body as bytes, read no further than `max`: a broken or hostile server must not fill the main process's memory
// (security review 2026-12-11). Past it, the read stops and `tooLarge` is thrown. A response without a stream (tests' stand-ins)
// is read whole.
async function readLimited(response, max, tooLarge) {
  const fail = () => new Error(tooLarge);
  if (Number(response.headers && response.headers.get && response.headers.get('content-length')) > max) {
    if (response.body && response.body.cancel) response.body.cancel().catch(() => {});
    throw fail();
  }
  if (!response.body || !response.body.getReader) {
    const bytes = response.arrayBuffer ? Buffer.from(await response.arrayBuffer()) : Buffer.from(await response.text(), 'utf8');
    if (bytes.length > max) throw fail();
    return bytes;
  }
  const reader = response.body.getReader(), parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      reader.cancel().catch(() => {});
      throw fail();
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
}

module.exports = { readLimited };
