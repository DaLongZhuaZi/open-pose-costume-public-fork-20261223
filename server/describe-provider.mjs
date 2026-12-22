// 图片生成身材描述：走 magpie 视觉模型（OpenAI 兼容 chat/completions）。
// flow2api 只有图片/视频模型且忽略 TEXT 模态，故文本分析不用 flow2api。
import { sanitizeUpstreamDetail, upstreamErrorDetail } from './upstream-error.mjs';

export const DESCRIBE_BODY_PROMPT = `请仔细观察这张人物图片，只描写人物的身材体型，产出一段可直接用于 AI 生图提示词的中文详细身材描述。

描写维度（看得到的写，看不到的不要编造）：
- 整体身高感与头身比、骨架大小
- 肩宽与肩线形态、脖颈长短
- 胸部饱满程度与形态
- 腰肢粗细、腰线是否明显、腹部平坦或柔软
- 胯宽、臀部圆润/上翘程度、腰臀比
- 手臂与手部的粗细线条
- 大腿、小腿、脚踝的粗细与线条，腿长比例
- 肌肉线条与体脂感（紧致/柔软/骨感）
- 肤色与肌肤质感、发型发色（简要）

要求：
- 只写身材与外观体型，不识别身份，不猜测姓名、年龄、种族、职业等信息，也不要写「年轻」「成熟」等年龄感表述。
- 不描写服装款式、背景、动作姿势（除非与体型判断直接相关）。
- 用客观、具体的形容词，避免空泛的「身材很好」。丰满/纤细的程度必须如实写足：身材丰满曲线明显就用足量程度词（如非常丰满、曲线非常突出），禁止弱化成匀称或纤细；身材纤细也不要写成丰满。不要美化归一。
- 输出一段连贯的中文描写，150-300 字，不要标题、不要列表、不要解释说明，直接输出描述正文。`;

// 角色工坊标准图生成前分析：面部/发型/妆容 + 身材比例，注入生图提示词防归一化纤细。
export const CHARACTER_PROFILE_PROMPT = `请仔细观察这张人物图片，为生成「标准角色参考图」产出一段可直接注入 AI 生图提示词的中文人物特征档案。

必须分两部分描写，看得到的写、看不到的不要编造，但程度必须写足、不要含糊弱化：
【面部与发型】逐项细写，不要笼统带过：脸型长宽与下巴形态（圆/尖/方、下颌线）、眼型大小与眼距、眼尾走向（上扬/下垂）、双眼皮与卧蚕、睫毛与眼线浓淡、瞳色、眉形粗细与弧度、鼻梁高低与鼻头形态、唇形厚薄与唇色、嘴角走向、腮红的位置与浓淡、妆容整体风格、发型发色与长度、刘海形态与分缝、发尾形态、肤色；有帽子/头饰遮挡时只写可见的头发与面部，不要把头饰写进发型。
【身材比例】整体丰满或纤细的程度（明确写出是丰满 curvy / 匀称 / 纤细，不要美化弱化）、头身比与骨架、肩宽与肩线、胸部饱满程度与形态、腰肢粗细与腰线收束程度、胯宽与臀部圆润程度、腰臀比与胸腰差的明显程度、手臂粗细、大腿与小腿粗细及腿长比例、体脂感（柔软/紧致/骨感）。若人物身材丰满曲线明显，必须用「非常丰满、曲线非常突出」等足量程度词如实写出，禁止写成匀称或纤细。

要求：
- 只写外观特征与体型维度，不识别身份，不猜测姓名、年龄、种族、职业，不写年龄感表述。
- 不描写服装款式、背景、动作姿势；服装造成的视觉膨大不要算进体型，但身体本身的曲线程度要如实判断。
- 输出连贯中文，200-400 字，不要标题以外的解释说明，直接输出档案正文（可保留【面部与发型】【身材比例】两个小标题）。`;

export class DescribeError extends Error {
  constructor(status, detail, source = 'magpie') {
    super(detail);
    this.status = status;
    this.detail = detail;
    this.source = source;
  }
}

export const COSTUME_COMPONENTS_PROMPT = `请仔细观察这张服装/穿搭图片，识别图中所有独立的服装组件单品（上衣、下装、外套、连衣裙、鞋、包、帽、围巾、腰带、首饰配饰等），逐件列出。

要求：
- 只列图中真实可见的单品，不要编造；同一类多件分别列（如左右鞋算一双只列一条）。颜色与款式按图中实际呈现写，不要美化改色；材质看不清时只写外观感（如针织感），不要断言具体面料成分或品牌。
- 每件给出：type（组件类型，只能从「上衣/下装/外套/连衣裙/鞋履/包袋/帽子/配饰/其他」中选）、label（中文名称，含颜色与款式，如「米色长款风衣」）、description（一句简述：颜色、材质感、版型、标志性细节）。
- 最多列 10 件，按从上到下、从主体到配饰排序。
- 只输出 JSON 数组，不要解释、不要 Markdown 代码块，格式：
[{"type":"外套","label":"米色长款风衣","description":"米色及膝长款，翻领双排扣，腰带收腰"}]`;

// 解析范围：快捷类别 chips + 自由文本。全部（无类别无文本）时 scope 为空。
export const COSTUME_SCOPE_CATEGORIES = ['上衣', '下装', '外套', '鞋履', '配饰'];
const SCOPE_TYPE_MAP = {
  上衣: ['上衣'],
  下装: ['下装'],
  外套: ['外套'],
  鞋履: ['鞋履'],
  配饰: ['配饰', '包袋', '帽子'],
};

