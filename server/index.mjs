import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import sharp from 'sharp';
import bcrypt from 'bcryptjs';
import {
  buildGeminiRequest,
  parseGeminiResult,
  passwordMatches,
  signSiteToken,
  siteModel,
  verifySiteToken,
} from './site-provider.mjs';
import { createHistoryStoreFromEnv } from './history-store.mjs';
import { createReferenceLoader, ReferenceError } from './reference-loader.mjs';
import { AssetStore, mergeCatalog } from './asset-store.mjs';
import { DescriptionStore } from './description-store.mjs';
import {
  analyzeImage,
  buildCostumeComponentsPrompt,
  CHARACTER_PROFILE_PROMPT,
  costumeScopeActive,
  DescribeError,
  filterComponentsByScope,
  normalizeCostumeScope,
  parseCostumeComponents,
} from './describe-provider.mjs';
import { createToolCaller, handleMcpMessage } from './mcp-core.mjs';
import { sanitizeUpstreamDetail, upstreamErrorDetail } from './upstream-error.mjs';
import { createSiteGate, GateError, isCaptchaQueueTimeout } from './site-gate.mjs';
import { callLocalComfy, checkLocalOnline, LocalProviderError, localModelFor } from './local-provider.mjs';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const PORT = Number(process.env.PORT || 8788);
const MAX_REQUEST_BYTES = 32 * 1024 * 1024;
const MAX_REMOTE_BYTES = 25 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_REFERENCES = 8;
const MAX_QUEUE = Number(process.env.MAX_QUEUE || 100);
const CONCURRENCY = Number(process.env.JOB_CONCURRENCY || 2);
// flow2api captcha 队列不支持并发：route=site 上游调用串行（闸门=1），其余排队。
const SITE_QUEUE_TIMEOUT_MS = Number(process.env.OPC_SITE_QUEUE_TIMEOUT_MS || 10 * 60 * 1000);
const CAPTCHA_RETRY_DELAY_MS = Number(process.env.OPC_CAPTCHA_RETRY_DELAY_MS || 5_000);
const siteGate = createSiteGate({ maxConcurrent: 1, queueTimeoutMs: SITE_QUEUE_TIMEOUT_MS });
// 本地 RTX3060 6GB 显存：route=local 同样串行，防并发 OOM；排队超时 30 分钟。
const localGate = createSiteGate({ maxConcurrent: 1, queueTimeoutMs: 30 * 60 * 1000 });
const COMFYUI_BASE = (process.env.OPC_COMFYUI_BASE_URL || 'http://100.79.178.18:8188').replace(/\/+$/, '');
const JOB_TTL_MS = Number(process.env.JOB_TTL_MS || 60 * 60 * 1000);
const RETRY_STATUSES = new Set([502, 503, 524]);
const UPSTREAMS = {
  atomflow: 'https://atomflow.vip/v1/images/edits',
  api: 'https://api.atomflow.vip/v1/images/edits',
};
// route=site 为本站 Gemini（flow2api），其余 route 走 OpenAI 兼容上游。
const FLOW2API_BASE = (process.env.FLOW2API_BASE_URL || 'http://127.0.0.1:38000').replace(/\/+$/, '');
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const SITE_PASSWORD = process.env.OPC_SITE_PASSWORD || '';
const SITE_PASSWORD_BCRYPT = process.env.OPC_SITE_PASSWORD_BCRYPT || '';
const AUTH_SECRET = process.env.OPC_AUTH_SECRET || '';
const MCP_TOKEN = process.env.OPC_MCP_TOKEN || '';
// 图片生成身材描述走 magpie 视觉模型（flow2api 不支持文本分析）。
const VISION_BASE_URL = process.env.OPC_VISION_BASE_URL || 'http://100.114.169.85:3425/v1';
const VISION_MODEL = process.env.OPC_VISION_MODEL || 'workbuddy/glm-5.3';
const VISION_API_KEY = process.env.OPC_VISION_API_KEY || '';
const REFERENCE_HOSTS = new Set(
  (
    process.env.REFERENCE_HOSTS ||
    'ai-pose-gallery.pages.dev,ai-pose-depth-gallery.pages.dev,ai-costume-gallery.pages.dev,ai-costume-anime-gallery.pages.dev,ai-portrait-gallery.pages.dev,omilic.com,www.omilic.com,hongye007.github.io'
  )
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean),
);

const DIST_DIR = process.env.OPC_DIST_DIR || '/opt/opc/dist';
const store = createHistoryStoreFromEnv();
const assetStore = new AssetStore({ dataDir: process.env.OPC_DATA_DIR || '/opt/opc/data' });
const descriptionStore = new DescriptionStore({ dataDir: process.env.OPC_DATA_DIR || '/opt/opc/data' });
const loadReference = createReferenceLoader({
  hosts: REFERENCE_HOSTS,
  distDir: DIST_DIR,
  maxBytes: MAX_REMOTE_BYTES,
  assetImage: (id) => assetStore.image(id),
});
store.cleanup();
const jobs = new Map();
const queue = [];
let activeJobs = 0;
let activeAtomflow = 0;

// source: 'site' 为本站本地错误；'flow2api'/'atomflow' 为上游错误，detail 为上游原文（已脱敏）。
class ApiError extends Error {
  constructor(status, code, detail = '', source = 'site') {
    super(detail || code);
    this.status = status;
    this.code = code;
    this.detail = cleanDetail(detail);
    this.source = source;
  }
}

function cleanDetail(value) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, ' ').slice(0, 500) : '';
}

// 读上游响应：保留原文文本供错误透传，JSON 能解析则给 payload。
async function readUpstream(response) {
  const text = await response.text().catch(() => '');
  let payload = null;
  try { payload = JSON.parse(text); } catch { /* 非 JSON 原文走 text */ }
  return { payload, text };
}

function json(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  response.end(body);
}

async function readRequest(request) {
  const declared = Number(request.headers['content-length'] || 0);
  if (declared && (!Number.isSafeInteger(declared) || declared > MAX_REQUEST_BYTES))
    throw new ApiError(413, 'request_too_large');
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_REQUEST_BYTES) throw new ApiError(413, 'request_too_large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function textField(form, name, maxLength) {
  const value = form.get(name);
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength)
    throw new ApiError(400, 'invalid_request', `Invalid ${name}`);
  return value.trim();
}

