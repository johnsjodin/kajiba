// Rules for Create's gallery (docs/bloom-generate.md, stage 8a: Forge's Checkpoints, Lora and Workflows tabs as one box with three
// tabs, a search and a filter): what each tab shows, in what order, which families the filter offers, which workflow a model is used
// with, and what Find on Civitai says when it is done. Pure; tests/gallery-form.test.js. src/gallery.js is the box.
(function (root) {
  'use strict';

  const TABS = ['models', 'loras', 'workflows'];
  const ALL = 'all';
  const lower = (s) => String(s || '').toLowerCase();
  const byName = (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' });

  // A card's name: a file's stem, a workflow's name.
  const nameOf = (kind, e) => (kind === 'workflows' ? e.name : e.stem);

  // Whether an entry belongs with a workflow family. A file's `families` (main/families.js fitting) is null when its family is not
  // known: it is never hidden.
  const fits = (kind, e, family) => (kind === 'workflows' ? e.family === family : !e.families || e.families.includes(family));

  // What a tab shows: the entries found by `search` (a file's name, Civitai name, trigger words and base; a workflow's name and family)
  // in the chosen family, or in all with ALL, where those not for the workflow's family (`own`) come last, dimmed (`other`). By name.
  function shown(kind, entries, search, family, own) {
    const q = lower(search).trim();
    const text = kind === 'workflows' ? (e) => [e.name, e.label] : (e) => [e.stem, e.name, e.title, e.activation, e.base, e.label];
    const found = (entries || []).filter((e) => !q || text(e).some((s) => lower(s).includes(q)));
    const sorted = found.slice().sort((a, b) => byName(nameOf(kind, a), nameOf(kind, b)));
    if (family !== ALL) return sorted.filter((e) => fits(kind, e, family)).map((entry) => ({ entry, other: false }));
    const mine = (e) => !own || fits(kind, e, own);
    return sorted.filter(mine).map((entry) => ({ entry, other: false })).concat(sorted.filter((e) => !mine(e)).map((entry) => ({ entry, other: true })));
  }

  // The order: by name (as shown gives it), the newest files first (`added`), or the most used first (used: { <name>: times });
  // the dimmed ones stay last. A workflow has no file time: it stays by name.
  function sorted(kind, list, by, used) {
    const keys = { newest: (x) => -(x.entry.added || 0), used: (x) => -((used || {})[x.entry.name] || 0) };
    const key = kind === 'workflows' ? null : keys[by];
    if (!key) return list.slice();
    const sort = (part) => part.slice().sort((a, b) => key(a) - key(b) || byName(nameOf(kind, a.entry), nameOf(kind, b.entry)));
    return sort(list.filter((x) => !x.other)).concat(sort(list.filter((x) => x.other)));
  }

  // The Family filter's choices: every family a workflow is for, by its name, then All families.
  function families(workflows) {
    const seen = new Map();
    for (const w of workflows || []) if (w.family && !seen.has(w.family)) seen.set(w.family, w.label || w.family);
    return [...seen].sort((a, b) => byName(a[1], b[1])).map(([value, label]) => ({ value, label })).concat([{ value: ALL, label: 'All families' }]);
  }

  // The workflow a model card uses: the one chosen now when it takes the model, else one of the model's family that takes it, else
  // the first that does; null when none does. entry.workflows: the names of those that take it (main/runner.js models).
  function workflowFor(entry, current, workflows) {
    const takers = (entry && entry.workflows) || [];
    if (current && takers.includes(current.name)) return current.name;
    const of = (name) => (workflows || []).find((w) => w.name === name);
    return takers.find((n) => of(n) && of(n).family === entry.family && of(n).kind === 'generate')
      || takers.find((n) => of(n) && of(n).kind === 'generate') || takers[0] || null;
  }

  // The files Find on Civitai would look up among those shown: never looked up, changed since, or not found a month ago.
  const findable = (list) => list.filter((x) => x.entry.due).map((x) => x.entry);

  // What Find on Civitai says when it is done: { found, notFound, failed, stopped } counted.
  function summary(c) {
    const parts = [];
    if (c.found) parts.push(c.found + ' found on Civitai');
    if (c.notFound) parts.push(c.notFound + ' not on Civitai');
    if (c.failed) parts.push(c.failed + ' failed');
    let text = parts.join(', ') || 'Nothing looked up';
    if (c.stopped) text += '. Stopped: ' + c.stopped;
    return text;
  }

  // The button under a LoRA's trigger words (John, 2026-12-11: choose the words that go in, "+ loran"): what it says and does with
  // `chosen` of `total` words picked. In the rows already, it gives that row the words; else it adds the LoRA as a row with them.
  // None chosen: all of them, as a row without a choice adds when generating.
  // where: 'new' (not in the rows), 'rows' (in the rows: the button gives its row the words), 'row' (the gallery opened for a row:
  // the button puts it there) or 'taken' (opened for a row, and it is in another; UX review 2026-12-11-6, L3).
  function wordsButton(where, chosen, total) {
    const n = chosen === 1 ? '1 word' : chosen + ' words';
    const all = total === 1 ? 'its trigger word' : 'all ' + total + ' of its trigger words';
    const adds = chosen ? 'only the ' + n + ' chosen' : all;
    if (where === 'taken') return { text: 'In another row', disabled: true, title: 'It is in another row already: give that row its words from the gallery opened with Gallery' };
    if (where === 'row') {
      if (!total) return { text: 'Put in the row', disabled: false, title: 'Put it in the row: it has no trigger words' };
      return { text: 'Put in the row with ' + (chosen ? n : 'all words'), disabled: false, title: 'Put it in the row, which adds ' + adds + ' when generating' };
    }
    if (where === 'rows') {
      if (!total) return { text: 'In the rows', disabled: true, title: 'It has no trigger words to choose, and it is in the rows' };
      return { text: 'Use ' + (chosen ? n : 'all words') + ' in its row', disabled: false, title: 'Its row adds ' + adds + ' when generating' };
    }
    if (!total) return { text: 'Add as a row', disabled: false, title: 'Add it as a row: it has no trigger words' };
    return { text: 'Add with ' + (chosen ? n : 'all words'), disabled: false, title: 'Add it as a row that adds ' + adds + ' when generating' };
  }
  // What the status line says of the words a row was given: nothing for a LoRA without any (L4).
  const wordsSaid = (chosen, total) => (!total ? '' : chosen ? ', with ' + (chosen === 1 ? '1 of its words' : chosen + ' of its words') : ', with all its words');

  // --- On Civitai (stage 8b) ---------------------------------------------------------------------------------------------------

  // The orders Civitai has (main/civitai-search.js SORTS), as the Sort list shows them there.
  const CIVITAI_SORTS = [{ value: 'downloads', label: 'Most downloaded' }, { value: 'rated', label: 'Highest rated' }, { value: 'newest', label: 'Newest' }];

  // The version a card shows: the one chosen in its detail, else the newest for the family chosen, else the newest.
  function versionFor(hit, family, chosen) {
    const list = (hit && hit.versions) || [];
    return list.find((v) => v.id === chosen) || (family === ALL ? null : list.find((v) => fits('loras', v, family))) || list[0] || null;
  }

  // Whether a file of that name is on this computer: one of the entries (ComfyUI's names, with their folders) ends in it.
  function onDisk(file, entries) {
    const want = lower(file);
    return !!want && (entries || []).some((e) => lower(String(e.name).split(/[\\/]/).pop()) === want);
  }

  // A size as the cards say it: 900 KB, 144 MB, 6.5 GB.
  function sizeText(bytes) {
    const b = Number(bytes) || 0;
    if (b >= 1e9) return (b / 1e9).toFixed(1) + ' GB';
    if (b >= 1e6) return Math.round(b / 1e6) + ' MB';
    return Math.max(1, Math.round(b / 1e3)) + ' KB';
  }

  // What the status line says of a download's step (main/civitai-download.js).
  function downloadSaid(e) {
    const via = e.via === 'motrix' ? ' in Motrix' : '';
    const part = e.total ? ': ' + Math.floor((100 * (e.got || 0)) / e.total) + '% of ' + sizeText(e.total) : '';
    // The folder is in the detail ("Goes to") and in the line's hover text, not on the line, which is one line (UX review 8, M4).
    switch (e.state) {
      case 'queued': return e.ahead ? e.name + ' waits for the download before it' : 'Starting to download ' + e.name;
      case 'downloading': return (e.checking ? 'Checking ' : 'Downloading ') + e.name + via + part;
      case 'paused': return e.name + ' is paused' + via + part;
      case 'done': return e.there ? e.message : 'Downloaded ' + e.name + ': it is under On this computer now';
      case 'stopped': return 'Stopped downloading ' + e.name;
      default: return 'Could not download ' + e.name + ': ' + e.message + (e.key ? '. Kajiba uses the API key from LoRA Info\'s settings in Forge' : '');
    }
  }

  // A card's download button: what it says, its icon, and whether it can be pressed, from the file's place and the download's last
  // step. A file on this computer has a tick, not a download arrow that cannot be pressed (UX review 8, L3).
  const ICONS = ['ic-check', 'ic-stop', 'ic-arrow-line-down', 'ic-folder-open'];
  function getButton(name, there, step) {
    if (there) return { label: 'On this computer', icon: 'ic-check', disabled: true, title: name + ' is on this computer: it is under On this computer' };
    if (step && (step.state === 'queued' || step.state === 'downloading' || step.state === 'paused')) {
      return { label: 'Stop', icon: 'ic-stop', disabled: false, stop: true, title: 'Stop downloading ' + name };
    }
    return { label: 'Download', icon: 'ic-arrow-line-down', disabled: false, title: 'Download ' + name + ' into ComfyUI\'s folder for it, through Motrix when it runs' };
  }

  // A workflow card's button On Civitai (stage 8c): Load reads the file and opens Load workflow; nothing is saved until Save there.
  function loadButton(name, loading) {
    // Load workflow's own icon: nothing goes into a folder, so not Download's arrow (UX review 2026-12-11-9, L3).
    if (loading) return { label: 'Loading', icon: 'ic-folder-open', disabled: true, title: 'Reading ' + name + ' from Civitai' };
    return { label: 'Load', icon: 'ic-folder-open', disabled: false, title: 'Load ' + name + ': it opens in Load workflow, which says what ComfyUI lacks; Save keeps it in Bloom' };
  }

  // The model's page on Civitai, with the version.
  const civitaiPage = (hit, version) => 'https://civitai.com/models/' + hit.id + (version ? '?modelVersionId=' + version.id : '');

  const api = {
    TABS, ALL, nameOf, fits, shown, sorted, families, workflowFor, findable, summary, wordsButton, wordsSaid,
    CIVITAI_SORTS, versionFor, onDisk, sizeText, downloadSaid, ICONS, getButton, loadButton, civitaiPage,
  };
  root.BloomGalleryForm = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
