'use strict';
// Bloom's files and projects in the real app (Electron under Playwright), on a
// projects folder and files of the test's own in the temp folder: Open file
// through Kajiba's dialog, Save project into a new project (the layer files,
// project.json and its fingerprints checked on disk), Export and Save each
// layer into the project without overwriting, the project opened again from
// the start page's address with the same pixels, a layer file changed and one
// removed, the real confirm before another project's picture is replaced, and
// Export, Save each layer and Many files with no project. Kajiba's dialogs are
// answered in the main process (answerDialogs); none is ever shown.
// KAJIBA_SKIP_E2E=1 leaves it out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const skip = process.env.KAJIBA_SKIP_E2E ? 'KAJIBA_SKIP_E2E is set' : false;
const PNG_SIGNATURE = '89504e470d0a1a0a';

test('Bloom\'s files and projects in the real app', { skip }, async (t) => {
  const { launch, answerDialogs } = require('../../../tests/helpers/app.js');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-bloom-files-'));
  const projects = path.join(work, 'projects');
  const forge = path.join(work, 'forge');
  const out = path.join(work, 'out');
  for (const dir of [projects, forge, out]) fs.mkdirSync(dir);
  const { app, page, errors, close } = await launch({ settings: { projectsRoot: projects } });
  t.after(async () => {
    await close();
    fs.rmSync(work, { recursive: true, force: true });
  });

  // A PNG made on a canvas in the page, written into `dir`: opaque stripes, or a
  // red square on nothing (every pixel either solid or clear, so that a PNG
  // written and read back has exactly the same pixels).
  const picture = async (dir, name, kind, width = 64, height = 48) => {
    const base64 = await page.evaluate(({ kind, width, height }) => {
      const c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      const g = c.getContext('2d');
      if (kind === 'stripes') {
        for (let x = 0; x < width; x += 4) {
          g.fillStyle = 'rgb(' + (x * 4 % 256) + ', 90, ' + (255 - x * 3 % 256) + ')';
          g.fillRect(x, 0, 4, height);
        }
      } else {
        g.fillStyle = kind === 'blue' ? '#1428c8' : '#c81e1e';
        g.fillRect(10, 8, 20, 16);
      }
      return c.toDataURL('image/png').split(',')[1];
    }, { kind, width, height });
    const file = path.join(dir, name);
    fs.writeFileSync(file, Buffer.from(base64, 'base64'));
    return file;
  };
  const status = () => page.locator('#status').textContent();
  // Clicks a control the way a person reaches it: the groups and the menu it is in are opened first.
  const press = async (id) => {
    await page.evaluate((id) => {
      for (let d = document.getElementById(id).closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
    }, id);
    await page.click('#' + id);
  };
  const waitStatus = (pattern) => page.waitForFunction((source) => new RegExp(source).test(document.getElementById('status').textContent), pattern.source);
  const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  // Every layer as it is: name, settings and a digest of its pixels.
  const layers = () => page.evaluate(() => {
    const { state } = window.ImageEditor;
    return state.doc.layers.map((layer) => {
      const c = state.pix.get(layer.id);
      const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum = (sum * 31 + data[i]) % 1000000007;
      return { name: layer.name, visible: layer.visible, opacity: layer.opacity, blend: layer.blend, active: layer.id === state.doc.active, sum };
    });
  });

  const source = await picture(forge, '00042-1874.png', 'stripes');
  await picture(forge, 'eyes.png', 'red');
  const ADA = path.join(projects, 'Ada laughing', 'image');
  let saved;

  await t.test('Open file through Kajiba\'s dialog, the second file as a layer', async () => {
    await page.click('#open-bloom');
    await page.waitForURL('**/editors/bloom/index.html');
    assert.equal(await page.locator('#project-name').textContent(), 'No project');
    await answerDialogs(app, { paths: [source, path.join(forge, 'eyes.png')] });
    await page.keyboard.press('Control+O');
    await waitStatus(/^Opened 00042-1874\.png, 64 × 48\. Added eyes\.png as a new layer$/);
    assert.equal(await page.evaluate(() => window.ImageEditor.state.source), source);
    // eyes at 50% in Multiply, then the picture active
    await page.evaluate(() => {
      const set = (id, value) => {
        const el = document.getElementById(id);
        el.value = value;
        el.dispatchEvent(new Event('change'));
      };
      set('layer-opacity', 50);
      set('layer-blend', 'multiply');
      document.querySelectorAll('#layer-list button')[1].click();
    });
    assert.deepEqual((await layers()).map((l) => [l.name, l.opacity, l.blend, l.active]),
      [['00042-1874', 1, 'source-over', true], ['eyes', 0.5, 'multiply', false]]);
  });

  await t.test('Save project with no project asks for one, and writes the layers and project.json', async () => {
    await page.keyboard.press('Control+S');
    await page.waitForSelector('dialog.kajiba-dialog form:not([hidden]) input');
    await page.fill('dialog.kajiba-dialog form input', 'Ada laughing');
    await page.press('dialog.kajiba-dialog form input', 'Enter');
    await waitStatus(/^Saved the project Ada laughing: 2 layers, 64 × 48$/);
    assert.equal(await page.locator('#project-name').textContent(), 'Ada laughing');
    assert.match(page.url(), /\?project=Ada(\+|%20)laughing$/);
    assert.deepEqual(fs.readdirSync(ADA).sort(), ['layers', 'project.json']);
    assert.deepEqual(fs.readdirSync(path.join(ADA, 'layers')).sort(), ['00042-1874.png', 'eyes.png']);
    const json = JSON.parse(fs.readFileSync(path.join(ADA, 'project.json'), 'utf8'));
    assert.equal(json.kind, 'kajiba-bloom');
    assert.equal(json.source, source, 'the source is noted, not copied in');
    assert.deepEqual([json.width, json.height, json.active], [64, 48, 0]);
    for (const layer of json.layers) {
      const file = path.join(ADA, layer.file.name);
      assert.equal(fs.readFileSync(file).subarray(0, 8).toString('hex'), PNG_SIGNATURE, layer.file.name + ' is a PNG');
      assert.equal(layer.file.size, fs.statSync(file).size);
      assert.equal(layer.file.sha256, sha(file), 'the page\'s SHA-256 is the file\'s');
    }
    assert.deepEqual(json.layers.map((l) => [l.name, l.visible, l.opacity, l.blend]), [['00042-1874', true, 1, 'source-over'], ['eyes', true, 0.5, 'multiply']]);
    assert.equal(await page.evaluate(() => window.ImageEditor.unsaved()), false);
    saved = await layers();
  });

  await t.test('Export and Save each layer go into the project, never over a file', async () => {
    await page.keyboard.press('Control+Shift+E');
    await waitStatus(/^Exported 00042-1874-edit\.png into Ada laughing \(64 × 48, /);
    await page.click('#menu-file > summary'); // the command is in the File menu, as a hand would reach it
    await page.click('#btn-file-export');
    await waitStatus(/^Exported 00042-1874-edit-2\.png into Ada laughing/);
    await press('btn-save-layers');
    await waitStatus(/^Saved 2 layers into Ada laughing: 00042-1874\.png, eyes\.png$/);
    assert.deepEqual(fs.readdirSync(ADA).sort(), ['00042-1874-edit-2.png', '00042-1874-edit.png', '00042-1874.png', 'eyes.png', 'layers', 'project.json']);
    assert.equal(fs.readFileSync(path.join(ADA, '00042-1874-edit.png')).subarray(0, 8).toString('hex'), PNG_SIGNATURE);
  });

  await t.test('opened with the project in the address, the picture comes back exactly', async () => {
    await page.goto('kajiba://app/editors/bloom/index.html?project=' + encodeURIComponent('Ada laughing'));
    await waitStatus(/^Opened the project Ada laughing: 2 layers, 64 × 48$/);
    assert.deepEqual(await layers(), saved);
    assert.equal(await page.evaluate(() => window.ImageEditor.state.source), source);
    assert.equal(await page.evaluate(() => window.ImageEditor.unsaved()), false);
  });

  await t.test('a layer file changed and one removed are said, and the rest opens', async () => {
    await picture(path.join(ADA, 'layers'), '00042-1874.png', 'blue');
    fs.rmSync(path.join(ADA, 'layers', 'eyes.png'));
    await page.keyboard.press('Control+Shift+O');
    await page.waitForSelector('dialog.kajiba-dialog .kajiba-project-list button');
    await page.click('dialog.kajiba-dialog .kajiba-project-list button:has-text("Ada laughing")');
    await waitStatus(/^Error: Opened the project Ada laughing: 2 layers, 64 × 48\. layers\/00042-1874\.png has changed since the project was saved; 00042-1874 shows it as it is now\. layers\/eyes\.png is missing, so eyes is empty$/);
    const now = await layers();
    assert.deepEqual(now.map((l) => [l.name, l.opacity, l.blend]), [['00042-1874', 1, 'source-over'], ['eyes', 0.5, 'multiply']]);
    assert.notEqual(now[0].sum, saved[0].sum, 'the changed file as it is now');
    assert.equal(await page.evaluate(() => window.ImageEditor.unsaved()), true, 'not as saved');
    // Saved again, the project is whole: both files back, fingerprints right.
    await page.keyboard.press('Control+S');
    await waitStatus(/^Saved the project Ada laughing/);
    const json = JSON.parse(fs.readFileSync(path.join(ADA, 'project.json'), 'utf8'));
    for (const layer of json.layers) assert.equal(layer.file.sha256, sha(path.join(ADA, layer.file.name)));
  });

  await t.test('with no project: Save project into another project\'s picture asks first, Export and Save each layer ask where', async () => {
    await page.goto('kajiba://app/editors/bloom/index.html');
    await answerDialogs(app, { paths: [source] });
    await page.click('#menu-file > summary');
    await page.click('#btn-file-open');
    await waitStatus(/^Opened 00042-1874\.png/);
    const before = fs.readFileSync(path.join(ADA, 'project.json'), 'utf8');
    await page.keyboard.press('Control+S');
    await page.waitForSelector('dialog.kajiba-dialog .kajiba-project-list button');
    await page.click('dialog.kajiba-dialog .kajiba-project-list button:has-text("Ada laughing")');
    // The suite's replace box, in the page: Cancel keeps both pictures.
    await page.waitForSelector('#replace-box');
    assert.equal(await page.locator('#replace-box h2').textContent(), 'Replace the Bloom picture in Ada laughing?');
    await page.click('#btn-replace-no');
    await waitStatus(/^Save cancelled$/);
    assert.equal(fs.readFileSync(path.join(ADA, 'project.json'), 'utf8'), before, 'untouched');
    assert.equal(await page.locator('#project-name').textContent(), 'No project');

    const target = path.join(out, 'mine.png');
    await answerDialogs(app, { file: target });
    await page.keyboard.press('Control+Shift+E');
    await waitStatus(/^Exported mine\.png \(64 × 48, /);
    assert.equal(fs.readFileSync(target).subarray(0, 8).toString('hex'), PNG_SIGNATURE);

    fs.writeFileSync(path.join(out, '00042-1874.png'), 'already here');
    await answerDialogs(app, { paths: [out] });
    await press('btn-save-layers');
    await waitStatus(/^Saved 1 layer in out: 00042-1874-2\.png$/);
    assert.equal(fs.readFileSync(path.join(out, '00042-1874.png'), 'utf8'), 'already here');

    await answerDialogs(app, { paths: [] }); // Cancel
    await press('btn-save-layers');
    await waitStatus(/^Save cancelled$/);
  });

  await t.test('Many files into a folder picked through Kajiba, never over a file', async () => {
    const many = path.join(work, 'many');
    fs.mkdirSync(many);
    fs.writeFileSync(path.join(many, 'eyes.png'), 'already here');
    await page.setInputFiles('#batch-files', [source, path.join(forge, 'eyes.png')]);
    await answerDialogs(app, { paths: [many] });
    await press('btn-batch-save');
    await waitStatus(/^Saved 2 of 2 files in many$/);
    assert.deepEqual(fs.readdirSync(many).sort(), ['00042-1874.png', 'eyes-2.png', 'eyes.png']);
    assert.equal(fs.readFileSync(path.join(many, 'eyes.png'), 'utf8'), 'already here');
  });

  await t.test('nothing went wrong in the page', async () => {
    assert.match(await status(), /^Saved 2 of 2/);
    assert.deepEqual(errors, []);
  });
});
