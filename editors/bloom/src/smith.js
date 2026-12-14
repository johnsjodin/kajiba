// Prompt Smith in Bloom (docs/bloom-generate.md, stage 7): Enhance turns the keywords in the prompt into a long, detailed prompt
// written by a language model, as John's Forge extension does (C:\AI\ForgeNeo\extensions\sd-forge-prompt-smith, its
// prompt_smith_core/core.py, ported here). John (2026-12-11): "Enhance-knappen är den enda som behövs", so New take, Template,
// Restore keywords and the reference picture are left out. Pure; the page (the LoRA tags) and the main process (main/smith.js: the
// request) use the same file. Tested in node (tests/smith.test.js).
(function (root) {
  'use strict';

  const DEFAULT_ENDPOINT = 'http://localhost:1234/v1/chat/completions';
  const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]', '::1'];
  const FREE_STYLE = 'no-preset-free-style'; // the preset used when none is chosen
  const FALLBACK_SYSTEM = 'You write a single, richly detailed prompt for an AI image generator. Describe subject, composition, lighting, '
    + 'palette and mood in concrete visual language. Output only the prompt text, nothing else.';
  const TEMPERATURE = 0.8;
  const MAX_TOKENS = 1500;
  const MAX_KEYWORDS = 20000; // more than any prompt a person writes; a model is not sent more
  const OPEN = '<think>', CLOSE = '</think>';
  const PRESET_NAME = /^[A-Za-z0-9][\w .'()&+-]{0,79}$/;
  const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

  // A preset's name as a file name in the presets folder: a plain name, nothing Windows drops or refuses.
  const isPresetName = (name) => typeof name === 'string' && PRESET_NAME.test(name) && !/[. ]$/.test(name) && !RESERVED.test(name.split('.')[0]);

  // The system prompt: the preset's instructions, or the fallback when it has none.
  const systemOf = (text) => (typeof text === 'string' && text.trim()) || FALLBACK_SYSTEM;

  // The text without <think>...</think> blocks (any case), and without all of an unclosed one: a reply cut off while thinking has no
  // prompt. One pass, so a text with many unclosed tags costs its length, not its length squared.
  function stripThinking(text) {
    const lower = text.toLowerCase();
    let out = '', i = 0;
    for (;;) {
      const start = lower.indexOf(OPEN, i);
      if (start < 0) return out + text.slice(i);
      out += text.slice(i, start);
      const end = lower.indexOf(CLOSE, start + OPEN.length);
      if (end < 0) return out;
      i = end + CLOSE.length;
    }
  }

  // --- the endpoint ----------------------------------------------------------------------------------------------------------

  function hostOf(endpoint) {
    try { return new URL(String(endpoint || '')).hostname.toLowerCase(); } catch { return ''; }
  }
  // Local means a server on this computer (LM Studio), by the address's host, never a part of it: notlocalhost.example is not local.
  const isLocal = (endpoint) => LOCAL_HOSTS.includes(hostOf(endpoint));
  const serviceName = (endpoint) => (isLocal(endpoint) ? 'LM Studio' : hostOf(endpoint) || 'the endpoint');
  // An address the request may go to: http or https, without a name and password in it (they would be in every error message and
  // the error log; a key goes in API key).
  function isEndpoint(endpoint) {
    try {
      const url = new URL(String(endpoint));
      return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
    } catch {
      return false;
    }
  }
  function originOf(endpoint) {
    try { return new URL(String(endpoint)).origin; } catch { return ''; }
  }
  // Where a key may be sent: over https, or to this computer (security review 2026-12-11), so never in clear over a network.
  const keySafe = (endpoint) => originOf(endpoint).startsWith('https:') || isLocal(endpoint);
  // Whether the key kept for `keyFor` (the origin it was given for) goes with a request to `endpoint`: only to that same origin, so
  // that a changed endpoint (a typing slip, another service) never gets it.
  const keyGoesTo = (endpoint, keyFor) => !!keyFor && originOf(endpoint) === keyFor && keySafe(endpoint);
  // An endpoint as it may be shown and logged: without its query, where a key could be.
  function shown(endpoint) {
    try { const url = new URL(String(endpoint)); return url.origin + url.pathname; } catch { return String(endpoint); }
  }
  // The address the endpoint's models are listed at: /models beside /chat/completions (OpenRouter and LM Studio both have it).
  const modelsOf = (endpoint) => String(endpoint).replace(/\/chat\/completions\/?$/, '') + '/models';

  // --- request and reply -----------------------------------------------------------------------------------------------------

  // The chat completions request. With an API key (OpenRouter) reasoning is switched off: a reasoning model otherwise spends the whole
  // budget thinking and gives no text.
  function payload(system, content, model, hasKey) {
    const out = { messages: [{ role: 'system', content: system }, { role: 'user', content }], temperature: TEMPERATURE, max_tokens: MAX_TOKENS };
    if (hasKey) out.reasoning = { enabled: false };
    if (model) out.model = model;
    return out;
  }

  // The prompt in a model's reply: without its thinking, and without quotes around the whole of it.
  function cleanReply(text) {
    let t = stripThinking(String(text || '')).trim();
    if (t.length >= 2 && t[0] === t[t.length - 1] && (t[0] === '"' || t[0] === '\'')) t = t.slice(1, -1).trim();
    return t;
  }

  // { prompt } from a chat completions answer, or { error } saying why there is none.
  function readReply(data) {
    const choices = data && typeof data === 'object' ? data.choices : null;
    const choice = Array.isArray(choices) && choices[0] && typeof choices[0] === 'object' ? choices[0] : {};
    const message = choice.message && typeof choice.message === 'object' ? choice.message : {};
    const prompt = cleanReply(typeof message.content === 'string' ? message.content : '');
    if (prompt) return { prompt };
    const reason = choice.finish_reason || choice.native_finish_reason || 'unknown';
    const refusal = typeof message.refusal === 'string' && message.refusal ? ' Refusal: ' + message.refusal : '';
    return { error: 'The model returned no text (finish reason: ' + String(reason) + ').' + refusal };
  }

  // What the status line says about an HTTP error from the endpoint: the server's message from a JSON error ({ error: { message } },
  // as OpenRouter and LM Studio answer), else the body, as text, cut to fit one line (UX review 2026-12-11-4, M4).
  const ERROR_CHARS = 160;
  function errorText(endpoint, status, body, model) {
    let said = String(body || '');
    try {
      const data = JSON.parse(said), e = data && (data.error !== undefined ? data.error : data);
      const message = e && typeof e === 'object' ? e.message : e;
      if (typeof message === 'string' && message.trim()) said = message;
    } catch { /* not JSON: the body as it is */ }
    said = said.replace(/\s+/g, ' ').trim();
    if (said.length > ERROR_CHARS) said = said.slice(0, ERROR_CHARS - 3) + '...';
    const hint = !model && isLocal(endpoint) ? ' With more than one model loaded, LM Studio needs a model name: set it in File > Settings, Bloom.' : '';
    return serviceName(endpoint) + ' answered ' + status + ': ' + said + hint;
  }

  // --- LoRAs in the keywords -------------------------------------------------------------------------------------------------
  // The model never sees a <lora:...> tag or its LoRA's trigger words: a model rewrites or drops them. They are lifted out before the
  // request and put back after the reply.

  const LORA_TAG = /<lora:([^:<>]{1,200})(?::[^<>]{0,50})?>/gi;
  const MAX_LORAS = 30; // more tags than this still go back, but only these are searched for trigger words
  const MAX_WORDS = 40; // trigger phrases looked for per LoRA
  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const trim = (s) => (typeof s === 'string' ? s.trim().replace(/^,+|,+$/g, '').trim() : '');
  const tidy = (text) => text.split(',').map((p) => p.trim()).filter(Boolean).join(', ');

  // { text: the keywords without LoRA tags and their trigger words, loras: [{ tag, words: [found, as written] }] }. triggersOf(alias)
  // gives a LoRA's trigger phrases; the longest are looked for first, case-blind, as whole words. Text without tags comes back as it is.
  function liftLoras(text, triggersOf) {
    text = String(text || '');
    const tags = [...text.matchAll(LORA_TAG)];
    if (!tags.length) return { text, loras: [] };
    let rest = text.replace(LORA_TAG, ',');
    const loras = tags.map((m, i) => {
      const words = [];
      if (i < MAX_LORAS) {
        const phrases = [...new Set((triggersOf(m[1]) || []).slice(0, MAX_WORDS).map(trim).filter(Boolean))].sort((a, b) => b.length - a.length);
        for (const phrase of phrases) {
          const hit = new RegExp('(?<![\\p{L}\\p{N}_])' + escape(phrase) + '(?![\\p{L}\\p{N}_])', 'iu').exec(rest);
          if (!hit) continue;
          words.push(hit[0]);
          rest = rest.slice(0, hit.index) + ',' + rest.slice(hit.index + hit[0].length);
        }
      }
      return { tag: m[0], words };
    });
    return { text: tidy(rest), loras };
  }

  // What the model is told about the lifted trigger words, or '' when there are none.
  function loraNote(loras) {
    const words = loras.flatMap((l) => l.words);
    if (!words.length) return '';
    return '\n\nLoRA add-ons will be applied to this image, triggered by these exact words: ' + words.map((w) => '"' + w + '"').join(', ')
      + '. They are added after your prompt automatically. Do not write these words yourself; describe the subject or style they stand '
      + 'for in your own words.';
  }

  // The reply with the lifted LoRA tags and trigger words on a line after it.
  function putBack(reply, loras) {
    if (!loras.length) return reply;
    return String(reply || '').trimEnd() + '\n' + loras.map((l) => l.tag + (l.words.length ? ' ' + l.words.join(', ') : '')).join(', ');
  }

  // What Enhance has written over, the latest last, so that one's own words are a click away (John, 2026-12-14: "Det måste finnas en
  // "original prompt"-knapp"). field: the prompt Enhance was given; last: what it wrote the time before. An answer enhanced once more
  // as it came is not one's own words, so the ones before it stay the original.
  const MOST_BEFORE = 10;
  function keepBefore(before, field, last) {
    if (before.length && field === last) return before;
    const at = before.indexOf(field);
    return (at < 0 ? before.concat(field) : before.slice(0, at + 1)).slice(-MOST_BEFORE);
  }
  // The one the button goes back to from `prompt`: the latest, or from one of them the one before it; undefined: there is none.
  function originalOf(before, prompt) {
    const at = before.indexOf(prompt);
    return before[(at < 0 ? before.length : at) - 1];
  }

  // A LoRA's trigger phrases from what Bloom knows of it: its activation text, split at commas, and the words it was trained on.
  const triggers = (entry) => (entry ? String(entry.activation || '').split(',').concat(entry.trained || []).map(trim).filter(Boolean) : []);

  const api = {
    DEFAULT_ENDPOINT, FREE_STYLE, FALLBACK_SYSTEM, TEMPERATURE, MAX_TOKENS, MAX_KEYWORDS, MAX_LORAS, MAX_WORDS,
    isPresetName, systemOf, stripThinking, hostOf, isLocal, serviceName, isEndpoint, originOf, keySafe, keyGoesTo, shown, modelsOf, payload, cleanReply, readReply, errorText,
    liftLoras, loraNote, putBack, triggers, MOST_BEFORE, keepBefore, originalOf,
  };
  root.BloomSmith = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
