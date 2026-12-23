import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AssetStore, mergeCatalog, assetToReference } from '../server/asset-store.mjs';
import { composePrompt, TOOL_DEFINITIONS } from '../server/mcp-core.mjs';

const sharp = (await import('sharp')).default;
const pngBytes = await sharp({
  create: { width: 16, height: 24, channels: 3, background: { r: 40, g: 120, b: 200 } },
}).png().toBuffer();

// --- unit: asset store + catalog merge ---
test('asset store CRUD soft-delete and catalog merge', () => {
  const dir = mkdtempSync(join(tmpdir(), 'opc-assets-'));
  const store = new AssetStore({ dataDir: dir });
  const asset = store.add({
    kind: 'costume', title: '测试连衣裙', keywords: '蕾丝 测试', category: '连衣裙',
    tags: ['lace'], image: { bytes: pngBytes, mime: 'image/png', width: 16, height: 24 },
  });
  assert.match(asset.id, /^mcp-/);
  assert.equal(store.list({ kind: 'costume' }).length, 1);
  assert.equal(store.list({ keyword: '蕾丝' }).length, 1);
  const updated = store.update(asset.id, { title: '改名连衣裙' });
  assert.equal(updated.title.zh, '改名连衣裙');
  const base = {
    items: [],
    stats: { poseGroups: 1, poseImages: 5, costumes: 2, characters: 3, references: 6, images: 10 },
  };
  const merged = mergeCatalog(base, store.enabledAssets());
  assert.equal(merged.items.length, 1);
  assert.equal(merged.items[0].variants[0].original, `api/assets/${asset.id}/image`);
  assert.equal(merged.stats.costumes, 3);
  assert.equal(merged.stats.references, 7);
  assert.equal(assetToReference(asset).source, 'mcp');
  const removed = store.remove(asset.id);
  assert.equal(removed.enabled, false);
  assert.equal(store.enabledAssets().length, 0);
  assert.equal(store.update(asset.id, { enabled: true }).enabled, true);
  assert.ok(store.image(asset.id).bytes.length > 0);
});

test('compose prompt roles and tool definitions', () => {
  const prompt = composePrompt([{ kind: 'pose' }, { kind: 'costume' }], '海边背景');
  assert.match(prompt, /参考图 1（姿势）/);
  assert.match(prompt, /参考图 2（服装）/);
  assert.match(prompt, /海边背景/);
  const names = TOOL_DEFINITIONS.map((t) => t.name);
  for (const name of ['search_references', 'generate_image', 'extract_costume', 'extract_pose',
    'get_job', 'list_history', 'get_stats', 'list_assets', 'add_asset', 'update_asset',
    'remove_asset', 'get_asset', 'list_descriptions', 'add_description', 'update_description',
    'remove_description', 'describe_body']) assert.ok(names.includes(name), name);
});

// --- integration: mock flow2api + backend + remote /mcp + stdio ---
const mock = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({
    candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: pngBytes.toString('base64') } }] } }],
  }));
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
const mockPort = mock.address().port;

const dataDir = mkdtempSync(join(tmpdir(), 'opc-mcp-data-'));
const distDir = mkdtempSync(join(tmpdir(), 'opc-mcp-dist-'));
mkdirSync(join(distDir, 'data'), { recursive: true });
const catalogFixture = {
  items: [{
    id: 'costume-spr-0001', kind: 'costume', code: 'SPR-0001',
    title: { zh: '春日套装', en: 'Spring outfit' },
    category: { id: 'spring', zh: '春季', en: 'Spring' },
    series: { zh: '写实', en: 'Photo' }, extended: false, source: 'upstream',
    keywords: { zh: '连衣裙 春天', en: 'dress spring' }, tags: [],
    variants: [{
      id: 'SPR-0001', angle: 'front', label: { zh: '正面', en: 'Front' },
      thumbnail: 'custom/costume/thumbnails/x.webp',
      image: 'custom/costume/images/x.webp',
      original: 'custom/costume/originals/x.png',
    }],
  }],
  stats: { poseGroups: 0, poseImages: 0, costumes: 1, characters: 0, references: 1, images: 1 },
};
writeFileSync(join(distDir, 'data', 'catalog.json'), JSON.stringify(catalogFixture));
writeFileSync(join(distDir, 'data', 'catalog-preview.json'), JSON.stringify(catalogFixture));
mkdirSync(join(distDir, 'custom', 'costume', 'originals'), { recursive: true });
writeFileSync(join(distDir, 'custom', 'costume', 'originals', 'x.png'), pngBytes);

