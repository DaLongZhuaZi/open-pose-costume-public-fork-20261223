import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  Check,
  ImagePlus,
  Layers,
  LoaderCircle,
  Puzzle,
  RotateCcw,
  Scissors,
  Search,
  Shirt,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { extractUploadedReference } from './costume-extraction';
import { isMineAsset, saveAssetToLibrary } from './asset-library';
import {
  formatGenerationError,
  generateReferenceImage,
  getAuthToken,
  loadDimensionMode,
  ImageGenerationError,
  normalizeImageConfig,
  validateReferenceFile,
} from './generation';
import type { ImageConfig, ImageReference } from './generation';
import { generationCopy } from './generation-copy';
import {
  analyzeCostumeComponents,
  anyComponentRunning,
  buildScopePayload,
  COMPONENT_TYPES,
  componentAdded,
  SCOPE_CATEGORIES,
  toggleScopeCategory,
  componentExtractionPrompt,
  componentFailed,
  componentPhase,
  componentRemoved,
  componentRenamed,
  componentSaved,
  componentSaving,
  componentStarted,
  componentSucceeded,
  componentToggled,
  componentsFromAnalysis,
  FUSION_MAX,
  FUSION_MIN,
  fusionAdd,
  fusionMove,
  fusionPrompt,
  fusionReady,
  fusionRemove,
  fusionSetPart,
  pendingComponents,
  selectedComponentCount,
  unsavedComponents,
} from './costume-workshop';
import type { CostumeComponent, FusionItem, FusionMode, ScopeCategory } from './costume-workshop';

const scopeCategoryLabel: Record<Lang, Record<string, string>> = {
  zh: { 上衣: '上衣', 下装: '下装', 外套: '外套', 鞋履: '鞋履', 配饰: '配饰' },
  en: { 上衣: 'Tops', 下装: 'Bottoms', 外套: 'Outerwear', 鞋履: 'Shoes', 配饰: 'Accessories' },
};
const componentTypeLabel: Record<Lang, Record<string, string>> = {
  zh: Object.fromEntries(COMPONENT_TYPES.map((type) => [type, type])),
  en: {
    上衣: 'Top', 下装: 'Bottom', 外套: 'Outerwear', 连衣裙: 'Dress', 鞋履: 'Shoes',
    包袋: 'Bag', 帽子: 'Hat', 配饰: 'Accessory', 其他: 'Other',
  },
};
import type { Lang, Reference } from './types';

