// Load workflow from the command line (docs/bloom-generate.md, "Load workflow, och verktyget tools/workflow.js"), with the same code
// as Bloom's box: main/convert.js makes the file the API form (ComfyUI's own page, for ComfyUI's own form), main/guess.js guesses
// the controls, main/workflow.js names what ComfyUI has not got. It prints the guess, each control's fields numbered, and with --out
// writes the Bloom workflow. ComfyUI is started for it when none answers on the port, and stopped after. Runs in Electron:
//
//   npm run workflow -- <file.json|file.png> [--out <bloom workflow.json>] [--name <name>] [--family <krea2|sdxl|...|"">]
//                       [--set <control>=<n>[,<n>...]] [--hide <control>] [--own <n,n,...|none>] [--no-loras] [--kind <generate|refine|...>] [--port <n>]
//
// --set picks field n of the list printed for a control (several for text_encoders), --hide leaves the control out. Both repeat.
// --own picks the controls of the workflow's own that Create shows beside Bloom's, from the list "own".
'use strict';
const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const Comfy = require('../main/comfy.js');
const Engine = require('../main/engine.js');
const Convert = require('../main/convert.js');
const Guess = require('../main/guess.js');
const Draft = require('../main/draft.js');
const Workflow = require('../main/workflow.js');
const Form = require('../editors/bloom/src/gen-form.js');

// The choices the arguments make: { file, out, port, name, family, kind, loras, controls: { key: index or [indexes] or -1 } }.
function parse(argv) {
  const got = { controls: {}, loras: true, port: Comfy.PORT };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => {
      if (i + 1 >= argv.length) throw new Error(a + ' needs a value');
      return argv[++i];
    };
    if (a === '--out') got.out = next();
    else if (a === '--name') got.name = next();
    else if (a === '--family') got.family = next();
    else if (a === '--kind') got.kind = next();
    else if (a === '--port') got.port = Number(next());
    else if (a === '--no-loras') got.loras = false;
    else if (a === '--own') {
      const list = next();
      if (!/^(none|\d+(,\d+)*)$/.test(list)) throw new Error('--own takes the numbers of the workflow\'s own controls, as 0,3,4, or none');
      got.own = list === 'none' ? [] : list.split(',').map(Number);
    }
    else if (a === '--hide') got.controls[next()] = -1;
    else if (a === '--set') {
      const m = /^([a-z_]+)=([\d,]+)$/.exec(next());
      if (!m) throw new Error('--set takes control=n, as prompt=2 or text_encoders=0,1');
      const n = m[2].split(',').map(Number);
      got.controls[m[1]] = m[1] === 'text_encoders' ? n : n[0];
    } else if (a.startsWith('--')) throw new Error('No option ' + a);
    else if (!got.file) got.file = a;
    else throw new Error('One file at a time: ' + a);
  }
  if (!got.file) throw new Error('Which workflow file? npm run workflow -- <file.json|file.png> [--out file]');
  for (const key of Object.keys(got.controls)) if (!Guess.FIELDS[key]) throw new Error('Bloom has no control called ' + key + ': ' + Object.keys(Guess.FIELDS).join(', '));
  if (got.kind && !Workflow.KINDS.includes(got.kind)) throw new Error('The kind is one of ' + Workflow.KINDS.join(', '));
  return got;
}

// The guess as lines to read: each control, its fields numbered, the chosen one marked.
function report(page) {
  const lines = ['Name: ' + page.name + '   Family: ' + (page.family || '(none)') + '   Kind: ' + page.kind + '   LoRA rows: ' + (page.loras ? 'yes' : 'no')];
  const lack = page.missing.nodes.map((n) => 'node ' + n).concat(page.missing.values);
  if (lack.length) lines.push('ComfyUI has not got: ' + lack.join(', '));
  if (page.leftOut && page.leftOut.length) lines.push('LoRAs left out, not on this computer: ' + page.leftOut.join(', '));
  // The nodes Load workflow asks about before it saves: they run as code on this computer each time the workflow generates.
  if (page.foreign.length) lines.push('Runs more than ComfyUI\'s own nodes:', ...page.foreign.map((n) => '  ' + Form.foreignLine(n)));
  for (const [key, f] of Object.entries(page.fields)) {
    const chosen = Array.isArray(f.guess) ? f.guess : [f.guess];
    lines.push(key + (chosen.every((i) => i < 0) ? '   (not shown)' : ''));
    f.list.forEach((c, i) => lines.push('  ' + (chosen.includes(i) ? '*' : ' ') + ' ' + i + '  ' + c.title + ': ' + c.input + ' = ' + c.value));
  }
  // The fields that can be controls of the workflow's own (--own picks them; those marked are taken without it).
  if (page.own && page.own.length) {
    lines.push('own');
    page.own.forEach((c, i) => lines.push('  ' + (c.on ? '*' : ' ') + ' ' + i + '  ' + c.group + ': ' + c.label + ' (' + c.type + ')' + (c.value ? ' = ' + c.value : '')));
  }
  return lines.join('\n');
}

async function main() {
  const opts = parse(process.argv.slice(process.argv.findIndex((a) => a.endsWith('workflow.js')) + 1));
  let engine = null;
  if (!(await Comfy.probe(opts.port))) {
    console.log('Starting ComfyUI ...');
    engine = Engine.create({ root: Comfy.DEFAULT_ROOT, port: opts.port });
    const s = await engine.start();
    if (s.state !== 'ready') throw new Error('ComfyUI did not start: ' + (s.message || s.state));
  }
  try {
    const got = await Convert.read(fs.readFileSync(opts.file), path.basename(opts.file), opts.port);
    const info = await Comfy.request(opts.port, 'GET', '/object_info', undefined, 60000);
    const { draft, shown } = Draft.make(got, opts.name || path.basename(opts.file, path.extname(opts.file)), info, { kind: opts.kind });
    console.log('Read as ' + got.from + '.\n' + report(shown));
    if (!opts.out) return;
    const file = Guess.finish(draft, { ...opts.controls, ...(opts.own ? { own: opts.own } : {}), name: opts.name, family: opts.family, loras: opts.loras, from: path.basename(opts.file), when: new Date().toISOString().slice(0, 10) });
    Workflow.read(JSON.stringify(file), file.name);
    fs.writeFileSync(opts.out, JSON.stringify(file, null, 2) + '\n');
    console.log('Wrote ' + opts.out + ' with ' + Object.keys(file.controls).join(', '));
  } finally {
    if (engine) engine.stop();
  }
}

// In Electron it runs; required by a test in node, it only gives parse and report.
if (process.versions.electron && app) {
  // The hidden window closing is not the end: without this Electron quits then, mid-work, and the tool hangs (2026-12-09).
  app.on('window-all-closed', () => {});
  app.whenReady().then(main).then(() => app.exit(0), (err) => {
    console.error(String(err && err.message));
    app.exit(1);
  });
}

module.exports = { parse, report };
