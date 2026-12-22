// MCP 工具核心：stdio（mcp/server.mjs）与远程 HTTP（opc-api /mcp）共用。
// 手写零依赖 JSON-RPC：协议面只有 initialize/ping/tools/list/tools/call，
// 不引入 @modelcontextprotocol/sdk，避免依赖与版本漂移；工具实现统一走后端 HTTP API，
// 因此网页/stdio/远程三处共享同一鉴权、额度与历史。
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, extname } from 'node:path';

export const MCP_PROTOCOL_VERSION = '2025-03-26';
const KINDS = ['pose', 'costume', 'character'];
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MIME_BY_EXT = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

export const COSTUME_EXTRACTION_PROMPT = `Extract the complete outfit from the attached image into a clean clothing reference on a plain white background.
Show only the garments, shoes and outfit accessories, arranged as an unobstructed, front-facing flat lay or invisible-body product display.
Remove the person, face, hair, skin, body parts, mannequin and original background. Do not include any human figure.
Preserve the original garment design, silhouette, cut, fit/looseness, length, proportions, colors, fabric texture, patterns and decorative details as faithfully as possible. Do not slim, reshape or beautify the garments to a model template, do not change a loose fit to slim or vice versa, and do not recolor.
Keep all visible outfit pieces together in one image. Do not invent additional clothing or accessories, and do not invent unseen parts of occluded pieces beyond what is visible. No text, labels, logos added or borders.`;

export const POSE_EXTRACTION_PROMPT = `Extract only the body pose from the attached image into a clean pose reference, in the style of a pose-study mannequin sheet.
Show exactly one complete full-body figure as a smooth, matte light-gray mannequin with clean contour line work, centered on a plain white or very light background, with comfortable margins so nothing is cropped at the frame edges. Zoom out as needed so the complete figure fits inside the frame with margin on all four sides, even if the source photo is a close-up or extreme-perspective shot.
CRITICAL: the mannequin MUST have a complete, smooth, featureless oval head attached to the neck. Remove only the facial features and hair, never remove the head itself. Both arms and both hands must be present and complete, even if they are small, foreshortened or partly occluded in the source.
Preserve the original pose as faithfully as possible: the same single viewpoint, head tilt and facing direction, torso twist, shoulder and hip orientation, weight distribution, every arm, elbow, wrist and hand position, every leg, knee, ankle and foot position, and the same occlusion relationships between limbs and body.
Remove the person's face, hair, skin, identity, clothing, shoes, accessories, props and the original background. The mannequin is unclothed but featureless and non-sexualized, like an artist's pose-reference doll: a smooth oval head with no facial features, no hair, no garment details, no text, labels or borders. Never draw a headless dress-form or tailor's mannequin.
Do not beautify, straighten, mirror or otherwise change the pose, and do not add extra figures, extra limbs, inset views or other angles. The mannequin's own body proportions are generic and carry no body-shape information; only the pose matters.`;

// 画风强制二选一（与前端 dimensionPrompt 等价，中文）：优先级最高，优先于参考图画风。
export function dimensionPrompt(mode = 'real') {
  return mode === 'anime'
    ? '【画风强制·最高优先级】成图必须是二次元日系动画插画：动漫线条、赛璐璐平涂与动画式阴影、动画人物比例与五官。严禁真人照片、写实皮肤、摄影质感、3D 渲染、CG、真人 cosplay 照。参考图只取身份特征/姿势/服装，不带入其画风；参考图若是真人照片，也必须转换成二次元动画形象，保留其发型发色、五官特征、身材比例与服装款式。补充描述与此冲突时以此为准。'
    : '【画风强制·最高优先级】成图必须是三次元真人摄影写实：真实的人、真实皮肤质感与毛孔、真实发丝、真实光影与景深，像相机拍的照片。严禁动漫、二次元、插画、漫画、赛璐璐、3D 渲染、CG、游戏建模感。参考图只取身份特征/姿势/服装，不带入其画风；参考图若是二次元，也必须转换成真人写实，保留其发型发色、五官特征、身材比例与服装款式。补充描述与此冲突时以此为准。';
}

