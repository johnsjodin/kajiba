'use strict';
// What a file is by its tensors (main/tensor-family.js). The names and shapes are those of real files, one or two from each.
const test = require('node:test');
const assert = require('node:assert/strict');
const { familyOf } = require('../main/tensor-family.js');
const Families = require('../main/families.js');

const each = (cases) => {
  for (const [family, name, shape] of cases) assert.equal(familyOf({ 'other.weight': [4], [name]: shape }), family, name);
};

test('a model is known by the tensors ComfyUI knows it by', () => {
  each([
    ['krea2', 'model.diffusion_model.txtfusion.projector.weight', [12, 1]],
    ['krea2', 'txtfusion.layerwise_blocks.0.attn.wq.weight_scale', [2560, 1]],
    ['moss', 'shared_block_modulation.weight', [18432, 3072]],
    ['qwen21', 'transformer_blocks.0.img_mlp.gate_up.weight', [12288, 4096]],
    ['qwen21', 'model.diffusion_model.transformer_blocks.0.img_mlp.out.weight', [4096, 12288]],
    ['klein', 'double_stream_modulation_img.lin.weight', [24576, 4096]],
    ['klein', 'double_stream_modulation_img.lin.weight', [4096, 24576]], // a GGUF file's way round
    ['klein', 'double_stream_modulation_img.lin.weight', [18432, 3072]], // 4B
    ['wan', 'head.modulation', [1, 2, 5120]],
    ['anima', 'net.llm_adapter.blocks.0.cross_attn.q_proj.weight', [1024, 1024]],
    ['xl', 'model.diffusion_model.label_emb.0.0.weight', [1280, 2816]],
    ['sd1', 'model.diffusion_model.input_blocks.1.1.transformer_blocks.0.attn2.to_k.weight', [320, 768]],
    ['nopicture', 'model.model.transformer.rotary_pos_emb.inv_freq', [16]],
    ['nopicture', 'model.img2shape.t_embedder.mlp.0.weight', [1536, 256]],
  ]);
});

test('a LoRA is known by the layers it changes, however its trainer spelled them', () => {
  each([
    ['krea2', 'diffusion_model.blocks.16.attn.wq.lora_A.weight', [1, 6144]],
    ['krea2', 'lora_unet_blocks_0_attn_wq.lora_down.weight', [16, 6144]],
    ['krea2', 'transformer.text_fusion.refiner_blocks.0.attn.to_v.lora_A.weight', [16, 2560]],
    ['moss', 'layers.0.proj.ffn_down.lora_A', [64, 8192]],
    ['moss', 'diffusion_model.layers.0.proj.q.lora_B.weight', [3072, 32]],
    ['qwen21', 'transformer.transformer_blocks.0.img_mlp.gate_layer.lora_A.weight', [128, 4096]],
    ['klein', 'diffusion_model.double_blocks.0.img_attn.proj.lora_A.weight', [4, 4096]],
    ['wan', 'diffusion_model.blocks.0.self_attn.o.lora_down.weight', [64, 5120]],
    ['anima', 'diffusion_model.blocks.0.self_attn.q_proj.lora_A.weight', [16, 2048]],
    ['xl', 'lora_unet_down_blocks_2_attentions_0_transformer_blocks_9_attn2_to_k.lora_down.weight', [64, 2048]],
    ['xl', 'lora_unet_middle_block_1_transformer_blocks_4_attn1_to_q.alpha', []],
    ['sd1', 'lora_unet_down_blocks_0_attentions_0_transformer_blocks_0_attn2_to_k.lora_down.weight', [32, 768]],
  ]);
});

test('what is near a family and is not it has none, so that it is never hidden', () => {
  each([
    [null, 'transformer_blocks.0.img_mlp.net.0.proj.weight', [12288, 3072]], // Qwen-Image 1
    [null, 'double_stream_modulation_img.lin.weight', [36864, 6144]], // Flux.2 dev
    [null, 'diffusion_model.double_blocks.0.img_attn.proj.lora_A.weight', [16, 3072]], // Flux.1, or Klein 4B
    [null, 'net.blocks.0.cross_attn.k_norm.weight', [64]], // Anima's and Trellis's, not Wan's k
    [null, 'blocks.0.cross_attn.q_rms_norm.gamma', [12, 128]],
    [null, 'model.diffusion_model.label_emb.0.0.weight', [1536, 2560]], // SDXL's refiner
    [null, 'model.diffusion_model.input_blocks.1.1.transformer_blocks.0.attn2.to_k.weight', [320, 1024]], // SD 2
    [null, 'detector.backbone.vision_backbone.trunk.blocks.0.attn.qkv.weight', [3072, 1024]], // SAM 3
  ]);
  for (const none of [null, undefined, {}, { head: null }, { 'head.modulation': undefined }]) assert.equal(familyOf(none), null);
});

test('every family it says has a name to show', () => {
  for (const family of ['krea2', 'moss', 'qwen21', 'klein', 'wan', 'anima', 'xl', 'sd1', 'nopicture']) assert.ok(Families.LABELS[family], family);
});
