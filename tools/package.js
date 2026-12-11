// Packs Kajiba as a folder with an exe (design: "en mapp med en exe, ingen
// installerare"): out/Kajiba/Kajiba.exe, the app in resources/app, and FFmpeg in
// resources/ffmpeg with its licence and where it came from.
//   npm run package                 (FFmpeg from KAJIBA_FFMPEG or the PATH)
// No extra packages: Electron's own runtime (node_modules/electron/dist) is
// copied and its exe renamed, which is all a packager does besides the icon.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const FF = require('../main/ffmpeg.js');
const Home = require('../main/home.js');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'out', 'Kajiba');
const RUNTIME = path.join(ROOT, 'node_modules', 'electron', 'dist');

// What of the repo the app needs at run time; tests, docs and tools stay out.
const APP_PARTS = ['main', 'launcher', 'shared', 'editors', 'package.json'];
const LEFT_OUT = new Set(['tests', 'docs', '.git', 'node_modules', 'tmp', 'CLAUDE.md']);

function copy(from, to) {
  if (LEFT_OUT.has(path.basename(from))) return;
  const stat = fs.statSync(from);
  if (stat.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) copy(path.join(from, name), path.join(to, name));
  } else {
    fs.copyFileSync(from, to);
  }
}

function main() {
  if (!fs.existsSync(RUNTIME)) throw new Error('Electron is not installed: run npm install first');
  clear(OUT);
  copy(RUNTIME, OUT);
  fs.renameSync(path.join(OUT, 'electron.exe'), path.join(OUT, 'Kajiba.exe'));
  fs.rmSync(path.join(OUT, 'resources', 'default_app.asar'), { force: true });

  const app = path.join(OUT, 'resources', 'app');
  for (const part of APP_PARTS) copy(path.join(ROOT, part), path.join(app, part));
  // The packaged package.json has no dev dependencies to pull in.
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  delete pkg.devDependencies;
  delete pkg.scripts;
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');

  const tools = FF.locate(null);
  if (tools) {
    const dir = path.join(OUT, 'resources', 'ffmpeg');
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(tools.ffmpeg, path.join(dir, path.basename(tools.ffmpeg)));
    fs.copyFileSync(tools.ffprobe, path.join(dir, path.basename(tools.ffprobe)));
    const licence = path.join(path.dirname(path.dirname(tools.ffmpeg)), 'LICENSE');
    if (fs.existsSync(licence)) fs.copyFileSync(licence, path.join(dir, 'LICENSE'));
    const version = spawnSync(tools.ffmpeg, ['-hide_banner', '-version'], { encoding: 'utf8' }).stdout.split(/\r?\n/)[0];
    fs.writeFileSync(path.join(dir, 'SOURCE.txt'),
      'FFmpeg as it ships with Kajiba. It is a separate program, run as one; Kajiba is not linked with it.\n'
      + version + '\nCopied from: ' + tools.ffmpeg + '\nLicence: LICENSE in this folder (GPL, as built).\n');
    console.log('FFmpeg: ' + version);
  } else {
    console.log('FFmpeg not found: the packaged app works without Theora export and other formats');
  }
  console.log('Packed: ' + path.join(OUT, 'Kajiba.exe'));
}

// Takes away the program in `out`, and leaves what Kajiba made there: its projects and pictures (main/home.js; docs/first-run.md).
function clear(out) {
  if (!fs.existsSync(out)) return;
  const kept = new Set(Object.values(Home.PARTS).map((p) => p.toLowerCase()));
  for (const name of fs.readdirSync(out)) {
    if (!kept.has(name.toLowerCase())) fs.rmSync(path.join(out, name), { recursive: true, force: true });
  }
}

if (require.main === module) main();
module.exports = { clear };