// 与前端 referencePrompt 等价的组合提示词（中文）。
export function composePrompt(refs, extra = '', dimension = 'real') {
  const roles = {
    pose: '仅采用此图当前展示的动作与单一观察角度。保持头部朝向、肩胯方向、肘腕位置、手势、腿部弯曲及遮挡关系，不擅自把双手移到身后。取景范围跟随此图。此图人偶/模特的身材比例不决定成图人物身材，身材以人物参考或用户描述为准。',
    costume: '仅提取可见服饰、鞋履及配饰的款式、颜色、材质、版型松紧与穿戴方式，穿到同一个人物身上；不增删单品、不改款、不改色、不把宽松改修身或把修身改宽松；不复制陈列布局、空白间距或隐形人台外观，也不迁移服装模特的身材。',
    character: '保留此人物的身份、五官、脸型、发型发色、妆容、肤色、身材比例与丰满/纤细程度，原样呈现（画风不跟随参考图，严格按画风强制要求），禁止纤细化、美化归一或改变胸腰臀比例；不复制人物参考的动作、服饰或头像裁切，不额外生成头像或其他视角。',
  };
  const names = { pose: '姿势', costume: '服装', character: '人物' };
  const details = refs.map((ref, i) => `参考图 ${i + 1}（${names[ref.kind]}）：${roles[ref.kind]}`).join('\n');
  const output = '最终输出只有一张连续画面、一个人物、一个选定视角。禁止多面板、分栏、分镜、角色设定页、局部特写插图、其他角度附图或重复人物。所有参考信息融合到这一个人物中。';
  const head = refs.some((r) => r.kind === 'character')
    ? '结合所附参考图创作一幅完整的人物图。人物参考决定身份：保留其五官、脸型、发型发色、肤色与体型比例；姿势参考只决定动作、重心与观察角度，不迁移人偶线条和关节；服装参考只决定穿搭、颜色、版型与材质，不迁移服装模特的脸和站姿。让服装随动作自然形变，人物完整着装；背景与光线以用户补充描述为准，未指定时用简洁中性背景，不添加文字或水印，不制作拼贴或对照图。未被参考图或用户描述指定的特征不要发明或归一化。'
    : '结合所附参考图创作一幅完整的人物图。遵循姿势参考的动作与重心，保留服装参考的穿搭、版型与材质细节；人物面部与身材以用户补充描述为准，未指定时采用自然匀称的比例，不要默认纤细模特身材、不要美化归一。人物完整着装；背景以用户描述为准，未指定时简洁中性。不添加文字或水印，未指定的特征不要发明。';
  const dim = dimensionPrompt(dimension);
  return `${dim}\n${head}\n${details}\n${output}${extra.trim() ? `\n${extra.trim()}` : ''}\n${dim}`;
}

const refSchema = {
  description: '参考图：图库编号/代码（如 SPR-0001、mcp- 开头素材 id）字符串，或本地图片路径（仅 stdio），或图片 URL，或对象 {id}/{path}/{url}/{base64}',
  anyOf: [
    { type: 'string' },
    {
      type: 'object',
      properties: {
        id: { type: 'string' }, path: { type: 'string' },
        url: { type: 'string' }, base64: { type: 'string' },
      },
    },
  ],
};

