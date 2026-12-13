// The family a model or a LoRA is of, by the names and shapes of its tensors: for a file whose .json says none (Civitai does not know
// every file, and calls some by a name that means several). ComfyUI knows a model the same way (comfy/model_detection.py), but only as
// it loads one, and says it to nobody; a LoRA it never sorts. The marks for models are ComfyUI's; a LoRA is known by the layers it
// changes, which have its model's names, in the spelling of its trainer: blocks.0.attn.wq or lora_unet_blocks_0_attn_wq. A file no
// rule knows has no family, and is never hidden. Pure; tests/tensor-family.test.js.
'use strict';

const _ = '[._]'; // between the parts of a name
// A layer's name at the start of a name or after another part, and whole: "q" is not "q_proj", nor "k" "k_norm".
const layer = (...parts) => new RegExp('(^|' + _ + ')' + parts.join(_) + '([.]|$)');
const isLora = (name) => /(^|[._])(lora|alpha)([._]|$)|lora_(unet|te|up|down|A|B)/.test(name);

const KREA = layer('blocks', '\\d+', 'attn', 'w[qkvo]');
const MOSS = layer('layers', '\\d+', 'proj', '(ffn_up_gate|ffn_down|[qkvo])');
const QWEN21 = layer('transformer_blocks', '\\d+', 'img_mlp', '(gate_up|gate_layer|proj|out)');
const KLEIN = layer('double_blocks', '\\d+', 'img_attn', '(proj|qkv)');
const WAN = layer('blocks', '\\d+', '(self|cross)_attn', '[qkvo]');
const ANIMA = layer('blocks', '\\d+', '(self|cross)_attn', '(q|k|v|output)_proj');
const DEEP = /(input_blocks|middle_block|output_blocks|down_blocks|mid_block|up_blocks)[._].*transformer_blocks[._][1-9]/;

// [family, the rule for one tensor: (name, shape)], the first that any tensor fits. A GGUF file writes its shapes the other way
// round, so a rule asks whether a shape has a number, never where.
const RULES = [
  ['krea2', (n) => /(^|[._])(txtfusion|text_fusion)[._]/.test(n) || KREA.test(n)],
  ['moss', (n) => /(^|[._])shared_block_modulation[._]/.test(n) || MOSS.test(n)],
  ['qwen21', (n) => QWEN21.test(n)], // Qwen-Image 1 says img_mlp.net
  // Flux.2 Klein: 4096 wide (9B) or 3072 (4B); Flux.2 dev is 6144. A LoRA of 3072 could be Flux.1's as well: no family.
  ['klein', (n, s) => (/double_stream_modulation_img[._]lin/.test(n) && (s.includes(4096) || s.includes(3072))) || (isLora(n) && KLEIN.test(n) && s.includes(4096))],
  ['wan', (n) => /(^|\.)head\.modulation$/.test(n) || (isLora(n) && WAN.test(n))],
  ['anima', (n) => /(^|[._])llm_adapter[._]blocks[._]/.test(n) || (isLora(n) && ANIMA.test(n))],
  // SDXL, Illustrious, NoobAI and Pony are built alike: only that it is one of them can be read. Its model takes 2816 numbers beside
  // the prompt; a LoRA of it changes the second and later blocks of an attention, which SD 1.5 has not got.
  ['xl', (n, s) => (/label_emb[._]0[._]0[._]weight$/.test(n) && s.includes(2816)) || (isLora(n) && DEEP.test(n))],
  ['sd1', (n, s) => /(input|down)_blocks[._].*attn2[._]to_k[._]/.test(n) && s.includes(768)],
  ['nopicture', (n) => /(^|\.)(img2shape|shape2txt)\.t_embedder\./.test(n) || /(^|\.)transformer\.rotary_pos_emb\.inv_freq$/.test(n)], // Trellis 2; Stable Audio
];

// tensors: { <name>: shape }. Returns a family of main/families.js, or null.
function familyOf(tensors) {
  const all = Object.entries(tensors || {}).filter(([, shape]) => Array.isArray(shape));
  const found = RULES.find(([, is]) => all.some(([name, shape]) => is(name, shape)));
  return found ? found[0] : null;
}

module.exports = { familyOf };
