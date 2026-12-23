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

// ---- 三工坊提示词（与网页 src/costume-workshop.ts / src/workshops.ts 同源，改一处须同步另一处）----
export function componentExtractionPrompt(component = {}) {
  const label = String(component.label || '').trim();
  const type = String(component.type || '其他').trim();
  const description = String(component.description || '').trim();
  return `From the attached outfit image, extract ONLY this single clothing item: ${label} (${type})${description ? ` — ${description}` : ''}.
Show it alone as a clean product reference on a plain white background, front-facing, fully in frame with margin, arranged as a flat lay or invisible-body display.
Remove the person, face, hair, skin, body parts, mannequin, original background, and ALL other garments, shoes and accessories that are not this item. Do not include any human figure or any other clothing piece.
Preserve this item's original design, silhouette, cut, fit/looseness, length, proportions, colors, fabric texture, patterns and decorative details as faithfully as possible. Do not slim, reshape, beautify or recolor it to a model template. Do not invent extra details or unseen parts beyond what is visible. No text, labels, added logos or borders.`;
}

export function fusionPrompt(items, supplement = '', mode = 'set', dimension = 'real') {
  const extra = String(supplement || '').trim();
  const dim = dimensionPrompt(dimension);
  if (mode === 'partial') {
    const lines = items.map((item, index) => {
      const part = String(item.part || '').trim();
      return `图${index + 1}（${item.title}）：${part ? `只取「${part}」` : '整件取用'}`;
    }).join('\n');
    return `${dim}\n把所附 ${items.length} 张参考图中指定的部分取出来，融合成一件/一套全新的服装，生成一张新款服装参考图。
取用清单（与参考图顺序严格对应）：
${lines}
要求：每张图只取清单指定的部分，忽略该图其余的服装、人物、脸、头发、皮肤、背景与配饰，未指定的部分一律不要带入结果。把取用的部分组合成结构连贯的一件/一套新服装：上下衔接与接缝自然、比例协调、像同一件成衣，不要简单并排陈列、不要拼贴感。保留各取用部分原有的款式、颜色、材质、图案、版型松紧与细节原样，不要改色、不要把取用部分修细或美化归一、不要臆造未指定的单品。白底平铺或隐形人台展示，完整入画留边距、不裁断。不出现人物、脸、头发、皮肤或人体。${extra ? `补充要求：${extra}。` : ''}无文字、无标签、无边框。`;
  }
  const names = items.map((item, index) => `${index + 1}. ${item.title}`).join('\n');
  return `${dim}\n把所附 ${items.length} 张参考图中的服装单品组合成一套完整穿搭套装，生成一张套装参考图。
单品清单（与参考图顺序对应）：
${names}
要求：所有单品都要出现且只出现一次，按穿搭逻辑整齐陈列为白底平铺或隐形人台展示（上装在上、下装在下、鞋履配饰在侧），完整入画留边距、不裁断。保留每件单品的款式、颜色、材质、版型松紧、长度与细节原样，不要改色、不要增删单品、不要把多件融成一件、不要把单品修细或美化归一。不出现人物、脸、头发、皮肤或人体。${extra ? `补充要求：${extra}。` : ''}无文字、无标签、无边框。`;
}

export function poseParsePrompt(target = '') {
  const scope = String(target || '').trim();
  if (!scope) return POSE_EXTRACTION_PROMPT;
  return `${POSE_EXTRACTION_PROMPT}\nThe image may contain multiple people or actions. Extract ONLY the pose of: ${scope}. Ignore every other person and action in the image completely; the result must contain exactly one figure in that specified pose.`;
}

