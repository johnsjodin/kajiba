// RGB pictures to the YUV that video files hold: I420 (full size luma, quarter
// size colour) in the limited range, black at 16 and white at 235. That is what
// every player takes a video to be when the file does not say otherwise. Left
// to itself, a browser's H.264 encoder may write the full range without saying
// so, and the video then plays too light and too contrasty. No browser APIs,
// so the same file runs in the page and in node tests.
(function (root) {
  'use strict';

  // Each matrix by how much red and blue weigh in the luma.
  const MATRICES = {
    bt601: { kr: 0.299, kb: 0.114, name: 'smpte170m', code: 6 },
    bt709: { kr: 0.2126, kb: 0.0722, name: 'bt709', code: 1 },
  };

  function matrixOf(matrix) {
    const m = MATRICES[matrix];
    if (!m) throw new Error('Unknown colour matrix: ' + matrix);
    return m;
  }

  // The matrix players assume for a picture of this height when the file does
  // not name one: BT.601 for standard definition, BT.709 from 720 lines up.
  const matrixFor = (height) => (height >= 720 ? 'bt709' : 'bt601');

  // What the frames are, in the words WebCodecs uses (for the encoder)...
  function colourSpace(matrix) {
    return { primaries: 'bt709', transfer: 'iec61966-2-1', matrix: matrixOf(matrix).name, fullRange: false };
  }

  // ...and in the code numbers a video file uses (for MP4.mux).
  function codes(matrix) {
    return { primaries: 1, transfer: 13, matrix: matrixOf(matrix).code, fullRange: false };
  }

  // An RGBA picture as I420 bytes: width * height of luma, then the two colour
  // planes at half the width and height, each sample the colour of the average
  // of its four pixels. Width and height must be even.
  function fromRgba(rgba, width, height, matrix) {
    const { kr, kb } = matrixOf(matrix);
    if (!(width > 0) || !(height > 0) || width % 2 || height % 2) throw new Error('The picture\'s width and height must be even');
    if (!rgba || rgba.length !== width * height * 4) throw new Error('The picture is not the size it is said to be');
    const kg = 1 - kr - kb;
    const lumaScale = 219 / 255;
    const cbScale = 224 / 255 / (2 * (1 - kb));
    const crScale = 224 / 255 / (2 * (1 - kr));
    const out = new Uint8Array(width * height * 1.5);
    const halfWidth = width / 2;
    const uAt = width * height;
    const vAt = uAt + uAt / 4;

    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            const p = (y + dy) * width + x + dx;
            const i = p * 4;
            r += rgba[i];
            g += rgba[i + 1];
            b += rgba[i + 2];
            out[p] = Math.round(16 + lumaScale * (kr * rgba[i] + kg * rgba[i + 1] + kb * rgba[i + 2]));
          }
        }
        r /= 4;
        g /= 4;
        b /= 4;
        const luma = kr * r + kg * g + kb * b;
        const c = (y / 2) * halfWidth + x / 2;
        out[uAt + c] = Math.round(128 + cbScale * (b - luma));
        out[vAt + c] = Math.round(128 + crScale * (r - luma));
      }
    }
    return out;
  }

  const api = { fromRgba, matrixFor, colourSpace, codes };
  root.Yuv = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