function tokenHash(token) {
  return createHash('sha256').update(token).digest();
}

function authorized(job, token = '') {
  const supplied = tokenHash(token);
  return supplied.length === job.tokenHash.length && timingSafeEqual(supplied, job.tokenHash);
}

function persistStatus(job, status, extra = {}) {
  try { store.updateStatus(job.id, status, { attempt: job.attempt, ...extra }); }
  catch (error) { console.log(JSON.stringify({ event: 'history_persist_failed', error: String(error?.message || error) })); }
}

function jobPayload(job) {
  const payload = {
    jobId: job.id,
    status: job.status,
    attempt: job.attempt,
    createdAt: new Date(job.createdAt).toISOString(),
    updatedAt: new Date(job.updatedAt).toISOString(),
  };
  if (job.status === 'queued') {
    const gatePosition = (job.route === 'local' ? localGate : siteGate).position(job.controller.signal);
    const queueIndex = queue.indexOf(job);
    payload.queuePosition = gatePosition || (queueIndex >= 0 ? queueIndex + 1 : 1);
  }
  if (job.status === 'succeeded') payload.result = job.result;
  if (job.status === 'failed') payload.error = job.error;
  return payload;
}

async function normalizeImage(input) {
  try {
    const image = sharp(input, { animated: false, limitInputPixels: 40_000_000 });
    const metadata = await image.metadata();
    if (!['png', 'jpeg', 'webp'].includes(metadata.format) || !metadata.width || !metadata.height)
      throw new Error('unsupported');
    return await image
      .rotate()
      .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 92, effort: 4, smartSubsample: true })
      .toBuffer();
  } catch {
    throw new ApiError(400, 'invalid_reference_image');
  }
}

async function prepareReferences(job) {
  const output = [];
  for (const reference of job.references) {
    if (job.controller.signal.aborted) throw new ApiError(499, 'cancelled');
    let input;
    if (reference.type === 'url') {
      try {
        input = await loadReference(reference.url, job.controller.signal);
      } catch (error) {
        if (error instanceof ReferenceError)
          throw new ApiError(error.status, error.code, error.detail);
        throw error;
      }
    } else input = reference.buffer;
    output.push(await normalizeImage(input));
  }
  return output;
}

function resultFromPayload(payload, source = 'atomflow') {
  const row = payload?.data?.[0];
  if (typeof row?.b64_json === 'string') {
    if (
      row.b64_json.length > 100_000_000 ||
      row.b64_json.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(row.b64_json)
    )
      throw new ApiError(502, 'invalid_provider_result', upstreamErrorDetail({ status: 502, payload }), source);
    const bytes = Buffer.from(row.b64_json, 'base64');
    const mime = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
      ? 'image/png'
      : bytes[0] === 0xff && bytes[1] === 0xd8
        ? 'image/jpeg'
        : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP'
          ? 'image/webp'
          : '';
    if (!mime) throw new ApiError(502, 'invalid_provider_result', upstreamErrorDetail({ status: 502, payload }), source);
    return `data:${mime};base64,${row.b64_json}`;
  }
  if (typeof row?.url === 'string') {
    const url = new URL(row.url);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  }
  throw new ApiError(502, 'invalid_provider_result', upstreamErrorDetail({ status: 502, payload }), source);
}

function wait(milliseconds, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, milliseconds);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new ApiError(499, 'cancelled'));
      },
      { once: true },
    );
  });
}

async function callSiteProvider(job, images) {
  if (!GEMINI_API_KEY) throw new ApiError(503, 'provider_failed', '本站生图服务未配置凭据，请联系维护者。');
  const model = siteModel();
  const url = `${FLOW2API_BASE}/v1beta/models/${model}:generateContent`;
  const body = JSON.stringify(buildGeminiRequest({ prompt: job.prompt, size: job.size, images }));
  let captchaRetried = false;
  for (let attempt = 1; attempt <= 4; attempt++) {
    job.attempt = attempt;
    job.status = attempt === 1 ? 'generating' : 'retrying';
    job.updatedAt = Date.now();
    persistStatus(job, 'generating');
    let response;
    let fetchError = null;
    try {
      response = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.any([job.controller.signal, AbortSignal.timeout(300_000)]),
        redirect: 'error',
        headers: { 'x-goog-api-key': GEMINI_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
        body,
      });
    } catch (error) {
      if (job.controller.signal.aborted) throw error;
      fetchError = error;
      response = { ok: false, status: 502, statusText: '', text: async () => '' };
    }
    const { payload, text } = await readUpstream(response);
    if (response.ok) {
      const result = parseGeminiResult(payload);
      if (result) return result;
      throw new ApiError(502, 'provider_failed',
        upstreamErrorDetail({ status: 502, payload, text, secrets: [GEMINI_API_KEY] }), 'flow2api');
    }
    const status = Number(response.status) || 502;
    console.log(JSON.stringify({ event: 'site_provider_failed', status, attempt }));
    const detail = fetchError
      ? sanitizeUpstreamDetail(`${fetchError.name || 'Error'}: ${fetchError.message || fetchError}`, [GEMINI_API_KEY])
      : upstreamErrorDetail({ status, statusText: response.statusText, payload, text, secrets: [GEMINI_API_KEY] });
    // captcha 队列超时：等数秒自动重试 1 次（仍在闸门内串行），不重复扣额度。
    if (isCaptchaQueueTimeout(detail) && !captchaRetried && attempt < 4) {
      captchaRetried = true;
      await wait(CAPTCHA_RETRY_DELAY_MS, job.controller.signal);
      continue;
    }
    // 503 多为 token 池空/风控冷却，立即重试无益，直接透传上游原文返回。
    if (![502, 524].includes(status) || attempt >= 3)
      throw new ApiError(status, 'provider_failed', detail, 'flow2api');
    await wait(1_500 * 2 ** (attempt - 1) + Math.floor(Math.random() * 500), job.controller.signal);
  }
  throw new ApiError(502, 'provider_failed', 'HTTP 502', 'flow2api');
}