const copy = {
  zh: {
    title: '服装工坊',
    intro: '拆解：把一套服装识别并拆成单个组件单品图。融合：把任意单品组合成一套完整套装。结果都可保存到服饰库或应用到一键生图。',
    decompose: '服装拆解',
    fuse: '服装融合',
    uploadSource: '上传服装/穿搭图',
    uploadHint: '点击选择，或拖拽、粘贴。PNG、JPG、WebP，最大 10 MB。',
    replace: '更换图片',
    orPickLibrary: '或从服饰库选择',
    searchLibrary: '搜索服饰库…',
    mineOnly: '只看我的素材',
    recognize: '识别组件',
    recognizing: '识别中…',
    recognizeQuota: '识别组件消耗 1 次每日额度，失败自动回补。',
    scopeLabel: '解析范围',
    scopeAll: '全部',
    scopeHint: '可只解析图片里的部分服装：点选类别（可多选），或自由描述指定部分；选「全部」识别整套。',
    scopeTextPlaceholder: '自由指定，如：只解析红色连衣裙和帽子 / 只看下半身',
    scopeNotFound: '未找到指定范围内的服装，可调整范围重新识别，或在下方手动添加组件直接提取。',
    manualAdd: '手动添加组件',
    manualName: '组件名称',
    manualNamePlaceholder: '如：红色连衣裙',
    manualType: '类型',
    manualAddButton: '添加',
    components: '组件清单',
    extract: '拆解提取',
    extractQuota: (n: number) => `将串行提取 ${n} 件，每件消耗 1 次额度，失败各自回补；已提取成功的不重复扣。`,
    selectAtLeastOne: '至少勾选一件组件再提取。',
    needSource: '先上传图片或从服饰库选一套服装。',
    loginRequired: '请先登录本站后再操作（在生图设置里登录）。',
    tokenInvalid: '登录 Token 无效或已过期，请到生图设置重新登录或粘贴新 Token。',
    invalid: '图片无效：仅支持 PNG、JPG、WebP，最大 10 MB。',
    waiting: '等待提取',
    queued: '排队中…',
    running: '提取中…',
    retrying: '自动重试中…',
    done: '完成',
    failed: '失败',
    retry: '单独重试',
    reextract: '重新提取',
    save: '保存到服饰库',
    saved: '已保存',
    saving: '保存中…',
    saveAll: '一键全部保存',
    saveAllDone: '已全部保存到服饰库',
    saveFailed: '保存失败，请确认已登录本站后重试。',
    apply: '应用到一键生图',
    applied: '已应用到一键生图',
    titleLabel: '素材标题',
    seconds: '秒',
    fusionPick: '从服饰库多选单品',
    fusionUpload: '上传单品图',
    fusionList: '组件清单',
    fusionEmpty: '还没有组件，从上方服饰库点选或上传单品图加入。',
    fusionCount: (n: number) => `已选 ${n}/${FUSION_MAX} 件（至少 ${FUSION_MIN} 件）`,
    fusionFull: `最多 ${FUSION_MAX} 件组件。`,
    supplement: '补充描述（可选，如风格、季节）',
    supplementPlaceholder: '例如：秋冬通勤风，色调统一',
    fuseRun: '融合为套装',
    fuseAgain: '重新融合',
    fusing: '融合中…',
    fuseQuota: '融合消耗 1 次每日额度，失败自动回补。',
    fusionTitle: '我的套装',
    fusionResult: '套装结果',
    fusionModeSet: '套装陈列',
    fusionModePartial: '融合成新款',
    fusionModeSetHint: '所有单品各出现一次，整齐陈列成一套穿搭。',
    fusionModePartialHint: '每张图只取你填写的部分（如图1上衣+图2裙子），其余忽略，融合成一件/一套新服装；留空表示整件取用。',
    partLabel: '取用部分',
    partPlaceholder: '如：上衣 / 裙子 / 袖子 / 领口，留空整件',
    partialNeedPart: '至少给一张图填写取用部分，或在补充描述里说明融合方式。',
    partialSupplement: '补充描述（可选，如融合成连衣裙、风格季节）',
    partialSupplementPlaceholder: '例如：融合成一件连衣裙，腰线衔接自然',
    fusePartialRun: '融合成新款',
    partialTitle: '我的新款',
    partialResult: '新款结果',
    moveUp: '上移',
    moveDown: '下移',
    remove: '移除',
    uploadedItem: '上传单品',
    sourceOutfit: '来源套装',
  },
  en: {
    title: 'Costume workshop',
    intro: 'Decompose: recognize an outfit and split it into single-item images. Fuse: combine any items into one complete outfit set. Save results to the costume library or apply them to the studio.',
    decompose: 'Decompose',
    fuse: 'Fuse outfit',
    uploadSource: 'Upload outfit image',
    uploadHint: 'Click to choose, or drag and paste. PNG, JPG or WebP, up to 10 MB.',
    replace: 'Replace image',
    orPickLibrary: 'Or pick from the costume library',
    searchLibrary: 'Search costumes…',
    mineOnly: 'My assets only',
    recognize: 'Recognize items',
    recognizing: 'Recognizing…',
    recognizeQuota: 'Recognition uses 1 daily credit, refunded on failure.',
    scopeLabel: 'Parse scope',
    scopeAll: 'All',
    scopeHint: 'Parse only part of the outfit: pick categories (multi-select) or describe the part freely; choose All for the whole outfit.',
    scopeTextPlaceholder: 'Free text, e.g. only the red dress and hat / lower half only',
    scopeNotFound: 'No garment found in the specified scope. Adjust the scope and retry, or add an item manually below to extract it directly.',
    manualAdd: 'Add item manually',
    manualName: 'Item name',
    manualNamePlaceholder: 'e.g. red dress',
    manualType: 'Type',
    manualAddButton: 'Add',
    components: 'Item list',
    extract: 'Extract items',
    extractQuota: (n: number) => `Extracts ${n} item${n > 1 ? 's' : ''} serially, 1 credit each, failures refunded; finished items are not re-charged.`,
    selectAtLeastOne: 'Tick at least one item to extract.',
    needSource: 'Upload an image or pick an outfit from the library first.',
    loginRequired: 'Please log in to this site first (in generation settings).',
    tokenInvalid: 'Your sign-in token is invalid or expired. Sign in again or paste a new token in generation settings.',
    invalid: 'Invalid image: PNG, JPG or WebP only, up to 10 MB.',
    waiting: 'Waiting',
    queued: 'Queued…',
    running: 'Extracting…',
    retrying: 'Retrying…',
    done: 'Done',
    failed: 'Failed',
    retry: 'Retry',
    reextract: 'Re-extract',
    save: 'Save to library',
    saved: 'Saved',
    saving: 'Saving…',
    saveAll: 'Save all',
    saveAllDone: 'All items saved to the costume library',
    saveFailed: 'Save failed. Please confirm you are logged in and retry.',
    apply: 'Apply to studio',
    applied: 'Applied to the studio',
    titleLabel: 'Asset title',
    seconds: 's',
    fusionPick: 'Pick items from the costume library',
    fusionUpload: 'Upload item image',
    fusionList: 'Component list',
    fusionEmpty: 'No items yet. Pick from the library above or upload item images.',
    fusionCount: (n: number) => `${n}/${FUSION_MAX} items selected (at least ${FUSION_MIN})`,
    fusionFull: `At most ${FUSION_MAX} items.`,
    supplement: 'Extra description (optional, e.g. style or season)',
    supplementPlaceholder: 'e.g. autumn commute style, unified palette',
    fuseRun: 'Fuse into outfit',
    fuseAgain: 'Fuse again',
    fusing: 'Fusing…',
    fuseQuota: 'Fusion uses 1 daily credit, refunded on failure.',
    fusionTitle: 'My outfit set',
    fusionResult: 'Outfit result',
    fusionModeSet: 'Outfit set',
    fusionModePartial: 'Fuse into new design',
    fusionModeSetHint: 'Every item appears once, arranged as one outfit.',
    fusionModePartialHint: 'Take only the part you name from each image (e.g. top from image 1 + skirt from image 2), ignore the rest, and fuse into a new garment. Empty means take the whole item.',
    partLabel: 'Take part',
    partPlaceholder: 'e.g. top / skirt / sleeves / collar; empty = whole',
    partialNeedPart: 'Name a part for at least one image, or describe the fusion in the extra description.',
    partialSupplement: 'Extra description (optional, e.g. fuse into a dress)',
    partialSupplementPlaceholder: 'e.g. fuse into one dress with a natural waist join',
    fusePartialRun: 'Fuse into new design',
    partialTitle: 'My new design',
    partialResult: 'New design result',
    moveUp: 'Move up',
    moveDown: 'Move down',
    remove: 'Remove',
    uploadedItem: 'Uploaded item',
    sourceOutfit: 'Source outfit',
  },
} as const;

