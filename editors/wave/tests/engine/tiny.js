'use strict';
// Finds numbers so small that the processor works on them many times slower (below about 1e-308). A sound
// that dies away passes them unless the engine stops at nothing, so anything below `limit` is already wrong.

// The places in an object, and in everything it holds, where there is a tiny number that is not 0.
function tiny(thing, limit = 1e-30, name = '', found = [], seen = new Set()) {
  if (typeof thing === 'number') {
    if (thing !== 0 && Math.abs(thing) < limit) found.push(`${name} ${thing}`);
  } else if (thing && typeof thing === 'object' && !seen.has(thing)) {
    seen.add(thing);
    if (ArrayBuffer.isView(thing)) {
      const at = thing.findIndex((v) => v !== 0 && Math.abs(v) < limit);
      if (at >= 0) found.push(`${name}[${at}] ${thing[at]}`);
    } else {
      for (const key of Object.keys(thing)) tiny(thing[key], limit, name + '.' + key, found, seen);
    }
  }
  return found;
}

module.exports = { tiny };
