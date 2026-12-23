import { readImageResponse } from './image-diagnostics';
import type { Kind, Lang, Reference, Variant } from './types';
import { isDepthVariant, poseDepthOrigin } from './pose-depth';
import { isLocalReferenceAsset } from './custom-assets';
import { atomflowRoute, imageRequestEndpoint } from './image-transport';
import { isStandardCharacterText, standardCharacterDeclaration } from './workshops';
import { dimensionPrompt } from './dimension';
import type { DimensionMode } from './dimension';
export { dimensionPrompt, loadDimensionMode, saveDimensionMode, DIMENSION_KEY } from './dimension';
export type { DimensionMode } from './dimension';
import { generateWithJobApi } from './image-job-transport';
import { notifyTaskFinished } from './notifications';
import type { JobPhase } from './image-job-transport';
export type { JobPhase };

export interface ImageConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  size: string;
  quality: 'auto' | 'low' | 'medium' | 'high';
  rememberKey: boolean;
}
export type ImageService = 'site' | 'local' | 'openwego' | 'atomflow';
export interface ImageConfigState {
  activeService: ImageService;
  configs: Record<ImageService, ImageConfig>;
}
interface ReferenceDetails {
  title: Reference['title'];
  keywords: Reference['keywords'];
  variant: Variant;
  tags?: string[];
}
export interface GalleryImageReference extends ReferenceDetails {
  kind: Kind;
}
export interface UploadedImageReference extends ReferenceDetails {
  kind: Kind;
  file: File;
}
export type ImageReference = GalleryImageReference | UploadedImageReference;
export interface GenerationJob {
  model: string;
  references: ImageReference[];
  prompt: string;
  status: 'loading' | 'error' | 'success' | 'cancelled';
  result?: string;
  error?: string;
  size?: string;
  quality?: ImageConfig['quality'];
  restored?: boolean;
}

