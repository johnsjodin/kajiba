// Civitai's API key (docs/first-run.md, 6): one typed in File > Settings, Bloom, kept in settings.json (civitaiKey) encrypted for
// this Windows user like Enhance's (`crypt`: 'dpapi:' when Windows can, 'plain:' as Forge keeps it when it cannot); until one is
// kept, LoRA Info's in Forge's config.json, read when it is needed and never copied. The key never goes to a page: a page is told
// only where the key in use comes from. Where it is sent is civitai-client.js's (Civitai's download address only). Tested in node.
'use strict';
const { forgeKey } = require('./comfy-setup.js');

const MAX_KEY = 200; // Civitai's keys are 32 hex digits; a pasted page is not a key
const UNREADABLE = 'The Civitai API key kept in File > Settings, Bloom, cannot be read by this Windows user: type it again there';

// get(): the kept text or undefined; set(text or undefined); forge: Forge's folder or null.
function create({ get, set, crypt, forge }) {
  const kept = () => (typeof get() === 'string' && /^(dpapi|plain):/.test(get()) ? get() : '');
  // The key Kajiba sends, or '' for none. A kept key this Windows user cannot read is not Forge's either: it is said.
  function key() {
    const s = kept();
    if (!s) return forgeKey(forge);
    try {
      return crypt.decrypt(s);
    } catch {
      throw new Error(UNREADABLE);
    }
  }
  // What the Settings window says: 'kept', 'forge' or 'none'.
  const state = () => ({ from: kept() ? 'kept' : forgeKey(forge) ? 'forge' : 'none' });
  // A key typed in the window; '' forgets the kept one (Forge's counts again).
  function change(text) {
    if (typeof text !== 'string') throw new Error('The API key is text');
    const typed = text.trim();
    if (typed.length > MAX_KEY || /\s/.test(typed)) throw new Error('That is not an API key: it is one word, as Civitai shows it');
    set(typed ? crypt.encrypt(typed) : undefined);
    return state();
  }
  return { key, state, change };
}

module.exports = { MAX_KEY, UNREADABLE, create };
