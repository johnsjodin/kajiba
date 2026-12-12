// Create's References (Kajiba's docs/bloom-generate.md, etapp 5a; the mockup's varv 3, as a row under Negative): pictures an edit
// model takes in with the prompt, "image 1" and on. A picture comes from a file (the button, or one dropped on the group), a picture pasted with Ctrl+V in
// Create, the picture in Edit as it shows, or a result dropped from the row under the picture. Each is kept as a PNG in the page,
// at most two megapixels (src/ref-form.js), until it is taken out or the page closes. How many go is the workflow's (`references` in
// its description, main/workflow.js describe, from main/derive.js takesReferences); generate.js sends them with a run (`BloomReferences.sent`).
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const F = window.BloomRefForm, Gen = window.BloomGenerate, Values = window.Values;
  if (!$('gen-refs') || !F || !Gen) return;
  const ADD_TITLE = $('gen-ref-add').title, EDIT_TITLE = $('gen-ref-edit').title;

  let refs = []; // { url (a PNG data URL), name, width, height }, image 1 first

  const takes = () => { const w = Gen.workflow(); return (w && w.references) || 0; };
  const workflowName = () => { const w = Gen.workflow(); return w ? w.name : ''; };

  // A picture (a Blob or a URL the page may read) as a PNG data URL at the size F.fit gives, or null when it is no picture.
  async function toPng(source) {
    let bitmap;
    try {
      // Edit's picture comes as its canvas, drawn as it is: not made a PNG first and read again (optimizer, stage 5).
      bitmap = source instanceof HTMLCanvasElement ? source : source instanceof Blob ? await createImageBitmap(source) : await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('not a picture'));
        img.src = source;
      });
    } catch {
      return null;
    }
    const size = F.fit(bitmap.width, bitmap.height);
    if (!size) return null;
    const c = document.createElement('canvas');
    c.width = size.width;
    c.height = size.height;
    c.getContext('2d').drawImage(bitmap, 0, 0, size.width, size.height);
    if (bitmap.close) bitmap.close();
    return { url: c.toDataURL('image/png'), width: size.width, height: size.height };
  }

  // Adds pictures from these sources ({ source, name }), in order, while there is room; `at` replaces that one instead.
  async function add(sources, at = -1) {
    const most = takes();
    if (!most) return Gen.say(F.note(workflowName(), 0, 0), true);
    let added = 0;
    for (const { source, name } of sources) {
      if (at < 0 && !F.room(refs, most)) {
        Gen.say(workflowName() + ' takes ' + most + ' references: take one out first', true);
        break;
      }
      const png = await toPng(source);
      if (!png) {
        Gen.say(F.shortName(name) + ' is not a picture Bloom can read', true);
        continue;
      }
      const ref = { ...png, name: F.shortName(name), full: String(name) };
      if (at >= 0 && at < refs.length) refs = refs.map((r, i) => (i === at ? ref : r));
      else refs = refs.concat(ref);
      added++;
      if (at >= 0) break;
    }
    if (added) Gen.say(added === 1 && at >= 0 ? 'image ' + (at + 1) + ' is now ' + refs[at].name : 'References: ' + refs.length);
    render();
  }

  // Pictures picked in Kajiba's dialog.
  async function fromFile(at = -1) {
    let picked;
    try {
      picked = await window.kajiba.files.open({ title: at >= 0 ? 'image ' + (at + 1) + ': another picture' : 'Add references', filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }], multiple: at < 0 });
    } catch (err) {
      return Gen.say(String(err.message), true);
    }
    if (!picked || !picked.length) return;
    await add(picked.map((f) => ({ source: new Blob([f.data], { type: Values ? Values.imageType(f.name) : '' }), name: f.name })), at);
  }

  // The pictures are made again only when they, or what the workflow takes, have changed: render comes with every change in Create
  // (Gen.onChange), and each is an <img> of a data URL of megabytes (optimizer, stage 5).
  let drawn = null;
  function render() {
    const list = $('gen-refs-list'), most = takes();
    const key = { refs, most, name: workflowName() };
    if (!drawn || drawn.refs !== key.refs || drawn.most !== key.most || drawn.name !== key.name) drawPictures(list, most);
    drawn = key;
    const room = F.room(refs, most);
    $('gen-ref-add').disabled = !room;
    $('gen-ref-edit').disabled = !room || !(window.ImageEditor && window.ImageEditor.state && window.ImageEditor.state.doc);
    $('gen-ref-add').title = room ? ADD_TITLE : most ? workflowName() + ' takes ' + most + ' references: take one out first' : F.note(workflowName(), 0, 0);
    $('gen-ref-edit').title = $('gen-ref-edit').disabled && room ? 'There is no picture open in Edit' : room ? EDIT_TITLE : $('gen-ref-add').title;
    // The row shows when the workflow takes them, or while some are here (so they are not out of sight); the LoRAs take the rest.
    $('gen-refs').hidden = !most && !refs.length;
    // The heading says how many go, or that none do; its hover text the whole sentence.
    $('gen-refs-what').textContent = F.what(most, refs.length);
    $('gen-refs-what').title = F.note(workflowName(), most, refs.length);
    for (const fn of listeners) fn();
  }
  function drawPictures(list, most) {
    for (const el of [...list.querySelectorAll('.gen-ref-item')]) el.remove();
    refs.forEach((r, i) => {
      const goes = i < most;
      const fig = document.createElement('figure');
      fig.className = 'gen-ref-item';
      fig.setAttribute('role', 'listitem');
      fig.classList.toggle('off', !goes);
      const pick = document.createElement('button');
      pick.className = 'gen-ref';
      // The whole file name here; the status line has the short one (UX review of stage 5, L5 and L6).
      const notSent = most ? ' takes ' + most : ' takes no references';
      pick.title = 'image ' + (i + 1) + ': ' + (r.full || r.name) + ', ' + r.width + ' × ' + r.height + (goes ? '' : ', not sent: ' + workflowName() + notSent) + '. Click to pick another file';
      const img = document.createElement('img');
      img.alt = 'image ' + (i + 1);
      img.src = r.url;
      pick.append(img);
      pick.addEventListener('click', () => fromFile(i));
      const cap = document.createElement('figcaption');
      cap.textContent = String(i + 1);
      const out = document.createElement('button');
      out.className = 'ic-only ic-x gen-ref-out';
      out.textContent = 'Take out';
      out.title = 'Take image ' + (i + 1) + ' out; the ones after it move up';
      out.addEventListener('click', () => {
        refs = refs.filter((x) => x !== r);
        Gen.say('image ' + (i + 1) + ' taken out');
        render();
        // The focus stays in the group: on the next picture's button, or the add button.
        const next = $('gen-refs-list').querySelectorAll('.gen-ref-item .gen-ref')[i];
        (next || $('gen-ref-add')).focus();
      });
      fig.append(pick, cap, out);
      // After Add reference and From Edit, so that they stay where they were clicked (UX review of stage 5, M3).
      list.append(fig);
    });
  }
  const listeners = []; // Edit's Refine (src/refine.js), whose hover text says what goes with it

  $('gen-ref-add').addEventListener('click', () => fromFile());
  $('gen-ref-edit').addEventListener('click', () => {
    const c = window.ImageEditor && window.ImageEditor.refine && window.ImageEditor.refine.picture('shown');
    if (!c) return Gen.say('There is no picture open in Edit', true);
    const name = window.ImageEditor.state.name || 'The picture in Edit';
    add([{ source: c, name }]);
  });

  // A file or a result dropped on the group is a reference (elsewhere in Create a file is read by PNG Info: generate.js).
  $('gen-refs').addEventListener('dragover', (ev) => { ev.preventDefault(); $('gen-refs').classList.add('dragover'); });
  $('gen-refs').addEventListener('dragleave', (ev) => { if (!$('gen-refs').contains(ev.relatedTarget)) $('gen-refs').classList.remove('dragover'); });
  $('gen-refs').addEventListener('drop', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    $('gen-refs').classList.remove('dragover');
    const dt = ev.dataTransfer;
    const result = dt && dt.getData('application/x-bloom-result');
    if (result) return add([{ source: result, name: dt.getData('text/plain') || 'A result' }]);
    const files = Array.from((dt && dt.files) || []).filter((f) => !Values || Values.looksLikeImage(f.name, f.type));
    if (files.length) add(files.map((f) => ({ source: f, name: f.name })));
  });

  // A picture pasted in Create (Edit's paste is app.js's): text goes where it was headed.
  window.addEventListener('paste', (ev) => {
    if (document.body.dataset.mode !== 'generate' || document.querySelector('dialog[open]')) return;
    const files = Array.from((ev.clipboardData && ev.clipboardData.files) || []).filter((f) => !Values || Values.looksLikeImage(f.name, f.type));
    if (!files.length) return;
    ev.preventDefault();
    // A loaded workflow with pictures of its own takes it there (src/own.js).
    if (window.BloomOwn && window.BloomOwn.paste(files[0])) return;
    // A workflow that takes no references but takes ControlNet (SDXL) makes a pasted picture the control picture.
    if (!takes() && window.BloomControl && window.BloomControl.takes()) return window.BloomControl.set(files[0], files[0].name || 'Pasted image');
    add(files.map((f) => ({ source: f, name: f.name || 'Pasted image' })));
  });

  // A workflow chosen, its lists come, Edit's picture changes: what goes, and the buttons, are drawn again.
  Gen.onChange(render);
  render();

  window.BloomReferences = {
    // The PNG data URLs that go with a run of the workflow chosen in Create.
    sent: () => F.sent(refs, takes()),
    // The same for another workflow, by name (Edit's Refine and its spots, etapp 5b).
    sentWith(name) {
      const w = Gen.workflows().find((x) => x.name === name);
      return F.sent(refs, (w && w.references) || 0);
    },
    count: () => refs.length,
    toPng, // ControlNet's picture is read the same way (src/control.js)
    render,
    onChange(fn) { listeners.push(fn); },
  };
})();
