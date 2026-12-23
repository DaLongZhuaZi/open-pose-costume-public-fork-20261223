import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildComfyWorkflow, localSizeFor, LOCAL_OFFLINE_DETAIL } from '../server/local-provider.mjs';

test('local size mapping stays in 768 tier', () => {
  assert.deepEqual(localSizeFor('1024x1536'), [640, 960]);
  assert.deepEqual(localSizeFor('1536x1024'), [960, 640]);
  assert.deepEqual(localSizeFor('2048x2048'), [768, 768]);
  assert.deepEqual(localSizeFor('auto'), [640, 960]);
});

test('three-reference workflow wires images.image_1..3 and encoder latent', () => {
  const wf = buildComfyWorkflow({
    prompt: 'p',
    size: '1024x1536',
    imageNames: ['a.webp', 'b.webp', 'c.webp'],
    seed: 42,
  });
  assert.equal(wf[5].class_type, 'TextEncodeQwenImage21');
  assert.deepEqual(wf[5].inputs['images.image_1'], ['20', 0]);
  assert.deepEqual(wf[5].inputs['images.image_2'], ['21', 0]);
  assert.deepEqual(wf[5].inputs['images.image_3'], ['22', 0]);
  assert.equal(wf[20].inputs.image, 'a.webp');
  // 回归：LoadImage 不得覆盖采样节点 13/14（三参考时 SamplerCustom
  // model 曾收到 IMAGE 被 ComfyUI validation 400 拒绝，2026-12-23 实发）。
  assert.equal(wf[13].class_type, 'ManualSigmas');
  assert.equal(wf[14].class_type, 'KSamplerSelect');
  assert.deepEqual(wf[7].inputs.model, ['1', 0]);
  assert.deepEqual(wf[7].inputs.latent_image, ['5', 2]);
  assert.equal(wf[7].class_type, 'SamplerCustom'); // 默认 PRISM Turbo 8步
  assert.equal(wf[1].class_type, 'UNETLoader');
  assert.equal(wf[1].inputs.unet_name, 'prism_q_qwen_image_2.1_turbo_compact.safetensors');
  assert.equal(wf[3].inputs.device, 'cpu');
  assert.equal(wf[6], undefined);
});

test('zero-reference workflow uses empty latent at mapped size', () => {
  const wf = buildComfyWorkflow({ prompt: 'p', size: '1536x1024', imageNames: [], seed: 1 });
  assert.deepEqual(wf[7].inputs.latent_image, ['6', 0]);
  assert.equal(wf[6].inputs.width, 960);
  assert.equal(wf[6].inputs.height, 640);
});

test('offline detail states no cloud fallback', () => {
  assert.match(LOCAL_OFFLINE_DETAIL, /未自动切换云端/);
});

import { TOOL_DEFINITIONS } from '../server/mcp-core.mjs';

test('MCP generate/extract tools expose route=local', () => {
  for (const name of ['generate_image', 'extract_costume', 'extract_pose']) {
    const tool = TOOL_DEFINITIONS.find((t) => t.name === name);
    assert.ok(tool, name);
    assert.deepEqual(tool.inputSchema.properties.route.enum, ['site', 'local']);
  }
});

import { localPromptFor, LOCAL_NEGATIVE, LOCAL_NSFW_MODEL_NEGATIVE } from '../server/local-provider.mjs';

test('本地肤质增补：人物类加干净皮肤段，提取类只加干净画面，二次元不加写实皮肤', () => {
  assert.match(localPromptFor('p', 'studio'), /皮肤干净通透/);
  assert.match(localPromptFor('p', 'character-sheet'), /不改变人物长相、身材比例与肤色深浅/);
  assert.doesNotMatch(localPromptFor('p', 'costume-extract'), /皮肤干净通透/);
  assert.match(localPromptFor('p', 'costume-extract'), /画面干净通透/);
  assert.doesNotMatch(localPromptFor('成图必须是二次元日系动画插画', 'studio'), /皮肤干净通透/);
  const wf = buildComfyWorkflow({ prompt: 'p', size: '1024x1536', imageNames: [], seed: 1, category: 'studio' });
  assert.equal(wf[5].inputs.negative_prompt, LOCAL_NEGATIVE);
  assert.match(LOCAL_NEGATIVE, /dirty skin/);
  assert.match(LOCAL_NEGATIVE, /plastic skin/);
});

