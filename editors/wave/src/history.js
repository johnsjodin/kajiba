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

  // Keeps the memory the undo steps hold within `limit` bytes: the oldest steps
  // fall off until `cost(steps)` (bytes those steps hold beyond the state shown
  // now, as the app counts them) is within it. Run after a change; while
  // something can be redone the history is left alone. Returns the same history
  // when nothing falls off.
  function fit(history, cost, limit) {
    if (history.redo.length) return history;
    let undo = history.undo;
    while (undo.length && cost(undo) > limit) undo = undo.slice(1);
    return undo === history.undo ? history : { limit: history.limit, undo, redo: [] };
  }

  const api = { create, push, back, forward, steps, fit };
  root.History = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
