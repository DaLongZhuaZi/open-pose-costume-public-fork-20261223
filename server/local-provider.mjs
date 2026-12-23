// 本地 RTX3060 provider：经 tailnet 调 TX_2 ComfyUI（Qwen-Image-2.1 多参考；
// 默认档 PRISM-Q compact Turbo 量化，保真档 Q4_K_M base）。
// ComfyUI 只绑 tailnet IP、无鉴权，绝不暴露公网；opc-api 是唯一调用方。
// 本地离线明确报错，绝不自动回落云端（用户手动切换）。
import { randomInt } from 'node:crypto';
import sharp from 'sharp';

export const LOCAL_MODEL = 'prism-q-qwen-image-2.1-turbo-compact';
export const LOCAL_FIDELITY_MODEL = 'qwen-image-2.1-Q4_K_M';
export const LOCAL_OFFLINE_DETAIL =
  '本地 RTX3060 离线：无法连接 ComfyUI（电脑未开机或 ComfyUI 未启动）。未自动切换云端，请开机后重试或手动切回本站 Gemini。';

// 前端尺寸 -> 本地画布（6GB 显存 768 档，约 0.6MP）
const LOCAL_SIZES = {
  '1024x1536': [640, 960],
  '1536x1024': [960, 640],
  '1024x1024': [768, 768],
  '2048x2048': [768, 768],
  auto: [640, 960],
};

export function localSizeFor(size) {
  return LOCAL_SIZES[size] || LOCAL_SIZES.auto;
}

// 本地 Qwen-Image-2.1 专用画质增补（与云端 Gemini 提示词分开，云端不动）。
// 只修脏感/噪点/肤质，不美化、不改长相身材肤色深浅（保真铁律）。
export const LOCAL_SKIN_SEGMENT =
  '【本地画质】皮肤干净通透、肤色均匀，细腻真实的皮肤纹理与自然毛孔，柔和均匀的光线，画面干净无噪点、无脏感；' +
  'clean clear skin, even skin tone, fine natural skin texture, soft even lighting, clean image. ' +
  '不改变人物长相、身材比例与肤色深浅。';
export const LOCAL_CLEAN_SEGMENT =
  '【本地画质】画面干净通透、色彩均匀，柔和均匀的光线，无噪点、无脏感；clean image, even colors, soft even lighting.';
export const LOCAL_NEGATIVE =
  '多人，拼贴，文字，水印，低质量，变形，模糊，脏皮肤，肤色不均，斑驳，噪点，颗粒感，塑料皮肤，蜡像感，油腻反光，' +
  'dirty skin, blotchy skin, uneven skin tone, noisy, grainy, plastic skin, waxy skin, blurry, ' +
  'headless, no head, missing head, missing limbs, missing arms, missing hands, dress form, tailor mannequin';
// 四方向标准模特图本身就是四面板同人物，负面词不能再禁「多人/拼贴」，
// 改为禁服装、遮挡与额外人物；只用于 character-sheet-nsfw 类别。
export const LOCAL_NSFW_MODEL_NEGATIVE =
  'clothing, underwear, accessories, jewelry, censored, mosaic, extra people, different people, inconsistent face, inconsistent body proportions, ' +
  '文字，水印，低质量，变形，模糊，脏皮肤，肤色不均，斑驳，噪点，颗粒感，塑料皮肤，蜡像感，油腻反光，' +
  'dirty skin, blotchy skin, uneven skin tone, noisy, grainy, plastic skin, waxy skin, blurry, ' +
  'headless, no head, missing head, missing limbs, missing arms, missing hands';
const PERSON_CATEGORIES = new Set(['studio', 'character-sheet', 'character-sheet-nsfw', 'mcp', 'other', '']);
export function localPromptFor(prompt, category = '') {
  const anime = /二次元|2D Japanese anime/.test(prompt);
  if (anime) return `${prompt}\n${LOCAL_CLEAN_SEGMENT}`;
  if (PERSON_CATEGORIES.has(category || '')) return `${prompt}\n${LOCAL_SKIN_SEGMENT}`;
  return `${prompt}\n${LOCAL_CLEAN_SEGMENT}`;
}