test('本地默认 PRISM Turbo 8步CFG1官方sigmas，角色标准图保留Q4 20步保真档', () => {
  const wf = buildComfyWorkflow({ prompt: 'p', size: '1024x1536', imageNames: ['a.webp'], seed: 7, category: 'studio' });
  assert.equal(wf[7].class_type, 'SamplerCustom');
  assert.equal(wf[7].inputs.cfg, 1);
  assert.equal(wf[1].class_type, 'UNETLoader');
  assert.equal(wf[1].inputs.unet_name, 'prism_q_qwen_image_2.1_turbo_compact.safetensors');
  assert.equal(wf[13].class_type, 'ManualSigmas');
  // 官方 Turbo 8 步 schedule（9 个 sigma 值含末尾 0）
  assert.equal(wf[13].inputs.sigmas.split(',').length, 9);
  assert.match(wf[13].inputs.sigmas, /^1\.0, 0\.978453/);
  assert.equal(wf[2], undefined); // PRISM 不走 QwenImage21Cache
  const sheet = buildComfyWorkflow({ prompt: 'p', size: '1024x1536', imageNames: ['a.webp'], seed: 7, category: 'character-sheet' });
  assert.equal(sheet[7].class_type, 'KSampler');
  assert.equal(sheet[7].inputs.steps, 20);
  assert.equal(sheet[1].class_type, 'UnetLoaderGGUF');
  assert.equal(sheet[1].inputs.unet_name, 'qwen-image-2.1-Q4_K_M.gguf');
});

import { localModelFor } from '../server/local-provider.mjs';

test('本地模型按类别：默认PRISM、保真档Q4（跨模型卸载判定依据）', () => {
  assert.equal(localModelFor('studio'), 'prism-q-qwen-image-2.1-turbo-compact');
  assert.equal(localModelFor('costume-fuse'), 'prism-q-qwen-image-2.1-turbo-compact');
  assert.equal(localModelFor('pose-tweak'), 'prism-q-qwen-image-2.1-turbo-compact');
  assert.equal(localModelFor('mcp'), 'prism-q-qwen-image-2.1-turbo-compact');
  assert.equal(localModelFor('pose-extract'), 'qwen-image-2.1-Q4_K_M');
  assert.equal(localModelFor('character-sheet'), 'qwen-image-2.1-Q4_K_M');
  assert.equal(localModelFor('character-sheet-nsfw'), 'qwen-image-2.1-Q4_K_M');
  assert.equal(localModelFor('analyze'), 'qwen-image-2.1-Q4_K_M');
});

import { preprocessLocalReference, LOCAL_FIDELITY_CATEGORIES } from '../server/local-provider.mjs';
import sharp from 'sharp';

test('提取类本地Q4 20步CFG3保真档，负面含无头词；生图PRISM Turbo', () => {
  for (const cat of ['pose-extract', 'costume-extract', 'costume-decompose', 'analyze', 'character-sheet', 'character-sheet-nsfw']) {
    const wf = buildComfyWorkflow({ prompt: 'p', size: '1024x1536', imageNames: ['a.webp'], seed: 7, category: cat });
    assert.equal(wf[7].class_type, 'KSampler', cat);
    assert.equal(wf[7].inputs.steps, 20, cat);
    assert.equal(wf[7].inputs.cfg, 3, cat);
    assert.equal(wf[13], undefined, cat);
    assert.equal(wf[1].inputs.unet_name, 'qwen-image-2.1-Q4_K_M.gguf', cat);
  }
  assert.match(LOCAL_NEGATIVE, /headless/);
  assert.match(LOCAL_NEGATIVE, /missing limbs/);
  assert.ok(LOCAL_FIDELITY_CATEGORIES.has('pose-extract'));
});