export function poseTweakPrompt(instruction) {
  return `Redraw the attached pose reference with this adjustment: ${String(instruction || '').trim()}.
Keep the exact same style: one complete full-body figure as a smooth, matte light-gray mannequin with clean contour line work, centered on a plain white or very light background, comfortable margins, nothing cropped. CRITICAL: the mannequin MUST keep its complete, smooth, featureless oval head attached to the neck, and both arms and both hands must stay present and complete; never draw a headless dress-form.
Apply ONLY the requested adjustment. Do not slim, reshape or beautify the figure, and do not change its proportions beyond what the adjustment requires. Every body part, joint angle, head direction, weight distribution and occlusion relationship not mentioned in the adjustment must stay exactly as in the reference. Keep the same viewpoint and framing unless the adjustment explicitly asks to change the camera.
No facial features, hair, skin, clothing, shoes, accessories, props, text, labels or borders — but the smooth oval head itself must always remain. Do not add extra figures, extra limbs, inset views or other angles.`;
}

export const SHEET_OUTFIT_STYLES = ['athletic-high', 'swimsuit-one', 'swimsuit-two', 'sport', 'bodysuit', 'tshirt-jeans', 'original'];
export const CHARACTER_SHEET_OUTFITS = {
  "athletic-high": "全身视角穿同一套高露出度运动套装：贴身哑光纯黑短款运动上衣（sports-bra style cropped athletic top，面料紧贴上身轮廓、完整呈现肩宽与胸部饱满程度，衣长到肋骨下方、露出腰腹）+ 高腰紧身运动短裤（high-waist fitted athletic shorts，紧贴腰臀腿线条）+ 简洁运动鞋。腰腹露出使腰线与腰臀比清晰可见，清晰呈现胸腰臀曲线、胯宽、臀围与大腿小腿线条，运动面料自然跟随身体曲线、不压平不收细；纯色、无图案、无logo、无装饰。面部特写保留妆容与发型特征",
  "swimsuit-one": "全身视角穿同一件纯黑连体竞技泳衣（modest one-piece athletic swimsuit, high-cut leg openings，贴身剪裁完整呈现肩宽、胸腰臀曲线、腰线与臀腿线条）+ 赤脚。泳衣面料紧贴身体轮廓、不压平不收细；纯色、无图案、无logo、无装饰。面部特写保留妆容与发型特征",
  "swimsuit-two": "全身视角穿同一套两件式运动泳衣：贴身纯黑运动泳衣上衣（athletic two-piece / sports bikini top，面料紧贴上身轮廓、完整呈现肩宽与胸部饱满程度，露出腰腹）+ 高腰紧身运动泳裤（high-waist athletic swim shorts，紧贴腰臀腿线条）+ 赤脚。腰腹露出使腰线与腰臀比清晰可见，清晰呈现胸腰臀曲线、胯宽、臀围与大腿小腿线条，不压平不收细；纯色、无图案、无logo、无装饰。面部特写保留妆容与发型特征",
  "sport": "全身视角穿同一套贴身运动套装：合身短袖运动上衣（athletic fitted top，面料贴合上身轮廓，衣长到胯部、完整覆盖腰腹不露腰）+ 高腰紧身瑜伽长裤（high-waist leggings，紧贴腰臀腿线条）+ 运动鞋。清晰呈现肩宽、胸腰臀曲线、腰线、臀腿线条与整体身材比例，运动面料自然跟随身体曲线、不压平不收细；纯色、无图案、无logo。面部特写保留妆容与发型特征",
  "bodysuit": "全身视角穿同一套贴身哑光中性灰连体运动塑形服（form-fitting matte neutral-gray athletic bodysuit, full coverage, modest athletic wear, like a 3D character base mesh / sculpture modeling reference）：面料紧贴身体轮廓，清晰呈现肩宽、胸腰臀曲线、腰线、臀腿线条与整体身材比例，如雕塑素体般凸显体型特点；全覆盖、无图案、无装饰、无褶皱堆叠，不露皮肤细节。面部特写保留妆容与发型特征",
  "tshirt-jeans": "全身视角穿同一套日常合身服装：贴身纯色短袖T恤（合身剪裁、不宽松不oversize、衣长到胯部）+ 高腰紧身牛仔长裤（skinny jeans，紧贴腰臀腿线条）+ 简洁平底鞋。T恤面料自然贴合上身轮廓，清晰呈现肩宽、胸部饱满程度、腰线与腰臀曲线；牛仔裤完整呈现胯宽、臀围与腿型。无图案、无logo、无装饰。面部特写保留妆容与发型特征",
  "original": "全身视角保留参考图中的原服装：款式、颜色、版型松紧、长度与装饰细节与参考图完全一致，四个视角穿同一套；参考图未展示的背面/侧面部分按同一款式自然补全，不发明新装饰、不改色、不换款。服装按原图合身程度呈现人物真实身材曲线，不修细不收紧也不放大。面部特写保留妆容与发型特征"
};
const CHARACTER_IDENTITY_LOCK = "身份与身材锁定（最高优先级）：生成的人物必须是参考图中的同一个人——面部身份、五官、脸型、发型发色、妆容与参考图一致，不要换成另一张脸；身材比例与参考图完全一致：肩宽、胸部饱满程度、腰肢粗细、胯宽臀围、腰臀比、大腿小腿粗细、整体丰满或纤细程度都按参考图原样呈现。禁止纤细化、禁止美化归一、禁止把身材修成标准模特比例、禁止改变胸腰臀比例、禁止缩小胸部体积或压平曲线、禁止剪短或改变发型长度；参考图身材丰满曲线突出，标准图就必须同样丰满、曲线同样突出，服装合身呈现真实曲线，不要把曲线压平或收细。";
const FACE_CROP_LOCK = "双参考说明：共附两张参考图，是同一个人。第1图是人物原图，用于身材比例与发型整体（画风按画风强制要求，不跟随原图）；第2图是同一人物的面部特写裁切放大图，是面部身份的最高依据——四个视角的脸（尤其正面全身与面部特写格）必须严格按第2图的这张脸生成：眼型大小与眼距、眼尾走向、卧蚕与睫毛眼线、眉形、鼻梁鼻头、唇形唇色与嘴角、脸型长宽与下巴、腮红位置浓淡、刘海形态与分缝，逐项与第2图一致，禁止换成通用漂亮脸、禁止平均化五官、禁止改变眼型与脸型。第2图中的帽子/头饰/手/背景/服装只是裁切带入的无关内容，一律忽略不要画入标准图；第2图头部若有倾斜，标准图摆正头部但五官本身不变。";
const sheetCommon = (outfit) =>
  `四个视角必须是同一个人：五官、脸型、发型发色、肤色、体型比例完全一致，${CHARACTER_SHEET_OUTFITS[outfit]}，站姿自然放松。纯白背景、统一柔和光线，画风严格按画风强制要求（不跟随参考图画风），各视角完整入画不裁断、间距均匀。不要文字、标签、边框、水印，不要其他人物。`;

