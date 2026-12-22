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
- 用客观、具体的形容词，避免空泛的「身材很好」。
- 输出一段连贯的中文描写，150-300 字，不要标题、不要列表、不要解释说明，直接输出描述正文。`;

export class DescribeError extends Error {
  constructor(status, detail, source = 'magpie') {
    super(detail);
    this.status = status;
    this.detail = detail;
    this.source = source;
  }
}

export function buildDescribeRequest({ model, imageBytes, mime = 'image/webp' }) {
  return {
    model,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: DESCRIBE_BODY_PROMPT },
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

// analyzeImage: 返回描述文本；失败抛 DescribeError（上游原文已脱敏）。
export async function analyzeImage({
  imageBytes,
  mime = 'image/webp',
  baseUrl,
  apiKey,
  model,
  fetchImpl = fetch,
  timeoutMs = 120_000,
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
      body: JSON.stringify(buildDescribeRequest({ model, imageBytes, mime })),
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
