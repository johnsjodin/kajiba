// Short texts that tell whether two things are the same, also after they have been saved and opened again: 16 digits that
// are others when anything in them is. No browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { floatToInt16, isSame: areSame } = need('WAV', './wav.js');

  // Two of them at once, which are mixed in different ways, so that two things are as good as never taken for the same.
  function mixer() {
    let a = 0x811c9dc5, b = 0x9e3779b9;
    return {
      add(x) {
        a = Math.imul(a ^ x, 0x01000193);
        b = Math.imul(b ^ x, 0x5bd1e995);
        b ^= b >>> 15;
      },
      text: () => [a ^ (a >>> 13), b].map((x) => (x >>> 0).toString(16).padStart(8, '0')).join(''),
    };
  }

  function ofText(text) {
    const out = mixer();
    for (let i = 0; i < text.length; i++) out.add(text.charCodeAt(i));
    return out.text();
  }

  function ofBytes(bytes) {
    const out = mixer();
    for (const byte of bytes) out.add(byte);
    return out.text();
  }

  // A sound ({ sr, chs }) as it is in a 16-bit file (WAV.isSame). It is remembered for each, since they are never changed.
  const known = new WeakMap();
  function ofSound(doc) {
    if (!known.has(doc)) {
      const out = mixer();
      out.add(doc.sr);
      for (const ch of doc.chs) {
        out.add(ch.length);
        for (const x of floatToInt16(ch)) out.add(x);
      }
      known.set(doc, out.text());
    }
    return known.get(doc);
  }

  // Whether two sounds are the same, as they are in a file (WAV.isSame). With many sounds that is only worked out for those that
  // look the same, or two that differ at their very ends take as long each time.
  const isSame = (a, b) => a === b || (a.sr === b.sr && a.chs.length === b.chs.length && a.chs.every((ch, i) => ch.length === b.chs[i].length) && ofSound(a) === ofSound(b) && areSame(a, b));

  const api = { ofText, ofBytes, ofSound, isSame };
  root.WaveFingerprint = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