async function callProvider(job, images) {
  if (job.route === 'site') return callSiteProvider(job, images);
  if (job.route === 'local') {
    job.attempt = 1;
    job.status = 'generating';
    job.updatedAt = Date.now();
    persistStatus(job, 'generating');
    try {
      return await callLocalComfy({ base: COMFYUI_BASE, job, images });
    } catch (error) {
      if (job.controller.signal.aborted) throw error;
      if (error instanceof LocalProviderError)
        throw new ApiError(error.status, 'provider_failed', error.detail, 'local');
      throw error;
    }
  }
  const upstream = UPSTREAMS[job.route];
  for (let attempt = 1; attempt <= 3; attempt++) {
    job.attempt = attempt;
    job.status = attempt === 1 ? 'generating' : 'retrying';
    job.updatedAt = Date.now();
    persistStatus(job, 'generating');
    const form = new FormData();
    form.set('model', job.model);
    form.set('prompt', job.prompt);
    form.set('n', '1');
    form.set('size', job.size);
    form.set('quality', job.quality);
    images.forEach((image, index) =>
      form.append(
        'image[]',
        new Blob([image], { type: 'image/webp' }),
        `reference-${index + 1}.webp`,
      ),
    );

    let response;
    let fetchError = null;
    try {
      response = await fetch(upstream, {
        method: 'POST',
        signal: AbortSignal.any([job.controller.signal, AbortSignal.timeout(180_000)]),
        redirect: 'error',
        headers: { Authorization: `Bearer ${job.apiKey}`, Accept: 'application/json' },
        body: form,
      });
    } catch (error) {
      if (job.controller.signal.aborted) throw error;
      fetchError = error;
      response = { ok: false, status: 502, statusText: '', text: async () => '' };
    }
    const { payload, text } = await readUpstream(response);
    if (response.ok && !payload?.error) return resultFromPayload(payload, 'atomflow');
    const status = Number(response.status) || 502;
    const detail = fetchError
      ? sanitizeUpstreamDetail(`${fetchError.name || 'Error'}: ${fetchError.message || fetchError}`, [job.apiKey])
      : upstreamErrorDetail({ status, statusText: response.statusText, payload, text, secrets: [job.apiKey] });
    if (!RETRY_STATUSES.has(status) || attempt === 3)
      throw new ApiError(status, 'provider_failed', detail, 'atomflow');
    await wait(1_500 * 2 ** (attempt - 1) + Math.floor(Math.random() * 500), job.controller.signal);
  }
  throw new ApiError(502, 'provider_failed', 'HTTP 502', 'atomflow');
}

async function runJob(job) {
  let releaseSiteGate = null;
  try {
    job.status = 'preparing';
    job.updatedAt = Date.now();
    persistStatus(job, 'generating');
    const images = await prepareReferences(job);
    if (job.route === 'site' || job.route === 'local') {
      // 上游串行闸门：等待期间状态 queued（前端显示排队中），可取消。
      job.status = 'queued';
      job.updatedAt = Date.now();
      persistStatus(job, 'queued');
      try {
        releaseSiteGate = await (job.route === 'local' ? localGate : siteGate).acquire(job.controller.signal);
      } catch (error) {
        if (error instanceof GateError && error.code === 'queue_timeout')
          throw new ApiError(503, 'queue_timeout', '排队等待超时，请稍后重试。');
        throw error;
      }
    }
    job.result = await callProvider(job, images);
    job.status = 'succeeded';
    try { await store.saveResult(job.id, job.result); } catch { /* 历史落盘失败不影响本次结果 */ }
    persistStatus(job, 'succeeded');
  } catch (error) {
    if (job.controller.signal.aborted) {
      job.status = 'failed';
      job.error = { message: 'cancelled', status: 499, source: 'site' };
      persistStatus(job, 'cancelled', { errorCode: 'cancelled', errorDetail: '已取消生成。', errorSource: 'site', errorStatus: 499 });
    } else {
      const failure = error instanceof ApiError ? error : new ApiError(502, 'internal_error');
      job.status = 'failed';
      job.error = {
        message: failure.code,
        detail: failure.detail,
        status: failure.status,
        source: failure.source || 'site',
      };
      persistStatus(job, 'failed', {
        errorCode: failure.code,
        errorDetail: failure.detail || failure.code,
        errorSource: failure.source || 'site',
        errorStatus: failure.status,
      });
    }
  } finally {
    job.apiKey = '';
    job.references.forEach((reference) => {
      if (reference.type === 'upload') reference.buffer = Buffer.alloc(0);
    });
    job.updatedAt = Date.now();
    if (releaseSiteGate) releaseSiteGate();
    if (job.route !== 'site' && job.route !== 'local') activeAtomflow--;
    activeJobs--;
    drainQueue();
  }
}

function drainQueue() {
  // site job 直接进入 runJob 在闸门排队（状态 queued 可见/可取消）；
  // Atomflow 独立并发上限，不被 site 排队阻塞。
  for (let index = 0; index < queue.length;) {
    const job = queue[index];
    if (!job || job.controller.signal.aborted) { queue.splice(index, 1); continue; }
    if (job.route !== 'site' && job.route !== 'local' && activeAtomflow >= CONCURRENCY) { index++; continue; }
    queue.splice(index, 1);
    activeJobs++;
    if (job.route !== 'site' && job.route !== 'local') activeAtomflow++;
    void runJob(job);
  }
}

function bearerToken(request) {
  const auth = request.headers.authorization || '';
  return auth.startsWith('Bearer ') ? auth.slice(7) : '';
}
function tokenEquals(a, b) {
  if (!a || !b) return false;
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}
// 站点登录 token 与 MCP token 均可访问 /api/*（MCP 工具走同一套额度/历史）。
function requireSiteAuth(request) {
  const token = bearerToken(request);
  if (verifySiteToken(AUTH_SECRET, token) || tokenEquals(token, MCP_TOKEN)) return;
  throw new ApiError(401, 'login_required', '请先登录本站后再生成。');
}
function requireMcpAuth(request) {
  if (!MCP_TOKEN) throw new ApiError(503, 'mcp_unavailable', '远程 MCP 未配置 token。');
  if (!tokenEquals(bearerToken(request), MCP_TOKEN))
    throw new ApiError(401, 'mcp_unauthorized', 'MCP token 无效。');
}