export function characterSheetPrompt(description = '', profile = '', outfit = 'athletic-high', options = {}) {
  const extra = String(description || '').trim();
  const archive = String(profile || '').trim();
  const dim = dimensionPrompt(options.dimension || 'real');
  return `${dim}\n把所附人物图解析成一张标准角色参考图（character reference sheet）：同一位人物在同一张图内以四个视角并排展示——正面全身、侧面全身、背面全身、面部特写。${sheetCommon(outfit)}
${CHARACTER_IDENTITY_LOCK}${options.faceCrop ? `\n${FACE_CROP_LOCK}` : ''}${archive ? `\n人物特征档案（生成前对参考图的分析，四个视角都必须严格按此呈现面部、发型与身材比例，不得弱化其中写明的丰满程度与曲线）：${archive}` : ''}${extra ? `\n升级要求（在保持同一人物身份与身材比例的基础上按此调整，未提及的面部与身材特征一律保持参考图原样）：${extra}。调整要同时体现在全部四个视角上并保持一致；若升级要求明确指定了服装，则按指定服装替换上述标准图服装样式，否则保持所选样式。` : ''}\n${dim}`;
}

export function characterSheetFromTextPrompt(description, outfit = 'athletic-high', dimension = 'real') {
  const effective = outfit === 'original' ? 'tshirt-jeans' : outfit;
  const dim = dimensionPrompt(dimension);
  return `${dim}\n根据以下文字描述创作一位人物，并生成一张标准角色参考图（character reference sheet）：同一位人物在同一张图内以四个视角并排展示——正面全身、侧面全身、背面全身、面部特写。${sheetCommon(effective)}身材比例严格按人物描述呈现：描述写丰满就丰满、写纤细就纤细，禁止自行纤细化或美化归一；描述未提及身材时采用匀称自然的比例，不要默认纤细模特身材；画风严格按画风强制要求，描述中的画风词与之冲突时以强制要求为准。若人物描述明确指定了服装，则按指定服装替换上述标准图服装样式，否则保持所选样式。
人物描述：${String(description || '').trim()}。\n${dim}`;
}

