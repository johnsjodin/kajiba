// Undo and redo as plain data: two stacks of steps, where a step is whatever the
// app wants to return to. No browser APIs, so the same file runs in the page
// (classic script) and in node tests. Functions never change their input.
//
// A history is { limit, undo, redo }. `undo` ends with the newest step.
(function (root) {
  'use strict';

  function create(limit) {
    return { limit, undo: [], redo: [] };
  }

  // Keep `step` (the state just before a change). The oldest step falls off past
  // the limit, and whatever could be redone is gone: a new change starts a new line.
  function push(history, step) {
    return { limit: history.limit, undo: history.undo.concat([step]).slice(-history.limit), redo: [] };
  }

  // One step back: returns { history, step }, where `step` is the state to show
  // and `current` (the state shown now) is kept for redo. Null when there is none.
  function back(history, current) {
    if (!history.undo.length) return null;
    return {
      step: history.undo[history.undo.length - 1],
      history: { limit: history.limit, undo: history.undo.slice(0, -1), redo: history.redo.concat([current]) },
    };
  }

  // One step forward again; the mirror of back().
  function forward(history, current) {
    if (!history.redo.length) return null;
    return {
      step: history.redo[history.redo.length - 1],
      history: { limit: history.limit, undo: history.undo.concat([current]), redo: history.redo.slice(0, -1) },
    };
  }

  // Every step that can still be returned to, in no particular order.
  function steps(history) {
    return history.undo.concat(history.redo);
  }

  const api = { create, push, back, forward, steps };
  root.History = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