const loginAttempts = new Map();
async function login(request, response) {
  const ip = String(request.headers['x-real-ip'] || request.socket.remoteAddress || '');
  const now = Date.now();
  const recent = (loginAttempts.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  if (recent.length >= 10) throw new ApiError(429, 'too_many_attempts', '登录尝试过多，请稍后再试。');
  const body = await readRequest(request);
  let password = '';
  try {
    password = JSON.parse(body.toString('utf8'))?.password || '';
  } catch {
    throw new ApiError(400, 'invalid_request');
  }
  if ((!SITE_PASSWORD && !SITE_PASSWORD_BCRYPT) || !AUTH_SECRET)
    throw new ApiError(503, 'login_unavailable', '本站登录未配置，请联系维护者。');
  const passwordOk = SITE_PASSWORD_BCRYPT
    ? typeof password === 'string' && password.length > 0 && bcrypt.compareSync(password, SITE_PASSWORD_BCRYPT)
    : passwordMatches(SITE_PASSWORD, password);
  if (!passwordOk) {
    recent.push(now);
    loginAttempts.set(ip, recent);
    throw new ApiError(401, 'invalid_password', '站点密码不正确。');
  }
  loginAttempts.delete(ip);
  json(response, 200, { token: signSiteToken(AUTH_SECRET), remaining: store.remaining(), dailyLimit: store.dailyLimit });
}

async function submitJob(request, response) {
  if (queue.length + activeJobs >= MAX_QUEUE) throw new ApiError(503, 'queue_full');
  requireSiteAuth(request);
  const contentType = request.headers['content-type'] || '';
  if (!/^multipart\/form-data;\s*boundary=/i.test(contentType))
    throw new ApiError(415, 'multipart_required');
  const body = await readRequest(request);
  const webRequest = new Request('http://localhost/api/jobs', {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body,
  });
  const form = await webRequest.formData().catch(() => {
    throw new ApiError(400, 'invalid_multipart');
  });
  const route = textField(form, 'route', 10);
  if (route !== 'site' && route !== 'local' && !(route in UPSTREAMS)) throw new ApiError(400, 'invalid_route');
  const providerKey = String(request.headers['x-provider-key'] || '');
  if (route !== 'site' && route !== 'local' && !/^[^\r\n]{1,8192}$/.test(providerKey))
    throw new ApiError(401, 'missing_provider_key', '请填写该服务的 API Key。');
  const model = textField(form, 'model', 100);
  const prompt = textField(form, 'prompt', 20_000);
  const size = textField(form, 'size', 30);
  const quality = textField(form, 'quality', 20);
  const categoryRaw = form.get('category');
  let category = typeof categoryRaw === 'string' ? categoryRaw.trim().slice(0, 40) : '';
  if (!['1024x1024', '1024x1536', '1536x1024', '2048x2048', 'auto'].includes(size))
    throw new ApiError(400, 'invalid_size');
  if (!['auto', 'low', 'medium', 'high'].includes(quality))
    throw new ApiError(400, 'invalid_quality');

  let manifest;
  try {
    manifest = JSON.parse(textField(form, 'references', 20_000));
  } catch {
    throw new ApiError(400, 'invalid_references');
  }
  if (!Array.isArray(manifest) || manifest.length > MAX_REFERENCES) // 空数组=纯文字生图
    throw new ApiError(400, 'invalid_references');
  const references = [];
  for (const entry of manifest) {
    if (!entry || !['pose', 'costume', 'character'].includes(entry.kind))
      throw new ApiError(400, 'invalid_reference');
    if (entry.type === 'url' && typeof entry.url === 'string') {
      references.push({ type: 'url', url: entry.url, kind: entry.kind, id: String(entry.id || '').slice(0, 200) });
      continue;
    }
    if (entry.type === 'upload' && typeof entry.field === 'string') {
      const file = form.get(entry.field);
      if (!file || typeof file === 'string' || !file.size || file.size > MAX_UPLOAD_BYTES)
        throw new ApiError(400, 'invalid_upload');
      references.push({
        type: 'upload',
        buffer: Buffer.from(new Uint8Array(await file.arrayBuffer())),
        kind: entry.kind,
        id: String(entry.id || '').slice(0, 200),
      });
      continue;
    }
    throw new ApiError(400, 'invalid_reference');
  }

  // 本地专属虚拟角色四方向标准模特图硬卡口：服务端不信任前端/MCP 自报，
  // 类别或定稿提示词签名命中时，只允许纯文字（零参考）+ route=local。
  const localFictionalModel =
    category === 'character-sheet-nsfw' ||
    /professional character model reference sheet of a fictional adult woman/i.test(prompt);
  if (localFictionalModel) {
    if (route !== 'local')
      throw new ApiError(400, 'local_only', '本地虚拟角色标准图只能走本地 RTX3060 通道，请先手动切换到本地生成；未自动切换。');
    if (references.length)
      throw new ApiError(400, 'text_only', '本地虚拟角色标准图只接受纯文字描述，不接受照片、素材图或角色库图片。');
    if (!/based only on this text description:/i.test(prompt))
      throw new ApiError(400, 'text_only', '本地虚拟角色标准图必须使用纯文字虚拟角色描述生成。');
    category = 'character-sheet-nsfw';
  }

  const id = randomUUID();
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  const job = {
    id,
    tokenHash: tokenHash(token),
    status: 'queued',
    attempt: 0,
    createdAt: now,
    updatedAt: now,
    apiKey: route === 'site' || route === 'local' ? '' : providerKey,
    route,
    model,
    prompt,
    size,
    quality,
    category,
    references,
    controller: new AbortController(),
  };
  if (route === 'site' && store.remaining() <= 0)
    throw new ApiError(429, 'daily_limit_reached', `今日本站生成额度已用完（每日 ${store.dailyLimit} 次），请明天再试或切换 OpenWego 免费生成。`);
  store.insert({
    id, route, model: route === 'site' ? siteModel() : route === 'local' ? localModelFor(category) : model, prompt, size, quality, category,
    refs: references.map((r) => ({ kind: r.kind, id: r.id || '', type: r.type })),
    createdAt: now,
  });
  jobs.set(id, job);
  queue.push(job);
  drainQueue();
  json(response, 202, { jobId: id, jobToken: token, status: 'queued', remaining: store.remaining() });
}

function jobRoute(request, response, id) {
  requireSiteAuth(request);
  const job = jobs.get(id);
  if (!job || !authorized(job, request.headers['x-job-token'] || ''))
    throw new ApiError(404, 'job_not_found');
  if (request.method === 'GET') return json(response, 200, jobPayload(job));
  if (request.method === 'DELETE') {
    if (!['succeeded', 'failed'].includes(job.status)) {
      const queueIndex = queue.indexOf(job);
      if (queueIndex >= 0) queue.splice(queueIndex, 1);
      job.controller.abort();
      job.status = 'failed';
      job.error = { message: 'cancelled', status: 499 };
      persistStatus(job, 'cancelled', { errorCode: 'cancelled', errorDetail: '已取消生成。' });
    }
    job.apiKey = '';
    job.updatedAt = Date.now();
    return json(response, 202, jobPayload(job));
  }
  throw new ApiError(405, 'method_not_allowed');
}

// --- MCP 素材库 + catalog 合并 + 远程 MCP ---
async function readJsonBody(request) {
  const body = await readRequest(request);
  try { return JSON.parse(body.toString('utf8') || '{}'); }
  catch { throw new ApiError(400, 'invalid_json'); }
}

function isPrivateHost(hostname) {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return true;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const a = Number(v4[1]);
    const b = Number(v4[2]);
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224;
  }
  return host.includes(':'); // IPv6 字面量一律拒绝，防 SSRF
}