// 本地专属虚拟角色四方向标准模特图：只接受纯文字虚构成年角色描述，
// 不接受照片/素材图/角色库图片，且只能 route=local。提示词与网页同源定稿版。
export const LOCAL_FICTIONAL_MODEL_OUTFIT = 'local-nude-model';
export function localFictionalModelSheetPrompt(profile) {
  return `Create a professional character model reference sheet of a fictional adult woman in her late 20s, based only on this text description: ${String(profile || '').trim()}. One single image divided into four equal vertical panels showing the exact same fictional character from four directions: front view, left side view, back view, right side view. In every full-body panel she stands in a neutral standard model pose, arms opened slightly away from the body, palms facing forward, legs straight and slightly apart, head level, looking straight ahead in front view. She is fully nude with no clothing, no underwear, no accessories, no jewelry, plain neutral studio background, even soft studio lighting, full body visible head to toe in each panel with comfortable margins. Keep face, hairstyle, hair color, body proportions, bust-waist-hip measurements and skin tone identical across all four panels and faithful to the description; do not slim, beautify or normalize the body. Photorealistic, clean skin texture, no text, no watermark, no extra people, no collage borders beyond the four panels.`;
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

const routeSchema = { type: 'string', enum: ['site', 'local'], description: '生成通道：site=本站 Gemini 云端（默认，计每日额度），local=本地 RTX3060 ComfyUI（不计额度、无云端拦截，需电脑开机，离线明确报错不回落云端，约数分钟）' };
const dimensionSchema = { type: 'string', enum: ['real', 'anime'], description: '画风强制二选一：real=三次元真人写实（默认），anime=二次元动画插画。最高优先级，优先于参考图画风' };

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
    description: '姿势工坊解析：从一张人物图提取素体姿势参考（灰色人偶线稿、只留动作）。target 可指定只解析图中某个人物/某部分动作（如「左边穿红裙的人」）。image 为本地路径（仅 stdio）、URL 或 base64 对象。消耗 1 次每日额度（route=local 不计）。save_to_asset=true 入姿势素材库。',
    inputSchema: {
      type: 'object', required: ['image'],
      properties: { image: refSchema, target: { type: 'string', description: '指定人物/部位，如「左边的人」「只看上半身动作」' }, save_to_asset: { type: 'boolean', description: 'true=结果入姿势素材库' }, asset_title: { type: 'string', description: '入库标题，默认「姿势参考」' }, route: { type: 'string', enum: ['site', 'local'], description: '生成通道：site=本站 Gemini 云端（默认，计每日额度），local=本地 RTX3060 ComfyUI（不计额度、无云端拦截，需电脑开机，离线明确报错不回落云端，约数分钟）' }, save_to: { type: 'string', description: '仅 stdio：保存路径' } },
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
  {
    name: 'analyze_costume_components',
    description: '服装工坊：识别图中服装组件清单（类型/名称/描述，最多10件）。scope_categories/scope_text 指定只解析部分（如只看上衣、只解析红色连衣裙和帽子），指定范围无匹配返回空清单+notFound。消耗 1 次每日额度，失败回补。识别后用 extract_costume_component 逐件拆解提取。',
    inputSchema: {
      type: 'object', required: ['image'],
      properties: {
        image: refSchema,
        scope_categories: { type: 'array', items: { type: 'string', enum: ['上衣', '下装', '外套', '鞋履', '配饰'] }, description: '只解析这些类别，可多选；不填=全部' },
        scope_text: { type: 'string', description: '自由文本范围，如「只解析红色连衣裙和帽子」「只看下半身」' },
      },
    },
  },
  {
    name: 'extract_costume_component',
    description: '服装工坊拆解提取：从整套穿搭图只提取指定单品（白底单品图，去人去其他衣物）。label/type/description 来自 analyze_costume_components 或手动指定。每张消耗 1 次每日额度（route=local 不计）。save_to_asset=true 时结果直接入服饰素材库。',
    inputSchema: {
      type: 'object', required: ['image', 'label'],
      properties: {
        image: refSchema,
        label: { type: 'string', description: '单品名称，如「米白色一字肩针织上衣」' },
        type: { type: 'string', enum: ['上衣', '下装', '外套', '连衣裙', '鞋履', '包袋', '帽子', '配饰', '其他'], description: '默认 其他' },
        description: { type: 'string', description: '单品细节描述（识别结果的 description）' },
        route: routeSchema, save_to: { type: 'string', description: '仅 stdio：保存路径' },
        save_to_asset: { type: 'boolean', description: 'true=结果入服饰素材库（标题默认 label）' },
        asset_title: { type: 'string', description: '入库标题，默认 label' },
      },
    },
  },
  {
    name: 'fuse_costumes',
    description: '服装工坊融合：2-8 张服饰图。mode=set 套装陈列（单品各出现一次组合成套装平铺）；mode=partial 部分融合（每项 part 指定取用部分、留空整件取用，融合成新款；至少一项填 part 或 supplement 说明融合方式）。消耗 1 次每日额度（route=local 不计）。save_to_asset=true 入服饰素材库。',
    inputSchema: {
      type: 'object', required: ['items'],
      properties: {
        items: {
          type: 'array', minItems: 2, maxItems: 8,
          items: {
            type: 'object', required: ['image'],
            properties: {
              image: refSchema,
              part: { type: 'string', description: '部分融合时从这张图取用的部分，如「上衣」「裙摆图案」；留空整件取用' },
              title: { type: 'string', description: '单品名（提示词清单用），默认按素材标题/序号' },
            },
          },
        },
        mode: { type: 'string', enum: ['set', 'partial'], description: '默认 set 套装陈列' },
        supplement: { type: 'string', description: '补充要求，如风格/季节/融合方式' },
        dimension: dimensionSchema, route: routeSchema,
        save_to: { type: 'string', description: '仅 stdio：保存路径' },
        save_to_asset: { type: 'boolean', description: 'true=结果入服饰素材库' },
        asset_title: { type: 'string', description: '入库标题，默认「融合套装」/「部分融合新款」' },
      },
    },
  },
  {
    name: 'tweak_pose',
    description: '姿势工坊微调：基于姿势参考图按指令重绘（抬手/转头/坐站转换/拉远镜头等），保持灰模人偶风格与未指定部位不变，结果可作新参考连续微调。消耗 1 次每日额度（route=local 不计）。save_to_asset=true 入姿势素材库。',
    inputSchema: {
      type: 'object', required: ['image', 'instruction'],
      properties: {
        image: refSchema,
        instruction: { type: 'string', description: '微调指令，如「抬起左手挥手」「头部转向右侧」' },
        route: routeSchema, save_to: { type: 'string', description: '仅 stdio：保存路径' },
        save_to_asset: { type: 'boolean', description: 'true=结果入姿势素材库' },
        asset_title: { type: 'string', description: '入库标题，默认「微调姿势」' },
      },
    },
  },
  {
    name: 'analyze_character_profile',
    description: '角色工坊：分析人物图产出面部与身材特征档案（可编辑后传给 generate_character_sheet 的 profile 锁定比例，防纤细化归一）。消耗 1 次每日额度，失败回补。',
    inputSchema: {
      type: 'object', required: ['image'],
      properties: { image: refSchema },
    },
  },
  {
    name: 'generate_character_sheet',
    description: '角色工坊标准角色图：同一人物正面/侧面/背面全身+面部特写四视角。给 image 则解析/升级该人物（description 为升级要求，profile 为档案锁定，face_crop=true 默认带面部特写裁切双参考）；不给 image 则按 description 纯文字生成。outfit 服装样式默认 athletic-high 高露出运动套装。outfit=local-nude-model 为本地专属虚拟角色四方向标准模特图（正面/左侧面/背面/右侧面）：只接受 description 纯文字虚构成年角色，禁止 image/profile/face_crop，必须显式 route=local，不自动切云端；save_to_asset=true 自动打 NSFW 标签。普通模式消耗 1 次每日额度（route=local 不计；档案分析另计）。save_to_asset=true 入人物素材库并打「标准角色图」标签。',
    inputSchema: {
      type: 'object',
      properties: {
        image: refSchema,
        description: { type: 'string', description: '有图时=升级要求（如换发型/身材调整）；无图时=人物描述（必填）' },
        profile: { type: 'string', description: 'analyze_character_profile 产出的档案（可编辑），锁定面部身材比例' },
        outfit: { type: 'string', enum: ['athletic-high', 'swimsuit-one', 'swimsuit-two', 'sport', 'bodysuit', 'tshirt-jeans', 'original', 'local-nude-model'], description: '标准图服装样式，默认 athletic-high；original=保留原服装（纯文字时退化为 tshirt-jeans）；local-nude-model=本地专属纯文字虚拟角色四方向标准模特图（必须 route=local、无 image）' },
        dimension: dimensionSchema, route: routeSchema,
        face_crop: { type: 'boolean', description: '有图时是否带面部特写裁切双参考，默认 true；裁切在服务端完成不计额度' },
        face_crop_center_x: { type: 'number', description: '裁切中心横向相对位置 0-1，默认 0.5' },
        face_crop_center_y: { type: 'number', description: '裁切中心纵向相对位置 0-1，默认 0.28' },
        face_crop_size: { type: 'number', description: '裁切边长相对图片宽度，默认 0.5' },
        save_to: { type: 'string', description: '仅 stdio：保存路径' },
        save_to_asset: { type: 'boolean', description: 'true=结果入人物素材库（标准角色图标签）' },
        asset_title: { type: 'string', description: '入库标题，默认「标准角色图」' },
      },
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
    form.set('model', route === 'local' ? 'prism-q-qwen-image-2.1-turbo-compact' : 'nano-banana-3');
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

  async function saveResultToAsset(job, image, saveAsset) {
    const payload = await apiJson('/api/assets', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: saveAsset.kind, title: saveAsset.title,
        keywords: saveAsset.keywords, category: saveAsset.category, tags: saveAsset.tags,
        image_base64: image.bytes.toString('base64'),
      }),
    });
    catalogCache = null;
    return payload.asset || payload;
  }

  async function jobResultContent(job, saveTo, saveAsset) {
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
        if (saveAsset) {
          try { summary.savedAsset = await saveResultToAsset(job, image, saveAsset); }
          catch (error) { summary.saveAssetError = error instanceof Error ? error.message : String(error); }
        }
        content.push({ type: 'image', data: image.bytes.toString('base64'), mimeType: image.mime });
      }
    }
    content.unshift({ type: 'text', text: JSON.stringify(summary, null, 2) });
    return { content, isError: job.status === 'failed' };
  }

  async function runGeneration(refs, prompt, { size, wait = true, saveTo, category, route, saveAsset } = {}) {
    const submitted = await submitJob(refs, prompt, size, category, route);
    if (!wait)
      return { content: [{ type: 'text', text: JSON.stringify({ jobId: submitted.jobId, status: 'queued', remaining: submitted.remaining }, null, 2) }] };
    const job = await pollJob(submitted.jobId, route === 'local' ? 900_000 : 280_000);
    return jobResultContent({ ...job, jobId: submitted.jobId }, saveTo, saveAsset);
  }

  // 工坊结果入库参数：save_to_asset=true 时按默认标题/关键词/标签入对应素材库。
  function assetSave(args, defaults) {
    if (!args.save_to_asset) return undefined;
    return { ...defaults, title: String(args.asset_title || defaults.title).trim() || defaults.title };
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
      return runGeneration([ref], poseParsePrompt(args.target || ''), {
        size: '1024x1536', saveTo: args.save_to, category: 'pose-extract', route: args.route,
        saveAsset: assetSave(args, {
          kind: 'pose', title: '姿势参考',
          keywords: ['姿势工坊', String(args.target || '').trim()].filter(Boolean).join(' '),
          tags: ['姿势参考'],
        }),
      });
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
    async analyze_costume_components(args = {}) {
      if (!args.image) throw new ToolError('缺少 image。');
      const image = await imageInputToBase64(args.image, 'costume');
      const categories = Array.isArray(args.scope_categories)
        ? args.scope_categories.filter((c) => ['上衣', '下装', '外套', '鞋履', '配饰'].includes(c))
        : [];
      const text = String(args.scope_text || '').trim().slice(0, 200);
      const scope = categories.length || text ? { categories, text } : undefined;
      const payload = await apiJson('/api/costume-components/analyze', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...image, ...(scope ? { scope } : {}) }),
      });
      return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
    },

    async extract_costume_component(args = {}) {
      if (!args.image) throw new ToolError('缺少 image。');
      if (!String(args.label || '').trim()) throw new ToolError('缺少 label（单品名称）。');
      const ref = await resolveReference('costume', args.image);
      const component = { label: args.label, type: args.type || '其他', description: args.description || '' };
      return runGeneration([ref], componentExtractionPrompt(component), {
        size: '1024x1536', saveTo: args.save_to, category: 'costume-decompose', route: args.route,
        saveAsset: assetSave(args, {
          kind: 'costume', title: String(args.label).trim(),
          keywords: [component.type, String(args.description || '').trim(), '服装拆解'].filter(Boolean).join(' '),
          tags: [component.type, '拆解单品'],
        }),
      });
    },

    async fuse_costumes(args = {}) {
      const items = Array.isArray(args.items) ? args.items : [];
      if (items.length < 2 || items.length > 8) throw new ToolError('items 需 2-8 件服饰。');
      const mode = args.mode === 'partial' ? 'partial' : 'set';
      if (mode === 'partial'
        && !items.some((item) => String(item?.part || '').trim())
        && !String(args.supplement || '').trim())
        throw new ToolError('部分融合至少一件填 part（取用部分），或用 supplement 说明融合方式。');
      const refs = [];
      const promptItems = [];
      for (const [index, item] of items.entries()) {
        if (!item?.image) throw new ToolError(`items[${index}] 缺少 image。`);
        const ref = await resolveReference('costume', item.image);
        refs.push(ref);
        promptItems.push({
          title: String(item.title || '').trim() || `单品${index + 1}`,
          part: String(item.part || '').trim(),
        });
      }
      return runGeneration(refs, fusionPrompt(promptItems, args.supplement || '', mode, args.dimension === 'anime' ? 'anime' : 'real'), {
        size: '1024x1536', saveTo: args.save_to, category: 'costume-fusion', route: args.route,
        saveAsset: assetSave(args, {
          kind: 'costume', title: mode === 'partial' ? '部分融合新款' : '融合套装',
          keywords: [
            ...promptItems.map((item) => item.title),
            ...promptItems.map((item) => item.part).filter(Boolean),
            mode === 'partial' ? '新款 部分融合' : '套装 服装融合',
          ].join(' '),
          tags: mode === 'partial' ? ['新款', '部分融合'] : ['套装', '服装融合'],
        }),
      });
    },

    async tweak_pose(args = {}) {
      if (!args.image) throw new ToolError('缺少 image。');
      if (!String(args.instruction || '').trim()) throw new ToolError('缺少 instruction（微调指令）。');
      const ref = await resolveReference('pose', args.image);
      return runGeneration([ref], poseTweakPrompt(args.instruction), {
        size: '1024x1536', saveTo: args.save_to, category: 'pose-tweak', route: args.route,
        saveAsset: assetSave(args, {
          kind: 'pose', title: '微调姿势',
          keywords: ['姿势工坊', String(args.instruction).trim()].join(' '),
          tags: ['微调姿势'],
        }),
      });
    },

    async analyze_character_profile(args = {}) {
      if (!args.image) throw new ToolError('缺少 image。');
      const image = await imageInputToBase64(args.image, 'character');
      const payload = await apiJson('/api/character-profile/analyze', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(image),
      });
      return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
    },

    async generate_character_sheet(args = {}) {
      if (args.outfit === LOCAL_FICTIONAL_MODEL_OUTFIT) {
        if (args.image || String(args.profile || '').trim() || args.face_crop)
          throw new ToolError('本地虚拟角色标准图只接受纯文字描述，不接受 image、profile 或 face_crop。');
        if (args.route !== 'local')
          throw new ToolError('本地虚拟角色标准图只能走本地 RTX3060 通道，请显式传 route=local；未自动切换。');
        if (args.dimension && args.dimension !== 'real')
          throw new ToolError('本地虚拟角色标准图固定为三次元写实，dimension 只能为 real 或不填。');
        if (!String(args.description || '').trim())
          throw new ToolError('本地虚拟角色标准图必须填写 description（纯文字虚构成年角色描述）。');
        return runGeneration([], localFictionalModelSheetPrompt(args.description), {
          size: '1536x1024', saveTo: args.save_to, category: 'character-sheet-nsfw', route: 'local',
          saveAsset: assetSave(args, {
            kind: 'character', title: '虚拟角色 NSFW 标准图',
            keywords: ['标准角色图', 'character reference sheet', 'NSFW', '本地虚拟角色',
              String(args.description || '').trim()].filter(Boolean).join(' '),
            tags: ['标准角色图', 'NSFW', '本地虚拟角色'],
          }),
        });
      }
      const outfit = SHEET_OUTFIT_STYLES.includes(args.outfit) ? args.outfit : 'athletic-high';
      const dimension = args.dimension === 'anime' ? 'anime' : 'real';
      const saveAsset = assetSave(args, {
        kind: 'character', title: '标准角色图',
        keywords: ['标准角色图', 'character reference sheet',
          String(args.description || '').trim(), String(args.profile || '').trim().slice(0, 300)]
          .filter(Boolean).join(' '),
        tags: ['标准角色图'],
      });
      if (!args.image) {
        if (!String(args.description || '').trim())
          throw new ToolError('无 image 时 description（人物描述）必填。');
        return runGeneration([], characterSheetFromTextPrompt(args.description, outfit, dimension), {
          size: '1536x1024', saveTo: args.save_to, category: 'character-sheet', route: args.route, saveAsset,
        });
      }
      const ref = await resolveReference('character', args.image);
      const refs = [ref];
      const useFaceCrop = args.face_crop !== false;
      if (useFaceCrop) {
        const image = await imageInputToBase64(args.image, 'character');
        const crop = await apiJson('/api/face-crop', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...image,
            center_x: args.face_crop_center_x, center_y: args.face_crop_center_y,
            size: args.face_crop_size,
          }),
        });
        refs.push({
          type: 'upload', bytes: Buffer.from(crop.image_base64, 'base64'),
          mime: crop.mime || 'image/jpeg', kind: 'character', id: 'character-extra-0',
        });
      }
      return runGeneration(refs, characterSheetPrompt(args.description || '', args.profile || '', outfit, {
        faceCrop: useFaceCrop, dimension,
      }), {
        size: '1536x1024', saveTo: args.save_to, category: 'character-sheet', route: args.route, saveAsset,
      });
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