// 提取类是结构保真任务（进素材库复用）：本地切回20步CFG3定版，不走Turbo6步CFG1
// （CFG1负面词不生效、指令遵循弱，复杂透视易丢头丢肢体，2026-12-23无头实发）。
// 一图解析的服饰/姿势提取 category=analyze，同样保真档。角色标准图同理。
export const LOCAL_FIDELITY_CATEGORIES = new Set([
  'character-sheet', 'character-sheet-nsfw', 'pose-extract', 'costume-extract', 'costume-decompose', 'analyze',
]);
export function localModelFor(category = '') {
  return LOCAL_FIDELITY_CATEGORIES.has(category || '') ? LOCAL_FIDELITY_MODEL : LOCAL_MODEL;
}
export const LOCAL_EXTRACT_CATEGORIES = new Set([
  'pose-extract', 'costume-extract', 'costume-decompose', 'analyze',
]);

// 本地提取参考预处理：裁掉截图黑边（边缘连续近黑行/列）+ 四边垫白边12%，
// 给头和手留入画空间（极端透视原图头小易被模型丢弃）。只作用于提取类，
// 生图三参考不垫边，避免改变构图语义。失败时原样返回，不阻断生成。
export async function preprocessLocalReference(buffer, category = '') {
  if (!LOCAL_EXTRACT_CATEGORIES.has(category || '')) return buffer;
  try {
    const { data, info } = await sharp(buffer).rotate().raw().toBuffer({ resolveWithObject: true });
    const { width, height, channels } = info;
    const dark = (x, y) => {
      const i = (y * width + x) * channels;
      return data[i] <= 16 && data[i + 1] <= 16 && data[i + 2] <= 16;
    };
    const rowDark = (y) => { let n = 0; for (let x = 0; x < width; x += 4) if (dark(x, y)) n++; return n / Math.ceil(width / 4) > 0.98; };
    const colDark = (x) => { let n = 0; for (let y = 0; y < height; y += 4) if (dark(x, y)) n++; return n / Math.ceil(height / 4) > 0.98; };
    let top = 0, bottom = height - 1, left = 0, right = width - 1;
    while (top < height / 2 && rowDark(top)) top++;
    while (bottom > height / 2 && rowDark(bottom)) bottom--;
    while (left < width / 2 && colDark(left)) left++;
    while (right > width / 2 && colDark(right)) right--;
    // 只裁成规模的黑边（>=2%），避免误裁深色背景主体图边缘几像素。
    const crop = {
      left: left >= width * 0.02 ? left : 0,
      top: top >= height * 0.02 ? top : 0,
      width: width - (left >= width * 0.02 ? left : 0) - (width - 1 - right >= width * 0.02 ? width - 1 - right : 0),
      height: height - (top >= height * 0.02 ? top : 0) - (height - 1 - bottom >= height * 0.02 ? height - 1 - bottom : 0),
    };
    let image = sharp(buffer).rotate();
    if (crop.left || crop.top || crop.width !== width || crop.height !== height) image = image.extract(crop);
    const padX = Math.round(crop.width * 0.12);
    const padY = Math.round(crop.height * 0.12);
    return await image
      .extend({ left: padX, right: padX, top: padY, bottom: padY, background: { r: 255, g: 255, b: 255 } })
      .webp({ quality: 92 })
      .toBuffer();
  } catch {
    return buffer;
  }
}

