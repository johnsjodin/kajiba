// A workflow file that has been read (main/convert.js) made the draft Load workflow shows, with what this computer has: the files it
// names found where they are here, the guess (main/guess.js), what is missing, the LoRAs left out, and the nodes that are not only
// ComfyUI's own. The same for Bloom's box (main/ipc.js) and the command line (tools/workflow.js). Pure; tests/local-files.test.js.
'use strict';
const Guess = require('./guess.js');
const Workflow = require('./workflow.js');
const LocalFiles = require('./local-files.js');
const { lorasOf } = require('./runner.js');

// got: Convert.read's { api, ui }; info: ComfyUI's /object_info; before(draft): the workflow it was saved as earlier, or null.
// Returns { draft, foreign, shown (what the page is told) }.
function make(got, title, info, { kind = null, before = () => null } = {}) {
  const graph = JSON.parse(JSON.stringify(got.api)), loras = lorasOf(info);
  // A node ComfyUI has not got comes without its inputs' names; Guess says so when the file is no workflow at all.
  const whole = Object.values(graph).every((n) => n && typeof n.class_type === 'string' && n.inputs);
  if (whole) LocalFiles.relocate(graph, (cls, input) => Workflow.optionsOf(info, cls, input), loras || []);
  const draft = Guess.guess(graph, title, { info, ui: got.ui });
  if (kind) draft.kind = kind;
  const was = before(draft);
  if (was) Guess.asBefore(draft, was);
  // What is missing is said of what would run: the LoRAs a run leaves out are said apart, and a box for a picture gets its own.
  const runs = JSON.parse(JSON.stringify(draft.graph)), leftOut = loras ? LocalFiles.leaveOut(runs, loras) : [];
  // Without its box the workflow runs with the author's picture, which is `lacks` when it is not here.
  const boxes = draft.own.filter((c) => c.type === 'picture'), pictures = boxes.flatMap((c) => c.at);
  for (const c of boxes) {
    const { node, input } = c.at[0], options = Workflow.optionsOf(info, draft.graph[node].class_type, input);
    if (options && !options.includes(c.value)) c.lacks = true;
  }
  for (const f of pictures) if (runs[f.node]) delete runs[f.node].inputs[f.input];
  const foreign = Workflow.foreign(info, draft.graph, draft.outputs);
  return { draft, foreign, shown: { ...Guess.shown(draft, Workflow.missing(info, runs), foreign), leftOut } };
}

module.exports = { make };
