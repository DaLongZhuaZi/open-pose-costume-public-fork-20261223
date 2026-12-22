import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  appType: 'custom',
});
const { extractPose, poseExtractionPrompt } = await vite.ssrLoadModule('/src/pose-extraction.ts');
const { defaultImageConfig, generateReferenceImage, validateReferenceFile } =
  await vite.ssrLoadModule('/src/generation.ts');
const { generateWithJobApi } = await vite.ssrLoadModule('/src/image-job-transport.ts');
const { resolveServerHistoryReferences } = await vite.ssrLoadModule('/src/server-history.ts');
after(() => vite.close());
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV1cAAAAASUVORK5CYII=',
  'base64',
);
const original = new File([png], 'pose-photo.png', { type: 'image/png' });
const config = {
  ...defaultImageConfig,
  baseUrl: 'https://images.example',
  apiKey: 'test-only-key',
};

test('pose extraction prompt asks for a featureless mannequin preserving the gesture', () => {
  assert.match(poseExtractionPrompt, /mannequin/);
  assert.match(poseExtractionPrompt, /Preserve the original pose/);
  assert.match(poseExtractionPrompt, /Remove the person's face, hair, skin, identity, clothing/);
  // 无头修复（2026-12-23）：必须明说保留完整椭圆头与双臂双手，禁无头人台，允许拉远完整入画。
  assert.match(poseExtractionPrompt, /MUST have a complete, smooth, featureless oval head attached to the neck/);
  assert.match(poseExtractionPrompt, /never remove the head itself/);
  assert.match(poseExtractionPrompt, /Both arms and both hands must be present/);
  assert.match(poseExtractionPrompt, /Never draw a headless dress-form/);
  assert.match(poseExtractionPrompt, /Zoom out as needed so the complete figure fits/);
  assert.doesNotMatch(poseExtractionPrompt, /same single viewpoint and framing/);
  assert.match(poseExtractionPrompt, /Do not beautify, straighten, mirror/);
});

test('pose extraction sends just the uploaded photo, then uses extracted bytes as pose reference', async () => {
  const extractedBytes = Buffer.concat([png, Buffer.from('extracted-pose')]);
  const calls = [];
  const extracted = await extractPose(config, original, new AbortController().signal, async (url, options) => {
    calls.push({ url, options });
    return calls.length === 1
      ? Response.json({ data: [{ url: 'https://results.example/pose.png' }] })
      : new Response(extractedBytes, { headers: { 'Content-Type': 'image/png' } });
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.body.get('prompt'), poseExtractionPrompt);
  assert.equal(calls[0].options.body.getAll('image[]').length, 1);
  assert.equal(calls[0].options.body.get('image[]').name, 'pose-upload.png');
  assert.deepEqual(Buffer.from(await extracted.arrayBuffer()), extractedBytes);
  assert.equal(extracted.name, 'pose-extracted.png');
  await generateReferenceImage(
    config,
    [{ kind: 'pose', file: extracted, variant: { id: 'pose-upload' } }],
    'generate character',
    new AbortController().signal,
    async (_url, options) => {
      assert.equal(options.body.get('image[]').name, 'pose-upload.png');
      assert.deepEqual(
        Buffer.from(await options.body.get('image[]').arrayBuffer()),
        extractedBytes,
      );
      return Response.json({ data: [{ b64_json: png.toString('base64') }] });
    },
  );
});

test('invalid pose uploads are rejected with pose-specific codes', async () => {
  await assert.rejects(
    validateReferenceFile(new File(['text'], 'pose.png', { type: 'image/png' }), 'pose'),
    (error) => error.code === 'poseInvalid',
  );
  await assert.rejects(
    extractPose(config, new File(['text'], 'pose.png', { type: 'image/png' }), new AbortController().signal, async () => {
      throw Error('unexpected provider request');
    }),
    (error) => error.code === 'poseInvalid',
  );
});

test('uploaded pose is submitted in the job manifest as kind=pose upload', async (t) => {
  globalThis.location = { origin: 'http://127.0.0.1:5199', href: 'http://127.0.0.1:5199/' };
  t.after(() => delete globalThis.location);
  const originalFetch = globalThis.fetch;
  let submitted;
  globalThis.fetch = async (url, options) => {
    if (String(url).endsWith('/jobs') && options?.method === 'POST') {
      submitted = options.body;
      return Response.json({ jobId: 'job-1', jobToken: 'tok-1' });
    }
    return Response.json({ status: 'succeeded', result: 'data:image/png;base64,' + png.toString('base64') });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  const result = await generateWithJobApi(
    '/api',
    { ...config, model: 'nano-banana-3' },
    'https://opc-site.local/v1/images/edits',
    [
      { kind: 'pose', file: original, variant: { id: 'pose-upload', original: '' } },
      {
        kind: 'costume',
        title: { zh: '', en: '' },
        keywords: { zh: '', en: '' },
        variant: { id: 'SPR-0001', original: 'https://ai-costume-gallery.pages.dev/x.png' },
      },
    ],
    'prompt',
    new AbortController().signal,
    { route: 'site', authToken: 'site-token' },
  );
  assert.match(result, /^data:image\/png/);
  const manifest = JSON.parse(submitted.get('references'));
  assert.deepEqual(manifest[0], { type: 'upload', field: 'upload-0', kind: 'pose', id: 'pose-upload' });
  assert.equal(manifest[1].kind, 'costume');
  assert.equal(submitted.get('upload-0').name, 'pose-upload');
});

test('server history restore degrades gracefully for uploaded pose references', () => {
  const items = [
    {
      id: 'costume-1',
      kind: 'costume',
      title: { zh: '服饰', en: 'Costume' },
      keywords: { zh: '', en: '' },
      variants: [{ id: 'SPR-0001', angle: 'front', original: 'https://example.com/a.png' }],
    },
  ];
  const { references, missingKinds } = resolveServerHistoryReferences(
    [
      { kind: 'pose', id: 'pose-upload', type: 'upload' },
      { kind: 'costume', id: 'SPR-0001', type: 'url' },
      { kind: 'character', id: 'character-upload', type: 'upload' },
    ],
    items,
  );
  assert.equal(references.length, 1);
  assert.equal(references[0].kind, 'costume');
  assert.deepEqual(missingKinds, ['pose', 'character']);
});