test('本地提取参考预处理：裁截图黑边+垫白边；生图类原样', async () => {
  // 200x300 白图上下各50px黑边（截图黑边）
  const base = await sharp({ create: { width: 200, height: 200, channels: 3, background: { r: 200, g: 180, b: 160 } } }).png().toBuffer();
  const shot = await sharp(base).extend({ top: 50, bottom: 50, left: 0, right: 0, background: { r: 0, g: 0, b: 0 } }).webp().toBuffer();
  const out = await preprocessLocalReference(shot, 'pose-extract');
  const meta = await sharp(out).metadata();
  // 裁黑边后200x200，垫12%白边 => 248x248
  assert.equal(meta.width, 248);
  assert.equal(meta.height, 248);
  const same = await preprocessLocalReference(shot, 'studio');
  assert.equal(same, shot);
});

import { buildUpscaleWorkflow } from '../server/local-provider.mjs';

test('本地768+超分：独立第二任务4x-UltraSharp超分回缩净1.5倍，生成图谱不含超分节点', () => {
  const up = buildUpscaleWorkflow('opc-x-orig.png');
  assert.equal(up[1].class_type, 'LoadImage');
  assert.equal(up[2].class_type, 'UpscaleModelLoader');
  assert.equal(up[2].inputs.model_name, '4x-UltraSharp.pth');
  assert.equal(up[3].class_type, 'ImageUpscaleWithModel');
  assert.deepEqual(up[3].inputs.image, ['1', 0]);
  assert.deepEqual(up[3].inputs.upscale_model, ['2', 0]);
  assert.equal(up[4].class_type, 'ImageScaleBy');
  assert.equal(up[4].inputs.upscale_method, 'lanczos');
  assert.equal(up[4].inputs.scale_by, 0.375); // 4 * 0.375 = 净1.5倍
  assert.deepEqual(up[5].inputs.images, ['4', 0]);
  // 生成图谱不得含超分节点：同图谱预载超分模型会挤爆6GB显存致采样OOM（2026-12-23实发）
  for (const cat of ['studio', 'character-sheet', 'pose-extract', '']) {
    const wf = buildComfyWorkflow({ prompt: 'p', size: '1024x1536', imageNames: ['a.webp', 'b.webp', 'c.webp'], seed: 7, category: cat });
    assert.ok(!Object.values(wf).some((n) => n.class_type === 'UpscaleModelLoader'), cat);
    assert.deepEqual(wf[9].inputs.images, ['8', 0], cat);
  }
});

import { readFileSync } from 'node:fs';

test('回归：submitJob 的 job 对象必须带 category（本地保真档/模型选择靠它）', () => {
  const src = readFileSync(new URL('../server/index.mjs', import.meta.url), 'utf8');
  const jobBlock = src.slice(src.indexOf('const job = {'), src.indexOf('controller: new AbortController()'));
  assert.match(jobBlock, /\bcategory,/);
});

test('本地虚拟角色四方向图：保真档且负面词不禁四面板', () => {
  const wf = buildComfyWorkflow({ prompt: 'p', size: '1536x1024', imageNames: [], seed: 7, category: 'character-sheet-nsfw' });
  assert.equal(wf[7].inputs.steps, 20);
  assert.equal(wf[7].inputs.cfg, 3);
  assert.equal(wf[5].inputs.negative_prompt, LOCAL_NSFW_MODEL_NEGATIVE);
  assert.match(LOCAL_NSFW_MODEL_NEGATIVE, /clothing, underwear/);
  assert.doesNotMatch(LOCAL_NSFW_MODEL_NEGATIVE, /拼贴/);
  assert.match(localPromptFor('p', 'character-sheet-nsfw'), /皮肤干净通透/);
});