export function buildComfyWorkflow({ prompt, size, imageNames = [], seed = randomInt(0, 2 ** 31), category = '' }) {
  const [width, height] = localSizeFor(size);
  const fidelity = LOCAL_FIDELITY_CATEGORIES.has(category || '');
  const latent = imageNames.length ? ['5', 2] : ['6', 0];
  const workflow = {
    3: {
      class_type: 'CLIPLoader',
      inputs: { clip_name: 'qwen3vl_8b_int8_convrot.safetensors', type: 'qwen_image', device: 'cpu' },
    },
    4: { class_type: 'VAELoader', inputs: { vae_name: 'qwen_image_2.1_vae_bf16.safetensors' } },
    5: {
      class_type: 'TextEncodeQwenImage21',
      inputs: {
        clip: ['3', 0],
        vae: ['4', 0],
        prompt: localPromptFor(prompt, category),
        negative_prompt: category === 'character-sheet-nsfw' ? LOCAL_NSFW_MODEL_NEGATIVE : LOCAL_NEGATIVE,
        resolution: 768,
      },
    },
    8: { class_type: 'VAEDecode', inputs: { samples: ['7', 0], vae: ['4', 0] } },
    9: { class_type: 'SaveImage', inputs: { images: ['8', 0], filename_prefix: 'opc/local' } },
  };
  if (fidelity) {
    // 保真档（提取/标准图/一图解析）：Q4 base 20步 CFG3，负面词生效，
    // Turbo 蒸馏不适合 CFG3（2026-12-23 用户批准 PRISM 默认档时定）。
    workflow[1] = { class_type: 'UnetLoaderGGUF', inputs: { unet_name: 'qwen-image-2.1-Q4_K_M.gguf' } };
    // QwenImage21Cache 实测采样 17.8s/it -> 6.8s/it（20步 cfg3 er_sde 不变）。
    workflow[2] = { class_type: 'QwenImage21Cache', inputs: { model: ['1', 0], device: 'cpu', dtype: 'int8' } };
    workflow[7] = {
      class_type: 'KSampler',
      inputs: {
        model: ['2', 0],
        positive: ['5', 0],
        negative: ['5', 1],
        // 有参考图时用编码器 latent（画布跟随参考图）；纯文字用空 latent 按尺寸档。
        latent_image: latent,
        seed,
        steps: 20,
        cfg: 3,
        sampler_name: 'er_sde',
        scheduler: 'beta',
        denoise: 1,
      },
    };
  } else {
    // 默认档：PRISM-Q compact（Turbo 检查点 int8 trellis 量化，保真分 60.5
    // vs Q4_K_M 25.1，同体积；2026-12-23 同任务对比后用户批准正式切换）。
    // stock UNETLoader 加载（PRISM-Q 节点包 patch 解码），官方 Turbo
    // 8步 CFG1 euler + ManualSigmas 官方 schedule，负面词不生效。
    workflow[1] = {
      class_type: 'UNETLoader',
      inputs: { unet_name: 'prism_q_qwen_image_2.1_turbo_compact.safetensors', weight_dtype: 'default' },
    };
    workflow[13] = {
      class_type: 'ManualSigmas',
      inputs: { sigmas: '1.0, 0.978453, 0.95418, 0.926626, 0.89508, 0.845148, 0.704534, 0.414568, 0' },
    };
    workflow[14] = { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } };
    workflow[7] = {
      class_type: 'SamplerCustom',
      inputs: {
        model: ['1', 0],
        add_noise: true,
        noise_seed: seed,
        cfg: 1,
        positive: ['5', 0],
        negative: ['5', 0],
        sampler: ['14', 0],
        sigmas: ['13', 0],
        latent_image: latent,
      },
    };
  }
  if (!imageNames.length)
    workflow[6] = {
      class_type: 'EmptyLatentImage',
      inputs: { width, height, batch_size: 1 },
    };
  imageNames.forEach((name, index) => {
    // LoadImage 节点从 20 起编号，避免覆盖 12/13/14 采样节点
    // （三参考时曾覆盖 Turbo LoRA 致 ComfyUI validation 400，2026-12-23 实发）。
    const nodeId = String(20 + index);
    workflow[nodeId] = { class_type: 'LoadImage', inputs: { image: name } };
    workflow[5].inputs[`images.image_${index + 1}`] = [nodeId, 0];
  });
  return workflow;
}

export class LocalProviderError extends Error {
  constructor(status, detail) {
    super(detail);
    this.status = status;
    this.detail = detail;
    this.source = 'local';
  }
}

