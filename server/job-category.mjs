// 图库功能渠道分类：新任务由前端/MCP 上报 category，旧记录按提示词特征回填。
// 一图解析的服饰/姿势提取与一键生图内提取共用同一提取提示词，旧记录无法区分，
// 归入对应提取大类；新任务由一图解析页上报 analyze 单独成类。
// MCP 旧记录与一键生图提示词同构无法区分，归入 studio；新任务 MCP 上报 mcp。
export const JOB_CATEGORIES = [
  'studio',
  'analyze',
  'costume-extract',
  'pose-extract',
  'costume-decompose',
  'costume-fusion',
  'pose-tweak',
  'character-sheet',
  'character-sheet-nsfw',
  'mcp',
  'other',
];

const LEGACY_MARKERS = [
  ['character-sheet-nsfw', /professional character model reference sheet of a fictional adult woman/i],
  ['character-sheet', /标准角色参考图|character reference sheet/i],
  ['costume-decompose', /extract ONLY this single clothing item/i],
  ['costume-fusion', /融合成一件|组合成一套完整穿搭|fuse them into one brand-new|Combine the clothing items/i],
  ['pose-tweak', /Redraw the attached pose reference/i],
  ['pose-extract', /Extract only the body pose/i],
  ['costume-extract', /Extract the complete outfit/i],
];

export function classifyLegacyJob(prompt = '', route = '') {
  if (route === 'analyze') return 'analyze';
  for (const [category, marker] of LEGACY_MARKERS)
    if (marker.test(prompt)) return category;
  return 'studio';
}

export function normalizeCategory(value, prompt = '', route = '') {
  return JOB_CATEGORIES.includes(value) ? value : classifyLegacyJob(prompt, route);
}
