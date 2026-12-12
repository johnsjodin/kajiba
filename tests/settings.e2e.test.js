'use strict';
// The Settings window (shared/settings.js, docs/settings.md) in the real app: Ctrl+, and File > Settings open it in every editor;
// General picks ComfyUI's folder through the main process, which takes only a ComfyUI and keeps it in settings.json; Bloom's tab
// holds the choices made once (the export format and the four models), which keep their code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, answerDialogs, dialogsAsked, dialogAfter } = require('./helpers/app.js');

test('Settings', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kajiba-settings-'));
  const projects = path.join(work, 'projects');
  const comfy = path.join(work, 'MyComfy');
  const notComfy = path.join(work, 'Pictures');
  for (const dir of [projects, path.join(comfy, 'ComfyUI'), path.join(comfy, 'venv', 'Scripts'), notComfy]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(comfy, 'ComfyUI', 'main.py'), '');
  fs.writeFileSync(path.join(comfy, 'venv', 'Scripts', 'python.exe'), '');
  const { app, page, errors, userData, home, close } = await launch({ settings: { projectsRoot: projects } });
  t.after(async () => { await close(); fs.rmSync(work, { recursive: true, force: true }); });

  const box = () => page.evaluate(() => {
    const d = document.getElementById('kajiba-settings');
    if (!d || !d.open) return null;
    const visible = (el) => el && !el.closest('[hidden]');
    return {
      tabs: visible(d.querySelector('.kajiba-tabs')) ? [...d.querySelectorAll('.kajiba-tabs button')].map((b) => b.textContent + (b.getAttribute('aria-selected') === 'true' ? '*' : '')) : [],
      // Each part of a row by itself: a name, a path, a button's word; a list or a box as [select] or [input].
      rows: [...d.querySelectorAll('.kajiba-settings-row')].filter(visible).map((r) => [...r.children].filter((c) => !c.hidden)
        .map((c) => (c.matches('select') ? '[select]' : c.matches('input, .spin') ? '[input]' : c.textContent.trim())).filter(Boolean).join(' ')),
      status: d.querySelector('.kajiba-dialog-status').textContent,
      focus: document.activeElement && (document.activeElement.id || document.activeElement.textContent),
    };
  });
  const saved = () => JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8'));
  const choose = async (dir) => {
    await answerDialogs(app, { paths: [dir] });
    const before = await dialogsAsked(app);
    await page.click('#kajiba-settings button[data-folder="comfyRoot"]:text("Choose")');
    await dialogAfter(app, before);
  };

  await t.test('Ctrl+, in Cut opens General alone; a folder that is no ComfyUI is not taken, a ComfyUI is kept, Default goes back', async () => {
    await page.click('#open-cut');
    await page.waitForFunction(() => window.KajibaSettings);
    await page.keyboard.press('Control+Comma');
    await page.waitForFunction(() => { const d = document.getElementById('kajiba-settings'); return d && d.open && d.querySelector('.kajiba-settings-row'); });
    let shown = await box();
    assert.deepEqual(shown.tabs, [], 'Cut has nothing of its own: no tab row');
    assert.equal(shown.rows.length, 5);
    assert.equal(shown.rows[0], 'Projects ' + projects + ' Choose Default');
    assert.equal(shown.rows[1], 'Pictures ' + path.join(home, 'output') + ' (default) Choose Default');
    assert.equal(shown.rows[2], 'Characters ' + path.join(home, 'characters') + ' (default) Choose Default');
    assert.match(shown.rows[3], /^ComfyUI C:\\AI\\ComfyUI \(default\) Choose Default$/);
    assert.match(shown.rows[4], /^Forge C:\\AI\\ForgeNeo \(default\) Choose Default$/);
    assert.equal(await page.isDisabled('#kajiba-settings button[data-folder="comfyRoot"]:text("Default")'), true, 'nothing to go back from');

    // The pictures' folder (docs/first-run.md) is kept at once, and counts at once: no "until it starts again".
    const pictures = path.join(work, 'pictures');
    await answerDialogs(app, { paths: [pictures] });
    let before = await dialogsAsked(app);
    await page.click('#kajiba-settings button[data-folder="outputRoot"]:text("Choose")');
    await dialogAfter(app, before);
    await page.waitForFunction((dir) => document.querySelectorAll('#kajiba-settings .kajiba-settings-path')[1].textContent === dir, pictures);
    assert.equal(saved().outputRoot, pictures);
    assert.doesNotMatch(await page.textContent('#kajiba-settings'), /until it starts again/);
    await page.click('#kajiba-settings button[data-folder="outputRoot"]:text("Default")');
    await page.waitForFunction(() => /\(default\)/.test(document.querySelectorAll('#kajiba-settings .kajiba-settings-row')[1].textContent));
    assert.equal(saved().outputRoot, null);
    // The projects' folder likewise; Default goes back to Kajiba's own.
    await page.click('#kajiba-settings button[data-folder="projectsRoot"]:text("Default")');
    await page.waitForFunction(() => /\(default\)/.test(document.querySelectorAll('#kajiba-settings .kajiba-settings-row')[0].textContent));
    assert.deepEqual([saved().projectsRoot, await page.evaluate(() => window.kajiba.projects.root())], [null, path.join(home, 'projects')]);
    await answerDialogs(app, { paths: [projects] });
    before = await dialogsAsked(app);
    await page.click('#kajiba-settings button[data-folder="projectsRoot"]:text("Choose")');
    await dialogAfter(app, before);
    await page.waitForFunction((dir) => document.querySelectorAll('#kajiba-settings .kajiba-settings-path')[0].textContent === dir, projects);
    assert.equal(saved().projectsRoot, projects);

    await choose(notComfy);
    await page.waitForFunction(() => /ComfyUI was not found in/.test(document.querySelector('#kajiba-settings .kajiba-dialog-status.error').textContent));
    assert.equal(saved().comfyRoot || null, null, 'not kept');

    await choose(comfy);
    await page.waitForFunction((dir) => document.querySelectorAll('#kajiba-settings .kajiba-settings-path')[3].textContent === dir, comfy);
    shown = await box();
    assert.equal(shown.rows[3], 'ComfyUI ' + comfy + ' Choose Default');
    assert.equal(shown.status, '');
    assert.equal(shown.focus, 'Choose', 'the focus stays on the button');
    assert.equal(saved().comfyRoot, comfy);

    await page.click('#kajiba-settings button[data-folder="comfyRoot"]:text("Default")');
    await page.waitForFunction(() => /\(default\)/.test(document.querySelectorAll('#kajiba-settings .kajiba-settings-row')[3].textContent));
    assert.equal(saved().comfyRoot, null);

    // A ComfyUI on another computer is asked about first, in the box (John, 2026-12-11). This computer's own share stands in for one.
    const shared = '\\\\localhost\\' + comfy[0] + '$' + comfy.slice(2);
    assert.equal(fs.existsSync(path.join(shared, 'ComfyUI', 'main.py')), true, 'the share ' + shared + ' is reachable');
    const ask = () => page.waitForFunction(() => document.querySelector('#kajiba-settings .kajiba-settings-ask'));
    await choose(shared);
    await ask();
    assert.match(await page.textContent('#kajiba-settings .kajiba-settings-ask p'), /is on another computer.*Use it\?$/);
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Cancel', 'the safe answer has the focus');
    assert.equal(saved().comfyRoot || null, null, 'not kept before the answer');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('#kajiba-settings .kajiba-settings-ask'));
    assert.equal(saved().comfyRoot || null, null, 'Cancel keeps it as it was');
    await choose(shared);
    await ask();
    await page.click('#kajiba-settings .kajiba-settings-ask button:text("Use it")');
    await page.waitForFunction(() => !document.querySelector('#kajiba-settings .kajiba-settings-ask'));
    assert.equal(saved().comfyRoot, shared);
    await page.click('#kajiba-settings button[data-folder="comfyRoot"]:text("Default")');
    await page.waitForFunction(() => /\(default\)/.test(document.querySelectorAll('#kajiba-settings .kajiba-settings-row')[3].textContent));

    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('kajiba-settings').open);
    // Back where it was: nothing, so that Space plays again (after the close event, a task after the box is shut).
    await page.waitForFunction(() => document.activeElement === document.body);

    // Opened again: the rows are built anew, and the focus must not fall out of the box with the button it was on (UX review
    // 2026-12-11-3, H1: Delete then took a clip away behind the box). A key that comes from outside the box goes nowhere.
    await page.keyboard.press('Control+Comma');
    await page.waitForFunction(() => document.getElementById('kajiba-settings').open && document.querySelector('#kajiba-settings .kajiba-settings-row'));
    assert.equal(await page.evaluate(() => document.activeElement.id), 'kajiba-settings-title', 'General alone: the heading');
    const reached = await page.evaluate(() => {
      let n = 0;
      document.addEventListener('keydown', () => { n += 1; });
      document.activeElement.blur();
      for (const key of ['Delete', ' ', 'z']) document.body.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: key === 'z', bubbles: true }));
      return [n, document.activeElement.id];
    });
    assert.deepEqual(reached, [0, 'kajiba-settings-title'], 'no key reaches the editor, and the focus is put back in the box');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('kajiba-settings').open);
  });

  await t.test('File > Settings in Bloom opens Bloom\'s tab first, with the export format, the four models, Tag autocomplete and Enhance; General is the other tab', async () => {
    await page.goto('kajiba://app/editors/bloom/index.html');
    await page.waitForFunction(() => window.ImageEditor && window.KajibaSettings);
    assert.equal(await page.isVisible('#export-format'), false, 'not in the File menu any more');
    await page.click('#menu-file > summary');
    await page.click('#btn-settings');
    await page.waitForFunction(() => document.getElementById('kajiba-settings') && document.getElementById('kajiba-settings').open);
    let shown = await box();
    assert.deepEqual(shown.tabs, ['Bloom*', 'General']);
    assert.deepEqual(shown.rows, ['Export as [select] [input] %', 'Upscale model [select]', 'Background model [select]', 'Detailer model [select]', 'ControlNet model [select]', 'Node packs Open folder',
      'Tag autocomplete [input]', 'Enhance endpoint [input]', 'Enhance model [input]', 'Enhance API key [input] Forget key', 'Enhance preset [select]',
      'Civitai API key [input] Forget key']);
    assert.equal(shown.focus, 'settings-tab-0');
    // Without ComfyUI the model lists are empty, and say so (John, 2026-12-11: "None yet"); the panels say which model runs.
    assert.deepEqual(await page.evaluate(() => ['upscale-model', 'mat-model', 'gen-ad-model', 'gen-cn-model'].map((id) => {
      const s = document.getElementById(id);
      return s.value + '|' + [...s.options].map((o) => o.textContent).join(',');
    })), ['|None yet', '|None yet', '|None yet', '|None yet']);
    assert.equal(await page.textContent('#upscale-using'), 'No model yet (File > Settings)');
    // Kajiba's own node folder (main/own-nodes.js), made and opened in File Explorer; here only said.
    await app.evaluate(({ shell }) => { globalThis.__opened = []; shell.openPath = async (dir) => { globalThis.__opened.push(dir); return ''; }; });
    await page.click('#nodes-open');
    const opened = async () => { for (let i = 0; i < 100; i++) { const o = await app.evaluate(() => globalThis.__opened); if (o.length) return o; await new Promise((r) => setTimeout(r, 50)); } return []; };
    assert.deepEqual(await opened(), [path.join(userData, 'nodes')]);
    assert.ok(fs.statSync(path.join(userData, 'nodes')).isDirectory());
    // The format chosen here is the one the controls' code reads: the quality box comes alive for WebP.
    assert.equal(await page.isDisabled('#export-quality'), true, 'PNG has no quality');
    await page.selectOption('#export-format', 'webp');
    await page.waitForFunction(() => !document.getElementById('export-quality').disabled);
    // A quality out of bounds is made whole when the box is left (UX review 2026-12-11-3, L7).
    await page.fill('#export-quality', '150');
    await page.focus('#settings-tab-0');
    assert.equal(await page.inputValue('#export-quality'), '100');
    // Right goes to General, as in any tab list; Home and End to the first and the last.
    await page.keyboard.press('ArrowRight');
    shown = await box();
    assert.deepEqual(shown.tabs, ['Bloom', 'General*']);
    assert.equal(shown.rows[0], 'Projects ' + projects + ' Choose Default');
    await page.keyboard.press('Home');
    assert.deepEqual((await box()).tabs, ['Bloom*', 'General']);
    await page.keyboard.press('End');
    assert.deepEqual((await box()).tabs, ['Bloom', 'General*']);
    // One colour for the names in both tabs (L1).
    const colours = await page.evaluate(() => [...document.querySelectorAll('#kajiba-settings .kajiba-settings-name')].map((n) => getComputedStyle(n).color));
    assert.equal(new Set(colours).size, 1, colours.join(', '));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('kajiba-settings').open);
    await page.waitForFunction(() => document.activeElement.closest('#kajiba-settings') === null); // not left in the closed box
    // Ctrl+, opens it again on Bloom's tab, the format as it was left.
    await page.keyboard.press('Control+Comma');
    await page.waitForFunction(() => document.getElementById('kajiba-settings').open);
    assert.deepEqual((await box()).tabs, ['Bloom*', 'General']);
    assert.equal(await page.inputValue('#export-format'), 'webp');
    // An error about a model shows the model, marked and with the reason in the box (M2): from General, ControlNet's (Generate,
    // src/generate.js) ...
    await page.keyboard.press('ArrowRight');
    await page.evaluate(() => window.KajibaSettings.reveal(document.getElementById('gen-cn-model'), 'ControlNet has no model'));
    shown = await box();
    assert.deepEqual([shown.tabs, shown.focus, shown.status], [['Bloom*', 'General'], 'gen-cn-model', 'ControlNet has no model']);
    assert.equal(await page.getAttribute('#gen-cn-model', 'aria-invalid'), 'true');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('kajiba-settings').open);
    // The box's close event comes a task after it is shut (GitHub's machine read the list before it, 2026-12-11).
    await page.waitForFunction(() => !document.getElementById('gen-cn-model').hasAttribute('aria-invalid'));
    assert.equal(await page.textContent('#kajiba-settings .kajiba-dialog-status'), '', 'no mark left once the box is closed');
    // ... and with the window closed, the Detailer's (its mark, as for any of its boxes).
    await page.evaluate(() => window.BloomDetailer.mark('model', undefined, 'There is no SAM 3 model'));
    await page.waitForFunction(() => document.getElementById('kajiba-settings').open && document.activeElement.id === 'gen-ad-model');
    assert.equal((await box()).status, 'There is no SAM 3 model');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('kajiba-settings').open);
    await page.waitForFunction(() => !document.getElementById('gen-ad-model').hasAttribute('aria-invalid')); // no red line left on a list in a closed window

    // Export as and Quality are kept, as the help says (H2).
    await page.goto('kajiba://app/editors/bloom/index.html');
    await page.waitForFunction(() => window.ImageEditor && window.KajibaSettings);
    assert.deepEqual([await page.inputValue('#export-format'), await page.inputValue('#export-quality')], ['webp', '100']);
  });

  await t.test('Ctrl+, in Wave\'s Compose, where the keys play: the window opens, and the song gets no note', async () => {
    await page.goto('kajiba://app/editors/wave/index.html');
    await page.waitForFunction(() => window.AudioEditor && window.KajibaSettings);
    await page.evaluate(() => window.AudioEditor.ready);
    await page.keyboard.press('F3');
    await page.waitForFunction(() => document.body.dataset.mode === 'compose' || document.documentElement.dataset.mode === 'compose' || (window.AudioEditor.state && window.AudioEditor.state.mode === 'compose'));
    const notes = () => page.evaluate(() => (window.WaveApp && window.WaveApp.notes ? window.WaveApp.notes().length : 0));
    const before = await notes();
    await page.keyboard.press('Control+Comma');
    await page.waitForFunction(() => document.getElementById('kajiba-settings') && document.getElementById('kajiba-settings').open);
    assert.deepEqual((await box()).tabs, [], 'Wave has nothing of its own yet');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('kajiba-settings').open);
    assert.equal(await notes(), before);
  });

  // docs/first-run.md: the projects folder is not changed under an open project, whose Save writes where the projects are.
  await t.test('With a project open the projects folder cannot be changed, and after Close project it can', async () => {
    fs.mkdirSync(path.join(projects, 'Ada'), { recursive: true });
    await page.goto('kajiba://app/editors/cut/index.html?project=Ada');
    await page.waitForFunction(() => window.VideoEditor && window.KajibaSettings && window.KajibaProject.current() === 'Ada');
    const projectsButtons = async () => {
      await page.keyboard.press('Control+Comma');
      await page.waitForFunction(() => document.getElementById('kajiba-settings') && document.getElementById('kajiba-settings').open);
      const got = await page.$$eval('#kajiba-settings button[data-folder="projectsRoot"]', (bs) => bs.map((b) => [b.textContent, b.disabled, b.title]));
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.getElementById('kajiba-settings').open);
      return got;
    };
    const [choose, back] = await projectsButtons();
    assert.deepEqual(choose, ['Choose', true, 'Close the project first (File > Close project): its Save writes where it is']);
    assert.equal(back[1], true);
    await page.click('#menu-file > summary');
    await page.click('#btn-close-project');
    assert.deepEqual((await projectsButtons())[0].slice(0, 2), ['Choose', false]);
  });

  // UX review 2026-12-11 (10), H1: a project's name in an undo step is a folder in the projects folder it was opened from. With
  // another projects folder chosen since, undo went into that one's project of the same name, and Save project replaced it unasked.
  await t.test('Close project, another projects folder, then undo: the project does not come back as the other folder\'s', async () => {
    const other = path.join(work, 'other-projects');
    for (const root of [projects, other]) fs.mkdirSync(path.join(root, 'Ada'), { recursive: true });
    for (const [editor, api] of [['cut', 'VideoEditor'], ['bloom', 'ImageEditor'], ['wave', 'AudioEditor']]) {
      await page.evaluate(() => window.kajiba.settings.defaultFolder('projectsRoot'));
      await answerDialogs(app, { paths: [projects] });
      await page.evaluate(() => window.kajiba.settings.chooseFolder('projectsRoot'));
      await page.goto('kajiba://app/editors/' + editor + '/index.html?project=Ada');
      await page.waitForFunction((name) => window[name] && window.KajibaSettings && window.KajibaProject.current() === 'Ada', api);
      if (editor === 'bloom') {
        await page.evaluate(() => {
          const c = document.createElement('canvas');
          c.width = c.height = 16;
          c.getContext('2d').fillRect(0, 0, 8, 8);
          return window.ImageEditor.openUrl(c.toDataURL());
        });
      }
      const project = () => page.evaluate(() => window.KajibaProject.current());
      const press = async (id) => {
        await page.click('#menu-file > summary');
        await page.click(id);
      };
      const undo = async () => {
        await page.click('#menu-edit > summary');
        await page.click('#btn-undo');
      };
      // The same folder: undo goes back into the project, as it always did.
      await press('#btn-close-project');
      assert.equal(await project(), null, editor);
      await undo();
      assert.equal(await project(), 'Ada', editor);
      await press('#btn-close-project');
      await answerDialogs(app, { paths: [other] });
      await page.keyboard.press('Control+Comma');
      await page.waitForFunction(() => document.getElementById('kajiba-settings') && document.getElementById('kajiba-settings').open);
      if (editor === 'bloom') await page.click('#kajiba-settings [role="tab"]:text("General")');
      await page.click('#kajiba-settings button[data-folder="projectsRoot"]:text("Choose")');
      await page.waitForFunction((dir) => [...document.querySelectorAll('.kajiba-settings-path')].some((p) => p.title === dir), other);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.getElementById('kajiba-settings').open);
      await undo();
      assert.equal(await project(), null, editor + ': the other folder\'s Ada is not the one that was closed');
    }
  });

  assert.deepEqual(errors, []);
});