export function normalizeCostumeScope(scope) {
  let raw = scope;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return { categories: [], text: '' };
    try { raw = JSON.parse(text); } catch { raw = { text }; }
  }
  if (!raw || typeof raw !== 'object') return { categories: [], text: '' };
  const categories = [...new Set(
    (Array.isArray(raw.categories) ? raw.categories : [])
      .map((item) => String(item || '').trim())
      .filter((item) => COSTUME_SCOPE_CATEGORIES.includes(item)),
  )];
  const text = String(raw.text || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200);
  return { categories, text };
}

export const costumeScopeActive = (scope) => {
  const normalized = normalizeCostumeScope(scope);
  return normalized.categories.length > 0 || normalized.text.length > 0;
};

// 按范围生成识别提示词：指定范围时只识别指定部分、忽略其余，不存在返回空数组不编造。
export function buildCostumeComponentsPrompt(scope) {
  const { categories, text } = normalizeCostumeScope(scope);
  if (!categories.length && !text) return COSTUME_COMPONENTS_PROMPT;
  const wanted = [
    categories.length ? `类别：${categories.join('、')}` : '',
    text ? `用户指定：「${text}」` : '',
  ].filter(Boolean).join('；');
  return `请仔细观察这张服装/穿搭图片，只识别用户指定的部分服装组件，逐件列出。

指定范围（${wanted}）：
- 只列指定范围内的单品；范围外的服装（哪怕很显眼）一律忽略，不要列出。${categories.includes('配饰') ? '「配饰」含包袋、帽子、围巾、腰带、首饰等。' : ''}
- 若指定部分在图中不存在或看不清，直接输出空数组 []，不要编造、不要拿相近的其他服装凑数。
- 每件给出：type（组件类型，只能从「上衣/下装/外套/连衣裙/鞋履/包袋/帽子/配饰/其他」中选）、label（中文名称，含颜色与款式，如「米色长款风衣」）、description（一句简述：颜色、材质感、版型、标志性细节）。
- 最多列 10 件，按从上到下、从主体到配饰排序。
- 只输出 JSON 数组，不要解释、不要 Markdown 代码块，格式：
[{"type":"上衣","label":"白色一字肩针织上衣","description":"白色露肩，针织面料，修身短款"}]`;
}

// 纯 chips（无自由文本）时按类型硬过滤，保证清单只含指定类别；有自由文本时信任模型语义匹配。
export function filterComponentsByScope(components, scope) {
  const { categories, text } = normalizeCostumeScope(scope);
  if (!categories.length || text) return components;
  const allowed = new Set(categories.flatMap((category) => SCOPE_TYPE_MAP[category] || []));
  return components.filter((component) => allowed.has(component.type));
}

export function buildDescribeRequest({ model, imageBytes, mime = 'image/webp', prompt = DESCRIBE_BODY_PROMPT }) {
  return {
    model,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          {
            type: 'image_url',
            image_url: { url: `data:${mime};base64,${Buffer.from(imageBytes).toString('base64')}` },
          },
        ],
      },
    ],
    temperature: 0.4,
    max_tokens: 1200,
  };
}

export function parseDescribeResult(payload) {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === 'string' && content.trim()) return content.trim();
  if (Array.isArray(content)) {
    const text = content
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('')
      .trim();
    if (text) return text;
  }
  return null;
}

const COMPONENT_TYPES = ['上衣', '下装', '外套', '连衣裙', '鞋履', '包袋', '帽子', '配饰', '其他'];

// 解析视觉模型返回的组件清单：容忍代码块/前后缀文字，逐项清洗去重，上限 10 件。
export function parseCostumeComponents(text) {
  if (typeof text !== 'string') return [];
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end <= start) return [];
  let rows;
  try { rows = JSON.parse(text.slice(start, end + 1)); } catch { return []; }
  if (!Array.isArray(rows)) return [];
  const seen = new Set();
  const components = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const label = String(row.label || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60);
    if (!label || seen.has(label)) continue;
    seen.add(label);
    components.push({
      type: COMPONENT_TYPES.includes(row.type) ? row.type : '其他',
      label,
      description: String(row.description || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200),
    });
    if (components.length >= 10) break;
  }
  return components;
}

// analyzeImage: 返回描述文本；失败抛 DescribeError（上游原文已脱敏）。
export async function analyzeImage({
  imageBytes,
  mime = 'image/webp',
  baseUrl,
  apiKey,
  model,
  fetchImpl = fetch,
  timeoutMs = 120_000,
  prompt = DESCRIBE_BODY_PROMPT,
}) {
  if (!apiKey) throw new DescribeError(503, '图片分析服务未配置凭据，请联系维护者。', 'site');
  const url = `${String(baseUrl || '').replace(/\/+$/, '')}/chat/completions`;
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(buildDescribeRequest({ model, imageBytes, mime, prompt })),
    });
  } catch (error) {
    throw new DescribeError(
      502,
      sanitizeUpstreamDetail(`${error.name || 'Error'}: ${error.message || error}`, [apiKey]),
    );
  }
  const text = await response.text().catch(() => '');
  let payload = null;
  try { payload = JSON.parse(text); } catch { /* 非 JSON 原文走 text */ }
  if (!response.ok || payload?.error) {
    const status = Number(response.status) || 502;
    throw new DescribeError(
      status,
      upstreamErrorDetail({ status, statusText: response.statusText, payload, text, secrets: [apiKey] }),
    );
  }
  const result = parseDescribeResult(payload);
  if (!result) {
    throw new DescribeError(
      502,
      upstreamErrorDetail({ status: 502, payload, text, secrets: [apiKey] }),
    );
  }
  return result.slice(0, 4000);
}
