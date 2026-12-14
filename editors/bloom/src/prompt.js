// The prompt Bloom sends, made from the one written (docs/bloom-generate.md, step 1d), as Forge and its extensions make theirs:
// styles (Forge's styles.csv, {prompt} where the written prompt goes), <lora:name:weight> tags (out of the text and into the LoRA
// chain, since ComfyUI reads no tags), each LoRA's trigger words (its "activation text" and "negative text", as John's LoRA Picker
// adds them), wildcards (__name__, a line from a file, as sd-dynamic-prompts does) and variants ({a|b}), and embeddings (a word
// that is an embedding's name becomes ComfyUI's embedding:name). Pure; the page (Take from prompt) and the main process (main/runner.js)
// use the same file. Tested in node (tests/prompt.test.js).
(function (root) {
  'use strict';

  const MAX_DEPTH = 10; // a wildcard whose lines name wildcards, and so on: deeper than this is a loop
  // A prompt longer than this is refused: wildcards whose lines name others several times multiply, and ten levels of eight made more
  // than the main process holds (codecheck 2026-12-09, security 4). Forge's longest prompts are a few thousand characters.
  const MAX_PROMPT = 100000;

  // --- styles.csv ---------------------------------------------------------------------------------------------------------

  // A CSV text as rows of cells, quotes as Python's csv module writes them.
  function parseCsv(text) {
    const t = String(text).replace(/^﻿/, '');
    const rows = [];
    let row = [], cell = '', quoted = false;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (quoted) {
        if (ch === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
    return rows;
  }

  const csvCell = (s) => (/[",\r\n]/.test(s) ? '"' + String(s).replace(/"/g, '""') + '"' : String(s));
  const csvRow = (cells) => cells.map(csvCell).join(',');

  // Forge's styles.csv: name, prompt, negative_prompt.
  function readStyles(text) {
    const rows = parseCsv(text);
    const head = (rows[0] || []).map((h) => h.trim());
    const at = (name, fallback) => (head.indexOf(name) >= 0 ? head.indexOf(name) : fallback);
    const [n, p, neg] = [at('name', 0), at('prompt', 1), at('negative_prompt', 2)];
    return rows.slice(1).filter((r) => r[n] && r[n].trim()).map((r) => ({ name: r[n].trim(), prompt: r[p] || '', negative: r[neg] || '' }));
  }

  // A style put to a prompt as Forge does (merge_prompts): in place of {prompt}, or after it with a comma.
  function mergeStyle(style, prompt) {
    if (style.includes('{prompt}')) return style.split('{prompt}').join(prompt);
    return [prompt.trim(), style.trim()].filter(Boolean).join(', ');
  }

  // --- LoRA tags --------------------------------------------------------------------------------------------------------------

  // The <lora:name:weight> tags of a prompt, and the prompt without them. A tag in another form (no weight, te= parts) is left in
  // the text and named in `odd`: Bloom does not guess what it means.
  function loraTags(prompt) {
    const tags = [], odd = [];
    let text = String(prompt).replace(/<lora:([^<>]*)>/gi, (whole, inner) => {
      const m = /^(.+):([-+]?\d+(?:\.\d+)?)$/.exec(inner.trim());
      if (!m || m[1].includes(':')) {
        odd.push(whole);
        return whole;
      }
      tags.push({ stem: m[1].trim(), weight: Number(m[2]) });
      return '';
    });
    // Each run is tried from its start only (the lookbehinds): from each of its characters, 80 000 line breaks took 11 s.
    text = text.replace(/[ \t]{2,}/g, ' ').replace(/(?<!\s)\s+,/g, ',').replace(/,\s*,/g, ',').replace(/^[\s,]+|(?<![\s,])[\s,]+$/g, '');
    return { text, tags, odd };
  }

  const stemOf = (file) => String(file).replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');

  // The file of ComfyUI's LoRA list a tag means: the one whose name without folder and extension is the tag's, case aside.
  const fileFor = (stem, files) => (files || []).find((f) => stemOf(f).toLowerCase() === stem.toLowerCase()) || null;

  // A trigger text added after a prompt, word by word (between commas): each one the prompt has not got yet, once.
  function withWords(prompt, words) {
    const missing = String(words || '').split(',').map((w) => w.trim()).filter((w, i, all) => w && all.indexOf(w) === i && !prompt.includes(w));
    if (!missing.length) return prompt;
    return [prompt.trim(), ...missing].filter(Boolean).join(', ');
  }

  // A LoRA's trigger words, one by one: its "activation text" between commas, trimmed, each once.
  // Each word once, with a Set: a text from a file or a picture can be long, and indexOf made it quadratic (security review
  // 2026-12-11, S1: 50,000 words froze the page 4 s).
  const once = (list) => [...new Set(list.filter(Boolean))];
  const triggerWords = (text) => once(String(text || '').split(',').map((w) => w.trim()));

  // A row's chosen words as it may keep and send them, wherever they come from (the gallery, a saved row, a picture's text, the page's
  // job in the main process): text, trimmed, at most MAX_WORDS of at most WORD_LENGTH, each once; null when none. Cut before the rest,
  // so a long list costs nothing.
  const MAX_WORDS = 200, WORD_LENGTH = 200;
  function rowWords(list) {
    if (!Array.isArray(list)) return null;
    const words = once(list.slice(0, MAX_WORDS).map((w) => String(w).trim().slice(0, WORD_LENGTH)));
    return words.length ? words : null;
  }
  // Chosen styles as a form may keep them, from outside too: a picture can bring any number, and each is a chip to lay out (security
  // review 2026-12-14).
  const MAX_STYLES = 100, STYLE_LENGTH = 200;
  const styleNames = (list) => (Array.isArray(list) ? once(list.slice(0, MAX_STYLES).map((n) => String(n).slice(0, STYLE_LENGTH))) : []);
  // A LoRA row from outside (a picture's text, the page's job in the main process) with its words as rowWords keeps them.
  function cleanRow(r) {
    const { words, ...rest } = r && typeof r === 'object' ? r : {};
    const kept = rowWords(words);
    return kept ? { ...rest, words: kept } : rest;
  }

  // The trigger words a LoRA row adds when generating (John, 2026-12-11: a character LoRA has a word for each outfit): all of them,
  // or those chosen in the gallery (`chosen`, an array; null or none: all). A chosen word its info no longer has is left out, so
  // a row adds only the LoRA's own words. Returned as a trigger text.
  function chosenWords(activation, chosen) {
    const all = triggerWords(activation);
    const words = rowWords(chosen);
    if (!words) return all.join(', ');
    const want = new Set(words);
    return all.filter((w) => want.has(w)).join(', ');
  }

  // A text's parts between commas, trimmed, the empty ones gone, joined again (LoRA Picker's _tidy_line).
  const tidy = (text) => text.split(',').map((p) => p.trim()).filter(Boolean).join(', ');

  // Take from prompt, as John's LoRA Picker does it (lora_picker_core/picker.py take_from_prompt): the prompt's <lora:name:weight>
  // tags move into the rows with their weights (a LoRA already in a row gets the tag's weight), and a moved LoRA's trigger words go
  // out of the prompt once, since they are added again when generating. A LoRA not on this computer and a tag in another form stay.
  // Only lines that lose something are tidied. rows: [{ name, weight, on }]; resolve(stem): the LoRA's file, or null; words(file):
  // its trigger words. Returns { prompt, rows, taken, missing, unreadable }.
  function takeFromPrompt(prompt, rows, resolve, words) {
    const out = { rows: rows.map((r) => ({ ...r })), taken: [], missing: [], unreadable: [] };
    const moved = [];
    let lines = [];
    for (const line of String(prompt || '').split('\n')) {
      const kept = [];
      let last = 0, changed = false;
      for (const m of line.matchAll(/<lora:[^<>]*>/gi)) {
        const tag = loraTags(m[0]);
        if (!tag.tags.length) { out.unreadable.push(m[0]); continue; }
        const { stem, weight } = tag.tags[0];
        const file = resolve(stem);
        if (!file) { out.missing.push(stem); continue; }
        const row = out.rows.find((r) => r.name === file);
        if (row) row.weight = weight;
        else { out.rows.push({ name: file, weight, on: true }); out.taken.push(file); }
        if (!moved.includes(file)) moved.push(file);
        kept.push(line.slice(last, m.index));
        last = m.index + m[0].length;
        changed = true;
      }
      if (!changed) { lines.push(line); continue; }
      kept.push(line.slice(last));
      const t = tidy(kept.join(','));
      if (t) lines.push(t);
    }
    for (const file of moved) {
      const w = String(words(file) || '').trim().replace(/^,+|,+$/g, '').trim();
      if (!w) continue;
      const hit = new RegExp('(?<![\\w])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w])');
      const at = lines.findIndex((l) => hit.test(l));
      if (at < 0) continue;
      const m = hit.exec(lines[at]);
      const t = tidy(lines[at].slice(0, m.index) + ',' + lines[at].slice(m.index + m[0].length));
      lines = lines.slice(0, at).concat(t ? [t] : [], lines.slice(at + 1));
    }
    out.prompt = lines.join('\n');
    return out;
  }

  // --- wildcards and variants -------------------------------------------------------------------------------------------------

  // A random number from 0 to 1 that follows from a seed (mulberry32): the same seed takes the same lines.
  function seeded(seed) {
    let a = (Number(seed) % 4294967296) >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // The parts a variant takes, as sd-dynamic-prompts reads it: {a|b} one of them; {3::a|1::b} weighted; {2$$a|b|c} two different ones,
  // {1-3$$a|b|c} from one to three, joined with ", " or with what stands between two $$ ({2$$ and $$a|b|c}). `parts.sep` is set to
  // the joint.
  function pick(parts, random) {
    parts.sep = ', ';
    const head = /^\s*(\d+)(?:-(\d+))?\$\$(?:(.*?)\$\$)?/s.exec(parts[0]);
    let low = 1, high = 1;
    if (head) {
      low = Number(head[1]);
      high = head[2] === undefined ? low : Number(head[2]);
      if (head[3] !== undefined) parts.sep = head[3];
      parts[0] = parts[0].slice(head[0].length);
    }
    const pool = parts.map((p) => {
      const w = /^\s*(\d+(?:\.\d+)?)::/.exec(p);
      return w ? { text: p.slice(w[0].length), weight: Number(w[1]) } : { text: p, weight: 1 };
    });
    const want = Math.min(pool.length, low + Math.floor(random() * (Math.max(low, high) - low + 1)));
    const out = [];
    while (out.length < want) {
      const total = pool.reduce((n, p) => n + p.weight, 0);
      let r = random() * total, at = 0;
      while (at < pool.length - 1 && (r -= pool[at].weight) >= 0) at++;
      out.push(pool.splice(at, 1)[0].text);
    }
    return out;
  }

  // The text with each {a|b|c} made one of its parts and each __name__ a line of the wildcard file. lines(name): the file's lines,
  // or null when there is none (then the prompt is refused, naming it).
  function expand(text, lines, random, depth = 0) {
    if (depth > MAX_DEPTH) throw new Error('The wildcards name each other in a loop');
    let out = '', i = 0;
    const s = String(text);
    while (i < s.length) {
      // Every level's text is bounded, so the whole is too: a tree that multiplies stops at the first level that grows past it.
      if (out.length > MAX_PROMPT) throw new Error('The wildcards make the prompt longer than ' + MAX_PROMPT + ' characters');
      if (s[i] === '{') {
        let level = 0, j = i;
        for (; j < s.length; j++) {
          if (s[j] === '{') level++;
          else if (s[j] === '}' && --level === 0) break;
        }
        if (j >= s.length) { out += s.slice(i); break; } // a { with no }: left as it is
        const parts = [];
        let start = i + 1;
        level = 0;
        for (let k = i + 1; k < j; k++) {
          if (s[k] === '{') level++;
          else if (s[k] === '}') level--;
          else if (s[k] === '|' && level === 0) { parts.push(s.slice(start, k)); start = k + 1; }
        }
        parts.push(s.slice(start, j));
        out += pick(parts, random).map((p) => expand(p, lines, random, depth + 1)).join(parts.sep);
        i = j + 1;
      } else if (s.startsWith('__', i)) {
        const end = s.indexOf('__', i + 2);
        const name = end > i + 2 ? s.slice(i + 2, end) : '';
        if (!name || /\s/.test(name)) { out += '__'; i += 2; continue; }
        const got = lines(name);
        if (!got) throw new Error('There is no wildcard called ' + name);
        if (!got.length) throw new Error('The wildcard ' + name + ' has no lines');
        out += expand(got[Math.floor(random() * got.length)], lines, random, depth + 1);
        i = end + 2;
      } else {
        out += s[i++];
      }
    }
    if (out.length > MAX_PROMPT) throw new Error('The wildcards make the prompt longer than ' + MAX_PROMPT + ' characters');
    return out;
  }

  // A wildcard file's lines: not empty, not a comment.
  const wildcardLines = (text) => String(text).replace(/^﻿/, '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));

  // --- embeddings -------------------------------------------------------------------------------------------------------------

  // Each word that is an embedding's name, as Forge takes it, written as ComfyUI reads it (embedding:name).
  function embeddings(text, names) {
    let out = String(text);
    for (const name of [...(names || [])].sort((a, b) => b.length - a.length)) {
      const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp('(^|[\\s,(\\[])(' + esc + ')(?=$|[\\s,:)\\]])', 'g'), (m, before, word, at, all) => (all.slice(Math.max(0, at - 10), at + before.length).endsWith('embedding:') ? m : before + 'embedding:' + word));
    }
    return out;
  }

  // --- all of it --------------------------------------------------------------------------------------------------------------

  // The prompt, the negative and the LoRA chain one run sends. job: { values: { prompt, negative }, loras: [{ name, weight }],
  // styles: [names], noLoras: no LoRA at all, the tags are only taken out }; seed: the run's own. ctx: { styles: [{ name, prompt, negative }], loraFiles: ComfyUI's LoRA list,
  // words(name): { activation, negative } of a LoRA, wildcard(name): lines or null, embeddings: [names] }.
  function compose(job, seed, ctx) {
    const v = job.values || {};
    let prompt = String(v.prompt || ''), negative = String(v.negative || '');
    for (const name of job.styles || []) {
      const style = (ctx.styles || []).find((s) => s.name === name);
      if (!style) throw new Error('There is no style called ' + name);
      prompt = mergeStyle(style.prompt, prompt);
      negative = mergeStyle(style.negative, negative);
    }
    const { text, tags, odd } = loraTags(prompt);
    if (odd.length) throw new Error('Bloom does not read this LoRA tag: ' + odd.join(' ') + '. Write it <lora:name:weight>');
    prompt = text;
    const loras = job.noLoras ? [] : (job.loras || []).slice();
    for (const tag of job.noLoras ? [] : tags) {
      const file = fileFor(tag.stem, ctx.loraFiles);
      if (!file) throw new Error('The prompt names a LoRA that is not on this computer: ' + tag.stem);
      if (!loras.some((l) => l.name === file)) loras.push({ name: file, weight: tag.weight }); // a row wins over a tag
    }
    for (const l of loras) {
      if (Number(l.weight) === 0) continue;
      const words = (ctx.words && ctx.words(l.name)) || {};
      prompt = withWords(prompt, chosenWords(words.activation, l.words));
      negative = withWords(negative, words.negative);
    }
    const random = seeded(seed);
    const lines = ctx.wildcard || (() => null);
    prompt = embeddings(expand(prompt, lines, random), ctx.embeddings);
    negative = embeddings(expand(negative, lines, random), ctx.embeddings);
    return { prompt, negative, loras };
  }

  const api = { parseCsv, csvRow, readStyles, mergeStyle, loraTags, takeFromPrompt, fileFor, stemOf, withWords, triggerWords, rowWords, styleNames, cleanRow, MAX_WORDS, WORD_LENGTH, chosenWords, seeded, expand, wildcardLines, embeddings, compose };
  root.BloomPrompt = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
