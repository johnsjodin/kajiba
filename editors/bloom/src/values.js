// Pure reading of values that come from outside: numbers typed in boxes,
// colours, file names and file types. No browser APIs; runs in the page and in
// node tests.
(function (root) {
  'use strict';

  const SAVE_FORMATS = {
    png: { key: 'png', label: 'PNG', mime: 'image/png', ext: 'png', lossy: false, alpha: true },
    jpeg: { key: 'jpeg', label: 'JPEG', mime: 'image/jpeg', ext: 'jpg', lossy: true, alpha: false },
    webp: { key: 'webp', label: 'WebP', mime: 'image/webp', ext: 'webp', lossy: true, alpha: true },
  };
  const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp', 'image/avif'];
  const IMAGE_EXTENSIONS = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;
  const MAX_BASE_NAME = 80;

  // Control characters, zero-width characters, text direction marks and half
  // of a character pair on its own, by code point. The last cannot be shown or
  // written to a file name (it has no UTF-8), so it counts as invisible too; a
  // whole pair (an emoji) is one code point above 0xffff and is kept. The one
  // rule for names of layers and files (layers.js and batch.js use it too).
  const invisible = (c) => c <= 0x1f || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f)
    || (c >= 0x2028 && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069) || c === 0x061c || c === 0xfeff
    || (c >= 0xd800 && c <= 0xdfff);

  // A number from a box: inside lo..hi, or the fallback when it is no number.
  function number(value, lo, hi, fallback) {
    const v = typeof value === 'string' && value.trim() === '' ? NaN : Number(value);
    return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
  }

  function int(value, lo, hi, fallback) {
    return Math.round(number(value, lo, hi, fallback));
  }

  // Export as and Quality kept from before (Settings), made usable whatever they hold: a format Bloom writes, else PNG, and a
  // whole quality from 1 to 100, else 95 (also what the box shows once it is left: UX review 2026-12-11-3, L7).
  const exportQuality = (value) => String(int(value, 1, 100, 95));
  function exportKept(kept) {
    const k = kept && typeof kept === 'object' ? kept : {};
    const format = typeof k.format === 'string' && Object.prototype.hasOwnProperty.call(SAVE_FORMATS, k.format) ? k.format : 'png';
    return { format, quality: exportQuality(k.quality) };
  }

  // '#rgb' or '#rrggbb' (the '#' may be missing) as '#rrggbb', or null.
  function parseHex(text) {
    const m = /^\s*#?([0-9a-f]{3}|[0-9a-f]{6})\s*$/i.exec(String(text));
    if (!m) return null;
    const hex = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
    return '#' + hex.toLowerCase();
  }

  function rgbToHex(r, g, b) {
    const part = (v) => int(v, 0, 255, 0).toString(16).padStart(2, '0');
    return '#' + part(r) + part(g) + part(b);
  }

  // A file name without folder and extension, safe to suggest in a save dialog.
  function baseName(name) {
    const whole = String(name === undefined || name === null ? '' : name)
      .split(/[\\/]/).pop()
      .replace(/\.[^.]*$/, '')
      .replace(/./gsu, (ch) => (invisible(ch.codePointAt(0)) || '<>:"|?*'.includes(ch) ? '' : ch))
      .replace(/\s+/g, ' ');
    // Cut by whole characters, so that an emoji at the end is not cut in half.
    const base = Array.from(whole).slice(0, MAX_BASE_NAME).join('').replace(/^[. ]+|[. ]+$/g, '');
    if (!base || reserved(base)) return 'image';
    return base;
  }

  // Whether Windows keeps a name for a device: it goes by the part before the
  // first dot, so con.png and con.backup.png are both CON.
  const reserved = (base) => /^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])$/i.test(base.split('.')[0].trimEnd());

  // Whether a dropped or pasted file is worth handing to the image decoder.
  function looksLikeImage(name, type) {
    const mime = String(type || '').toLowerCase();
    if (mime) return IMAGE_TYPES.includes(mime);
    return IMAGE_EXTENSIONS.test(String(name || ''));
  }

  function saveFormat(key) {
    return Object.prototype.hasOwnProperty.call(SAVE_FORMATS, key) ? SAVE_FORMATS[key] : SAVE_FORMATS.png;
  }

  // The type of a picture file by its name's ending ('' when it is no picture
  // this app reads): the bytes of a file opened through Kajiba come without one.
  const TYPE_OF = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', avif: 'image/avif' };
  function imageType(name) {
    const m = /\.([a-z0-9]+)$/i.exec(String(name || ''));
    return m && Object.prototype.hasOwnProperty.call(TYPE_OF, m[1].toLowerCase()) ? TYPE_OF[m[1].toLowerCase()] : '';
  }

  // The last part of a path, Windows or not: the folder's own name in a status line.
  function lastPart(where) {
    const parts = String(where || '').split(/[\\/]+/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : '';
  }

  const api = { SAVE_FORMATS, MAX_BASE_NAME, invisible, number, int, exportQuality, exportKept, parseHex, rgbToHex, baseName, looksLikeImage, saveFormat, reserved, imageType, lastPart };
  root.Values = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
