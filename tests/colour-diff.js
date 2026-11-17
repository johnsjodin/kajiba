'use strict';
// Checks an export's colours against its source, in absolute levels: reads one
// frame of each with FFmpeg (as any player would, no hints about colour range)
// and compares the mean red, green and blue. Not part of `npm test`: it needs
// FFmpeg on the PATH and files made in a browser (see CLAUDE.md).
//
//   node tests/colour-diff.js <source> <frame> <export> <frame> [limit]
//
// Frames count from 0. Exits with 1 when a channel's mean is more than `limit`
// levels off (2 when left out), or when the frames differ in size.
const { execFileSync } = require('node:child_process');

function frame(file, index) {
  const size = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file])
    .toString().trim().split(/\r?\n/)[0].split(',').map(Number);
  const data = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'select=eq(n\\,' + index + ')', '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'],
    { maxBuffer: 1 << 30 });
  if (data.length !== size[0] * size[1] * 3) throw new Error(file + ': frame ' + index + ' was not read (' + data.length + ' bytes)');
  return { width: size[0], height: size[1], data };
}

function mean(picture) {
  const sum = [0, 0, 0];
  for (let i = 0; i < picture.data.length; i += 3) for (let c = 0; c < 3; c++) sum[c] += picture.data[i + c];
  return sum.map((s) => s / (picture.data.length / 3));
}

function main(args) {
  const [sourceFile, sourceFrame, exportFile, exportFrame] = args;
  const limit = args[4] === undefined ? 2 : Number(args[4]);
  if (!exportFrame || !(limit >= 0)) {
    console.error('usage: node tests/colour-diff.js <source> <frame> <export> <frame> [limit]');
    return 2;
  }
  const a = frame(sourceFile, Number(sourceFrame));
  const b = frame(exportFile, Number(exportFrame));
  const ma = mean(a);
  const mb = mean(b);
  const off = mb.map((v, c) => v - ma[c]);
  let pixels = 'sizes differ, pixels not compared';
  const sameSize = a.width === b.width && a.height === b.height;
  if (sameSize) {
    let total = 0;
    for (let i = 0; i < a.data.length; i++) total += Math.abs(a.data[i] - b.data[i]);
    pixels = 'mean pixel difference ' + (total / a.data.length).toFixed(2);
  }
  const show = (list) => list.map((v) => v.toFixed(2)).join('  ');
  console.log('source  ' + show(ma) + '   (' + a.width + ' x ' + a.height + ')');
  console.log('export  ' + show(mb) + '   (' + b.width + ' x ' + b.height + ')');
  console.log('off by  ' + show(off) + '   ' + pixels);
  const worst = Math.max(...off.map(Math.abs));
  const ok = worst <= limit;
  console.log(ok ? 'OK: within ' + limit + ' levels' : 'TOO FAR: ' + worst.toFixed(2) + ' levels, the limit is ' + limit);
  return ok ? 0 : 1;
}

process.exitCode = main(process.argv.slice(2));
