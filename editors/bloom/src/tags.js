// Tag Autocomplete in Bloom (docs/bloom-generate.md, stage 7), as the Forge extension John has (a1111-sd-webui-tagcomplete, with his
// settings in Forge's config.json): while a prompt is written, the tags that start with the word at the caret, from Danbooru's tag
// list (its name, category, post count and aliases), with the quality tags of the extra file first; __ lists the wildcards and
// <lora: the LoRAs. A tag goes in with spaces for its underscores and its brackets escaped, and a comma and a space after it.
// Turned on and off in File > Settings, Bloom. Pure; tested in node (tests/tags.test.js).
(function (root) {
  'use strict';

  const MAX_RESULTS = 34; // tac_maxResults
  // Tags that keep their underscores: faces made of them (tac_undersocreReplacementExclusionList, as John has it).
  const KEEP_UNDERSCORES = new Set('0_0,(o)_(o),+_+,+_-,._.,<o>_<o>,<|>_<|>,=_=,>_<,3_3,6_9,>_o,@_@,^_^,o_o,u_u,x_x,|_|,||_||'.split(','));
  // What ends the word being written: the prompt's own separators (a comma, a weight's brackets and colon, a LoRA's < >, |, a line).
  const SEPARATORS = /[,()[\]{}|:<>\n\r]/;
  const MAX_WORD = 100;

  // One line of the CSV as cells (quotes as Python's csv module writes them).
  function cells(line) {
    const out = [];
    let cell = '', quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { out.push(cell); cell = ''; } else cell += ch;
    }
    out.push(cell);
    return out;
  }

  // A tag file as [{ name, category, count, aliases }], in the file's order (Danbooru's is by post count). `extra`: the extra file's
  // tags (name, category, a word on what it is), which have no count.
  function parse(text, extra) {
    const out = [];
    for (const line of String(text || '').replace(/^﻿/, '').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const [name, category, third, aliases] = cells(line);
      if (!name || !name.trim()) continue;
      out.push(extra
        ? { name: name.trim(), category: Number(category) || 0, count: 0, aliases: '', note: String(third || '').trim(), extra: true }
        : { name: name.trim(), category: Number(category) || 0, count: Number(third) || 0, aliases: String(aliases || '').toLowerCase() });
    }
    return out;
  }

  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // The word being written at `caret`: { start, word } (the text from the last separator, without the spaces before it), or null when
  // there is none. Inside a wildcard (__name) or a LoRA tag (<lora:name) the word says so: { kind: 'wildcard' | 'lora' }.
  function wordAt(text, caret) {
    text = String(text || '');
    const before = text.slice(Math.max(0, caret - 300), caret), base = caret - before.length;
    const lora = /<(?:lora|lyco|l):([^<>:]*)$/i.exec(before);
    if (lora) return { kind: 'lora', start: base + lora.index, word: lora[1] };
    const wild = /__([^_\s,]*(?:_[^_\s,]+)*)$/.exec(before);
    if (wild && !/__[^\s,]*__$/.test(before)) return { kind: 'wildcard', start: base + wild.index, word: wild[1] };
    let i = before.length;
    while (i > 0 && !SEPARATORS.test(before[i - 1])) i--;
    while (i < before.length && /\s/.test(before[i])) i++;
    const word = before.slice(i);
    if (!word.trim() || word.length > MAX_WORD || /\\$/.test(word)) return null;
    return { kind: 'tag', start: base + i, word };
  }

  // Where `word` matches a tag's name or one of its aliases: at the start, or after a character that is not a letter (as the
  // extension does: "hair" finds long_hair). The word's spaces are underscores in a tag. *word finds it anywhere.
  function matcher(word) {
    let w = String(word).toLowerCase().trim().replace(/\s+/g, '_').replace(/\\([()[\]])/g, '$1');
    if (!w) return null;
    if (w.startsWith('*')) return w.length > 1 ? new RegExp(escapeRe(w.slice(1))) : null;
    return new RegExp('(^|[^a-z])' + escapeRe(w));
  }

  // The tags for `word`: the extra file's first, then the tag list's in its order, at most `limit`. A phrase that finds nothing is
  // tried again from its last word, so that "a fox in a snowy fo" still finds forest.
  function search(tags, extra, word, limit = MAX_RESULTS) {
    const find = (w) => {
      const re = matcher(w);
      if (!re) return [];
      const out = [];
      for (const list of [extra || [], tags || []]) {
        for (const t of list) {
          if (re.test(t.name.toLowerCase()) || (t.aliases && re.test(t.aliases))) out.push(t);
          if (out.length >= limit) return out;
        }
      }
      return out;
    };
    const found = find(word);
    const last = String(word).trim().split(/\s+/).pop();
    return found.length || last === String(word).trim() ? found : find(last);
  }

  // The alias of `tag` that `word` found it by, or '' when its name did.
  function aliasFor(tag, word) {
    const re = matcher(word);
    if (!re || !tag.aliases || re.test(tag.name.toLowerCase())) return '';
    return tag.aliases.split(',').find((a) => re.test(a)) || '';
  }

  // How a tag is written in the prompt: spaces for underscores (but not in a face like ^_^), brackets escaped so they are not a weight.
  function written(tag) {
    let t = KEEP_UNDERSCORES.has(tag.name) ? tag.name : tag.name.replace(/_/g, ' ');
    if (!tag.extra) t = t.replace(/([()[\]])/g, '\\$1');
    return t;
  }

  // The wildcards and LoRAs for `word`: names that contain it, case-blind, those that start with it first.
  function names(list, word, limit = MAX_RESULTS) {
    const w = String(word || '').toLowerCase();
    const hits = (list || []).filter((n) => n.toLowerCase().includes(w));
    return hits.filter((n) => n.toLowerCase().startsWith(w)).concat(hits.filter((n) => !n.toLowerCase().startsWith(w))).slice(0, limit);
  }

  // What `choice` puts in place of the word at `at` ({ kind, start }): { start, end, put } (the page writes `put` over start..end, so
  // that Ctrl+Z takes it back) and the text and caret after it. A tag gets ", " after it unless a comma follows already; a wildcard is
  // closed with __; a LoRA tag gets its weight and a space.
  function insert(text, caret, at, choice) {
    text = String(text);
    let end = caret;
    const after = text.slice(caret);
    let put;
    if (at.kind === 'lora') {
      put = '<lora:' + choice.name + ':' + (Number.isFinite(choice.weight) ? choice.weight : 1) + '>';
      const close = /^[^<>\s,]*>/.exec(after);
      if (close) end += close[0].length;
      put += /^\s/.test(text.slice(end)) ? '' : ' ';
    } else if (at.kind === 'wildcard') {
      put = '__' + choice + '__';
      const rest = /^[^\s,]*?__/.exec(after) || /^[^\s,_]*/.exec(after);
      end += rest[0].length;
    } else {
      put = written(choice) + (/^\s*,/.test(after) ? '' : ', ');
    }
    return { start: at.start, end, put, text: text.slice(0, at.start) + put + text.slice(end), caret: at.start + put.length };
  }

  const api = { MAX_RESULTS, KEEP_UNDERSCORES, parse, wordAt, search, aliasFor, written, names, insert };
  root.BloomTags = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
