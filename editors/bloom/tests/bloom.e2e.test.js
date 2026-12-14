'use strict';
// Bloom in the real app (Electron under Playwright): Alt+wheel sizes the brush,
// the filters are worked out on their own thread while the page goes on, the
// result is the one the page itself would give, a newer setting wins, Apply
// waits for it, and the memory guard refuses before anything starts.
// KAJIBA_SKIP_E2E=1 leaves it out (the mutation runs, which copy this folder alone).
const test = require('node:test');
const assert = require('node:assert/strict');

const skip = process.env.KAJIBA_SKIP_E2E ? 'KAJIBA_SKIP_E2E is set' : false;

test('Bloom in the real app: the wheel, the filters\' own thread, the memory guard', { skip }, async (t) => {
  const { launch, answerLeave } = require('../../../tests/helpers/app.js');
  const { app, page, errors } = await launch();
  // The picture is unsaved at the end: closing answers "Leave" instead of waiting on the question.
  t.after(async () => {
    await answerLeave(app, 0);
    await app.close();
  });
  await page.click('#open-bloom');
  await page.waitForURL('**/editors/bloom/index.html');

  // Opens a picture made on a canvas in the page: opaque (so that a canvas
  // gives back exactly what was put in), and with stripes and a gradient that
  // a blur changes almost everywhere. `flat` is one grey, for a quick large one.
  const open = (side, flat) => page.evaluate(async ({ side, flat }) => {
    const c = document.createElement('canvas');
    c.width = side;
    c.height = side;
    const g = c.getContext('2d');
    g.fillStyle = '#808080';
    g.fillRect(0, 0, side, side);
    if (!flat) {
      const grad = g.createLinearGradient(0, 0, side, side);
      grad.addColorStop(0, '#203040');
      grad.addColorStop(1, '#f0c080');
      g.fillStyle = grad;
      g.fillRect(0, 0, side, side);
      g.fillStyle = '#ffffff';
      for (let x = 0; x < side; x += 16) g.fillRect(x, 0, 5, side);
      g.fillStyle = '#c02020';
      for (let y = 0; y < side; y += 24) g.fillRect(0, y, side, 7);
    }
    await window.ImageEditor.openUrl(c.toDataURL('image/png'), 'test.png');
    return window.ImageEditor.state.doc.width + 'x' + window.ImageEditor.state.doc.height;
  }, { side, flat });

  await t.test('Alt and the wheel over the picture change the brush size; the wheel alone zooms', async () => {
    assert.equal(await open(512), '512x512');
    const box = await page.locator('#view').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const zoom = () => page.evaluate(() => window.ImageEditor.state.view.zoom);
    const size = () => page.locator('#brush-size').inputValue();
    const z0 = await zoom();
    assert.equal(await size(), '24');
    await page.keyboard.down('Alt');
    await page.mouse.wheel(0, -100);
    await page.waitForFunction(() => document.getElementById('brush-size').value !== '24');
    assert.equal(await size(), '29', 'one turn away: a fifth larger');
    await page.mouse.wheel(0, 100);
    await page.waitForFunction(() => document.getElementById('brush-size').value === '24');
    await page.keyboard.up('Alt');
    assert.equal(await zoom(), z0, 'Alt+wheel did not zoom');
    await page.mouse.wheel(0, -100);
    await page.waitForFunction((was) => window.ImageEditor.state.view.zoom !== was, z0);
    assert.ok(Math.abs((await zoom()) - z0 * 1.15) < 1e-9, 'the wheel alone zooms');
    assert.equal(await size(), '24');
    // Alt on its own changed nothing either: no menu took the focus.
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true);
  });

  // Sets a filter slider as a drag does, and gives the page a moment to start the run.
  const slide = (id, value) => page.evaluate(async ({ id, value }) => {
    const el = document.getElementById(id);
    el.value = String(value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    return window.ImageEditor.working();
  }, { id, value });

  // Waits for the run to end while counting what the page does meanwhile:
  // animation frames, and tasks (a MessageChannel ping-pong, which also runs
  // when the window is hidden). The longest gap between two tasks is how long
  // the page was frozen.
  const watch = () => page.evaluate(async () => {
    const E = window.ImageEditor;
    let frames = 0;
    let tasks = 0;
    let longest = 0;
    let last = performance.now();
    let on = true;
    const frame = () => { frames++; if (on) requestAnimationFrame(frame); };
    requestAnimationFrame(frame);
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
      tasks++;
      if (on) channel.port2.postMessage(0);
    };
    channel.port2.postMessage(0);
    const start = performance.now();
    while (E.working() || E.state.busy) await new Promise((r) => setTimeout(r, 20));
    on = false;
    return { took: Math.round(performance.now() - start), frames, tasks, longest: Math.round(longest), visible: document.visibilityState };
  });

  // How many bytes of the active layer differ from what Filters.apply gives on
  // `source` (kept in the page as window.__source), worked out here on the page's thread.
  // With `colour`: on the source with that light and colour.
  const differs = (settings, colour) => page.evaluate(({ settings, colour }) => {
    const E = window.ImageEditor;
    const layer = E.state.pix.get(E.state.doc.active);
    const now = layer.getContext('2d').getImageData(0, 0, layer.width, layer.height).data;
    const source = colour ? window.Adjust.apply(window.__source, colour) : window.__source;
    const want = window.Filters.apply(source, layer.width, layer.height, settings);
    let n = 0;
    for (let i = 0; i < want.length; i++) if (now[i] !== want[i]) n++;
    return n;
  }, { settings, colour });

  await t.test('a blur on 4096 x 4096 runs beside the page, which goes on, and gives what the page would', async () => {
    assert.equal(await open(4096), '4096x4096');
    await page.evaluate(() => {
      const E = window.ImageEditor;
      const layer = E.state.pix.get(E.state.doc.active);
      window.__source = layer.getContext('2d').getImageData(0, 0, layer.width, layer.height).data;
    });
    assert.equal(await slide('fx-blur', 20), true, 'the run is under way on its own thread');
    const seen = await watch();
    t.diagnostic('blur 20 on 4096 x 4096: ' + JSON.stringify(seen));
    assert.ok(seen.took > 500, 'the run took long enough to tell (' + seen.took + ' ms)');
    assert.ok(seen.longest < 500, 'the page was never frozen for long: longest gap ' + seen.longest + ' ms of ' + seen.took);
    assert.ok(seen.tasks > 50, 'the page kept working: ' + seen.tasks + ' tasks');
    if (seen.visible === 'visible') assert.ok(seen.frames >= 5, 'frames went on: ' + seen.frames);
    assert.equal(await differs({ blur: 20 }), 0, 'exactly what Filters.apply gives');
  });

  await t.test('a newer setting wins over the run under way', async () => {
    assert.equal(await slide('fx-blur', 30), true);
    assert.equal(await slide('fx-blur', 5), true);
    await watch();
    assert.equal(await differs({ blur: 5 }), 0);
  });

  await t.test('Apply during a run waits for it, and applies the newest setting', async () => {
    assert.equal(await slide('fx-blur', 9), true);
    const label = await page.evaluate(async () => {
      document.getElementById('btn-fx-apply').click();
      return { busy: window.ImageEditor.state.busy, status: document.getElementById('status').textContent };
    });
    assert.deepEqual(label, { busy: true, status: 'Working out the filters, then applying' });
    await watch();
    const after = await page.evaluate(() => {
      const E = window.ImageEditor;
      return { label: E.state.history.entries[E.state.history.index].label, status: document.getElementById('status').textContent, busy: E.state.busy };
    });
    assert.deepEqual(after, { label: 'Filters', status: 'Applied the filters to test', busy: false });
    assert.equal(await differs({ blur: 9 }), 0);
  });

  await t.test('Light and colour and Filters keep their sliders beside each other, and each is set back by hand', async () => {
    assert.equal(await open(512), '512x512');
    const steps = await page.evaluate(() => {
      const E = window.ImageEditor;
      const layer = E.state.pix.get(E.state.doc.active);
      window.__source = layer.getContext('2d').getImageData(0, 0, layer.width, layer.height).data;
      return E.state.history.entries.length;
    });
    const sliders = () => page.evaluate(() => ['adj-brightness', 'fx-noise'].map((id) => document.getElementById(id).value));
    await slide('adj-brightness', 30);
    await slide('fx-noise', 20);
    await watch();
    assert.deepEqual(await sliders(), ['30', '20']);
    assert.equal(await differs({ noise: 20 }, { brightness: 30 }), 0, 'the worker does both, as the page would');
    await slide('adj-brightness', -10);
    await watch();
    assert.deepEqual(await sliders(), ['-10', '20']);
    assert.equal(await differs({ noise: 20 }, { brightness: -10 }), 0, 'from the layer as it was, not on top of the first');
    await slide('adj-brightness', 0);
    await slide('fx-noise', 0);
    await watch();
    assert.equal(await differs({}), 0, 'both at zero: the layer as it was');
    assert.equal(await page.evaluate(() => window.ImageEditor.state.history.entries.length), steps, 'and no undo step was made');
  });

  await t.test('the memory guard refuses blur at 8192 x 8192 before anything starts', async () => {
    assert.equal(await open(8192, true), '8192x8192');
    assert.equal(await slide('fx-blur', 10), false, 'no run was started');
    const after = await page.evaluate(() => ({
      status: document.getElementById('status').textContent,
      blur: document.getElementById('fx-blur').value,
      apply: document.getElementById('btn-fx-apply').disabled,
    }));
    assert.deepEqual(after, {
      status: 'Error: Not enough memory for the filters at 8192 × 8192: about 4.0 GB would be needed, and Bloom stops at 2.0 GB. Scale the picture down first (Image, Scale)',
      blur: '0',
      apply: true,
    });
    // The page is alive and the picture still works.
    assert.equal(await page.evaluate(() => window.ImageEditor.state.doc.layers.length), 1);
  });

  await t.test('nothing went wrong in the page', () => {
    assert.deepEqual(errors, []);
  });
});
