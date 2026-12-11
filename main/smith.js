// Prompt Smith and Tag Autocomplete in the main process (docs/bloom-generate.md, stage 7). Prompt Smith's presets (text files of
// instructions to the language model) live in bloom/presets/ of Kajiba's settings folder, and Tag Autocomplete's tag lists in
// bloom/tags/, both copied once from John's Forge extensions so that Bloom does not lean on Forge's files; the endpoint, the model,
// the preset and the API key are in settings.json (promptSmith), the key encrypted by Windows for this user (Electron's safeStorage)
// and never sent to a page. The request to the language model is made here: a page sends its keywords and gets the prompt back.
// No Electron; the parts that are (the encryption, fetch) are given. tests/smith-main.test.js.
'use strict';
const fs = require('fs');
const path = require('path');
const Smith = require('../editors/bloom/src/smith.js');

const PRESETS = 'presets';
const TAGS = 'tags';
const FORGE_PRESETS = path.join('extensions', 'sd-forge-prompt-smith', 'presets');
const FORGE_TAGS = path.join('extensions', 'a1111-sd-webui-tagcomplete', 'tags');
const TIMEOUT = 300 * 1000; // as the Forge extension: a hosted model can take minutes
const LIST_TIMEOUT = 20 * 1000;
const MAX_REPLY = 8 * 1024 * 1024; // a chat completions answer larger than this is not a prompt
const MAX_PRESET = 64 * 1024;
const MAX_TAGS = 64 * 1024 * 1024; // Danbooru's merged list is 6 MB
const MAX_MODEL = 200;
const MAX_MODELS = 5000;
const DEFAULTS = Object.freeze({ endpoint: Smith.DEFAULT_ENDPOINT, model: '', preset: '', key: '', keyFor: '' });

// What settings.json holds for Prompt Smith, checked: a broken value is the default. `keyFor` is the origin the key was given for
// (https://openrouter.ai): it goes with no other (Smith.keyGoesTo).
function readSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const key = typeof r.key === 'string' ? r.key : '';
  return {
    endpoint: Smith.isEndpoint(r.endpoint) ? String(r.endpoint) : DEFAULTS.endpoint,
    model: typeof r.model === 'string' && r.model.length <= MAX_MODEL ? r.model : '',
    preset: typeof r.preset === 'string' && Smith.isPresetName(r.preset) ? r.preset : '',
    key,
    keyFor: key && typeof r.keyFor === 'string' && r.keyFor === Smith.originOf(r.keyFor) ? r.keyFor : '',
  };
}

