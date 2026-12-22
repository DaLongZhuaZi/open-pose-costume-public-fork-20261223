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
  assert.deepEqual(wf[5].inputs['images.image_1'], ['10', 0]);
  assert.deepEqual(wf[5].inputs['images.image_2'], ['11', 0]);
  assert.deepEqual(wf[5].inputs['images.image_3'], ['12', 0]);
  assert.equal(wf[10].inputs.image, 'a.webp');
  assert.deepEqual(wf[7].inputs.latent_image, ['5', 2]);
  assert.equal(wf[7].class_type, 'SamplerCustom'); // 默认 Turbo 6步
  assert.equal(wf[1].inputs.unet_name, 'qwen-image-2.1-Q4_K_M.gguf');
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

import { localPromptFor, LOCAL_NEGATIVE } from '../server/local-provider.mjs';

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

test('本地默认 Viggle Turbo 6步CFG1，角色标准图保留20步定版', () => {
  const wf = buildComfyWorkflow({ prompt: 'p', size: '1024x1536', imageNames: ['a.webp'], seed: 7, category: 'studio' });
  assert.equal(wf[7].class_type, 'SamplerCustom');
  assert.equal(wf[7].inputs.cfg, 1);
  assert.equal(wf[12].class_type, 'ViggleTurboLora');
  assert.match(wf[12].inputs.lora_name, /viggle-turbo-v0\.3/);
  assert.equal(wf[13].class_type, 'ViggleTurboSigmas');
  const sheet = buildComfyWorkflow({ prompt: 'p', size: '1024x1536', imageNames: ['a.webp'], seed: 7, category: 'character-sheet' });
  assert.equal(sheet[7].class_type, 'KSampler');
  assert.equal(sheet[7].inputs.steps, 20);
});