export const TOOL_DEFINITIONS = [
  {
    name: 'search_references',
    description: '搜索姿势/服饰/人物素材库（含 MCP 新增素材）。返回编号、标题、分类与缩略图链接，可把编号传给 generate_image。不消耗额度。',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: KINDS, description: '素材类型，不填搜全部' },
        keyword: { type: 'string', description: '中英文关键词或编号，如「蕾丝 连衣裙」「SPR-0001」' },
        category: { type: 'string', description: '分类 id 或中文名，如 sitting/坐姿' },
        limit: { type: 'number', description: '返回上限，默认 20，最大 100' },
      },
    },
  },
  {
    name: 'generate_image',
    description: '姿势+服饰+人物三参考生成人物图（route=site 本站 Gemini / route=local 本地 RTX3060）。每类参考可为图库编号、本地图片路径（仅 stdio）、图片 URL 或 base64 对象；pose 与 costume 至少给一个。消耗 1 次每日额度（失败自动回补）。wait=true（默认）轮询到完成并返回图片；wait=false 立即返回 jobId 用 get_job 查。',
    inputSchema: {
      type: 'object',
      properties: {
        pose: refSchema, costume: refSchema, character: refSchema,
        prompt: { type: 'string', description: '补充描述，拼在默认组合提示词后' },
        route: { type: 'string', enum: ['site', 'local'], description: '生成通道：site=本站 Gemini 云端（默认，计每日额度），local=本地 RTX3060 ComfyUI（不计额度、无云端拦截，需电脑开机，离线明确报错不回落云端，约数分钟）' },
        dimension: { type: 'string', enum: ['real', 'anime'], description: '画风强制二选一：real=三次元真人写实（默认），anime=二次元动画插画。最高优先级，优先于参考图画风' },
        size: { type: 'string', enum: ['1024x1024', '1024x1536', '1536x1024', '2048x2048', 'auto'], description: '默认 1024x1536' },
        wait: { type: 'boolean', description: '默认 true；false 立即返回 jobId' },
        save_to: { type: 'string', description: '仅 stdio：结果图保存到的本地路径' },
      },
    },
  },
  {
    name: 'extract_costume',
    description: '从一张穿搭图提取服饰素材（白底平铺、去人去背景）。image 为本地路径（仅 stdio）、URL 或 base64 对象。消耗 1 次每日额度。',
    inputSchema: {
      type: 'object', required: ['image'],
      properties: { image: refSchema, route: { type: 'string', enum: ['site', 'local'], description: '生成通道：site=本站 Gemini 云端（默认，计每日额度），local=本地 RTX3060 ComfyUI（不计额度、无云端拦截，需电脑开机，离线明确报错不回落云端，约数分钟）' }, save_to: { type: 'string', description: '仅 stdio：保存路径' } },
    },
  },
  {
    name: 'extract_pose',
    description: '从一张人物图提取素体姿势参考（灰色人偶线稿、只留动作）。image 为本地路径（仅 stdio）、URL 或 base64 对象。消耗 1 次每日额度。',
    inputSchema: {
      type: 'object', required: ['image'],
      properties: { image: refSchema, route: { type: 'string', enum: ['site', 'local'], description: '生成通道：site=本站 Gemini 云端（默认，计每日额度），local=本地 RTX3060 ComfyUI（不计额度、无云端拦截，需电脑开机，离线明确报错不回落云端，约数分钟）' }, save_to: { type: 'string', description: '仅 stdio：保存路径' } },
    },
  },
  {
    name: 'get_job',
    description: '查询生成任务状态与结果（generate_image wait=false 时用）。不消耗额度。',
    inputSchema: {
      type: 'object', required: ['job_id'],
      properties: { job_id: { type: 'string' }, save_to: { type: 'string', description: '仅 stdio：完成时保存结果图到本地路径' } },
    },
  },
  {
    name: 'list_history',
    description: '列出服务端生成历史（网页与 MCP 共用）。不消耗额度。',
    inputSchema: { type: 'object', properties: { limit: { type: 'number', description: '默认 20' } } },
  },
  {
    name: 'get_stats',
    description: '今日生成数/成功/失败/平均耗时/剩余额度。不消耗额度。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_assets',
    description: '列出 MCP 素材库条目（含已停用）。不消耗额度。',
    inputSchema: {
      type: 'object',
      properties: { kind: { type: 'string', enum: KINDS }, keyword: { type: 'string' } },
    },
  },
  {
    name: 'add_asset',
    description: '新增素材到素材库，刷新网页即出现在对应图库。image 为本地路径（仅 stdio）、URL 或 base64 对象。需鉴权，不消耗生图额度。',
    inputSchema: {
      type: 'object', required: ['kind', 'title', 'image'],
      properties: {
        kind: { type: 'string', enum: KINDS },
        title: { type: 'string', description: '中文标题' },
        title_en: { type: 'string' },
        image: refSchema,
        keywords: { type: 'string', description: '中文关键词，空格分隔' },
        keywords_en: { type: 'string' },
        category: { type: 'string', description: '分类，如 坐姿/连衣裙' },
        tags: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    name: 'update_asset',
    description: '修改素材标题/关键词/分类/标签/启用状态，或换图（image）。enabled=false 即从图库下架。需鉴权。',
    inputSchema: {
      type: 'object', required: ['id'],
      properties: {
        id: { type: 'string' }, title: { type: 'string' }, title_en: { type: 'string' },
        keywords: { type: 'string' }, keywords_en: { type: 'string' },
        category: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } },
        enabled: { type: 'boolean' }, image: refSchema,
      },
    },
  },
  {
    name: 'remove_asset',
    description: '下架素材（软删 enabled=0，图片保留，可用 update_asset enabled=true 恢复）。需鉴权。',
    inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  },
  {
    name: 'get_asset',
    description: '查看单个素材详情。',
    inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  },
  {
    name: 'list_descriptions',
    description: '列出文字描述素材库（详细身材描写等），可按关键词/分类筛选。返回 id、标题、分类与正文，可把正文拼进 generate_image 的 prompt。不消耗额度。',
    inputSchema: {
      type: 'object',
      properties: { keyword: { type: 'string' }, category: { type: 'string', description: '如 身材' } },
    },
  },
  {
    name: 'add_description',
    description: '新增文字描述到描述库（标题+正文，重点人物身材描写）。需鉴权，不消耗生图额度。',
    inputSchema: {
      type: 'object', required: ['title', 'text'],
      properties: {
        title: { type: 'string' }, text: { type: 'string', description: '描述正文' },
        keywords: { type: 'string' }, category: { type: 'string', description: '默认建议 身材' },
        tags: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    name: 'update_description',
    description: '修改描述标题/关键词/分类/标签/正文/启用状态。enabled=false 即下架。需鉴权。',
    inputSchema: {
      type: 'object', required: ['id'],
      properties: {
        id: { type: 'string' }, title: { type: 'string' }, text: { type: 'string' },
        keywords: { type: 'string' }, category: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } }, enabled: { type: 'boolean' },
      },
    },
  },
  {
    name: 'remove_description',
    description: '下架文字描述（软删 enabled=0，可用 update_description enabled=true 恢复）。需鉴权。',
    inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  },
  {
    name: 'describe_body',
    description: '上传人物图片，AI 分析身材并产出详细中文身材描述文本（可再用 add_description 入库或拼进 generate_image prompt）。image 为本地路径（仅 stdio）、URL 或 base64 对象。消耗 1 次每日额度，失败自动回补。',
    inputSchema: {
      type: 'object', required: ['image'],
      properties: { image: refSchema },
    },
  },
];