export const workshopCopy = copy;

function frontVariant(item: Reference) {
  return item.variants.find((variant) => variant.angle === 'front') || item.variants[0];
}

async function resultToFile(source: string, name: string): Promise<File> {
  const response = await fetch(source, { credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new ImageGenerationError('invalidResult');
  const blob = await response.blob();
  const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[blob.type];
  if (!extension) throw new ImageGenerationError('invalidResult');
  const file = new File([blob], `${name}.${extension}`, { type: blob.type });
  await validateReferenceFile(file, 'costume');
  return file;
}

function LibraryPicker({
  lang,
  items,
  onPick,
  pickedIds,
}: {
  lang: Lang;
  items: Reference[];
  onPick: (item: Reference) => void;
  pickedIds?: Set<string>;
}) {
  const t = copy[lang];
  const [query, setQuery] = useState('');
  const [mineOnly, setMineOnly] = useState(false);
  const filtered = useMemo(() => {
    const kw = query.trim().toLocaleLowerCase();
    return items
      .filter((item) => item.kind === 'costume')
      .filter((item) => !mineOnly || isMineAsset(item))
      .filter(
        (item) =>
          !kw ||
          [item.title.zh, item.title.en, item.code, item.keywords.zh, item.keywords.en]
            .join(' ')
            .toLocaleLowerCase()
            .includes(kw),
      )
      .slice(0, 48);
  }, [items, query, mineOnly]);
  return (
    <div className="workshop-picker">
      <div className="workshop-picker-tools">
        <label className="workshop-search">
          <Search size={15} />
          <input
            value={query}
            placeholder={t.searchLibrary}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={t.searchLibrary}
          />
        </label>
        <label className="workshop-mine-toggle">
          <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} />
          <span>{t.mineOnly}</span>
        </label>
      </div>
      <div className="workshop-picker-grid">
        {filtered.map((item) => {
          const variant = frontVariant(item);
          const picked = pickedIds?.has(item.id);
          return (
            <button
              key={item.id}
              type="button"
              className={`workshop-picker-item ${picked ? 'picked' : ''}`}
              onClick={() => onPick(item)}
              title={item.title[lang]}
            >
              <img src={variant.thumbnail || variant.image} alt={item.title[lang]} loading="lazy" />
              <span>{item.title[lang]}</span>
              {picked && <Check size={14} className="workshop-picked-mark" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function CostumeWorkshopPage({
  lang,
  config,
  items,
  onApplyFile,
  onSaved,
  onLoginRequired,
  notify,
}: {
  lang: Lang;
  config: ImageConfig;
  items: Reference[];
  onApplyFile: (file: File) => void;
  onSaved: () => void;
  onLoginRequired: () => void;
  notify: (message: string) => void;
}) {
  const t = copy[lang];
  const [mode, setMode] = useState<'decompose' | 'fuse'>('decompose');
  // 拆解状态
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [sourceRef, setSourceRef] = useState<Reference | null>(null);
  const [sourceName, setSourceName] = useState('');
  const [sourcePreview, setSourcePreview] = useState('');
  const [sourceError, setSourceError] = useState('');
  const [recognizing, setRecognizing] = useState(false);
  const [recognizeError, setRecognizeError] = useState('');
  const [scopeCategories, setScopeCategories] = useState<ScopeCategory[]>([]);
  const [scopeText, setScopeText] = useState('');
  const [scopeNotFound, setScopeNotFound] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualType, setManualType] = useState<string>('上衣');
  const [components, setComponents] = useState<CostumeComponent[]>([]);
  const [resultFiles, setResultFiles] = useState<Record<string, File>>({});
  const [resultPreviews, setResultPreviews] = useState<Record<string, string>>({});
  const [saveAllBusy, setSaveAllBusy] = useState(false);
  // 融合状态
  const [fusionItems, setFusionItems] = useState<FusionItem[]>([]);
  const [fusionMode, setFusionMode] = useState<FusionMode>('set');
  const [fusionResultMode, setFusionResultMode] = useState<FusionMode>('set');
  const [supplement, setSupplement] = useState('');
  const [fusionStatus, setFusionStatus] = useState<'idle' | 'running' | 'success' | 'error'>('idle');
  const [fusionPhase, setFusionPhase] = useState('');
  const [fusionError, setFusionError] = useState('');
  const [fusionFile, setFusionFile] = useState<File | null>(null);
  const [fusionPreview, setFusionPreview] = useState('');
  const [fusionTitle, setFusionTitle] = useState<string>(t.fusionTitle);
  const [fusionSavedId, setFusionSavedId] = useState('');
  const [fusionSaving, setFusionSaving] = useState(false);
  const [, setTick] = useState(0);
  const sourceInput = useRef<HTMLInputElement>(null);
  const fusionInput = useRef<HTMLInputElement>(null);
  const controllers = useRef<Record<string, AbortController>>({});
  const runId = useRef(0);
  const uploadSeq = useRef(0);

  const busy = recognizing || anyComponentRunning(components) || fusionStatus === 'running';
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => setTick((v) => v + 1), 1000);
    return () => clearInterval(timer);
  }, [busy]);
  useEffect(
    () => () => {
      runId.current++;
      Object.values(controllers.current).forEach((c) => c.abort());
    },
    [],
  );

  function errorText(error: unknown): string {
    if (error instanceof Error && error.message === 'login_required') return t.loginRequired;
    if (error instanceof Error && error.message === 'token_invalid') return t.tokenInvalid;
    const code = error instanceof ImageGenerationError ? error.code : 'networkFailed';
    const summary =
      generationCopy[lang][code as keyof typeof generationCopy.zh] ||
      generationCopy[lang].networkFailed;
    if (error instanceof ImageGenerationError) return formatGenerationError(lang, error, summary);
    return error instanceof Error && error.message ? error.message : summary;
  }

  function requireLogin(): boolean {
    if (getAuthToken()) return true;
    notify(t.loginRequired);
    onLoginRequired();
    return false;
  }

  function resetDecompose() {
    runId.current++;
    Object.values(controllers.current).forEach((c) => c.abort());
    controllers.current = {};
    setComponents([]);
    setResultFiles({});
    setResultPreviews((old) => {
      Object.values(old).forEach((url) => URL.revokeObjectURL(url));
      return {};
    });
    setRecognizeError('');
    setScopeNotFound(false);
  }

  async function chooseSourceFile(file: File | undefined) {
    if (!file) return;
    try {
      await validateReferenceFile(file, 'costume');
    } catch {
      setSourceError(t.invalid);
      return;
    }
    resetDecompose();
    setSourceFile(file);
    setSourceRef(null);
    setSourceName(file.name.replace(/\.[^.]+$/, ''));
    setSourcePreview((old) => {
      if (old.startsWith('blob:')) URL.revokeObjectURL(old);
      return URL.createObjectURL(file);
    });
    setSourceError('');
  }

  async function pickSourceRef(item: Reference) {
    resetDecompose();
    setSourceName(item.title[lang]);
    setSourceError('');
    const variant = frontVariant(item);
    if (isMineAsset(item)) {
      // 我的素材同源图片：直接取文件走上传通道。
      try {
        const file = await resultToFile(variant.original || variant.image, item.id);
        setSourceFile(file);
        setSourceRef(null);
        setSourcePreview(URL.createObjectURL(file));
      } catch (error) {
        setSourceError(errorText(error));
      }
      return;
    }
    setSourceFile(null);
    setSourceRef(item);
    setSourcePreview(variant.image || variant.thumbnail);
  }

  async function recognize() {
    if (!sourceFile && !sourceRef) {
      notify(t.needSource);
      return;
    }
    if (!requireLogin() || recognizing) return;
    setRecognizing(true);
    setRecognizeError('');
    const id = runId.current;
    try {
      const input = sourceFile
        ? sourceFile
        : { imageUrl: frontVariant(sourceRef!).original || frontVariant(sourceRef!).image };
      const result = await analyzeCostumeComponents(
        input, buildScopePayload(scopeCategories, scopeText),
      );
      if (id !== runId.current) return;
      setScopeNotFound(Boolean(result.notFound) || result.components.length === 0);
      setComponents(componentsFromAnalysis(result.components));
      setResultFiles({});
      setResultPreviews((old) => {
        Object.values(old).forEach((url) => URL.revokeObjectURL(url));
        return {};
      });
    } catch (error) {
      if (id === runId.current) setRecognizeError(errorText(error));
    } finally {
      if (id === runId.current) setRecognizing(false);
    }
  }

  async function extractOne(component: CostumeComponent, id: number) {
    controllers.current[component.id]?.abort();
    const controller = new AbortController();
    controllers.current[component.id] = controller;
    setComponents((old) => componentStarted(old, component.id));
    const onJobStatus = (phase: string, queuePosition?: number) => {
      if (id === runId.current)
        setComponents((old) => componentPhase(old, component.id, phase, queuePosition || 0));
    };
    try {
      let file: File;
      const prompt = componentExtractionPrompt(component);
      if (sourceFile) {
        file = await extractUploadedReference(
          config, sourceFile, 'costume', prompt, controller.signal, fetch, { onJobStatus, category: 'costume-decompose' },
        );
      } else if (sourceRef) {
        const reference: ImageReference = {
          kind: 'costume',
          title: sourceRef.title,
          keywords: sourceRef.keywords,
          variant: frontVariant(sourceRef),
        };
        const source = await generateReferenceImage(
          { ...config, size: '1024x1536' }, [reference], prompt, controller.signal, fetch,
          { onJobStatus, category: 'costume-decompose' },
        );
        file = await resultToFile(source, `component-${component.id}`);
      } else {
        throw Error('missing_source');
      }
      if (id !== runId.current) return;
      setResultFiles((old) => ({ ...old, [component.id]: file }));
      setResultPreviews((old) => {
        if (old[component.id]) URL.revokeObjectURL(old[component.id]);
        return { ...old, [component.id]: URL.createObjectURL(file) };
      });
      setComponents((old) => componentSucceeded(old, component.id));
    } catch (error) {
      if (id !== runId.current || controller.signal.aborted) return;
      setComponents((old) => componentFailed(old, component.id, errorText(error)));
    }
  }

  async function extractSelected() {
    const pending = pendingComponents(components);
    if (!selectedComponentCount(components)) {
      notify(t.selectAtLeastOne);
      return;
    }
    if (!pending.length || !requireLogin()) return;
    try {
      normalizeImageConfig(config);
    } catch {
      notify(generationCopy[lang].missingConfig);
      onLoginRequired();
      return;
    }
    const id = runId.current;
    // 逐个串行提取（本站闸门亦串行，前端串行避免排队堆积）。
    for (const component of pending) {
      if (id !== runId.current) return;
      await extractOne(component, id);
    }
  }

  async function saveComponent(component: CostumeComponent): Promise<boolean> {
    const file = resultFiles[component.id];
    if (!file || component.status !== 'success' || component.savedId) return false;
    if (!requireLogin()) return false;
    setComponents((old) => componentSaving(old, component.id, true));
    try {
      const asset = await saveAssetToLibrary({
        file,
        kind: 'costume',
        title: component.label.trim() || component.type,
        keywords: [component.type, component.description, sourceName, lang === 'zh' ? '服装拆解' : 'decomposed']
          .filter(Boolean)
          .join(' '),
        tags: [component.type, lang === 'zh' ? '拆解单品' : 'decomposed-item'],
      });
      setComponents((old) => componentSaved(old, component.id, asset.id));
      onSaved();
      return true;
    } catch (error) {
      setComponents((old) => componentSaving(old, component.id, false));
      notify(errorText(error) === t.loginRequired ? t.loginRequired : t.saveFailed);
      return false;
    }
  }

  async function saveAllComponents() {
    const pending = unsavedComponents(components);
    if (!pending.length || saveAllBusy) return;
    setSaveAllBusy(true);
    let allOk = true;
    for (const component of pending) {
      if (!(await saveComponent(component))) allOk = false;
    }
    setSaveAllBusy(false);
    if (allOk) notify(t.saveAllDone);
  }

  function addFusionRef(item: Reference) {
    if (fusionItems.length >= FUSION_MAX && !fusionItems.some((entry) => entry.id === item.id)) {
      notify(t.fusionFull);
      return;
    }
    setFusionItems((old) =>
      old.some((entry) => entry.id === item.id)
        ? fusionRemove(old, item.id)
        : fusionAdd(old, {
            id: item.id,
            title: item.title[lang],
            thumbnail: frontVariant(item).thumbnail || frontVariant(item).image,
            reference: item,
          }),
    );
  }

  async function addFusionUpload(file: File | undefined) {
    if (!file) return;
    try {
      await validateReferenceFile(file, 'costume');
    } catch {
      notify(t.invalid);
      return;
    }
    if (fusionItems.length >= FUSION_MAX) {
      notify(t.fusionFull);
      return;
    }
    const seq = ++uploadSeq.current;
    setFusionItems((old) =>
      fusionAdd(old, {
        id: `upload-${seq}`,
        title: `${t.uploadedItem} ${seq}`,
        thumbnail: URL.createObjectURL(file),
        file,
      }),
    );
  }

  async function runFusion() {
    if (!fusionReady(fusionItems, fusionMode, supplement) || fusionStatus === 'running' || !requireLogin()) return;
    try {
      normalizeImageConfig(config);
    } catch {
      notify(generationCopy[lang].missingConfig);
      onLoginRequired();
      return;
    }
    const controller = new AbortController();
    controllers.current.fusion?.abort();
    controllers.current.fusion = controller;
    const id = runId.current;
    setFusionStatus('running');
    setFusionPhase('');
    setFusionError('');
    setFusionSavedId('');
    setFusionResultMode(fusionMode);
    if (fusionTitle === t.fusionTitle || fusionTitle === t.partialTitle)
      setFusionTitle(fusionMode === 'partial' ? t.partialTitle : t.fusionTitle);
    try {
      const references: ImageReference[] = fusionItems.map((item) =>
        item.file
          ? {
              kind: 'costume' as const,
              file: item.file,
              title: { zh: item.title, en: item.title },
              keywords: { zh: '', en: '' },
              variant: {
                id: item.id, angle: 'front',
                label: { zh: '服饰', en: 'Outfit' },
                thumbnail: '', image: '', original: '',
              },
            }
          : {
              kind: 'costume' as const,
              title: item.reference!.title,
              keywords: item.reference!.keywords,
              variant: frontVariant(item.reference!),
            },
      );
      const source = await generateReferenceImage(
        { ...config, size: '1024x1536' },
        references,
        fusionPrompt(fusionItems, supplement, lang, fusionMode, loadDimensionMode()),
        controller.signal,
        fetch,
        { category: 'costume-fusion', onJobStatus: (phase) => { if (id === runId.current) setFusionPhase(phase); } },
      );
      const file = await resultToFile(source, 'outfit-set');
      if (id !== runId.current) return;
      setFusionFile(file);
      setFusionPreview((old) => {
        if (old.startsWith('blob:')) URL.revokeObjectURL(old);
        return URL.createObjectURL(file);
      });
      setFusionStatus('success');
    } catch (error) {
      if (id !== runId.current || controller.signal.aborted) return;
      setFusionStatus('error');
      setFusionError(errorText(error));
    }
  }

  async function saveFusion() {
    if (!fusionFile || fusionSavedId || fusionSaving || !requireLogin()) return;
    setFusionSaving(true);
    try {
      const asset = await saveAssetToLibrary({
        file: fusionFile,
        kind: 'costume',
        title: fusionTitle.trim() || t.fusionTitle,
        keywords: [
          ...fusionItems.map((item) => item.title),
          ...(fusionResultMode === 'partial'
            ? [...fusionItems.map((item) => (item.part || '').trim()).filter(Boolean),
               lang === 'zh' ? '新款 部分融合' : 'new design partial fusion']
            : [lang === 'zh' ? '套装 服装融合' : 'outfit set fused']),
        ].join(' '),
        tags: fusionResultMode === 'partial'
          ? [lang === 'zh' ? '新款' : 'new-design', lang === 'zh' ? '部分融合' : 'partial-fusion']
          : [lang === 'zh' ? '套装' : 'outfit-set', lang === 'zh' ? '服装融合' : 'fused'],
      });
      setFusionSavedId(asset.id);
      onSaved();
    } catch (error) {
      notify(errorText(error) === t.loginRequired ? t.loginRequired : t.saveFailed);
    } finally {
      setFusionSaving(false);
    }
  }

  const pendingCount = pendingComponents(components).length;
  const unsaved = unsavedComponents(components);

  return (
    <section className="analyze-page workshop-page" aria-label={t.title}>
      <div className="analyze-head">
        <span className="section-kicker">COSTUME WORKSHOP</span>
        <h2>{t.title}</h2>
        <p>{t.intro}</p>
      </div>
      <div className="workshop-mode-tabs" role="tablist" aria-label={t.title}>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'decompose'}
          className={mode === 'decompose' ? 'active' : ''}
          onClick={() => setMode('decompose')}
        >
          <Scissors size={16} /> {t.decompose}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'fuse'}
          className={mode === 'fuse' ? 'active' : ''}
          onClick={() => setMode('fuse')}
        >
          <Layers size={16} /> {t.fuse}
        </button>
      </div>

      {mode === 'decompose' && (
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); void chooseSourceFile(e.dataTransfer.files?.[0]); }}
          onPaste={(e) => { const f = [...e.clipboardData.files][0]; if (f) void chooseSourceFile(f); }}
        >
          <div className="analyze-upload-row">
            <button type="button" className="analyze-upload" onClick={() => sourceInput.current?.click()} aria-label={t.uploadSource}>
              {sourcePreview ? (
                <>
                  <img src={sourcePreview} alt={sourceName || t.uploadSource} />
                  <span className="analyze-replace"><ImagePlus size={14} /> {t.replace}</span>
                </>
              ) : (
                <span className="analyze-upload-empty">
                  <Shirt size={36} strokeWidth={1.3} />
                  <strong>{t.uploadSource}</strong>
                  <small>{t.uploadHint}</small>
                </span>
              )}
            </button>
            <input
              ref={sourceInput}
              hidden
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => { void chooseSourceFile(e.target.files?.[0]); e.target.value = ''; }}
            />
            <div className="analyze-actions">
              {sourceName && <p className="workshop-source-name">{t.sourceOutfit}：{sourceName}</p>}
              <button
                type="button"
                className="primary-button"
                disabled={(!sourceFile && !sourceRef) || recognizing || anyComponentRunning(components)}
                onClick={() => void recognize()}
              >
                {recognizing ? <LoaderCircle size={16} className="spinner" /> : <Puzzle size={16} />}
                {recognizing ? t.recognizing : t.recognize}
              </button>
              <p className="analyze-quota">{t.recognizeQuota}</p>
              {sourceError && <p className="studio-inline-error" role="alert">{sourceError}</p>}
              {recognizeError && <p className="studio-inline-error analyze-error" role="alert">{recognizeError}</p>}
            </div>
          </div>
          <div className="workshop-scope">
            <span className="workshop-scope-label">{t.scopeLabel}</span>
            <div className="workshop-scope-chips" role="group" aria-label={t.scopeLabel}>
              <button
                type="button"
                className={!scopeCategories.length && !scopeText.trim() ? 'active' : ''}
                aria-pressed={!scopeCategories.length && !scopeText.trim()}
                disabled={recognizing}
                onClick={() => { setScopeCategories([]); setScopeText(''); }}
              >{t.scopeAll}</button>
              {SCOPE_CATEGORIES.map((category) => (
                <button
                  key={category}
                  type="button"
                  className={scopeCategories.includes(category) ? 'active' : ''}
                  aria-pressed={scopeCategories.includes(category)}
                  disabled={recognizing}
                  onClick={() => setScopeCategories((old) => toggleScopeCategory(old, category))}
                >{scopeCategoryLabel[lang][category]}</button>
              ))}
            </div>
            <input
              className="workshop-scope-text"
              value={scopeText}
              placeholder={t.scopeTextPlaceholder}
              aria-label={t.scopeTextPlaceholder}
              disabled={recognizing}
              onChange={(e) => setScopeText(e.target.value)}
            />
            <p className="analyze-quota">{t.scopeHint}</p>
          </div>
          <h3 className="workshop-subtitle">{t.orPickLibrary}</h3>
          <LibraryPicker lang={lang} items={items} onPick={(item) => void pickSourceRef(item)} />

          {(components.length > 0 || scopeNotFound) && (
            <>
              {scopeNotFound && components.length === 0 && (
                <p className="studio-inline-error analyze-error" role="status">{t.scopeNotFound}</p>
              )}
              <div className="workshop-components-head">
                <h3 className="workshop-subtitle">{t.components}（{selectedComponentCount(components)}/{components.length}）</h3>
                <div className="workshop-components-actions">
                  <button
                    type="button"
                    className="primary-button"
                    disabled={!pendingCount || anyComponentRunning(components)}
                    onClick={() => void extractSelected()}
                  >
                    {anyComponentRunning(components)
                      ? <LoaderCircle size={15} className="spinner" />
                      : <Scissors size={15} />}
                    {t.extract}{pendingCount ? ` (${pendingCount})` : ''}
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={!unsaved.length || saveAllBusy}
                    onClick={() => void saveAllComponents()}
                  >
                    {saveAllBusy ? <LoaderCircle size={15} className="spinner" /> : <Bookmark size={15} />}
                    {t.saveAll}{unsaved.length ? ` (${unsaved.length})` : ''}
                  </button>
                </div>
                <p className="analyze-quota">{t.extractQuota(pendingCount)}</p>
              </div>
              <form
                className="workshop-manual-add"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!manualName.trim()) return;
                  setComponents((old) => componentAdded(old, manualName, manualType));
                  setManualName('');
                }}
              >
                <span className="workshop-scope-label">{t.manualAdd}</span>
                <label>
                  <span>{t.manualName}</span>
                  <input
                    value={manualName}
                    placeholder={t.manualNamePlaceholder}
                    onChange={(e) => setManualName(e.target.value)}
                  />
                </label>
                <label>
                  <span>{t.manualType}</span>
                  <select value={manualType} onChange={(e) => setManualType(e.target.value)}>
                    {COMPONENT_TYPES.map((type) => (
                      <option key={type} value={type}>{componentTypeLabel[lang][type]}</option>
                    ))}
                  </select>
                </label>
                <button type="submit" className="secondary-button" disabled={!manualName.trim()}>
                  {t.manualAddButton}
                </button>
              </form>
              <div className="analyze-grid workshop-grid">
                {components.map((component) => (
                  <article className="analyze-card" key={component.id} aria-label={component.label}>
                    <header>
                      <label className="workshop-component-check">
                        <input
                          type="checkbox"
                          checked={component.selected}
                          disabled={component.status === 'running'}
                          onChange={() => setComponents((old) => componentToggled(old, component.id))}
                        />
                        <span className="workshop-component-type">{component.type}</span>
                      </label>
                      <span className={`analyze-status analyze-status-${component.status}`}>
                        {component.status === 'running'
                          ? `${component.phase === 'queued' ? t.queued : component.phase === 'retrying' ? t.retrying : t.running}`
                          : component.status === 'success'
                            ? t.done
                            : component.status === 'error'
                              ? t.failed
                              : t.waiting}
                      </span>
                      <button
                        type="button"
                        className="workshop-icon-button"
                        aria-label={t.remove}
                        disabled={component.status === 'running'}
                        onClick={() => setComponents((old) => componentRemoved(old, component.id))}
                      >
                        <Trash2 size={14} />
                      </button>
                    </header>
                    <div className="analyze-preview" aria-busy={component.status === 'running'}>
                      {resultPreviews[component.id] ? (
                        <img src={resultPreviews[component.id]} alt={component.label} />
                      ) : (
                        <span className="analyze-preview-empty">
                          {component.status === 'running'
                            ? <LoaderCircle size={28} className="spinner" />
                            : <Shirt size={28} strokeWidth={1.3} />}
                          <small>{component.description || component.label}</small>
                        </span>
                      )}
                    </div>
                    {component.status === 'error' && (
                      <p className="studio-inline-error analyze-error" role="alert">{component.error}</p>
                    )}
                    <label className="analyze-title-field">
                      <span>{t.titleLabel}</span>
                      <input
                        value={component.label}
                        disabled={!!component.savedId}
                        onChange={(e) => setComponents((old) => componentRenamed(old, component.id, e.target.value))}
                      />
                    </label>
                    <div className="analyze-card-actions">
                      {(component.status === 'error' || component.status === 'success') && (
                        <button
                          type="button"
                          className="secondary-button"
                          disabled={anyComponentRunning(components)}
                          onClick={() => void extractOne(component, runId.current)}
                        >
                          <RotateCcw size={14} /> {component.status === 'error' ? t.retry : t.reextract}
                        </button>
                      )}
                      <button
                        type="button"
                        className="secondary-button"
                        disabled={component.status !== 'success' || !!component.savedId || component.saving}
                        onClick={() => void saveComponent(component)}
                      >
                        {component.saving
                          ? <LoaderCircle size={14} className="spinner" />
                          : component.savedId ? <Check size={14} /> : <Bookmark size={14} />}
                        {component.savedId ? t.saved : component.saving ? t.saving : t.save}
                      </button>
                      <button
                        type="button"
                        className="primary-button"
                        disabled={component.status !== 'success' || !resultFiles[component.id]}
                        onClick={() => { onApplyFile(resultFiles[component.id]); notify(t.applied); }}
                      >
                        {t.apply}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {mode === 'fuse' && (
        <div>
          <div className="workshop-mode-tabs workshop-fusion-mode-tabs" role="tablist" aria-label={t.fuse}>
            <button
              type="button" role="tab" aria-selected={fusionMode === 'set'}
              className={fusionMode === 'set' ? 'active' : ''}
              disabled={fusionStatus === 'running'}
              onClick={() => setFusionMode('set')}
            >{t.fusionModeSet}</button>
            <button
              type="button" role="tab" aria-selected={fusionMode === 'partial'}
              className={fusionMode === 'partial' ? 'active' : ''}
              disabled={fusionStatus === 'running'}
              onClick={() => setFusionMode('partial')}
            >{t.fusionModePartial}</button>
          </div>
          <p className="analyze-quota">{fusionMode === 'partial' ? t.fusionModePartialHint : t.fusionModeSetHint}</p>
          <h3 className="workshop-subtitle">{t.fusionPick}</h3>
          <LibraryPicker
            lang={lang}
            items={items}
            onPick={addFusionRef}
            pickedIds={new Set(fusionItems.map((item) => item.id))}
          />
          <div className="workshop-fusion-tools">
            <button type="button" className="secondary-button" onClick={() => fusionInput.current?.click()}>
              <ImagePlus size={15} /> {t.fusionUpload}
            </button>
            <input
              ref={fusionInput}
              hidden
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => { void addFusionUpload(e.target.files?.[0]); e.target.value = ''; }}
            />
            <span className="analyze-quota">{t.fusionCount(fusionItems.length)}</span>
          </div>
          <h3 className="workshop-subtitle">{t.fusionList}</h3>
          {fusionItems.length === 0 ? (
            <p className="analyze-quota">{t.fusionEmpty}</p>
          ) : (
            <ol className="workshop-fusion-list">
              {fusionItems.map((item, index) => (
                <li key={item.id}>
                  <img src={item.thumbnail} alt={item.title} />
                  <span className="workshop-fusion-title">{index + 1}. {item.title}</span>
                  {fusionMode === 'partial' && (
                    <label className="workshop-part-field">
                      <span>{t.partLabel}</span>
                      <input
                        value={item.part || ''}
                        placeholder={t.partPlaceholder}
                        disabled={fusionStatus === 'running'}
                        onChange={(e) => setFusionItems((old) => fusionSetPart(old, item.id, e.target.value))}
                      />
                    </label>
                  )}
                  <button type="button" className="workshop-icon-button" aria-label={t.moveUp} disabled={index === 0} onClick={() => setFusionItems((old) => fusionMove(old, item.id, -1))}>
                    <ArrowUp size={14} />
                  </button>
                  <button type="button" className="workshop-icon-button" aria-label={t.moveDown} disabled={index === fusionItems.length - 1} onClick={() => setFusionItems((old) => fusionMove(old, item.id, 1))}>
                    <ArrowDown size={14} />
                  </button>
                  <button type="button" className="workshop-icon-button" aria-label={t.remove} onClick={() => setFusionItems((old) => fusionRemove(old, item.id))}>
                    <X size={14} />
                  </button>
                </li>
              ))}
            </ol>
          )}
          <label className="analyze-title-field workshop-supplement">
            <span>{fusionMode === 'partial' ? t.partialSupplement : t.supplement}</span>
            <input
              value={supplement}
              placeholder={fusionMode === 'partial' ? t.partialSupplementPlaceholder : t.supplementPlaceholder}
              onChange={(e) => setSupplement(e.target.value)}
            />
          </label>
          <div className="workshop-fusion-run">
            <button
              type="button"
              className="primary-button"
              disabled={!fusionReady(fusionItems, fusionMode, supplement) || fusionStatus === 'running'}
              onClick={() => void runFusion()}
            >
              {fusionStatus === 'running' ? <LoaderCircle size={16} className="spinner" /> : <Sparkles size={16} />}
              {fusionStatus === 'running'
                ? `${fusionPhase === 'queued' ? t.queued : t.fusing}`
                : fusionStatus === 'success' || fusionStatus === 'error'
                  ? t.fuseAgain
                  : fusionMode === 'partial' ? t.fusePartialRun : t.fuseRun}
            </button>
            <p className="analyze-quota">{t.fuseQuota}</p>
          </div>
          {fusionMode === 'partial' && fusionItems.length >= FUSION_MIN
            && !fusionReady(fusionItems, fusionMode, supplement) && (
            <p className="analyze-quota" role="status">{t.partialNeedPart}</p>
          )}
          {fusionStatus === 'error' && (
            <p className="studio-inline-error analyze-error" role="alert">{fusionError}</p>
          )}
          {(fusionPreview || fusionStatus === 'running') && (
            <article className="analyze-card workshop-fusion-result" aria-label={fusionResultMode === 'partial' ? t.partialResult : t.fusionResult}>
              <header>
                <Layers size={18} />
                <strong>{fusionResultMode === 'partial' ? t.partialResult : t.fusionResult}</strong>
                <span className={`analyze-status analyze-status-${fusionStatus}`}>
                  {fusionStatus === 'running' ? t.fusing : fusionStatus === 'success' ? t.done : t.failed}
                </span>
              </header>
              <div className="analyze-preview" aria-busy={fusionStatus === 'running'}>
                {fusionPreview
                  ? <img src={fusionPreview} alt={fusionTitle} />
                  : <span className="analyze-preview-empty"><LoaderCircle size={28} className="spinner" /></span>}
              </div>
              <label className="analyze-title-field">
                <span>{t.titleLabel}</span>
                <input value={fusionTitle} disabled={!!fusionSavedId} onChange={(e) => setFusionTitle(e.target.value)} />
              </label>
              <div className="analyze-card-actions">
                <button
                  type="button"
                  className="secondary-button"
                  disabled={fusionStatus !== 'success' || !!fusionSavedId || fusionSaving}
                  onClick={() => void saveFusion()}
                >
                  {fusionSaving
                    ? <LoaderCircle size={14} className="spinner" />
                    : fusionSavedId ? <Check size={14} /> : <Bookmark size={14} />}
                  {fusionSavedId ? t.saved : fusionSaving ? t.saving : t.save}
                </button>
                <button
                  type="button"
                  className="primary-button"
                  disabled={fusionStatus !== 'success' || !fusionFile}
                  onClick={() => { if (fusionFile) { onApplyFile(fusionFile); notify(t.applied); } }}
                >
                  {t.apply}
                </button>
              </div>
            </article>
          )}
        </div>
      )}
    </section>
  );
}
