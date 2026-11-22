// Pure light and colour maths on RGBA bytes: brightness, contrast, colour
// balance, curves, hue and saturation, and the geometry of the curve editor.
// No browser APIs; runs in the page and in node tests. Functions never change
// their input.
//
// Settings are { brightness, contrast, saturation, red, green, blue } (each
// -100 to 100), hue (-180 to 180) and curves { rgb, r, g, b }. A curve is a
// list of points { x, y } (0 to 255), ordered by x: input x gives output y.
(function (root) {
  'use strict';

  const MAX_POINTS = 16;
  const CHANNELS = ['rgb', 'r', 'g', 'b'];
  const RANGES = { brightness: 100, contrast: 100, saturation: 100, hue: 180, red: 100, green: 100, blue: 100 };

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const identityCurve = () => [{ x: 0, y: 0 }, { x: 255, y: 255 }];

  // A curve fit to use: whole numbers inside 0..255, ordered, one point per x,
  // at least two and at most MAX_POINTS. Anything else becomes the straight line.
  function cleanCurve(points) {
    if (!Array.isArray(points)) return identityCurve();
    const byX = new Map();
    for (const p of points.slice(0, 4 * MAX_POINTS)) {
      if (!p || typeof p !== 'object') continue;
      const x = Number(p.x);
      const y = Number(p.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      byX.set(clamp(Math.round(x), 0, 255), clamp(Math.round(y), 0, 255));
    }
    const out = Array.from(byX, ([x, y]) => ({ x, y })).sort((a, b) => a.x - b.x).slice(0, MAX_POINTS);
    return out.length >= 2 ? out : identityCurve();
  }

  // Whether the curve changes nothing: every input gives itself, however many
  // points lie along the straight line.
  function isIdentityCurve(points) {
    return curveLut(points).every((v, i) => v === i);
  }

  function defaults() {
    return {
      brightness: 0, contrast: 0, saturation: 0, hue: 0, red: 0, green: 0, blue: 0,
      curves: { rgb: identityCurve(), r: identityCurve(), g: identityCurve(), b: identityCurve() },
    };
  }

  // Settings fit to use, whatever came in.
  function clean(settings) {
    const s = settings && typeof settings === 'object' ? settings : {};
    const out = {};
    for (const key of Object.keys(RANGES)) {
      const v = Number(s[key]);
      out[key] = Number.isFinite(v) ? clamp(Math.round(v), -RANGES[key], RANGES[key]) : 0;
    }
    const curves = s.curves && typeof s.curves === 'object' ? s.curves : {};
    out.curves = {};
    for (const ch of CHANNELS) out.curves[ch] = cleanCurve(curves[ch]);
    return out;
  }

  function isIdentity(settings) {
    const s = clean(settings);
    return Object.keys(RANGES).every((key) => s[key] === 0) && CHANNELS.every((ch) => isIdentityCurve(s.curves[ch]));
  }

  // The curve as a table: output for every input 0..255. A smooth line through
  // the points that never turns back between two of them (monotone cubic), flat
  // before the first point and after the last.
  function curveLut(points) {
    const p = cleanCurve(points);
    const n = p.length;
    const lut = new Uint8Array(256);
    const slope = [];
    for (let i = 0; i < n - 1; i++) slope.push((p[i + 1].y - p[i].y) / (p[i + 1].x - p[i].x));
    const t = new Array(n).fill(0);
    t[0] = slope[0];
    t[n - 1] = slope[n - 2];
    for (let i = 1; i < n - 1; i++) t[i] = slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2;
    for (let i = 0; i < n - 1; i++) {
      if (slope[i] === 0) {
        t[i] = 0;
        t[i + 1] = 0;
        continue;
      }
      const a = t[i] / slope[i];
      const b = t[i + 1] / slope[i];
      const s = a * a + b * b;
      if (s > 9) {
        const k = 3 / Math.sqrt(s);
        t[i] = k * a * slope[i];
        t[i + 1] = k * b * slope[i];
      }
    }
    let seg = 0;
    for (let x = 0; x < 256; x++) {
      if (x <= p[0].x) { lut[x] = p[0].y; continue; }
      if (x >= p[n - 1].x) { lut[x] = p[n - 1].y; continue; }
      while (x > p[seg + 1].x) seg++;
      const h = p[seg + 1].x - p[seg].x;
      const u = (x - p[seg].x) / h;
      const u2 = u * u;
      const u3 = u2 * u;
      const y = (2 * u3 - 3 * u2 + 1) * p[seg].y + (u3 - 2 * u2 + u) * h * t[seg]
        + (-2 * u3 + 3 * u2) * p[seg + 1].y + (u3 - u2) * h * t[seg + 1];
      lut[x] = clamp(Math.round(y), 0, 255);
    }
    return lut;
  }

  // Brightness moves every value towards white or black without clipping;
  // contrast turns the line around the middle grey.
  function toneLut(brightness, contrast) {
    const b = clamp(brightness, -100, 100) / 100;
    const slant = Math.tan(((clamp(contrast, -100, 100) / 100) * 0.995 + 1) * (Math.PI / 4));
    const lut = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      let v = i / 255;
      v = b < 0 ? v * (1 + b) : v + (1 - v) * b;
      v = (v - 0.5) * slant + 0.5;
      lut[i] = clamp(Math.round(v * 255), 0, 255);
    }
    return lut;
  }

  // Colour balance for one channel: lifts or lowers the middle values, and
  // leaves black and white where they are.
  function balanceLut(amount) {
    const gamma = Math.pow(2, -clamp(amount, -100, 100) / 100);
    const lut = new Uint8Array(256);
    for (let i = 0; i < 256; i++) lut[i] = clamp(Math.round(255 * Math.pow(i / 255, gamma)), 0, 255);
    return lut;
  }

  // Everything that works on one channel at a time, as one table per channel:
  // balance, then brightness and contrast, then the curve for all channels,
  // then the channel's own curve.
  function luts(settings) {
    const s = clean(settings);
    const tone = toneLut(s.brightness, s.contrast);
    const all = curveLut(s.curves.rgb);
    const make = (amount, own) => {
      const balance = balanceLut(amount);
      const curve = curveLut(own);
      const lut = new Uint8Array(256);
      for (let i = 0; i < 256; i++) lut[i] = curve[all[tone[balance[i]]]];
      return lut;
    };
    return { r: make(s.red, s.curves.r), g: make(s.green, s.curves.g), b: make(s.blue, s.curves.b) };
  }

  function hueToChannel(p, q, t) {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  }

  // The settings applied to RGBA bytes. Returns `out` (or a new array of the
  // same length); the alpha values are copied as they are.
  function apply(src, settings, out) {
    const s = clean(settings);
    const table = luts(s);
    const dst = out || new Uint8ClampedArray(src.length);
    const turn = s.hue / 360;
    const sat = 1 + s.saturation / 100;
    const recolour = s.hue !== 0 || s.saturation !== 0;
    const n = src.length - (src.length % 4);
    for (let i = 0; i < n; i += 4) {
      let r = table.r[src[i]];
      let g = table.g[src[i + 1]];
      let b = table.b[src[i + 2]];
      if (recolour) {
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const l = (max + min) / 510;
        if (max === min) {
          // A grey has no hue to turn and no colour to strengthen.
        } else {
          const d = (max - min) / 255;
          let sv = l > 0.5 ? d / (2 - (max + min) / 255) : d / ((max + min) / 255);
          let h;
          if (max === r) h = ((g - b) / 255 / d + (g < b ? 6 : 0)) / 6;
          else if (max === g) h = ((b - r) / 255 / d + 2) / 6;
          else h = ((r - g) / 255 / d + 4) / 6;
          h = (h + turn + 1) % 1;
          sv = clamp(sv * sat, 0, 1);
          const q = l < 0.5 ? l * (1 + sv) : l + sv - l * sv;
          const p = 2 * l - q;
          r = Math.round(255 * hueToChannel(p, q, h + 1 / 3));
          g = Math.round(255 * hueToChannel(p, q, h));
          b = Math.round(255 * hueToChannel(p, q, h - 1 / 3));
        }
      }
      dst[i] = r;
      dst[i + 1] = g;
      dst[i + 2] = b;
      dst[i + 3] = src[i + 3];
    }
    return dst;
  }

  // ---------- the curve editor's geometry ----------

  // The point nearest to x, y within the reach (rx, ry, in curve units), or -1.
  function hitPoint(points, x, y, rx, ry) {
    let best = -1;
    let bestD = Infinity;
    points.forEach((p, i) => {
      const dx = (p.x - x) / rx;
      const dy = (p.y - y) / ry;
      const d = dx * dx + dy * dy;
      if (d <= 1 && d < bestD) {
        best = i;
        bestD = d;
      }
    });
    return best;
  }

  // Adds a point and says where it landed: { points, index }. A point at an x
  // that is taken moves the one that is there; a full curve gives index -1.
  function addPoint(points, x, y) {
    const px = clamp(Math.round(Number(x)) || 0, 0, 255);
    const py = clamp(Math.round(Number(y)) || 0, 0, 255);
    const at = points.findIndex((p) => p.x === px);
    if (at >= 0) {
      const out = points.slice();
      out[at] = { x: px, y: py };
      return { points: out, index: at };
    }
    if (points.length >= MAX_POINTS) return { points, index: -1 };
    const out = points.concat([{ x: px, y: py }]).sort((a, b) => a.x - b.x);
    return { points: out, index: out.findIndex((p) => p.x === px) };
  }

  // Moves a point; it stays between its neighbours, so the order holds.
  function movePoint(points, index, x, y) {
    if (!(index >= 0 && index < points.length)) return points;
    const lo = index > 0 ? points[index - 1].x + 1 : 0;
    const hi = index < points.length - 1 ? points[index + 1].x - 1 : 255;
    const out = points.slice();
    out[index] = {
      x: clamp(Math.round(Number(x)) || 0, lo, hi),
      y: clamp(Math.round(Number(y)) || 0, 0, 255),
    };
    return out;
  }

  // Removes a point; a curve keeps at least two.
  function removePoint(points, index) {
    if (points.length <= 2 || !(index >= 0 && index < points.length)) return points;
    return points.filter((_, i) => i !== index);
  }

  // Invert: every colour turned into its opposite (255 - value), the
  // see-through left as it is. `src` and `dst` are RGBA bytes of one length (may be the same).
  function invert(src, dst) {
    for (let i = 0; i < src.length; i += 4) {
      dst[i] = 255 - src[i];
      dst[i + 1] = 255 - src[i + 1];
      dst[i + 2] = 255 - src[i + 2];
      dst[i + 3] = src[i + 3];
    }
    return dst;
  }

  // Fill: every pixel the colour `hex` ('#rrggbb'). With `keepShape`, how
  // see-through each pixel is stays as it was, so a figure on a see-through
  // background takes the colour and keeps its outline (Photoshop's Preserve
  // Transparency); without it the pixels become solid. Throws on a colour that is not one.
  function fill(src, dst, hex, keepShape) {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex));
    if (!m) throw new Error('"' + hex + '" is not a colour');
    const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h, 16));
    for (let i = 0; i < src.length; i += 4) {
      dst[i] = r;
      dst[i + 1] = g;
      dst[i + 2] = b;
      dst[i + 3] = keepShape ? src[i + 3] : 255;
    }
    return dst;
  }

  // The Bucket: the pixels of `area` (a mask, 1 to fill) become the colour
  // `hex`, solid; the rest is as in `src`.
  function fillArea(src, dst, area, hex) {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex));
    if (!m) throw new Error('"' + hex + '" is not a colour');
    const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h, 16));
    for (let p = 0, i = 0; i < src.length; p++, i += 4) {
      if (area[p]) {
        dst[i] = r; dst[i + 1] = g; dst[i + 2] = b; dst[i + 3] = 255;
      } else {
        dst[i] = src[i]; dst[i + 1] = src[i + 1]; dst[i + 2] = src[i + 2]; dst[i + 3] = src[i + 3];
      }
    }
    return dst;
  }

  const api = {
    MAX_POINTS, CHANNELS, RANGES, identityCurve, cleanCurve, isIdentityCurve, defaults, clean, isIdentity,
    curveLut, toneLut, balanceLut, luts, apply, hitPoint, addPoint, movePoint, removePoint, invert, fill, fillArea,
  };
  root.Adjust = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