async function comfyFetch(base, path, options, timeoutMs) {
  let response;
  try {
    response = await fetch(`${base}${path}`, {
      ...options,
      signal: options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    // 连接被拒/超时/无路由 = 本地离线，明确报错不回落云端。
    throw new LocalProviderError(503, `${LOCAL_OFFLINE_DETAIL}（${error?.cause?.code || error?.name || 'fetch failed'}）`);
  }
  return response;
}

export async function checkLocalOnline(base, timeoutMs = 4000) {
  try {
    const response = await fetch(`${base}/system_stats`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return { online: false };
    const payload = await response.json().catch(() => null);
    const device = payload?.devices?.[0];
    return {
      online: true,
      device: device?.name || '',
      vramFreeMb: device?.vram_free ? Math.round(device.vram_free / 1048576) : null,
      vramTotalMb: device?.vram_total ? Math.round(device.vram_total / 1048576) : null,
    };
  } catch {
    return { online: false };
  }
}

// 768+超分（用户 2026-12-23 批准）：4x-UltraSharp 原生 4 倍超分后 lanczos
// 回缩 0.375，净交付约 1.5 倍原尺寸，锐而不假；提编码分辨率会同步放大
// CPU 编码瓶颈，不取。超分独立成第二个 ComfyUI 任务在生成后提交：同图谱
// 内 ComfyUI 会在采样前预载超分模型，6GB 显存被挤爆 SamplerCustom OOM
// （2026-12-23 实发）；分开提交后模型管理自动腾显存。所有本地类别生效。
export function buildUpscaleWorkflow(imageName) {
  return {
    1: { class_type: 'LoadImage', inputs: { image: imageName } },
    2: { class_type: 'UpscaleModelLoader', inputs: { model_name: '4x-UltraSharp.pth' } },
    3: { class_type: 'ImageUpscaleWithModel', inputs: { upscale_model: ['2', 0], image: ['1', 0] } },
    4: { class_type: 'ImageScaleBy', inputs: { image: ['3', 0], upscale_method: 'lanczos', scale_by: 0.375 } },
    5: { class_type: 'SaveImage', inputs: { images: ['4', 0], filename_prefix: 'opc/local-upscaled' } },
  };
}

async function uploadToComfy(base, signal, buffer, filename, mime) {
  const form = new FormData();
  form.set('image', new Blob([buffer], { type: mime }), filename);
  form.set('overwrite', 'true');
  const response = await comfyFetch(base, '/upload/image', { method: 'POST', body: form, signal }, 60_000);
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.name)
    throw new LocalProviderError(response.status || 502,
      `本地 ComfyUI 上传图片失败 HTTP ${response.status}：${JSON.stringify(payload || {}).slice(0, 300)}`);
  return payload.name;
}

// 提交一个 ComfyUI 任务并等到终态，返回 history entry；失败抛 LocalProviderError。
async function runComfyPrompt(base, signal, workflow, timeoutMs, label) {
  const submitted = await comfyFetch(base, '/prompt', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: workflow, client_id: 'opc-api' }),
  }, 60_000);
  const submitPayload = await submitted.json().catch(() => null);
  if (!submitted.ok || !submitPayload?.prompt_id) {
    // node_errors 里才有具体哪个节点/输入不合法，一并带出便于定位（截断防超长）。
    const nodeErrors = submitPayload?.node_errors
      ? ` node_errors=${JSON.stringify(submitPayload.node_errors).slice(0, 600)}`
      : '';
    throw new LocalProviderError(submitted.status || 502,
      `本地 ComfyUI ${label}提交失败 HTTP ${submitted.status}：${JSON.stringify(submitPayload?.error || submitPayload || {}).slice(0, 400)}${nodeErrors}`);
  }
  const promptId = submitPayload.prompt_id;
  const deadline = Date.now() + timeoutMs;
  try {
    while (Date.now() < deadline) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 3000);
        signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
      });
      const response = await comfyFetch(base, `/history/${promptId}`, { signal }, 30_000);
      const history = await response.json().catch(() => null);
      const entry = history?.[promptId];
      if (!entry) continue;
      const finished = entry.status?.completed || ['success', 'error'].includes(entry.status?.status_str);
      if (!finished) continue;
      if (entry.status?.status_str === 'error') {
        const messages = (entry.status.messages || [])
          .filter(([kind]) => kind === 'execution_error')
          .map(([, data]) => `${data?.node_type || ''}: ${data?.exception_message || ''}`)
          .join('; ');
        throw new LocalProviderError(502, `本地 ComfyUI ${label}执行失败：${messages.slice(0, 400) || 'unknown error'}`);
      }
      return entry;
    }
    throw new LocalProviderError(504, `本地 ComfyUI ${label}超时，未自动切换云端。`);
  } catch (error) {
    if (signal.aborted) {
      // 取消：通知 ComfyUI 中断当前执行并清队列中的本任务（尽力而为）。
      void fetch(`${base}/interrupt`, { method: 'POST', signal: AbortSignal.timeout(5000) }).catch(() => undefined);
      void fetch(`${base}/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delete: [promptId] }),
        signal: AbortSignal.timeout(5000),
      }).catch(() => undefined);
    }
    throw error;
  }
}

async function fetchComfyImage(base, signal, output) {
  const params = new URLSearchParams({
    filename: output.filename,
    subfolder: output.subfolder || '',
    type: output.type || 'output',
  });
  const imageResponse = await comfyFetch(base, `/view?${params}`, { signal }, 60_000);
  if (!imageResponse.ok)
    throw new LocalProviderError(imageResponse.status, `本地 ComfyUI 取图失败 HTTP ${imageResponse.status}`);
  return Buffer.from(await imageResponse.arrayBuffer());
}

function toDataUrl(bytes) {
  const mime = bytes[0] === 0x89 ? 'image/png' : bytes[0] === 0xff ? 'image/jpeg' : 'image/webp';
  return `data:${mime};base64,${bytes.toString('base64')}`;
}

// 跨模型任务间卸载：PRISM 与 Q4 同进程切换时旧模型显存不卸净会 OOM
// （2026-12-23 对比实发 allocated 4.75GiB）。opc-api 本地串行闸门保证
// 同时只有一个本地任务，故模块级记录上次模型即可；类别模型变化时先
// POST /free 卸载并等显存回落再提交。卸载失败只记日志不阻断（提交后
// 若 OOM 会以 ComfyUI 原文报错透传）。
let lastLocalModel = null;
export async function unloadComfyModels(base, signal) {
  const response = await comfyFetch(base, '/free', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ unload_models: true, free_memory: true }),
  }, 30_000);
  if (!response.ok) throw new LocalProviderError(response.status, `本地 ComfyUI 模型卸载失败 HTTP ${response.status}`);
  // 等显存回落（最多约 15 秒）：桌面基线约 1GB，空闲应回到 4.5GB 以上。
  for (let i = 0; i < 5; i++) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const status = await checkLocalOnline(base).catch(() => ({ online: false }));
    if (!status.online || (status.vramFreeMb ?? 0) >= 4500) break;
  }
}

// images: webp Buffer 数组（prepareReferences 输出）。返回 data URL。
export async function callLocalComfy({ base, job, images, onStatus }) {
  const signal = job.controller.signal;
  const imageNames = [];
  for (const [index, rawImage] of images.entries()) {
    const image = await preprocessLocalReference(rawImage, job.category || '');
    imageNames.push(await uploadToComfy(base, signal, image, `opc-${job.id}-${index + 1}.webp`, 'image/webp'));
  }

  const model = localModelFor(job.category || '');
  if (lastLocalModel && lastLocalModel !== model) {
    try {
      console.log(`[local] job ${job.id} 跨模型 ${lastLocalModel} -> ${model}，先卸载旧模型`);
      await unloadComfyModels(base, signal);
    } catch (error) {
      if (signal.aborted) throw error;
      console.warn(`[local] job ${job.id} 模型卸载失败，继续提交：${error?.detail || error?.message || error}`);
    }
  }
  lastLocalModel = model;
  const workflow = buildComfyWorkflow({ prompt: job.prompt, size: job.size, imageNames, category: job.category || '' });
  onStatus?.('generating');
  const entry = await runComfyPrompt(base, signal, workflow, 15 * 60 * 1000, '生成');
  const output = entry.outputs?.['9']?.images?.[0];
  if (!output) throw new LocalProviderError(502, '本地 ComfyUI 生成完成但无输出图。');
  const original = await fetchComfyImage(base, signal, output);

  // 超分段：失败回退原图并记日志，不静默、不整单失败（原图已生成成功）。
  try {
    const startedAt = Date.now();
    const name = await uploadToComfy(base, signal, original, `opc-${job.id}-orig.png`, 'image/png');
    const upEntry = await runComfyPrompt(base, signal, buildUpscaleWorkflow(name), 5 * 60 * 1000, '超分');
    const upOutput = upEntry.outputs?.['5']?.images?.[0];
    if (!upOutput) throw new LocalProviderError(502, '超分完成但无输出图');
    const upscaled = await fetchComfyImage(base, signal, upOutput);
    console.log(`[local] job ${job.id} 超分完成 ${Math.round((Date.now() - startedAt) / 100) / 10}s，交付超分图`);
    return toDataUrl(upscaled);
  } catch (error) {
    if (signal.aborted) throw error;
    console.warn(`[local] job ${job.id} 超分失败，回退交付原图：${error?.detail || error?.message || error}`);
    return toDataUrl(original);
  }
}