// options: dir (bloom/ in the settings folder), forge (Forge's folder, or null), get() and set(record) for settings.json's
// promptSmith (undefined until something is kept), crypt ({ encrypt(text) -> string, decrypt(string) -> text }), fetch.
function create(options) {
  const dir = options.dir, presetsDir = path.join(dir, PRESETS), tagsDir = path.join(dir, TAGS);
  const settings = () => readSettings(options.get());

  // A folder copied whole into place, through a copy beside it, so that one that stops half way leaves nothing half.
  async function copyIn(from, to, take) {
    const part = to + '.importing';
    await fs.promises.rm(part, { recursive: true, force: true });
    await fs.promises.mkdir(part, { recursive: true });
    let n = 0;
    for (const [src, name] of take(from)) {
      await fs.promises.copyFile(src, path.join(part, name));
      n++;
    }
    await fs.promises.rename(part, to);
    return n;
  }

  // Forge's Prompt Smith (its presets, endpoint, model and key) and Tag Autocomplete (the tag file and the extra file John has
  // chosen in Forge), each when Kajiba has none of it yet. Returns what came: { presets, settings, tags }.
  async function importForge() {
    const forge = options.forge, done = { presets: 0, settings: false, tags: 0 };
    if (!forge || !fs.existsSync(forge)) return done;
    let config = {};
    try { config = JSON.parse(fs.readFileSync(path.join(forge, 'config.json'), 'utf8')) || {}; } catch { config = {}; }
    const from = path.join(forge, FORGE_PRESETS);
    if (!fs.existsSync(presetsDir) && fs.existsSync(from)) {
      done.presets = await copyIn(from, presetsDir, (d) => fs.readdirSync(d).filter((n) => /\.txt$/i.test(n) && Smith.isPresetName(n.slice(0, -4)))
        .map((n) => [path.join(d, n), n]));
    }
    if (options.get() === undefined) {
      const endpoint = Smith.isEndpoint(config.prompt_smith_endpoint) ? config.prompt_smith_endpoint : DEFAULTS.endpoint;
      const key = typeof config.prompt_smith_api_key === 'string' && config.prompt_smith_api_key.trim() ? options.crypt.encrypt(config.prompt_smith_api_key.trim()) : '';
      options.set(readSettings({ endpoint, model: String(config.prompt_smith_model || '').trim().slice(0, MAX_MODEL), key, keyFor: Smith.originOf(endpoint) }));
      done.settings = true;
    }
    const tagsFrom = path.join(forge, FORGE_TAGS);
    if (!fs.existsSync(tagsDir) && fs.existsSync(tagsFrom)) {
      const plain = (n) => typeof n === 'string' && /^[\w.-]+\.csv$/i.test(n) && fs.existsSync(path.join(tagsFrom, n));
      const main = plain(config.tac_tagFile) ? config.tac_tagFile : plain('danbooru.csv') ? 'danbooru.csv' : null;
      const extra = plain(config['tac_extra.extraFile']) ? config['tac_extra.extraFile'] : null;
      if (main) {
        done.tags = await copyIn(tagsFrom, tagsDir, (d) => [[path.join(d, main), 'tags.csv']].concat(extra ? [[path.join(d, extra), 'extra.csv']] : []));
      }
    }
    return done;
  }

  // The presets to choose from: every file in presets/ but the free style, which is what no choice means.
  function presets() {
    try {
      return fs.readdirSync(presetsDir).filter((n) => /\.txt$/i.test(n)).map((n) => n.slice(0, -4))
        .filter((n) => Smith.isPresetName(n) && n !== Smith.FREE_STYLE).sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
    } catch {
      return [];
    }
  }

  // A preset's instructions; the free style's when `name` is '' or there is no such file, the fallback when that has none either.
  function presetText(name) {
    for (const n of [name, Smith.FREE_STYLE]) {
      if (!n || !Smith.isPresetName(n)) continue;
      try {
        const file = path.join(presetsDir, n + '.txt');
        if (fs.statSync(file).size <= MAX_PRESET) return Smith.systemOf(fs.readFileSync(file, 'utf8'));
      } catch { /* the next */ }
    }
    return Smith.FALLBACK_SYSTEM;
  }

  // What a page is shown: the settings without the key, only whether one goes with the endpoint (hasKey), and the host of one kept
  // for another (keyHost, '' when none is kept).
  function state() {
    const s = settings();
    return {
      endpoint: s.endpoint, model: s.model, preset: s.preset, presets: presets(),
      hasKey: !!s.key && Smith.keyGoesTo(s.endpoint, s.keyFor), keyHost: s.key ? Smith.hostOf(s.keyFor) : '',
    };
  }

  // A change from the Settings window: { endpoint, model, preset, key } (any of them; a key of '' takes it away). Refused with a
  // sentence when a value is not one.
  function change(patch) {
    const p = patch && typeof patch === 'object' ? patch : {};
    const next = { ...settings() };
    if ('endpoint' in p) {
      if (!Smith.isEndpoint(p.endpoint)) throw new Error('The endpoint must be an http or https address');
      next.endpoint = String(p.endpoint).trim();
    }
    if ('model' in p) {
      if (typeof p.model !== 'string' || p.model.trim().length > MAX_MODEL) throw new Error('A model name is at most ' + MAX_MODEL + ' characters');
      next.model = p.model.trim();
    }
    if ('preset' in p) {
      if (p.preset !== '' && (!Smith.isPresetName(p.preset) || !presets().includes(p.preset))) throw new Error('There is no preset called ' + String(p.preset));
      next.preset = p.preset;
    }
    if ('key' in p) {
      if (typeof p.key !== 'string') throw new Error('The API key is text');
      if (p.key.trim() && !Smith.keySafe(next.endpoint)) throw new Error('A key is sent only over https, or to this computer: the endpoint is http');
      next.key = p.key.trim() ? options.crypt.encrypt(p.key.trim()) : '';
      next.keyFor = next.key ? Smith.originOf(next.endpoint) : '';
    }
    options.set(next);
    return state();
  }

  // The kept key, readable only by the Windows user who kept it: settings.json copied from another user (or another computer) has
  // one that cannot be decrypted here, and that is said as what to do, not as Electron's error.
  const UNREADABLE = 'The API key kept in File > Settings, Bloom, cannot be read by this Windows user: type it again there';
  const keyOf = (s) => {
    if (!s.key || !Smith.keyGoesTo(s.endpoint, s.keyFor)) return '';
    try {
      return options.crypt.decrypt(s.key);
    } catch {
      throw new Error(UNREADABLE);
    }
  };
  const headers = (key) => ({ 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) });

  // A request with a time limit, that a signal (Stop) can end too. What does not come in time is said, not waited for.
  async function call(url, init, ms, signal) {
    const timer = AbortSignal.timeout(ms);
    const all = signal ? AbortSignal.any([timer, signal]) : timer;
    try {
      return await options.fetch(url, { ...init, signal: all });
    } catch (err) {
      if (signal && signal.aborted) throw Object.assign(new Error('Stopped'), { stopped: true });
      if (timer.aborted) throw new Error(Smith.serviceName(url) + ' did not answer in ' + Math.round(ms / 1000) + ' s');
      throw new Error('Could not reach ' + Smith.serviceName(url) + ' at ' + Smith.shown(url) + '. Is the server running?');
    }
  }

  // The answer's text, read no further than MAX_REPLY bytes: a broken or hostile endpoint must not fill the main process's memory
  // (security review 2026-12-11). A response without a stream (the tests' stand-ins) is read whole.
  const TOO_LARGE = 'The answer was larger than a prompt can be';
  async function bodyOf(response) {
    if (Number(response.headers && response.headers.get && response.headers.get('content-length')) > MAX_REPLY) {
      if (response.body && response.body.cancel) response.body.cancel().catch(() => {});
      throw new Error(TOO_LARGE);
    }
    if (!response.body || !response.body.getReader) {
      const text = await response.text();
      if (text.length > MAX_REPLY) throw new Error(TOO_LARGE);
      return text;
    }
    const reader = response.body.getReader(), parts = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_REPLY) {
        reader.cancel().catch(() => {});
        throw new Error(TOO_LARGE);
      }
      parts.push(value);
    }
    return Buffer.concat(parts).toString('utf8');
  }

  // The models the endpoint has, by id; [] when it has no list.
  async function models() {
    const s = settings();
    const response = await call(Smith.modelsOf(s.endpoint), { headers: headers(keyOf(s)) }, LIST_TIMEOUT);
    const text = await bodyOf(response);
    if (!response.ok) throw new Error(Smith.errorText(s.endpoint, response.status, text, s.model));
    let data;
    try { data = JSON.parse(text); } catch { return []; }
    const list = data && Array.isArray(data.data) ? data.data : [];
    return [...new Set(list.map((m) => m && m.id).filter((id) => typeof id === 'string' && id.length <= MAX_MODEL))].sort().slice(0, MAX_MODELS);
  }

  // Enhance: the keywords (with the page's note on the LoRAs) sent with the chosen preset, and the prompt the model wrote, with the
  // seconds it took. Refused, with what went wrong, when there are no keywords or there is no prompt in the answer.
  async function enhance(keywords, signal) {
    const text = String(keywords || '').trim();
    if (!text) throw new Error('Write a few keywords in the prompt first');
    if (text.length > Smith.MAX_KEYWORDS) throw new Error('The prompt is too long to enhance');
    const s = settings(), key = keyOf(s), started = Date.now();
    const body = JSON.stringify(Smith.payload(presetText(s.preset), text, s.model, !!key));
    const response = await call(s.endpoint, { method: 'POST', headers: headers(key), body }, TIMEOUT, signal);
    const reply = await bodyOf(response);
    if (!response.ok) throw new Error(Smith.errorText(s.endpoint, response.status, reply, s.model));
    let data;
    try { data = JSON.parse(reply); } catch { throw new Error(Smith.serviceName(s.endpoint) + ' did not answer in JSON'); }
    const out = Smith.readReply(data);
    if (out.error) throw new Error(out.error);
    return { prompt: out.prompt, seconds: (Date.now() - started) / 1000, preset: s.preset };
  }

  // The tag lists as text, for the page to read: { tags, extra } ('' for a file that is not there).
  function tagLists() {
    const read = (name) => {
      try {
        const file = path.join(tagsDir, name);
        return fs.statSync(file).size <= MAX_TAGS ? fs.readFileSync(file, 'utf8') : '';
      } catch {
        return '';
      }
    };
    return { tags: read('tags.csv'), extra: read('extra.csv') };
  }

  return { importForge, presets, presetText, state, change, models, enhance, tagLists };
}

module.exports = { create, readSettings, DEFAULTS, PRESETS, TAGS, FORGE_PRESETS, FORGE_TAGS, TIMEOUT };