const serverPort = 18789;
const MCP_TOKEN = 'test-mcp-token';
const child = spawn(process.execPath, ['server/index.mjs'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: {
    ...process.env,
    PORT: String(serverPort),
    FLOW2API_BASE_URL: `http://127.0.0.1:${mockPort}`,
    GEMINI_API_KEY: 'test-key',
    OPC_SITE_PASSWORD: 'test-password',
    OPC_AUTH_SECRET: 'test-secret',
    OPC_MCP_TOKEN: MCP_TOKEN,
    OPC_DATA_DIR: dataDir,
    OPC_DIST_DIR: distDir,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
after(() => { child.kill('SIGTERM'); mock.close(); });
const base = `http://127.0.0.1:${serverPort}`;
for (let i = 0; i < 50; i++) {
  try { if ((await fetch(`${base}/api/healthz`)).ok) break; } catch { /* wait */ }
  await new Promise((r) => setTimeout(r, 200));
}

async function mcpCall(name, args, token = MCP_TOKEN) {
  const response = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  return { status: response.status, payload: await response.json().catch(() => null) };
}
const textOf = (payload) => payload.result.content.find((c) => c.type === 'text').text;

test('remote /mcp auth and tools/list', async () => {
  assert.equal((await mcpCall('get_stats', {}, null)).status, 401);
  assert.equal((await mcpCall('get_stats', {}, 'wrong')).status, 401);
  const response = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${MCP_TOKEN}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.ok(payload.result.tools.some((t) => t.name === 'generate_image'));
  const init = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${MCP_TOKEN}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2025-03-26' } }),
  });
  assert.equal((await init.json()).result.serverInfo.name, 'open-pose-costume');
});

test('remote search + stats + asset lifecycle reflected in catalog', async () => {
  const search = await mcpCall('search_references', { kind: 'costume', keyword: '连衣裙' });
  assert.match(textOf(search.payload), /SPR-0001/);
  const stats = await mcpCall('get_stats', {});
  assert.match(textOf(stats.payload), /remaining/);

  const added = await mcpCall('add_asset', {
    kind: 'pose', title: 'MCP 测试姿势', keywords: '测试 站姿', category: '站姿',
    image: { base64: pngBytes.toString('base64') },
  });
  const asset = JSON.parse(textOf(added.payload));
  assert.match(asset.id, /^mcp-/);

  let catalog = await (await fetch(`${base}/data/catalog.json`)).json();
  assert.ok(catalog.items.some((i) => i.id === asset.id && i.title.zh === 'MCP 测试姿势'));
  assert.equal(catalog.stats.poseGroups, 1);
  const imageResponse = await fetch(`${base}/api/assets/${asset.id}/image`);
  assert.equal(imageResponse.status, 200);

  const updated = await mcpCall('update_asset', { id: asset.id, title: '改名姿势' });
  assert.match(textOf(updated.payload), /改名姿势/);
  catalog = await (await fetch(`${base}/data/catalog.json`)).json();
  assert.ok(catalog.items.some((i) => i.id === asset.id && i.title.zh === '改名姿势'));

  // 用 MCP 素材生成（引用走 /api/assets/<id>/image 本地读）
  const generated = await mcpCall('generate_image', { pose: asset.id, costume: 'SPR-0001' });
  const summary = JSON.parse(textOf(generated.payload));
  assert.equal(summary.status, 'succeeded');
  assert.ok(generated.payload.result.content.some((c) => c.type === 'image'));

  const removed = await mcpCall('remove_asset', { id: asset.id });
  assert.match(textOf(removed.payload), /软删/);
  catalog = await (await fetch(`${base}/data/catalog.json`)).json();
  assert.ok(!catalog.items.some((i) => i.id === asset.id));
  assert.equal((await fetch(`${base}/api/assets/${asset.id}/image`)).status, 404);
});

test('assets REST requires auth; SSRF url rejected', async () => {
  assert.equal((await fetch(`${base}/api/assets`)).status, 401);
  const response = await fetch(`${base}/api/assets`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${MCP_TOKEN}` },
    body: JSON.stringify({ kind: 'pose', title: 'x', image_url: 'https://127.0.0.1/secret.png' }),
  });
  assert.equal(response.status, 400);
});

test('stdio MCP protocol: initialize/tools/list/search/extract with local file', async () => {
  const localImage = join(dataDir, 'local.png');
  writeFileSync(localImage, pngBytes);
  const saveTo = join(dataDir, 'extracted.png');
  const proc = spawn(process.execPath, ['mcp/server.mjs'], {
    cwd: new URL('..', import.meta.url).pathname,
    env: { ...process.env, OPC_BASE_URL: base, OPC_MCP_TOKEN: MCP_TOKEN },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const lines = [];
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (chunk) => lines.push(...chunk.split('\n').filter(Boolean)));
  const send = (msg) => proc.stdin.write(`${JSON.stringify(msg)}\n`);
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'search_references', arguments: { keyword: 'SPR-0001' } } });
  send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'extract_costume', arguments: { image: localImage, save_to: saveTo } } });
  const deadline = Date.now() + 30_000;
  while (lines.length < 4 && Date.now() < deadline)
    await new Promise((r) => setTimeout(r, 200));
  proc.kill('SIGTERM');
  assert.equal(lines.length, 4, lines.join('\n'));
  const replies = lines.map((l) => JSON.parse(l));
  assert.equal(replies[0].result.serverInfo.name, 'open-pose-costume');
  assert.ok(replies[1].result.tools.length >= 12);
  assert.match(replies[2].result.content[0].text, /SPR-0001/);
  assert.match(replies[3].result.content[0].text, /succeeded/);
  assert.ok(existsSync(saveTo) && readFileSync(saveTo).length > 0);
});

test('web asset REST: site login, multipart save, catalog mine, rename, delete', async () => {
  const makeForm = () => {
    const form = new FormData();
    form.set('image', new Blob([pngBytes], { type: 'image/png' }), 'dress.png');
    form.set('kind', 'costume');
    form.set('title', '我的服饰 12-22');
    form.set('keywords', '红色 夏日');
    return form;
  };
  assert.equal((await fetch(`${base}/api/assets`, { method: 'POST', body: makeForm() })).status, 401);
  const login = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-password' }),
  });
  assert.equal(login.status, 200);
  const { token } = await login.json();
  const auth = { Authorization: `Bearer ${token}` };

  const created = await fetch(`${base}/api/assets`, { method: 'POST', headers: auth, body: makeForm() });
  assert.equal(created.status, 201);
  const asset = await created.json();
  assert.match(asset.id, /^mcp-/);
  assert.equal(asset.title.zh, '我的服饰 12-22');

  const list = await (await fetch(`${base}/api/assets?kind=costume&keyword=夏日`, { headers: auth })).json();
  assert.equal(list.items.length, 1);

  let catalog = await (await fetch(`${base}/data/catalog.json`)).json();
  const entry = catalog.items.find((item) => item.id === asset.id);
  assert.ok(entry, 'catalog contains web asset');
  assert.equal(entry.collection, 'mine');
  assert.equal(entry.category.zh, '我的素材');
  assert.equal((await fetch(`${base}/api/assets/${asset.id}/image`)).status, 200);

  const renamed = await fetch(`${base}/api/assets/${asset.id}`, {
    method: 'PATCH',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: '夏日红裙' }),
  });
  assert.equal(renamed.status, 200);
  catalog = await (await fetch(`${base}/data/catalog.json`)).json();
  assert.equal(catalog.items.find((item) => item.id === asset.id).title.zh, '夏日红裙');

  assert.equal((await fetch(`${base}/api/assets/${asset.id}`, { method: 'DELETE', headers: auth })).status, 200);
  catalog = await (await fetch(`${base}/data/catalog.json`)).json();
  assert.equal(catalog.items.find((item) => item.id === asset.id), undefined);
  assert.equal((await fetch(`${base}/api/assets/${asset.id}/image`)).status, 404);
});

test('workshop MCP tools: definitions and prompt fidelity', async () => {
  const { componentExtractionPrompt, fusionPrompt, poseParsePrompt, poseTweakPrompt,
    characterSheetPrompt, characterSheetFromTextPrompt, localFictionalModelSheetPrompt } = await import('../server/mcp-core.mjs');
  const names = TOOL_DEFINITIONS.map((t) => t.name);
  assert.equal(names.length, 23);
  for (const name of ['analyze_costume_components', 'extract_costume_component', 'fuse_costumes',
    'tweak_pose', 'analyze_character_profile', 'generate_character_sheet'])
    assert.ok(names.includes(name), name);
  assert.match(componentExtractionPrompt({ label: '红裙', type: '连衣裙' }), /ONLY this single clothing item: 红裙/);
  const partial = fusionPrompt([{ title: 'A', part: '上衣' }, { title: 'B', part: '' }], '', 'partial', 'anime');
  assert.match(partial, /只取「上衣」/);
  assert.match(partial, /二次元/);
  assert.match(poseParsePrompt('左边的人'), /Extract ONLY the pose of: 左边的人/);
  assert.match(poseTweakPrompt('抬起左手'), /抬起左手/);
  assert.match(poseTweakPrompt('抬起左手'), /oval head/);
  const sheet = characterSheetPrompt('换短发', '【身材比例】丰满', 'athletic-high', { faceCrop: true });
  assert.match(sheet, /面部特写裁切/);
  assert.match(sheet, /禁止纤细化/);
  assert.match(sheet, /高露出度运动套装/);
  assert.match(characterSheetFromTextPrompt('黑长直少女', 'original'), /紧身牛仔长裤/);
  const localModel = localFictionalModelSheetPrompt('fictional adult, curvy figure');
  assert.match(localModel, /based only on this text description: fictional adult, curvy figure/);
  assert.match(localModel, /front view, left side view, back view, right side view/);
  assert.match(localModel, /do not slim, beautify or normalize the body/);
  const sheetTool = TOOL_DEFINITIONS.find((t) => t.name === 'generate_character_sheet');
  assert.ok(sheetTool.inputSchema.properties.outfit.enum.includes('local-nude-model'));
  assert.match(sheetTool.description, /禁止 image\/profile\/face_crop/);
  assert.match(sheetTool.description, /必须显式 route=local/);
});

test('workshop MCP tools integration: component extract + save, fuse validation, tweak, sheet face crop', async () => {
  const img = { base64: pngBytes.toString('base64') };
  const extract = await mcpCall('extract_costume_component', {
    image: img, label: '测试上衣', type: '上衣', save_to_asset: true,
  });
  assert.equal(extract.status, 200);
  const extractSummary = JSON.parse(textOf(extract.payload));
  assert.equal(extractSummary.status, 'succeeded');
  assert.match(extractSummary.savedAsset.id, /^mcp-/);
  assert.equal(extractSummary.savedAsset.title.zh, '测试上衣');

  const badFuse = await mcpCall('fuse_costumes', {
    items: [{ image: img }, { image: img }], mode: 'partial',
  });
  assert.equal(badFuse.payload.result.isError, true);
  assert.match(textOf(badFuse.payload), /部分融合至少一件填 part/);

  const fuse = await mcpCall('fuse_costumes', {
    items: [{ image: img, part: '上衣', title: 'A' }, { image: img, part: '裙子', title: 'B' }],
    mode: 'partial',
  });
  assert.equal(JSON.parse(textOf(fuse.payload)).status, 'succeeded');

  const tweak = await mcpCall('tweak_pose', { image: img, instruction: '抬起左手' });
  assert.equal(JSON.parse(textOf(tweak.payload)).status, 'succeeded');

  const sheet = await mcpCall('generate_character_sheet', {
    image: img, profile: '【面部与发型】黑长直', save_to_asset: true, asset_title: '测试标准图',
  });
  const sheetSummary = JSON.parse(textOf(sheet.payload));
  assert.equal(sheetSummary.status, 'succeeded');
  assert.equal(sheetSummary.savedAsset.title.zh, '测试标准图');

  const textSheet = await mcpCall('generate_character_sheet', { description: '黑长直少女' });
  assert.equal(JSON.parse(textOf(textSheet.payload)).status, 'succeeded');

  const localModelCloud = await mcpCall('generate_character_sheet', {
    outfit: 'local-nude-model', description: 'fictional adult woman, curvy figure',
  });
  assert.equal(localModelCloud.payload.result.isError, true);
  assert.match(textOf(localModelCloud.payload), /显式传 route=local/);
  const localModelImage = await mcpCall('generate_character_sheet', {
    outfit: 'local-nude-model', route: 'local', image: img,
    description: 'fictional adult woman, curvy figure',
  });
  assert.equal(localModelImage.payload.result.isError, true);
  assert.match(textOf(localModelImage.payload), /只接受纯文字描述/);

  const crop = await fetch(`${base}/api/face-crop`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${MCP_TOKEN}` },
    body: JSON.stringify({ image_base64: pngBytes.toString('base64') }),
  });
  assert.equal(crop.status, 200);
  const cropPayload = await crop.json();
  assert.equal(cropPayload.width, 1024);
  assert.ok(cropPayload.image_base64.length > 100);
});
