// Pure undo history with a memory limit. Each entry is a whole state of the
// document; states share the pixel snapshots that did not change, so the cost
// of the history is the size of the snapshots it holds, each counted once.
// No browser APIs; runs in the page and in node tests. Functions never change
// their input.
//
// A history is { entries, index, limitBytes, maxSteps }; `index` is the entry
// shown now. An entry is { label, state, items }, where items is a list of
// { key, bytes }: `key` is the snapshot itself (any object), compared by identity.
(function (root) {
  'use strict';

  function create(limitBytes, maxSteps) {
    return {
      entries: [],
      index: -1,
      limitBytes: limitBytes > 0 ? limitBytes : Infinity,
      maxSteps: maxSteps >= 1 ? Math.floor(maxSteps) : Infinity,
    };
  }

  function unique(entries) {
    const seen = new Map();
    for (const entry of entries) {
      for (const item of entry.items || []) {
        if (!seen.has(item.key)) seen.set(item.key, item.bytes > 0 ? item.bytes : 0);
      }
    }
    return seen;
  }

  function bytes(history) {
    let sum = 0;
    for (const n of unique(history.entries).values()) sum += n;
    return sum;
  }

  // Adds a state after the current one. What could be redone is dropped, and
  // then the oldest states, until the history fits; the new state always stays.
  function push(history, entry) {
    let entries = history.entries.slice(0, history.index + 1).concat([entry]);
    while (entries.length > 1 && (entries.length > history.maxSteps || bytes({ entries }) > history.limitBytes)) {
      entries = entries.slice(1);
    }
    return { ...history, entries, index: entries.length - 1 };
  }

  // `entry` in place of the state at `at` (the one shown now, or an earlier one): still one step. The states after it are dropped,
  // as a new state drops what could be redone.
  function amend(history, entry, at = history.index) {
    return push({ ...history, index: at - 1 }, entry);
  }

  const canUndo = (history) => history.index > 0;
  const canRedo = (history) => history.index < history.entries.length - 1;

  function undo(history) {
    return canUndo(history) ? { ...history, index: history.index - 1 } : history;
  }

  function redo(history) {
    return canRedo(history) ? { ...history, index: history.index + 1 } : history;
  }

  function current(history) {
    return history.index >= 0 ? history.entries[history.index] : null;
  }

  // The snapshots `before` held that `after` no longer does: free to release.
  function dropped(before, after) {
    const kept = unique(after.entries);
    return Array.from(unique(before.entries).keys()).filter((key) => !kept.has(key));
  }

  const api = { create, bytes, push, amend, canUndo, canRedo, undo, redo, current, dropped };
  root.Undo = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