async function fetchAssetImage(urlValue) {
  let url;
  try { url = new URL(urlValue); } catch { throw new ApiError(400, 'invalid_image_url'); }
  if (url.protocol !== 'https:' || url.username || url.password || isPrivateHost(url.hostname))
    throw new ApiError(400, 'invalid_image_url', '素材图片 URL 必须是公网 https 地址。');
  const response = await fetch(url, {
    signal: AbortSignal.timeout(45_000), redirect: 'follow',
    headers: { Accept: 'image/png,image/jpeg,image/webp' },
  }).catch(() => { throw new ApiError(502, 'image_unavailable', '素材图片下载失败。'); });
  if (!response.ok) throw new ApiError(502, 'image_unavailable', `素材图片下载失败 HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_UPLOAD_BYTES)
    throw new ApiError(413, 'image_too_large', '素材图片为空或超过 10MB。');
  return bytes;
}

async function validateAssetImage(bytes) {
  try {
    const metadata = await sharp(bytes, { animated: false, limitInputPixels: 40_000_000 }).metadata();
    const mime = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' }[metadata.format];
    if (!mime || !metadata.width || !metadata.height) throw new Error('unsupported');
    return { bytes, mime, width: metadata.width, height: metadata.height };
  } catch {
    throw new ApiError(400, 'invalid_image', '只支持 PNG、JPG、WebP 图片。');
  }
}

// 网页保存素材走 multipart：文本字段 + image 文件；JSON（image_url/base64）保留给 MCP。
async function readMultipartForm(request) {
  const contentType = request.headers['content-type'] || '';
  if (!/^multipart\/form-data;\s*boundary=/i.test(contentType)) return null;
  const body = await readRequest(request);
  const webRequest = new Request('http://localhost/api/assets', {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body,
  });
  return webRequest.formData().catch(() => {
    throw new ApiError(400, 'invalid_multipart');
  });
}

function formText(form, name) {
  const value = form.get(name);
  return typeof value === 'string' ? value : undefined;
}

async function assetInputFromRequest(request) {
  const form = await readMultipartForm(request);
  if (!form) {
    const body = await readJsonBody(request);
    return { fields: body, image: await assetImageFromBody(body) };
  }
  const file = form.get('image');
  let image = null;
  if (file && typeof file !== 'string' && file.size) {
    if (file.size > MAX_UPLOAD_BYTES)
      throw new ApiError(413, 'image_too_large', '素材图片超过 10MB。');
    image = await validateAssetImage(Buffer.from(new Uint8Array(await file.arrayBuffer())));
  }
  return {
    fields: {
      kind: formText(form, 'kind'),
      title: formText(form, 'title'),
      title_en: formText(form, 'title_en'),
      keywords: formText(form, 'keywords'),
      keywords_en: formText(form, 'keywords_en'),
      category: formText(form, 'category'),
      tags: formText(form, 'tags'),
      scope: formText(form, 'scope'),
      enabled: formText(form, 'enabled') === undefined
        ? undefined
        : formText(form, 'enabled') === 'true',
    },
    image,
  };
}

async function assetImageFromBody(body) {
  if (body.image_base64) {
    const bytes = Buffer.from(String(body.image_base64).replace(/^data:[^;]+;base64,/, ''), 'base64');
    if (!bytes.length || bytes.length > MAX_UPLOAD_BYTES)
      throw new ApiError(413, 'image_too_large', '素材图片为空或超过 10MB。');
    return validateAssetImage(bytes);
  }
  if (body.image_url) return validateAssetImage(await fetchAssetImage(body.image_url));
  return null;
}

function logAsset(action, id) {
  console.log(JSON.stringify({ event: 'asset_write', action, id, at: new Date().toISOString() }));
}

const catalogCache = new Map();
function mergedCatalog(name) {
  const preview = name === 'catalog-preview.json';
  const file = join(DIST_DIR, 'data', name);
  if (!existsSync(file)) throw new ApiError(404, 'catalog_not_found');
  const mtime = statSync(file).mtimeMs;
  const key = `${name}:${mtime}:${assetStore.version}`;
  const cached = catalogCache.get(name);
  if (cached?.key === key) return cached;
  const base = JSON.parse(readFileSync(file, 'utf8'));
  const merged = mergeCatalog(base, assetStore.enabledAssets(), { preview });
  const body = Buffer.from(JSON.stringify(merged));
  const entry = {
    key, body, gz: gzipSync(body),
    etag: `"${createHash('sha256').update(key).digest('hex').slice(0, 16)}"`,
  };
  catalogCache.set(name, entry);
  return entry;
}

function serveCatalog(request, response, name) {
  const entry = mergedCatalog(name);
  if (request.headers['if-none-match'] === entry.etag) {
    response.writeHead(304, { ETag: entry.etag, 'Cache-Control': 'no-cache' });
    return response.end();
  }
  const useGzip = /\bgzip\b/.test(request.headers['accept-encoding'] || '');
  response.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': useGzip ? entry.gz.length : entry.body.length,
    ...(useGzip ? { 'Content-Encoding': 'gzip' } : {}),
    ETag: entry.etag,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  return response.end(useGzip ? entry.gz : entry.body);
}

async function assetsRoute(request, response, url) {
  requireSiteAuth(request);
  if (request.method === 'GET' && url.pathname === '/api/assets') {
    return json(response, 200, {
      items: assetStore.list({
        kind: url.searchParams.get('kind') || undefined,
        keyword: url.searchParams.get('keyword') || undefined,
      }),
    });
  }
  if (request.method === 'POST' && url.pathname === '/api/assets') {
    const { fields: body, image } = await assetInputFromRequest(request);
    if (!image) throw new ApiError(400, 'image_required', '缺少素材图片（multipart image 文件、image_url 或 image_base64）。');
    let asset;
    try {
      asset = assetStore.add({
        kind: body.kind, title: body.title, titleEn: body.title_en,
        keywords: body.keywords, keywordsEn: body.keywords_en,
        category: body.category, tags: body.tags, image,
      });
    } catch (error) {
      throw new ApiError(400, error.message || 'invalid_asset');
    }
    logAsset('add', asset.id);
    return json(response, 201, asset);
  }
  const match = url.pathname.match(/^\/api\/assets\/(mcp-[0-9a-f-]{36})$/);
  if (!match) throw new ApiError(404, 'asset_not_found', '素材不存在。');
  const id = match[1];
  if (request.method === 'GET') {
    const asset = assetStore.get(id);
    if (!asset) throw new ApiError(404, 'asset_not_found', '素材不存在。');
    return json(response, 200, asset);
  }
  if (request.method === 'PATCH') {
    const { fields: body, image } = await assetInputFromRequest(request);
    let asset;
    try {
      asset = assetStore.update(id, {
        title: body.title, titleEn: body.title_en, keywords: body.keywords,
        keywordsEn: body.keywords_en, category: body.category, tags: body.tags,
        enabled: body.enabled, ...(image ? { image } : {}),
      });
    } catch (error) {
      throw new ApiError(400, error.message || 'invalid_asset');
    }
    if (!asset) throw new ApiError(404, 'asset_not_found', '素材不存在。');
    logAsset('update', id);
    return json(response, 200, asset);
  }
  if (request.method === 'DELETE') {
    const asset = assetStore.remove(id);
    if (!asset) throw new ApiError(404, 'asset_not_found', '素材不存在。');
    logAsset('remove', id);
    return json(response, 200, { ...asset, removed: true, note: '已下架（软删），可用 update_asset enabled=true 恢复。' });
  }
  throw new ApiError(405, 'method_not_allowed');
}

// --- 文字描述素材库 ---
function logDescription(action, id) {
  console.log(JSON.stringify({ event: 'description_write', action, id, at: new Date().toISOString() }));
}

async function analyzeDescription(request, response, { prompt, label } = {}) {
  requireSiteAuth(request);
  if (store.remaining() <= 0)
    throw new ApiError(429, 'daily_limit_reached', `今日本站额度已用完（每日 ${store.dailyLimit} 次），请明天再试。`);
  const { image } = await assetInputFromRequest(request);
  if (!image) throw new ApiError(400, 'image_required', '缺少图片（multipart image 文件、image_url 或 image_base64）。');
  const normalized = await normalizeImage(image.bytes);
  const id = randomUUID();
  const now = Date.now();
  store.insert({
    id, route: 'analyze', model: VISION_MODEL,
    prompt: label || '图片生成身材描述（分析）', size: 'auto', quality: 'auto',
    refs: [], createdAt: now,
  });
  try {
    store.updateStatus(id, 'generating');
    const text = await analyzeImage({
      imageBytes: normalized, mime: 'image/webp',
      baseUrl: VISION_BASE_URL, apiKey: VISION_API_KEY, model: VISION_MODEL,
      ...(prompt ? { prompt } : {}),
    });
    store.updateStatus(id, 'succeeded');
    return json(response, 200, { text, remaining: store.remaining(), dailyLimit: store.dailyLimit });
  } catch (error) {
    const failure = error instanceof DescribeError
      ? new ApiError(error.status, 'provider_failed', error.detail, error.source)
      : error instanceof ApiError ? error : new ApiError(502, 'internal_error');
    store.updateStatus(id, 'failed', {
      errorCode: failure.code, errorDetail: failure.detail || failure.code,
      errorSource: failure.source || 'site', errorStatus: failure.status,
    });
    throw failure;
  }
}

// 服装拆解：识别组件清单（magpie 视觉，计额度 1 次、失败回补，上游原文透传）。
async function analyzeCostumeComponents(request, response) {
  requireSiteAuth(request);
  if (store.remaining() <= 0)
    throw new ApiError(429, 'daily_limit_reached', `今日本站额度已用完（每日 ${store.dailyLimit} 次），请明天再试。`);
  const { fields, image } = await assetInputFromRequest(request);
  if (!image) throw new ApiError(400, 'image_required', '缺少图片（multipart image 文件、image_url 或 image_base64）。');
  const scope = normalizeCostumeScope(fields?.scope);
  const scoped = costumeScopeActive(scope);
  const normalized = await normalizeImage(image.bytes);
  const id = randomUUID();
  const now = Date.now();
  store.insert({
    id, route: 'analyze', model: VISION_MODEL,
    prompt: scoped
      ? `服装拆解：按范围识别组件（${[...scope.categories, scope.text].filter(Boolean).join('；')}）`
      : '服装拆解：识别组件清单（分析）',
    size: 'auto', quality: 'auto',
    refs: [], createdAt: now,
  });
  try {
    store.updateStatus(id, 'generating');
    const text = await analyzeImage({
      imageBytes: normalized, mime: 'image/webp',
      baseUrl: VISION_BASE_URL, apiKey: VISION_API_KEY, model: VISION_MODEL,
      prompt: buildCostumeComponentsPrompt(scope),
    });
    const components = filterComponentsByScope(parseCostumeComponents(text), scope);
    if (!components.length && !scoped)
      throw new ApiError(502, 'components_not_found', '未能从图中识别出服装组件，请换一张更清晰的服装图重试。');
    // 指定范围未找到：识别本身成功，返回空清单（计 1 次），前端提示并可手动添加。
    store.updateStatus(id, 'succeeded');
    return json(response, 200, {
      components, scope, notFound: scoped && !components.length,
      remaining: store.remaining(), dailyLimit: store.dailyLimit,
    });
  } catch (error) {
    const failure = error instanceof DescribeError
      ? new ApiError(error.status, 'provider_failed', error.detail, error.source)
      : error instanceof ApiError ? error : new ApiError(502, 'internal_error');
    store.updateStatus(id, 'failed', {
      errorCode: failure.code, errorDetail: failure.detail || failure.code,
      errorSource: failure.source || 'site', errorStatus: failure.status,
    });
    throw failure;
  }
}

// 面部特写裁切（角色工坊双参考，MCP 用）：服务端裁切放大 1024，不计额度。
async function faceCrop(request, response) {
  requireSiteAuth(request);
  const { fields, image } = await assetInputFromRequest(request);
  if (!image) throw new ApiError(400, 'image_required', '缺少图片（multipart image 文件、image_url 或 image_base64）。');
  const clamp = (value, fallback, min, max) => {
    const num = Number(value);
    return Number.isFinite(num) ? Math.min(max, Math.max(min, num)) : fallback;
  };
  const centerX = clamp(fields?.center_x, 0.5, 0, 1);
  const centerY = clamp(fields?.center_y, 0.28, 0, 1);
  const sizeRatio = clamp(fields?.size, 0.5, 0.05, 1);
  try {
    const oriented = await sharp(image.bytes, { animated: false, limitInputPixels: 40_000_000 }).rotate().toBuffer();
    const meta = await sharp(oriented).metadata();
    if (!meta.width || !meta.height) throw new Error('unsupported');
    const side = Math.max(16, Math.min(meta.width, meta.height, Math.round(sizeRatio * meta.width)));
    const left = Math.round(Math.min(Math.max(0, centerX * meta.width - side / 2), meta.width - side));
    const top = Math.round(Math.min(Math.max(0, centerY * meta.height - side / 2), meta.height - side));
    const bytes = await sharp(oriented)
      .extract({ left, top, width: side, height: side })
      .resize(1024, 1024)
      .jpeg({ quality: 92 })
      .toBuffer();
    return json(response, 200, { image_base64: bytes.toString('base64'), mime: 'image/jpeg', width: 1024, height: 1024 });
  } catch {
    throw new ApiError(400, 'invalid_reference_image', '面部裁切失败：图片无法解析。');
  }
}

async function descriptionsRoute(request, response, url) {
  if (request.method === 'POST' && url.pathname === '/api/descriptions/analyze')
    return analyzeDescription(request, response);
  requireSiteAuth(request);
  if (request.method === 'GET' && url.pathname === '/api/descriptions') {
    return json(response, 200, {
      items: descriptionStore.list({
        keyword: url.searchParams.get('keyword') || undefined,
        category: url.searchParams.get('category') || undefined,
        includeDisabled: url.searchParams.get('include_disabled') !== 'false',
      }),
      categories: descriptionStore.categories(),
    });
  }
  if (request.method === 'POST' && url.pathname === '/api/descriptions') {
    const body = await readJsonBody(request);
    let item;
    try {
      item = descriptionStore.add({
        title: body.title, keywords: body.keywords, category: body.category,
        tags: body.tags, text: body.text,
      });
    } catch (error) {
      throw new ApiError(400, error.message || 'invalid_description');
    }
    logDescription('add', item.id);
    return json(response, 201, item);
  }
  const match = url.pathname.match(/^\/api\/descriptions\/(desc-[0-9a-f-]{36})$/);
  if (!match) throw new ApiError(404, 'description_not_found', '描述不存在。');
  const id = match[1];
  if (request.method === 'GET') {
    const item = descriptionStore.get(id);
    if (!item) throw new ApiError(404, 'description_not_found', '描述不存在。');
    return json(response, 200, item);
  }
  if (request.method === 'PATCH') {
    const body = await readJsonBody(request);
    let item;
    try {
      item = descriptionStore.update(id, {
        title: body.title, keywords: body.keywords, category: body.category,
        tags: body.tags, text: body.text, enabled: body.enabled,
      });
    } catch (error) {
      throw new ApiError(400, error.message || 'invalid_description');
    }
    if (!item) throw new ApiError(404, 'description_not_found', '描述不存在。');
    logDescription('update', id);
    return json(response, 200, item);
  }
  if (request.method === 'DELETE') {
    const item = descriptionStore.remove(id);
    if (!item) throw new ApiError(404, 'description_not_found', '描述不存在。');
    logDescription('remove', id);
    return json(response, 200, { ...item, removed: true, note: '已下架（软删），可用 update enabled=true 恢复。' });
  }
  throw new ApiError(405, 'method_not_allowed');
}

async function mcpRoute(request, response) {
  requireMcpAuth(request);
  if (request.method !== 'POST')
    throw new ApiError(405, 'method_not_allowed', '远程 MCP 只接受 POST JSON-RPC。');
  const body = await readJsonBody(request);
  // 工具核心以 HTTP 客户端方式回调本机 API，鉴权用同一 MCP token；不允许本地路径。
  const caller = createToolCaller({
    baseUrl: `http://127.0.0.1:${PORT}`,
    displayBaseUrl: `${request.headers['x-forwarded-proto'] || 'http'}://${request.headers.host || '127.0.0.1'}`,
    token: MCP_TOKEN,
    allowLocalFiles: false,
  });
  const messages = Array.isArray(body) ? body : [body];
  const replies = [];
  for (const message of messages) {
    const reply = await handleMcpMessage(message, caller);
    if (reply) replies.push(reply);
  }
  if (!replies.length) {
    response.writeHead(202, { 'Cache-Control': 'no-store' });
    return response.end();
  }
  return json(response, 200, Array.isArray(body) ? replies : replies[0]);
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url || '/', 'http://localhost');
    if (request.method === 'GET' && ['/healthz', '/api/healthz'].includes(url.pathname))
      return json(response, 200, { ok: true, queue: queue.length, active: activeJobs });
    if (request.method === 'POST' && url.pathname === '/api/login')
      return await login(request, response);
    if (request.method === 'POST' && url.pathname === '/api/jobs')
      return await submitJob(request, response);
    if (request.method === 'GET' && url.pathname === '/api/local-status') {
      requireSiteAuth(request);
      return json(response, 200, await checkLocalOnline(COMFYUI_BASE));
    }
    if (request.method === 'GET' && url.pathname === '/api/stats') {
      requireSiteAuth(request);
      return json(response, 200, store.stats());
    }
    if (request.method === 'GET' && url.pathname === '/api/history/export') {
      requireSiteAuth(request);
      return json(response, 200, store.exportAll());
    }
    if (request.method === 'GET' && url.pathname === '/api/history') {
      requireSiteAuth(request);
      return json(response, 200, store.list({
        page: Number(url.searchParams.get('page') || 1),
        limit: Number(url.searchParams.get('limit') || 20),
        status: url.searchParams.get('status') || '',
        category: url.searchParams.get('category') || '',
      }));
    }
    const historyMatch = url.pathname.match(/^\/api\/history\/([0-9a-f-]{36})(\/image)?$/i);
    if (historyMatch) {
      requireSiteAuth(request);
      const [, historyId, imageSuffix] = historyMatch;
      if (request.method === 'GET' && imageSuffix) {
        const image = store.image(historyId);
        if (!image) throw new ApiError(404, 'history_image_not_found', '历史图片不存在。');
        if (image.url) {
          response.writeHead(302, { Location: image.url, 'Cache-Control': 'private, no-store' });
          return response.end();
        }
        response.writeHead(200, {
          'Content-Type': image.mime,
          'Content-Length': image.bytes.length,
          'Cache-Control': 'private, max-age=3600',
          'X-Content-Type-Options': 'nosniff',
        });
        return response.end(image.bytes);
      }
      if (request.method === 'DELETE' && !imageSuffix) {
        if (!store.delete(historyId)) throw new ApiError(404, 'history_not_found', '历史记录不存在。');
        return json(response, 200, { ok: true });
      }
      throw new ApiError(405, 'method_not_allowed');
    }
    if (url.pathname === '/mcp') return await mcpRoute(request, response);
    if (request.method === 'GET' && url.pathname === '/data/catalog.json')
      return serveCatalog(request, response, 'catalog.json');
    if (request.method === 'GET' && url.pathname === '/data/catalog-preview.json')
      return serveCatalog(request, response, 'catalog-preview.json');
    const assetImageMatch = url.pathname.match(/^\/api\/assets\/(mcp-[0-9a-f-]{36})\/image$/);
    if (request.method === 'GET' && assetImageMatch) {
      const image = assetStore.image(assetImageMatch[1]);
      let allowed = Boolean(image?.enabled);
      if (image && !allowed) { try { requireSiteAuth(request); allowed = true; } catch { allowed = false; } }
      if (!image || !allowed)
        throw new ApiError(404, 'asset_image_not_found', '素材图片不存在。');
      response.writeHead(200, {
        'Content-Type': image.mime,
        'Content-Length': image.bytes.length,
        'Cache-Control': image.enabled ? 'public, max-age=3600' : 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      return response.end(image.bytes);
    }
    if (url.pathname.startsWith('/api/assets')) return await assetsRoute(request, response, url);
    if (url.pathname.startsWith('/api/descriptions')) return await descriptionsRoute(request, response, url);
    if (request.method === 'POST' && url.pathname === '/api/costume-components/analyze')
      return await analyzeCostumeComponents(request, response);
    if (request.method === 'POST' && url.pathname === '/api/face-crop')
      return await faceCrop(request, response);
    if (request.method === 'POST' && url.pathname === '/api/character-profile/analyze')
      return await analyzeDescription(request, response, {
        prompt: CHARACTER_PROFILE_PROMPT,
        label: '角色工坊：面部与身材特征分析',
      });
    const historyOneMatch = url.pathname.match(/^\/api\/history\/([0-9a-f-]{36})$/i);
    if (request.method === 'GET' && historyOneMatch) {
      requireSiteAuth(request);
      const row = store.get(historyOneMatch[1]);
      if (!row) throw new ApiError(404, 'history_not_found', '历史记录不存在。');
      return json(response, 200, store.rowToItem(row));
    }
    const match = url.pathname.match(/^\/api\/jobs\/([0-9a-f-]{36})$/i);
    if (match) return jobRoute(request, response, match[1]);
    throw new ApiError(404, 'not_found');
  } catch (error) {
    const failure = error instanceof ApiError ? error : new ApiError(500, 'internal_error');
    json(response, failure.status, {
      error: {
        message: failure.code,
        ...(failure.detail ? { detail: failure.detail } : {}),
        source: failure.source || 'site',
        status: failure.status,
      },
    });
  }
});

server.requestTimeout = 330_000; // MCP wait 轮询长生成
server.headersTimeout = 15_000;
server.listen(PORT, '127.0.0.1', () => {
  console.log(JSON.stringify({ event: 'server_started', port: PORT }));
});

setInterval(() => { try { store.cleanup(); } catch { /* 清理失败下轮再试 */ } }, 24 * 60 * 60 * 1000).unref();

setInterval(() => {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, job] of jobs)
    if (job.updatedAt < cutoff && ['succeeded', 'failed'].includes(job.status)) jobs.delete(id);
}, 60_000).unref();

for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, () => server.close(() => process.exit(0)));