class ToolError extends Error {}

export function createToolCaller({
  baseUrl = 'http://210.126.232.128:38001',
  token = '',
  password = '',
  allowLocalFiles = false,
  displayBaseUrl = '',
  fetchImpl = fetch,
} = {}) {
  const base = baseUrl.replace(/\/+$/, '');
  const displayBase = (displayBaseUrl || baseUrl).replace(/\/+$/, '');
  let authToken = token;
  let catalogCache = null;
  let catalogAt = 0;
  const jobTokens = new Map();

  async function ensureAuth() {
    if (authToken) return authToken;
    if (!password) throw new ToolError('未配置鉴权：请设置 OPC_MCP_TOKEN 或 OPC_SITE_PASSWORD。');
    const response = await fetchImpl(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.token)
      throw new ToolError(`登录失败：${payload?.error?.detail || payload?.error?.message || response.status}`);
    authToken = payload.token;
    return authToken;
  }

  async function api(path, options = {}) {
    const auth = await ensureAuth();
    const response = await fetchImpl(`${base}${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${auth}`, ...(options.headers || {}) },
    });
    if (response.status === 401 && password && auth === authToken && !token) {
      authToken = '';
      return api(path, options);
    }
    return response;
  }

  async function apiJson(path, options = {}) {
    const response = await api(path, options);
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const err = payload?.error || {};
      const raw = err.detail || err.message || `请求失败 HTTP ${response.status}`;
      throw new ToolError(
        err.source && err.source !== 'site'
          ? `${err.source} 上游错误 HTTP ${err.status || response.status}：${raw}`
          : raw,
      );
    }
    return payload;
  }

  async function catalog() {
    if (catalogCache && Date.now() - catalogAt < 60_000) return catalogCache;
    const response = await fetchImpl(`${base}/data/catalog.json`);
    if (!response.ok) throw new ToolError(`素材目录加载失败 HTTP ${response.status}`);
    catalogCache = await response.json();
    catalogAt = Date.now();
    return catalogCache;
  }

  function searchCatalog(items, { kind, keyword, category, limit = 20 }) {
    const terms = String(keyword || '').toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const cat = String(category || '').toLocaleLowerCase();
    return items.filter((item) => {
      if (kind && item.kind !== kind) return false;
      if (cat && item.category.id.toLocaleLowerCase() !== cat && item.category.zh !== category) return false;
      if (!terms.length) return true;
      const haystack = [item.id, item.code, item.title.zh, item.title.en, item.keywords.zh, item.keywords.en,
        item.category.zh, item.category.en, ...(item.tags || []).flatMap((t) => [t.id, t.zh, t.en])]
        .join(' ').toLocaleLowerCase();
      return terms.every((term) => haystack.includes(term));
    }).slice(0, Math.min(Math.max(1, limit || 20), 100));
  }

  function absolute(url) {
    return /^https?:\/\//.test(url) ? url : `${displayBase}/${url.replace(/^\//, '')}`;
  }

  function readLocalImage(path) {
    if (!allowLocalFiles) throw new ToolError('远程 MCP 不支持服务器本地路径，请改用图片 URL 或 base64。');
    if (!existsSync(path)) throw new ToolError(`本地图片不存在：${path}`);
    const mime = MIME_BY_EXT[extname(path).toLocaleLowerCase()];
    if (!mime) throw new ToolError('只支持 PNG、JPG、WebP 图片。');
    const bytes = readFileSync(path);
    if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new ToolError('图片为空或超过 10MB。');
    return { bytes, mime };
  }

  // 参考输入归一：{type:'url',url,id} 或 {type:'upload',bytes,mime,id}
  async function resolveReference(kind, input) {
    if (input == null || input === '') return null;
    const obj = typeof input === 'string' ? null : input;
    if (obj?.base64) {
      const bytes = Buffer.from(String(obj.base64).replace(/^data:[^;]+;base64,/, ''), 'base64');
      if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new ToolError('base64 图片为空或超过 10MB。');
      return { type: 'upload', bytes, mime: obj.mime || 'image/png', kind, id: `${kind}-upload` };
    }
    if (obj?.path) return { type: 'upload', ...readLocalImage(obj.path), kind, id: `${kind}-upload` };
    if (obj?.url) return { type: 'url', url: obj.url, kind, id: obj.id || `${kind}-url` };
    const value = String(obj?.id || input).trim();
    if (/^https?:\/\//.test(value)) return { type: 'url', url: value, kind, id: `${kind}-url` };
    if (allowLocalFiles && (value.includes('/') || value.includes('\\')) && existsSync(value))
      return { type: 'upload', ...readLocalImage(value), kind, id: `${kind}-upload` };
    const { items } = await catalog();
    const item = items.find((i) => i.kind === kind && (i.id === value || i.code === value))
      || items.find((i) => i.id === value || i.code === value);
    if (!item) throw new ToolError(`素材库里找不到 ${kind} 参考「${value}」，请先用 search_references 确认编号。`);
    const variant = item.variants?.[0];
    if (!variant?.original) throw new ToolError(`素材 ${value} 没有可用原图。`);
    return { type: 'url', url: absolute(variant.original), kind: item.kind, id: variant.id };
  }

  async function submitJob(refs, prompt, size = '1024x1536', category = 'mcp', route = 'site') {
    const form = new FormData();
    form.set('route', route === 'local' ? 'local' : 'site');
    form.set('model', route === 'local' ? 'qwen-image-2.1-Q4_K_M' : 'nano-banana-3');
    form.set('prompt', prompt);
    form.set('size', size);
    form.set('quality', 'auto');
    form.set('category', category);
    const manifest = refs.map((ref, index) => {
      if (ref.type === 'upload') {
        const field = `upload-${index}`;
        form.set(field, new Blob([ref.bytes], { type: ref.mime }), `${ref.kind}-upload`);
        return { type: 'upload', field, kind: ref.kind, id: ref.id };
      }
      return { type: 'url', url: ref.url, kind: ref.kind, id: ref.id };
    });
    form.set('references', JSON.stringify(manifest));
    const payload = await apiJson('/api/jobs', { method: 'POST', body: form });
    if (payload.jobToken) jobTokens.set(payload.jobId, payload.jobToken);
    return payload;
  }

  async function pollJob(jobId, timeoutMs = 280_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const job = await fetchJob(jobId);
      if (job.status === 'succeeded' || job.status === 'failed' || job.status === 'cancelled') return job;
      await new Promise((resolve) => setTimeout(resolve, 2500));
    }
    return { jobId, status: 'running', note: '等待超时，任务仍在后台运行，可用 get_job 继续查询。' };
  }

  async function fetchJob(jobId) {
    const jobToken = jobTokens.get(jobId);
    if (jobToken) {
      const response = await api(`/api/jobs/${jobId}`, { headers: { 'X-Job-Token': jobToken } });
      if (response.ok) return response.json();
    }
    // 无 jobToken（远程/跨进程）走历史记录。
    const item = await apiJson(`/api/history/${jobId}`);
    return {
      jobId: item.id, status: item.status, attempt: item.attempt,
      error: item.errorDetail ? { detail: item.errorDetail } : undefined,
      historyId: item.id,
      resultUrl: item.hasImage ? `${displayBase}/api/history/${item.id}/image` : undefined,
    };
  }

  async function resultImage(job) {
    // 优先历史落盘图（带鉴权取），其次 job result data URL。
    try {
      const response = await api(`/api/history/${job.jobId}/image`);
      if (response.ok && (response.headers.get('content-type') || '').startsWith('image/')) {
        const bytes = Buffer.from(await response.arrayBuffer());
        return { bytes, mime: response.headers.get('content-type').split(';')[0] };
      }
    } catch { /* 落到 data URL */ }
    const match = String(job.result || '').match(/^data:(image\/[a-z]+);base64,(.+)$/);
    if (match) return { bytes: Buffer.from(match[2], 'base64'), mime: match[1] };
    return null;
  }

  function imageSize(bytes, mime) {
    try {
      if (mime === 'image/png' && bytes.length > 24)
        return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
      if (mime === 'image/jpeg') {
        let offset = 2;
        while (offset < bytes.length - 9) {
          if (bytes[offset] !== 0xff) break;
          const marker = bytes[offset + 1];
          const length = bytes.readUInt16BE(offset + 2);
          if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
            return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
          offset += 2 + length;
        }
      }
    } catch { /* 尺寸非关键 */ }
    return {};
  }

  async function jobResultContent(job, saveTo) {
    const summary = {
      jobId: job.jobId, historyId: job.jobId, status: job.status,
      ...(job.error
        ? {
            error:
              job.error.source && job.error.source !== 'site'
                ? `${job.error.source} 上游错误 HTTP ${job.error.status || ''}：${job.error.detail || job.error.message}`
                : job.error.detail || job.error.message,
            errorSource: job.error.source || 'site',
            errorStatus: job.error.status || null,
          }
        : {}),
      ...(job.note ? { note: job.note } : {}),
      resultUrl: `${displayBase}/api/history/${job.jobId}/image`,
    };
    const content = [];
    if (job.status === 'succeeded') {
      const image = await resultImage(job);
      if (image) {
        Object.assign(summary, imageSize(image.bytes, image.mime), { bytes: image.bytes.length, mime: image.mime });
        if (saveTo) {
          if (!allowLocalFiles) throw new ToolError('远程 MCP 不支持 save_to 本地路径。');
          mkdirSync(dirname(saveTo), { recursive: true });
          writeFileSync(saveTo, image.bytes);
          summary.savedTo = saveTo;
        }
        content.push({ type: 'image', data: image.bytes.toString('base64'), mimeType: image.mime });
      }
    }
    content.unshift({ type: 'text', text: JSON.stringify(summary, null, 2) });
    return { content, isError: job.status === 'failed' };
  }

  async function runGeneration(refs, prompt, { size, wait = true, saveTo, category, route } = {}) {
    const submitted = await submitJob(refs, prompt, size, category, route);
    if (!wait)
      return { content: [{ type: 'text', text: JSON.stringify({ jobId: submitted.jobId, status: 'queued', remaining: submitted.remaining }, null, 2) }] };
    const job = await pollJob(submitted.jobId, route === 'local' ? 900_000 : 280_000);
    return jobResultContent({ ...job, jobId: submitted.jobId }, saveTo);
  }

  async function imageInputToBase64(input, kind = 'costume') {
    const ref = await resolveReference(kind, input);
    if (!ref) throw new ToolError('缺少图片输入。');
    if (ref.type === 'upload') return { image_base64: ref.bytes.toString('base64'), image_mime: ref.mime };
    return { image_url: ref.url };
  }

  const handlers = {
    async search_references(args = {}) {
      const { items } = await catalog();
      const found = searchCatalog(items, args);
      const rows = found.map((item) => ({
        id: item.id, code: item.code, kind: item.kind,
        title: item.title.zh, titleEn: item.title.en,
        category: item.category.zh, source: item.source,
        thumbnail: absolute(item.variants?.[0]?.thumbnail || ''),
        original: absolute(item.variants?.[0]?.original || ''),
      }));
      return { content: [{ type: 'text', text: JSON.stringify({ count: rows.length, items: rows }, null, 2) }] };
    },

    async generate_image(args = {}) {
      const refs = [];
      for (const kind of KINDS) {
        const ref = await resolveReference(kind, args[kind]);
        if (ref) refs.push(ref);
      }
      if (!refs.length) throw new ToolError('至少提供 pose、costume、character 中的一个参考。');
      return runGeneration(refs, composePrompt(refs, args.prompt || '', args.dimension === 'anime' ? 'anime' : 'real'), {
        size: args.size || '1024x1536', wait: args.wait !== false, saveTo: args.save_to, route: args.route,
      });
    },

    async extract_costume(args = {}) {
      const ref = await resolveReference('costume', args.image);
      if (!ref) throw new ToolError('缺少 image。');
      return runGeneration([ref], COSTUME_EXTRACTION_PROMPT, { size: '1024x1536', saveTo: args.save_to, category: 'costume-extract', route: args.route });
    },

    async extract_pose(args = {}) {
      const ref = await resolveReference('pose', args.image);
      if (!ref) throw new ToolError('缺少 image。');
      return runGeneration([ref], POSE_EXTRACTION_PROMPT, { size: '1024x1536', saveTo: args.save_to, category: 'pose-extract', route: args.route });
    },

    async get_job(args = {}) {
      if (!args.job_id) throw new ToolError('缺少 job_id。');
      const job = await fetchJob(args.job_id);
      return jobResultContent({ ...job, jobId: args.job_id }, args.save_to);
    },

    async list_history(args = {}) {
      const payload = await apiJson(`/api/history?page=1&limit=${Math.min(Math.max(1, args.limit || 20), 100)}`);
      return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
    },

    async get_stats() {
      const payload = await apiJson('/api/stats');
      return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
    },

    async list_assets(args = {}) {
      const params = new URLSearchParams();
      if (args.kind) params.set('kind', args.kind);
      if (args.keyword) params.set('keyword', args.keyword);
      const payload = await apiJson(`/api/assets?${params}`);
      return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
    },

    async add_asset(args = {}) {
      if (!KINDS.includes(args.kind)) throw new ToolError('kind 必须是 pose/costume/character。');
      if (!args.title) throw new ToolError('缺少 title。');
      const image = await imageInputToBase64(args.image, args.kind);
      const payload = await apiJson('/api/assets', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: args.kind, title: args.title, title_en: args.title_en,
          keywords: args.keywords, keywords_en: args.keywords_en,
          category: args.category, tags: args.tags, ...image,
        }),
      });
      catalogCache = null;
      return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
    },

    async update_asset(args = {}) {
      if (!args.id) throw new ToolError('缺少 id。');
      const body = {
        title: args.title, title_en: args.title_en, keywords: args.keywords,
        keywords_en: args.keywords_en, category: args.category, tags: args.tags, enabled: args.enabled,
      };
      if (args.image) Object.assign(body, await imageInputToBase64(args.image, 'costume'));
      const payload = await apiJson(`/api/assets/${encodeURIComponent(args.id)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      catalogCache = null;
      return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
    },

    async remove_asset(args = {}) {
      if (!args.id) throw new ToolError('缺少 id。');
      const payload = await apiJson(`/api/assets/${encodeURIComponent(args.id)}`, { method: 'DELETE' });
      catalogCache = null;
      return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
    },

    async get_asset(args = {}) {
      if (!args.id) throw new ToolError('缺少 id。');
      const payload = await apiJson(`/api/assets/${encodeURIComponent(args.id)}`);
      return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
    },

    async list_descriptions(args = {}) {
      const params = new URLSearchParams();
      if (args.keyword) params.set('keyword', args.keyword);
      if (args.category) params.set('category', args.category);
      const payload = await apiJson(`/api/descriptions?${params}`);
      return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
    },

    async add_description(args = {}) {
      if (!args.title) throw new ToolError('缺少 title。');
      if (!args.text) throw new ToolError('缺少 text。');
      const payload = await apiJson('/api/descriptions', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: args.title, text: args.text, keywords: args.keywords,
          category: args.category, tags: args.tags,
        }),
      });
      return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
    },

    async update_description(args = {}) {
      if (!args.id) throw new ToolError('缺少 id。');
      const payload = await apiJson(`/api/descriptions/${encodeURIComponent(args.id)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: args.title, text: args.text, keywords: args.keywords,
          category: args.category, tags: args.tags, enabled: args.enabled,
        }),
      });
      return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
    },

    async remove_description(args = {}) {
      if (!args.id) throw new ToolError('缺少 id。');
      const payload = await apiJson(`/api/descriptions/${encodeURIComponent(args.id)}`, { method: 'DELETE' });
      return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
    },

    async describe_body(args = {}) {
      if (!args.image) throw new ToolError('缺少 image。');
      const image = await imageInputToBase64(args.image, 'character');
      const payload = await apiJson('/api/descriptions/analyze', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(image),
      });
      return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
    },
  };

  return {
    async callTool(name, args = {}) {
      const handler = handlers[name];
      if (!handler) throw new ToolError(`未知工具：${name}`);
      return handler(args || {});
    },
  };
}

// JSON-RPC 2.0 分发（MCP 子集）。返回响应对象，通知返回 null。
export async function handleMcpMessage(message, caller, serverInfo = { name: 'open-pose-costume', version: '1.0.0' }) {
  const { id, method, params } = message || {};
  const reply = (result) => ({ jsonrpc: '2.0', id, result });
  const fail = (code, text) => ({ jsonrpc: '2.0', id, error: { code, message: text } });
  if (id === undefined || id === null) return null; // notification
  try {
    switch (method) {
      case 'initialize':
        return reply({
          protocolVersion: params?.protocolVersion || MCP_PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo,
        });
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({ tools: TOOL_DEFINITIONS });
      case 'tools/call': {
        try {
          const result = await caller.callTool(params?.name, params?.arguments || {});
          return reply(result);
        } catch (error) {
          return reply({
            content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
            isError: true,
          });
        }
      }
      default:
        return fail(-32601, `Method not found: ${method}`);
    }
  } catch (error) {
    return fail(-32603, error instanceof Error ? error.message : 'Internal error');
  }
}
