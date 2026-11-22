// Reads the text an image or video generator stores in a file about how the
// file was made (the Forge / A1111 "infotext"): the prompt, an optional negative
// prompt, and a last line of settings such as "Steps: 4, Sampler: Euler, Seed: 1".
// No browser APIs, so the same file runs in the page and in node tests.
(function (root) {
  'use strict';

  const KEY = /^[A-Za-z][\w .\-/]*: /;

  // Splits "Key: value, Key: value" at the commas that start a new key. A comma
  // inside double quotes, or one not followed by a key, belongs to the value.
  function splitParams(line) {
    const parts = [];
    let start = 0;
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '"') quoted = !quoted;
      if (!quoted && line[i] === ',' && line[i + 1] === ' ' && KEY.test(line.slice(i + 2))) {
        parts.push(line.slice(start, i));
        start = i + 2;
      }
    }
    parts.push(line.slice(start));
    return parts.map((part) => {
      const colon = part.indexOf(': ');
      return colon < 0 ? { key: part.trim(), value: '' } : { key: part.slice(0, colon).trim(), value: part.slice(colon + 2).trim() };
    }).filter((p) => p.key);
  }

  // { prompt, negative, params: [{ key, value }] }. Text without a settings line
  // is all prompt.
  function parse(text) {
    const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
    let paramsAt = -1;
    for (let i = lines.length - 1; i >= 0; i--) {
      if (/^Steps: /.test(lines[i])) { paramsAt = i; break; }
    }
    const head = paramsAt < 0 ? lines : lines.slice(0, paramsAt);
    const negativeAt = head.findIndex((line) => /^Negative prompt:/.test(line));
    const promptLines = negativeAt < 0 ? head : head.slice(0, negativeAt);
    const negativeLines = negativeAt < 0 ? [] : head.slice(negativeAt);
    return {
      prompt: promptLines.join('\n').trim(),
      negative: negativeLines.join('\n').replace(/^Negative prompt:\s*/, '').trim(),
      params: paramsAt < 0 ? [] : splitParams(lines.slice(paramsAt).join(' ').trim()),
    };
  }

  const api = { parse };
  root.Settings = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