const SETTINGS_KEY = 'opc-image-settings';
const SESSION_KEY = 'opc-image-session-key';
const SESSION_KEYS: Record<ImageService, string> = {
  site: 'opc-image-session-key-site',
  local: 'opc-image-session-key-local',
  openwego: 'opc-image-session-key-openwego',
  atomflow: 'opc-image-session-key-atomflow',
};
export const SITE_TOKEN_KEY = 'opc-site-token';
export const SITE_BASE_URL = 'https://opc-site.local';
export const LOCAL_BASE_URL = 'https://opc-local.local';
export function getSiteToken(): string {
  try { return localStorage.getItem(SITE_TOKEN_KEY) || ''; } catch { return ''; }
}
// 统一鉴权读取：本站登录 token 优先，其次本站服务配置里填的 Token/API Key。
export function resolveAuthToken(siteToken: string, configApiKey: string): string {
  return siteToken.trim() || configApiKey.trim();
}
export function getAuthToken(): string {
  try {
    return resolveAuthToken(getSiteToken(), loadImageConfigState().configs.site.apiKey || '');
  } catch {
    return getSiteToken();
  }
}
export class AuthError extends Error {
  constructor(public code: string, message = '') { super(message); }
}
// 401 且本地有 token = token 无效/过期；本地无 token = 未登录。
export function authErrorCode(status: number, hadToken: boolean): string {
  if (status !== 401) return '';
  return hadToken ? 'token_invalid' : 'login_required';
}
// 粘贴 Token 登录：调 /api/stats 验证，成功存为本站 token 并返回用量。
export async function verifySiteToken(
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ remaining: number; dailyLimit: number }> {
  const value = token.trim();
  if (!value) throw new AuthError('login_required');
  const base = (import.meta.env.VITE_IMAGE_JOB_API_URL || '/api').replace(/\/+$/, '');
  const response = await fetchImpl(`${base}/stats`, {
    headers: { Authorization: `Bearer ${value}` },
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = payload?.error?.detail || payload?.error?.message || `HTTP ${response.status}`;
    throw new AuthError(authErrorCode(response.status, true) || 'verify_failed', detail);
  }
  setSiteToken(value);
  return payload;
}
export function setSiteToken(token: string) {
  try {
    if (token) localStorage.setItem(SITE_TOKEN_KEY, token);
    else localStorage.removeItem(SITE_TOKEN_KEY);
  } catch { /* storage unavailable */ }
}
export async function loginSite(password: string): Promise<string> {
  const base = (import.meta.env.VITE_IMAGE_JOB_API_URL || '/api').replace(/\/+$/, '');
  const response = await fetch(`${base}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || typeof payload?.token !== 'string')
    throw new ImageGenerationError('providerFailed', payload?.error?.detail || `HTTP ${response.status}`);
  setSiteToken(payload.token);
  return payload.token;
}
// 本地 RTX3060 在线状态（经本站后端探测 tailnet ComfyUI）。
export async function fetchLocalStatus(): Promise<{ online: boolean; device?: string }> {
  const base = (import.meta.env.VITE_IMAGE_JOB_API_URL || '/api').replace(/\/+$/, '');
  const token = getAuthToken();
  const response = await fetch(`${base}/local-status`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
export const imageServicePresets = {
  site: {
    baseUrl: SITE_BASE_URL,
    model: 'nano-banana-3',
    size: '1024x1536',
    quality: 'auto',
  },
  local: {
    baseUrl: LOCAL_BASE_URL,
    model: 'prism-q-qwen-image-2.1-turbo-compact',
    size: '1024x1536',
    quality: 'auto',
  },
  openwego: {
    baseUrl: 'https://openwego.com',
    model: 'open-image-v2',
    size: '1024x1536',
    quality: 'auto',
  },
  atomflow: {
    baseUrl: 'https://atomflow.vip',
    model: 'gpt-image-2.6-sunburst',
    size: '1024x1536',
    quality: 'auto',
  },
} as const satisfies Record<
  ImageService,
  Pick<ImageConfig, 'baseUrl' | 'model' | 'size' | 'quality'>
>;
export const defaultImageConfig: ImageConfig = {
  ...imageServicePresets.openwego,
  apiKey: '',
  rememberKey: true,
};
export const imageSizes = ['1024x1024', '1024x1536', '1536x1024', '2048x2048', 'auto'];
export const openWegoImageSizes = ['1024x1024', '1024x1536', '1536x1024'];

function defaultConfigForService(service: ImageService): ImageConfig {
  return {
    ...defaultImageConfig,
    ...imageServicePresets[service],
    apiKey: '',
  };
}

export function imageEndpoint(baseUrl: string): string {
  const url = new URL(baseUrl.trim());
  const loopback = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (
    !(url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error('invalidEndpoint');
  let pathname = url.pathname.replace(/\/+$/, '').replace(/\/images\/(edits|generations)$/, '');
  if (!pathname.endsWith('/v1')) pathname += '/v1';
  return `${url.origin}${pathname}/images/edits`;
}

export function normalizeImageConfig(config: ImageConfig): ImageConfig {
  const endpoint = imageEndpoint(config.baseUrl);
  const apiKey = config.apiKey.trim();
  const model = config.model.trim();
  // 本站/本地服务用站点登录 token 鉴权，apiKey 可为空。
  const host = new URL(endpoint).hostname;
  const keyOptional = host === 'opc-site.local' || host === 'opc-local.local';
  if ((!apiKey && !keyOptional) || !model || /[\r\n]/.test(config.apiKey)) throw Error('missingConfig');
  if (
    !imageSizes.includes(config.size) ||
    !['auto', 'low', 'medium', 'high'].includes(config.quality)
  )
    throw Error('invalidConfig');
  return {
    ...config,
    baseUrl: endpoint.replace(/\/images\/edits$/, ''),
    apiKey,
    model,
  };
}

export function imageServiceForConfig(config: ImageConfig): ImageService {
  try {
    const endpoint = imageEndpoint(config.baseUrl);
    if (new URL(endpoint).hostname === 'opc-site.local') return 'site';
    if (new URL(endpoint).hostname === 'opc-local.local') return 'local';
    if (endpoint === 'https://openwego.com/v1/images/edits') return 'openwego';
    return 'atomflow';
  } catch {
    return 'atomflow';
  }
}

export function imageConfigReady(config: ImageConfig): boolean {
  try {
    normalizeImageConfig(config);
    return true;
  } catch {
    return false;
  }
}

export function imageSizesForConfig(config: ImageConfig): string[] {
  return imageServiceForConfig(config) === 'openwego' ? openWegoImageSizes : imageSizes;
}

function configFromStorage(
  service: ImageService,
  saved: Partial<ImageConfig> | null | undefined,
  legacySessionKey = '',
): ImageConfig {
  const fallback = defaultConfigForService(service);
  if (!saved || typeof saved.baseUrl !== 'string' || typeof saved.model !== 'string')
    return fallback;
  try {
    const rememberKey = saved.rememberKey === true;
    const storedKey = rememberKey
      ? saved.apiKey
      : sessionStorage.getItem(SESSION_KEYS[service]) || legacySessionKey;
    const model =
      service === 'atomflow' && (saved.model === 'gpt-image-2' || saved.model.startsWith('grok-'))
        ? imageServicePresets.atomflow.model
        : saved.model;
    const candidate: ImageConfig = {
      ...fallback,
      ...saved,
      model,
      rememberKey,
      apiKey: typeof storedKey === 'string' ? storedKey : '',
    };
    normalizeImageConfig({ ...candidate, apiKey: candidate.apiKey || 'validation-only' });
    return candidate;
  } catch {
    return fallback;
  }
}

export function loadImageConfigState(): ImageConfigState {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    if (saved?.version === 2 && saved.services && typeof saved.services === 'object') {
      const activeService: ImageService =
        saved.activeService === 'atomflow' || saved.activeService === 'openwego' || saved.activeService === 'local'
          ? saved.activeService
          : 'site';
      return {
        activeService,
        configs: {
          site: configFromStorage('site', saved.services.site),
          local: configFromStorage('local', saved.services.local),
          openwego: configFromStorage('openwego', saved.services.openwego),
          atomflow: configFromStorage('atomflow', saved.services.atomflow),
        },
      };
    }
    if (!saved || typeof saved.baseUrl !== 'string' || typeof saved.model !== 'string') {
      return {
        activeService: 'site',
        configs: {
          site: defaultConfigForService('site'),
          local: defaultConfigForService('local'),
          openwego: defaultConfigForService('openwego'),
          atomflow: defaultConfigForService('atomflow'),
        },
      };
    }
    const activeService = imageServiceForConfig({ ...defaultImageConfig, ...saved });
    const legacySessionKey = sessionStorage.getItem(SESSION_KEY) || '';
    const configs = {
      site: defaultConfigForService('site'),
      local: defaultConfigForService('local'),
      openwego: defaultConfigForService('openwego'),
      atomflow: defaultConfigForService('atomflow'),
    };
    configs[activeService] = configFromStorage(activeService, saved, legacySessionKey);
    return { activeService, configs };
  } catch {
    return {
      activeService: 'site',
      configs: {
        site: defaultConfigForService('site'),
        local: defaultConfigForService('local'),
        openwego: defaultConfigForService('openwego'),
        atomflow: defaultConfigForService('atomflow'),
      },
    };
  }
}

export function loadImageConfig(): ImageConfig {
  const state = loadImageConfigState();
  return state.configs[state.activeService];
}

export function saveImageConfigState(
  configs: Record<ImageService, ImageConfig>,
  activeService: ImageService,
): ImageConfig {
  normalizeImageConfig(configs[activeService]);
  const normalized = Object.fromEntries(
    (['site', 'local', 'openwego', 'atomflow'] as const).map((service) => {
      const apiKey = configs[service].apiKey.trim();
      const valid = normalizeImageConfig({
        ...configs[service],
        apiKey: apiKey || 'validation-only',
      });
      return [service, { ...valid, apiKey }];
    }),
  ) as Record<ImageService, ImageConfig>;
  const services = Object.fromEntries(
    (['site', 'local', 'openwego', 'atomflow'] as const).map((service) => {
      const { apiKey, ...settings } = normalized[service];
      return [service, { ...settings, ...(settings.rememberKey && apiKey ? { apiKey } : {}) }];
    }),
  );
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({ version: 2, activeService, services }));
  for (const service of ['site', 'local', 'openwego', 'atomflow'] as const) {
    const config = normalized[service];
    if (config.rememberKey || !config.apiKey) sessionStorage.removeItem(SESSION_KEYS[service]);
    else sessionStorage.setItem(SESSION_KEYS[service], config.apiKey);
  }
  sessionStorage.removeItem(SESSION_KEY);
  return normalized[activeService];
}

export function saveImageConfig(config: ImageConfig): ImageConfig {
  const state = loadImageConfigState();
  const activeService = imageServiceForConfig(config);
  state.configs[activeService] = config;
  return saveImageConfigState(state.configs, activeService);
}

export function clearImageConfig() {
  localStorage.removeItem(SETTINGS_KEY);
  sessionStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(SESSION_KEYS.site);
  sessionStorage.removeItem(SESSION_KEYS.local);
  sessionStorage.removeItem(SESSION_KEYS.openwego);
  sessionStorage.removeItem(SESSION_KEYS.atomflow);
  setSiteToken('');
}

export function isStandardCharacterReference(ref: ImageReference): boolean {
  if (ref.kind !== 'character') return false;
  return isStandardCharacterText(
    [ref.title.zh, ref.title.en, ref.keywords.zh, ref.keywords.en, ...(ref.tags || [])].join(' '),
  );
}

export function referencePrompt(references: ImageReference[], lang: Lang, dimension: DimensionMode = 'real'): string {
  const hasCharacter = references.some((ref) => ref.kind === 'character');
  const roles = {
    pose: {
      zh: '仅采用此图当前展示的动作与单一观察角度。保持头部朝向、肩胯方向、肘腕位置、手势、腿部弯曲及遮挡关系，不擅自把双手移到身后。取景范围跟随此图。此图人偶/模特的身材比例不决定成图人物身材，身材以人物参考或用户描述为准。',
      en: "Use only the pose and single viewpoint shown in this image. Preserve head direction, shoulder and hip orientation, elbows, wrists, hand gestures, bent legs and occlusion. Do not move the hands behind the back unless shown. Match this image's framing. The mannequin/model body proportions in this image do not define the final person's body; body shape follows the person reference or the user description.",
    },
    costume: {
      zh: '仅提取可见服饰、鞋履及配饰的款式、颜色、材质、版型松紧与穿戴方式，穿到同一个人物身上；不增删单品、不改款、不改色、不把宽松改修身或把修身改宽松，服装贴合程度随成图人物身材自然呈现；不复制陈列布局、空白间距或隐形人台外观，也不迁移服装模特的身材。',
      en: 'Transfer only the visible garments, footwear and accessories, including design, colors, materials, fit/looseness and placement, onto the same person. Do not add or remove pieces, redesign or recolor them, or change a loose fit to slim or vice versa; how the clothing sits follows the final person\'s body naturally. Do not copy the product arrangement, empty spacing or ghost-mannequin appearance, and do not transfer the outfit model\'s body shape.',
    },
    character: {
      zh: '保留此人物的身份、五官、脸型、发型发色、妆容、肤色、身材比例与丰满/纤细程度，原样呈现（画风不跟随参考图，严格按画风强制要求），禁止纤细化、美化归一或改变胸腰臀比例；不复制人物参考的动作、服饰或头像裁切，不额外生成头像或其他视角。',
      en: "Preserve this person's identity, facial features, face shape, hairstyle, hair color, makeup, skin tone, body proportions and fullness/slimness exactly as shown (art style does not follow the reference; follow the mandatory style rule). Do not slim, beautify-normalize, or change bust-waist-hip proportions. Do not copy this reference's pose, clothing or portrait crop, or add separate portraits or other views.",
    },
  };
  const details = references
    .map((ref, index) => {
      // Catalog keywords describe discovery and batches, not generation instructions.
      const detail =
        lang === 'zh'
          ? `参考图 ${index + 1}（${ref.kind === 'pose' ? '姿势' : ref.kind === 'costume' ? '服装' : '人物'}）：${roles[ref.kind].zh}`
          : `Reference ${index + 1} (${ref.kind}): ${roles[ref.kind].en}`;
      if (ref.kind === 'character' && isStandardCharacterReference(ref))
        return `${detail} ${standardCharacterDeclaration(lang)}`;
      if (ref.kind !== 'pose' || !isDepthVariant(ref.variant)) return detail;
      return `${detail} ${
        lang === 'zh'
          ? '此图为深度图，越亮越靠近镜头。仅参考动作、透视与遮挡关系，不复制灰度、深色背景或人偶外观。'
          : 'This is a depth map: brighter areas are closer to the camera. Use only its pose, perspective and occlusion; do not copy the grayscale, dark background or mannequin appearance.'
      }`;
    })
    .join('\n');
  const output =
    lang === 'zh'
      ? '最终输出只有一张连续画面、一个人物、一个选定视角。禁止多面板、分栏、分镜、角色设定页、局部特写插图、其他角度附图或重复人物。所有参考信息融合到这一个人物中。'
      : 'Final output: one continuous scene, one person and one selected viewpoint only. No panels, columns, storyboards, character sheets, inset close-ups, additional-angle images or repeated people. Combine all references into that one person.';
  const dim = dimensionPrompt(dimension, lang);
  const body = hasCharacter
    ? lang === 'zh'
      ? `结合所附参考图创作一幅完整的人物图。人物参考决定身份：保留其五官、脸型、发型发色、肤色与体型比例；姿势参考只决定动作、重心与观察角度，不迁移人偶线条和关节；服装参考只决定穿搭、颜色、版型与材质，不迁移服装模特的脸和站姿。让服装随动作自然形变，人物完整着装；背景与光线以用户补充描述为准，未指定时用简洁中性背景，不添加文字或水印，不制作拼贴或对照图。未被参考图或用户描述指定的特征不要发明或归一化。\n${details}\n${output}`
      : `Create one complete character image from the attached references. Use the character reference for identity, preserving the face, hairstyle, hair color, skin tone and body proportions. Use the pose reference only for gesture, balance and viewpoint, without mannequin lines or joints. Use the costume reference only for outfit, colors, garment shape and materials, without copying the outfit model's face or stance. Make clothing drape naturally with the pose. Keep the character fully clothed. Background and lighting follow the user description; if unspecified, use a simple neutral background. No text, watermark, collage or comparison layout. Do not invent or normalize any feature not specified by the references or the user.\n${details}\n${output}`
    : lang === 'zh'
      ? `结合所附参考图创作一幅完整的人物图。遵循姿势参考的动作与重心，保留服装参考的穿搭、版型与材质细节；人物面部与身材以用户补充描述为准，未指定时采用自然匀称的比例，不要默认纤细模特身材、不要美化归一。人物完整着装；背景以用户描述为准，未指定时简洁中性。不添加文字或水印，未指定的特征不要发明。\n${details}\n${output}`
      : `Create one complete character image from the attached references. Follow the pose and balance of the pose reference and the outfit, fit and material details of the costume reference. Face and body shape follow the user description; if unspecified, use natural balanced proportions — do not default to a slim model body or beautify-normalize. Keep the character fully clothed; background follows the user description, simple and neutral if unspecified. No text or watermark. Do not invent unspecified features.\n${details}\n${output}`;
  return `${dim}\n${body}\n${dim}`;
}

export function generationErrorCodeForStatus(_status: number, detail = ''): string {
  if (detail.includes('reference_host_not_allowed')) return 'referenceHostNotAllowed';
  return 'upstreamFailed';
}

export class ImageGenerationError extends Error {
  constructor(
    public code: string,
    message = '',
    public source = '',
    public status = 0,
  ) {
    super(message);
  }
}

const UPSTREAM_LABELS: Record<string, string> = {
  flow2api: 'flow2api',
  atomflow: 'Atomflow',
  openwego: 'OpenWego',
  local: '本地 RTX3060',
};

// 上游错误直接展示来源+状态+原文；本站错误标明本站。summary 为本地文案兜底。
export function formatGenerationError(lang: Lang, error: unknown, summary: string): string {
  if (error instanceof ImageGenerationError && error.code === 'upstreamFailed') {
    const label = UPSTREAM_LABELS[error.source] || error.source || (lang === 'zh' ? '上游' : 'Upstream');
    const head =
      lang === 'zh'
        ? `${label} 上游错误${error.status ? ` HTTP ${error.status}` : ''}`
        : `${label} upstream error${error.status ? ` HTTP ${error.status}` : ''}`;
    return error.message ? `${head}${lang === 'zh' ? '：' : ': '}${error.message}` : head;
  }
  const detail = error instanceof ImageGenerationError ? error.message : '';
  if (error instanceof ImageGenerationError && error.source === 'site' && detail)
    return lang === 'zh' ? `本站错误：${detail}` : `Site error: ${detail}`;
  return `${summary}${detail ? `\n${detail}` : ''}`;
}

export function formatHistoryError(
  lang: Lang,
  error: { message: string; detail: string; source?: string; status?: number },
): string {
  if (error.source && error.source !== 'site') {
    const label = UPSTREAM_LABELS[error.source] || error.source;
    const head =
      lang === 'zh'
        ? `${label} 上游错误${error.status ? ` HTTP ${error.status}` : ''}`
        : `${label} upstream error${error.status ? ` HTTP ${error.status}` : ''}`;
    return error.detail ? `${head}${lang === 'zh' ? '：' : ': '}${error.detail}` : head;
  }
  if (error.source === 'site' && error.detail)
    return lang === 'zh' ? `本站错误：${error.detail}` : `Site error: ${error.detail}`;
  return error.detail;
}

export async function validateReferenceFile(
  file: File,
  kind: Kind,
): Promise<void> {
  if (file.size > 10 * 1024 * 1024) throw new ImageGenerationError(`${kind}TooLarge`);
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const signature = String.fromCharCode(...bytes);
  const mime = signature.startsWith('\x89PNG\r\n\x1a\n')
    ? 'image/png'
    : signature.startsWith('\xff\xd8\xff')
      ? 'image/jpeg'
      : signature.startsWith('RIFF') && signature.slice(8, 12) === 'WEBP'
        ? 'image/webp'
        : '';
  if (!mime || mime !== file.type) throw new ImageGenerationError(`${kind}Invalid`);
}

function safeMessage(message: string, key: string): string {
  let text = message;
  if (key) text = text.split(key).join('[redacted]').split(encodeURIComponent(key)).join('[redacted]');
  return text
    .replace(/data:image\/[^\s"'<>]+/gi, '[image omitted]')
    .replace(/Bearer\s+[^\s"'<>]+/gi, 'Bearer [redacted]')
    .replace(/\bsk-[\w-]+/g, '[redacted]')
    .replace(
      /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|token|cookie|password|authorization|secret)\b\s*[:=]\s*[^\s,;"'<>]+/gi,
      '$1=[redacted]',
    )
    .replace(/([?&][\w-]+=)[^\s&#"'<>]*/g, '$1[redacted]')
    .replace(/[A-Za-z0-9+/=_-]{64,}/g, '[redacted]')
    .replace(/[\u0000-\u001f]/g, ' ')
    .trim()
    .slice(0, 500);
}

export function imageResult(payload: unknown): string {
  const row = (payload as { data?: { b64_json?: unknown; url?: unknown }[] })?.data?.[0];
  if (typeof row?.b64_json === 'string') {
    const b64 = row.b64_json;
    if (b64.length > 100_000_000 || b64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64))
      throw new ImageGenerationError('invalidResult');
    const signature = atob(b64.slice(0, 32));
    const mime = signature.startsWith('\x89PNG\r\n\x1a\n')
      ? 'image/png'
      : signature.startsWith('\xff\xd8\xff')
        ? 'image/jpeg'
        : signature.startsWith('RIFF') && signature.slice(8, 12) === 'WEBP'
          ? 'image/webp'
          : '';
    if (!mime) throw new ImageGenerationError('invalidResult');
    return `data:${mime};base64,${b64}`;
  }
  if (typeof row?.url === 'string') {
    try {
      const url = new URL(row.url);
      if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
    } catch {
      /* Report one consistent error for invalid provider output. */
    }
  }
  throw new ImageGenerationError('invalidResult');
}

// 统一出图入口：完成/失败在此发通知，覆盖全部工作流（生图/提取/解析/工坊/标准图）。
export async function generateReferenceImage(
  config: ImageConfig,
  references: ImageReference[],
  prompt: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  options: { onJobStatus?: (status: JobPhase, queuePosition?: number) => void; category?: string } = {},
): Promise<string> {
  try {
    const result = await generateReferenceImageInner(config, references, prompt, signal, fetcher, options);
    notifyTaskFinished({ status: 'success', category: options.category });
    return result;
  } catch (error) {
    const code = error instanceof ImageGenerationError ? error.code : '';
    if (!signal.aborted && code !== 'cancelled') {
      notifyTaskFinished({
        status: 'failed',
        category: options.category,
        detail: error instanceof Error ? error.message : '',
      });
    }
    throw error;
  }
}

async function generateReferenceImageInner(
  config: ImageConfig,
  references: ImageReference[],
  prompt: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  options: { onJobStatus?: (status: JobPhase, queuePosition?: number) => void; category?: string } = {},
): Promise<string> {
  const valid = normalizeImageConfig(config);
  if (!prompt.trim()) throw new ImageGenerationError('missingReference'); // 零参考=纯文字生图（角色工坊）
  const jobApiUrl = import.meta.env.VITE_IMAGE_JOB_API_URL || '';
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), jobApiUrl.trim() ? 900_000 : 180_000);
  const combined = AbortSignal.any([signal, timeout.signal]);
  try {
    const urls = references.map((reference) => {
      if ('file' in reference) return null;
      const url = new URL(
        reference.variant.original,
        typeof location === 'undefined' ? undefined : location.href,
      );
      const allowedOrigins = [
        `https://ai-${reference.kind === 'character' ? 'portrait' : reference.kind}-gallery.pages.dev`,
        ...(reference.kind === 'costume' ? ['https://ai-costume-anime-gallery.pages.dev'] : []),
        ...(reference.kind === 'pose' ? [poseDepthOrigin] : []),
      ];
      if (
        url.username ||
        url.password ||
        (!allowedOrigins.includes(url.origin) && !isLocalReferenceAsset(url.href, reference.kind))
      )
        throw new ImageGenerationError('referenceFailed');
      return url.href;
    });
    for (const reference of references)
      if ('file' in reference) await validateReferenceFile(reference.file, reference.kind);
    const service = imageServiceForConfig(valid);
    const siteToken = getAuthToken() || (service === 'site' || service === 'local' ? valid.apiKey : '');
    if ((service === 'site' || service === 'local') && (!jobApiUrl.trim() || !siteToken))
      throw new ImageGenerationError('providerFailed', '请先在生图设置中登录本站后再生成。', 'site');
    if (service === 'atomflow' && jobApiUrl.trim() && atomflowRoute(imageEndpoint(valid.baseUrl)) && !siteToken)
      throw new ImageGenerationError('providerFailed', '请先在生图设置中登录本站后再生成。', 'site');
    const jobResult = await generateWithJobApi(
      jobApiUrl,
      valid,
      imageEndpoint(valid.baseUrl),
      references,
      prompt,
      combined,
      service === 'site' || service === 'local'
        ? { route: service, authToken: siteToken, onJobStatus: options.onJobStatus, category: options.category || 'studio' }
        : { authToken: siteToken, providerKey: valid.apiKey, onJobStatus: options.onJobStatus, category: options.category || 'studio' },
    ).catch((error) => {
      if (combined.aborted) throw error;
      const status = Number((error as { jobStatus?: unknown })?.jobStatus) || 0;
      const source = String((error as { errorSource?: unknown })?.errorSource || '');
      const errorCode = String((error as { errorCode?: unknown })?.errorCode || '');
      const detail = safeMessage(error instanceof Error ? error.message : '', valid.apiKey);
      // 上游错误：原文透传（来源+状态在展示层拼）；本站错误：标明本站；
      // 无状态的 fetch 失败才是真的网络问题。
      if (source && source !== 'site')
        throw new ImageGenerationError('upstreamFailed', detail || `HTTP ${status}`, source, status);
      if (status > 0) {
        if (errorCode === 'reference_host_not_allowed' || detail.includes('reference_host_not_allowed'))
          throw new ImageGenerationError('referenceHostNotAllowed', detail, 'site', status);
        throw new ImageGenerationError('providerFailed', detail || errorCode || `HTTP ${status}`, 'site', status);
      }
      throw new ImageGenerationError('networkFailed', detail);
    });
    if (service === 'site' && !jobResult)
      throw new ImageGenerationError('providerFailed', '本站生图通道不可用，请稍后再试。', 'site');
    // 本地手动选择后绝不回落云端：通道不可用就明确报错。
    if (service === 'local' && !jobResult)
      throw new ImageGenerationError('providerFailed', '本地 RTX3060 通道不可用，未自动切换云端。', 'local');
    if (jobResult)
      return imageResult(
        jobResult.startsWith('data:')
          ? { data: [{ b64_json: jobResult.split(',', 2)[1] }] }
          : { data: [{ url: jobResult }] },
      );
    const form = new FormData();
    form.set('model', valid.model);
    form.set('prompt', prompt.trim());
    form.set('n', '1');
    form.set('size', valid.size);
    if (imageServiceForConfig(valid) === 'atomflow') form.set('quality', valid.quality);
    for (const [index, reference] of references.entries()) {
      combined.throwIfAborted();
      let blob: Blob;
      if ('file' in reference) blob = reference.file;
      else {
        const response = await fetcher(urls[index]!, {
          signal: combined,
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
        }).catch((error) => {
          if (combined.aborted) throw error;
          throw new ImageGenerationError('referenceFailed');
        });
        if (!response.ok)
          throw new ImageGenerationError('referenceFailed', `HTTP ${response.status}`);
        blob = await response.blob();
      }
      if (
        !['image/png', 'image/jpeg', 'image/webp'].includes(blob.type) ||
        !blob.size ||
        blob.size > 50 * 1024 * 1024
      )
        throw new ImageGenerationError('referenceFailed');
      form.append(
        'image[]',
        blob,
        `${'file' in reference ? `${reference.kind}-upload` : reference.variant.id}.${blob.type === 'image/png' ? 'png' : blob.type === 'image/jpeg' ? 'jpg' : 'webp'}`,
      );
    }
    combined.throwIfAborted();
    const endpoint = imageRequestEndpoint(
      imageEndpoint(valid.baseUrl),
      import.meta.env.DEV && !import.meta.env.SSR,
      import.meta.env.VITE_IMAGE_PROXY_URL,
    );
    const response = await fetcher(endpoint, {
      method: 'POST',
      signal: combined,
      credentials: 'omit',
      redirect: 'error',
      headers: { Authorization: `Bearer ${valid.apiKey}` },
      body: form,
    });
    const { payload, diagnostic } = await readImageResponse(
      response,
      'provider-request',
      endpoint,
      valid.apiKey,
    );
    if (!response.ok || payload?.error) {
      const raw =
        (typeof payload?.error?.message === 'string' && payload.error.message) ||
        (typeof payload?.error === 'string' && payload.error) ||
        (typeof payload?.detail === 'string' && payload.detail) ||
        (typeof payload?.message === 'string' && payload.message) ||
        '';
      const serviceName = imageServiceForConfig(valid);
      const source =
        serviceName === 'openwego' || serviceName === 'atomflow'
          ? serviceName
          : new URL(endpoint).hostname;
      let rawText = raw;
      if (!rawText && diagnostic) {
        try { rawText = JSON.parse(diagnostic)?.response || ''; } catch { /* ignore */ }
      }
      throw new ImageGenerationError(
        'upstreamFailed',
        safeMessage(rawText, valid.apiKey) || `HTTP ${response.status}`,
        source,
        response.status,
      );
    }
    return imageResult(payload);
  } catch (error) {
    if (signal.aborted) throw new ImageGenerationError('cancelled');
    if (timeout.signal.aborted) throw new ImageGenerationError('timedOut');
    if (error instanceof ImageGenerationError) throw error;
    throw new ImageGenerationError('networkFailed');
  } finally {
    clearTimeout(timer);
  }
}
