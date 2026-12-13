// A small workflow with a node pack's nodes, as ComfyUI describes them, in both of ComfyUI's forms: a picture node of the pack's, a
// LoRA list of its own, a subgraph with named inputs (one feeding two fields, one going through a subgraph inside it), a value node
// for the steps and one for a choice, a note nothing uses, and the pack's save node. Shaped like the AusBoss workflows of 2026-12-12.
'use strict';

const PACK = { python_module: 'custom_nodes.test-pack' };
// What the stand-in ComfyUI (fake-comfy.js) has of these, besides its own.
const NODES = {
  'Pack Crop': { input: { required: { image: [['example.png'], { image_upload: true, tooltip: 'Your own picture' }], feather: ['INT', { default: 24, min: 0, max: 512 }], fill: [['grey', 'black']] } }, ...PACK },
  'Pack LoRAs': { input: { required: { model: ['MODEL'], loras: ['STRING', { default: '[]' }], on_missing: [['error', 'skip']] } }, ...PACK },
  'Pack Colours': { input: { required: { image: ['IMAGE'], keep: ['BOOLEAN', { default: false }], curve: ['CURVE', {}] } }, ...PACK },
  'Pack Scale': { input: { required: { image: ['IMAGE'], megapixels: ['FLOAT', { min: 0.1, max: 16 }] } }, ...PACK },
  'Pack Note': { input: { required: { text: ['STRING', { multiline: true }] } }, ...PACK },
  'Pack Save': { input: { required: { images: ['IMAGE'], filename_prefix: ['STRING', {}] } }, output_node: true, ...PACK },
  PrimitiveBoolean: { input: { required: { value: ['BOOLEAN', { default: true }] } } },
  PrimitiveFloat: { input: { required: { value: ['FLOAT', { min: 0.1, max: 16, step: 0.1, tooltip: 'How large' }] } } },
  PrimitiveInt: { input: { required: { value: ['INT', { min: 1, max: 100 }] } } },
  ComfySwitchNode: { input: { required: { switch: ['BOOLEAN', {}], on_false: ['*', { lazy: true }], on_true: ['*', { lazy: true }] } } },
};
const list = (names) => [names];
const INFO = {
  UNETLoader: { input: { required: { unet_name: list(['m.safetensors']) } } },
  CLIPLoader: { input: { required: { clip_name: list(['c.safetensors']), type: list(['qwen_image']) } } },
  VAELoader: { input: { required: { vae_name: list(['v.safetensors']) } } },
  LoraLoaderModelOnly: { input: { required: { model: ['MODEL'], lora_name: list(['here.safetensors']), strength_model: ['FLOAT', {}] } } },
  CLIPTextEncode: { input: { required: { text: ['STRING', { multiline: true }], clip: ['CLIP'] } } },
  VAEEncode: { input: { required: {} } }, VAEDecode: { input: { required: {} } }, PreviewImage: { input: { required: {} }, output_node: true },
  KSampler: { input: { required: { sampler_name: list(['euler']), scheduler: list(['simple']), seed: ['INT', {}], steps: ['INT', {}], cfg: ['FLOAT', {}], denoise: ['FLOAT', {}] } } },
  ...NODES,
};

const API = {
  1: { class_type: 'UNETLoader', inputs: { unet_name: 'm.safetensors' } },
  2: { class_type: 'Pack Crop', inputs: { image: '', feather: 24, fill: 'grey' }, _meta: { title: 'Pack Crop - Your picture' } },
  3: { class_type: 'CLIPLoader', inputs: { clip_name: 'c.safetensors', type: 'qwen_image' } },
  4: { class_type: 'CLIPTextEncode', inputs: { text: 'a fox', clip: ['3', 0] }, _meta: { title: 'Your prompt' } },
  5: { class_type: 'PrimitiveBoolean', inputs: { value: true }, _meta: { title: 'Boolean - Swap the body' } },
  6: { class_type: 'PrimitiveInt', inputs: { value: 25 }, _meta: { title: 'Integer - Steps' } },
  7: { class_type: 'VAELoader', inputs: { vae_name: 'v.safetensors' } },
  8: { class_type: 'Pack LoRAs', inputs: { model: ['1', 0], loras: '[{"name":"not-here.safetensors","enabled":true}]', on_missing: 'error' }, _meta: { title: 'LoRAs' } },
  9: { class_type: 'VAEEncode', inputs: { pixels: ['20:22', 0], vae: ['7', 0] } },
  10: { class_type: 'KSampler', inputs: { model: ['8', 0], positive: ['4', 0], negative: ['4', 0], latent_image: ['9', 0], seed: 5, steps: ['6', 0], cfg: 1, sampler_name: 'euler', scheduler: 'simple', denoise: 1 } },
  11: { class_type: 'VAEDecode', inputs: { samples: ['10', 0], vae: ['7', 0] } },
  12: { class_type: 'Pack Save', inputs: { images: ['11', 0], filename_prefix: 'swap' } },
  13: { class_type: 'Pack Note', inputs: { text: 'A note' } },
  '20:21': { class_type: 'ComfySwitchNode', inputs: { switch: false, on_false: ['2', 0], on_true: ['20:30:32', 0] } },
  '20:22': { class_type: 'Pack Colours', inputs: { image: ['20:23', 0], keep: false, curve: 'x' } },
  '20:23': { class_type: 'ComfySwitchNode', inputs: { switch: ['5', 0], on_false: ['20:21', 0], on_true: ['20:21', 0] } },
  '20:30:31': { class_type: 'PrimitiveFloat', inputs: { value: 2 } },
  '20:30:32': { class_type: 'Pack Scale', inputs: { image: ['2', 0], megapixels: ['20:30:31', 0] } },
};

// The same in ComfyUI's own form, only as much of it as says what the author put forward.
const UI = {
  nodes: [
    { id: 2, type: 'Pack Crop', inputs: [] }, { id: 5, type: 'PrimitiveBoolean', inputs: [] },
    { id: 20, type: 'sub-outer', inputs: [{ name: 'picture', type: 'IMAGE', link: 1 }, { name: 'keep', label: 'keep the colours', widget: { name: 'keep' }, link: null }, { name: 'megapixels', widget: { name: 'megapixels' }, link: null }, { name: 'steps', widget: { name: 'steps' }, link: 7 }] },
  ],
  links: [],
  definitions: {
    subgraphs: [
      {
        id: 'sub-outer', name: 'Make it',
        nodes: [
          { id: 21, type: 'ComfySwitchNode', inputs: [{ name: 'on_false' }, { name: 'on_true' }, { name: 'switch' }] }, { id: 22, type: 'Pack Colours', inputs: [{ name: 'image' }, { name: 'keep' }] },
          { id: 30, type: 'sub-inner', inputs: [{ name: 'size', widget: { name: 'size' } }] },
        ],
        links: [
          { id: 1, origin_id: -10, origin_slot: 0, target_id: 21, target_slot: 0 }, { id: 2, origin_id: -10, origin_slot: 1, target_id: 21, target_slot: 2 },
          { id: 3, origin_id: -10, origin_slot: 1, target_id: 22, target_slot: 1 }, { id: 4, origin_id: -10, origin_slot: 2, target_id: 30, target_slot: 0 },
        ],
      },
      { id: 'sub-inner', name: 'Scale', nodes: [{ id: 31, type: 'PrimitiveFloat', inputs: [{ name: 'value' }] }], links: [{ id: 1, origin_id: -10, origin_slot: 0, target_id: 31, target_slot: 0 }] },
    ],
  },
};

module.exports = { NODES, INFO, API, UI };
