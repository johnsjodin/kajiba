// A negative for the models whose workflow has none (John, 2026-12-14: "Det måste finnas en negativ prompt-ruta även för modeller som
// normalt inte tar negativa prompter, för de kan göra det ändå om man höjer cfg:n lite grann"). Such a workflow (Krea 2, Flux.2 Klein,
// and the like from ComfyUI's templates) gives the sampler the prompt itself, zeroed, as its negative: ConditioningZeroOut. That node
// becomes a text of its own here, read by the same text encoder. At CFG 1 the sampler uses only the prompt, so the picture is the
// same; above it an empty negative is an empty text, as in Forge. Pure; tested in node (tests/negative.test.js).
'use strict';

const isLink = (v) => Array.isArray(v) && v.length === 2;

// Makes the zeroed prompt in `graph` (an API graph, changed in place) a text, and returns the field it is written in, { node, input },
// or null when the graph has no such negative: none zeroed, more than one (one box cannot say which), or one used for something else too.
function open(graph) {
  const nodes = Object.entries(graph), found = [];
  for (const [id, node] of nodes) {
    if (node.class_type !== 'ConditioningZeroOut' || !isLink(node.inputs.conditioning)) continue;
    const from = graph[node.inputs.conditioning[0]];
    if (!from || from.class_type !== 'CLIPTextEncode' || !isLink(from.inputs.clip)) continue;
    const uses = nodes.flatMap(([, n]) => Object.entries(n.inputs || {}).filter(([, v]) => isLink(v) && String(v[0]) === id).map(([input]) => input));
    if (uses.length && uses.every((input) => input === 'negative')) found.push([id, from]);
  }
  if (found.length !== 1) return null;
  const [[id, from]] = found;
  graph[id] = { class_type: 'CLIPTextEncode', inputs: { text: '', clip: from.inputs.clip.slice() }, _meta: { title: 'Negative' } };
  return { node: id, input: 'text' };
}

module.exports = { open };
