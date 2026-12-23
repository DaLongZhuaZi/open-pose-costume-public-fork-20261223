import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  ImagePlus,
  LoaderCircle,
  PersonStanding,
  ScanFace,
  Search,
  Sparkles,
  UserRound,
  WandSparkles,
  X,
} from 'lucide-react';
import { extractUploadedReference } from './costume-extraction';
import { analyzeCharacterProfile } from './description-library';
import { isMineAsset, saveAssetToLibrary } from './asset-library';
import { hasPoseDepth } from './pose-depth';
import {
  formatGenerationError,
  generateReferenceImage,
  getAuthToken,
  imageServiceForConfig,
  ImageGenerationError,
  normalizeImageConfig,
  validateReferenceFile,
} from './generation';
import type { ImageConfig, ImageReference } from './generation';
import { loadDimensionMode, saveDimensionMode } from './dimension';
import type { DimensionMode } from './dimension';
import { generationCopy } from './generation-copy';
import {
  characterSheetFromTextPrompt,
  characterSheetPrompt,
  LOCAL_FICTIONAL_MODEL_CATEGORY,
  LOCAL_FICTIONAL_MODEL_TAG,
  localFictionalModelSheetPrompt,
  NSFW_CHARACTER_TAG,
  DEFAULT_FACE_CROP,
  DEFAULT_SHEET_OUTFIT,
  faceCropRect,
  poseParsePrompt,
  poseTweakPrompt,
  SHEET_OUTFIT_STYLES,
  STANDARD_CHARACTER_TAG,
} from './workshops';
import type { FaceCropSettings, SheetOutfitStyle } from './workshops';
import type { Kind, Lang, Reference } from './types';

export const workshopsCopy = {
  zh: {
    title: '工坊',
    tabCostume: '服装',
    tabPose: '姿势',
    tabCharacter: '角色',
    loggedIn: '已登录本站',
    notLoggedIn: '未登录本站（点右上角设置登录）',
    loginRequired: '请先登录本站后再操作（在生图设置里登录）。',
    tokenInvalid: '登录 Token 无效或已过期，请到生图设置重新登录或粘贴新 Token。',
    invalid: '图片无效：仅支持 PNG、JPG、WebP，最大 10 MB。',
    replace: '更换图片',
    uploadHint: '点击选择，或拖拽、粘贴。PNG、JPG、WebP，最大 10 MB。',
    mineOnly: '只看我的素材',
    save: '保存到素材库',
    saved: '已保存',
    saving: '保存中…',
    saveFailed: '保存失败，请确认已登录本站后重试。',
    apply: '应用到一键生图',
    titleLabel: '素材标题',
    queued: '排队中…',
    running: '生成中…',
    retrying: '自动重试中…',
    poseTitle: '姿势工坊',
    poseIntro: '解析：把图片里的姿势提取为标准灰模参考。查看：浏览姿势库。微调：用文字指令调整姿势细节。',
    poseParse: '解析姿势',
    poseUpload: '上传含姿势的图片',
    poseTarget: '指定解析对象（可选）',
    poseTargetPlaceholder: '如：左边的人物 / 只看上半身动作',
    poseParseRun: '解析为标准姿势',
    poseParseQuota: '解析消耗 1 次每日额度，失败自动回补。',
    poseBrowse: '查看姿势库',
    poseSearch: '搜索姿势库…',
    poseDepth: '含深度图',
    posePreview: '姿势预览',
    poseUseForTweak: '选为微调对象',
    poseTweak: '姿势微调',
    poseTweakHint: '先在上方解析或从姿势库选一个姿势，再输入微调指令。',
    poseTweakPlaceholder: '如：抬起左手 / 头向右转 / 坐姿改站姿 / 镜头拉远',
    poseTweakRun: '微调姿势',
    poseTweakQuota: '每次微调消耗 1 次额度，可连续微调（以最新结果为新参考）。',
    poseResult: '姿势结果',
    poseDefaultTitle: '我的姿势',
    needPoseSource: '先上传图片或从姿势库选一个姿势。',
    needTweakInstruction: '先输入微调指令。',
    charTitle: '角色工坊',
    charIntro: '把人物解析或升级为标准角色图（正面/侧面/背面全身 + 面部特写同一张），生图时身份更稳定。',
    charUpload: '上传人物图',
    charPick: '或从人物库选择',
    charSearch: '搜索人物库…',
    charDesc: '文字描述（可选）',
    charDescPlaceholder: '升级要求或人物描述，如：换成黑色长直发、身材更丰满 / 二十多岁东亚女性，齐肩短发，圆脸',
    charRunWithImage: '生成标准角色图',
    charRunTextOnly: '纯文字生成标准图',
    charQuota: '有图时先分析面部与身材（1 次额度）锁定比例，确认档案后再生成（1 次），共 2 次，失败自动回补；面部裁切在本地完成不计额度；纯文字生成 1 次。',
    charFaceCrop: '面部特写参考（双参考锁定脸部，本地裁切免费）',
    charFaceCropHint: '生成时附带面部裁切放大图作为第 2 参考，脸按裁切图锁定。拖动滑杆让框只圈住脸与刘海。',
    charFaceCropX: '左右',
    charFaceCropY: '上下',
    charFaceCropSize: '大小',
    charProfile: '面部与身材档案（分析后可编辑，生成按此锁定）',
    charProfilePlaceholder: '点「分析面部与身材」自动生成；也可手动填写面部、发型与身材比例，生成时严格按此呈现，不会纤细化。',
    charAnalyze: '分析面部与身材',
    charReanalyze: '重新分析',
    charAnalyzing: '分析面部与身材中…',
    charProfileReady: '档案已生成，可编辑修改；确认后点「生成标准角色图」。',
    charDimension: '画风（必选，与一键生图共用）',
    charDimensionReal: '三次元写实',
    charDimensionAnime: '二次元',
    charOutfit: '标准图服装样式',
    charOutfitHint: '文字描述里明确指定服装时以描述为准。',
    charOutfitAthleticHigh: '高露出运动套装',
    charOutfitSwimsuitOne: '连体泳衣',
    charOutfitSwimsuitTwo: '两件式运动泳衣',
    charOutfitSport: '运动套装（盖腰腹）',
    charOutfitBodysuit: '灰塑形服',
    charOutfitTshirt: 'T恤+牛仔裤',
    charOutfitOriginal: '保留原服装',
    charLocalModel: '本地虚拟角色四方向标准模特图（NSFW）',
    charLocalModelHint: '仅纯文字虚构成年角色，不接受照片、素材图或角色库图片；仅本地 RTX3060 生成，不计每日额度。开启后会清空当前图片输入。入库自动打 NSFW 标签。',
    charLocalModelDesc: '虚拟角色文字描述（必填）',
    charLocalModelPlaceholder: '只写虚构成年角色的面部、发型、发色、肤色与身材比例；不要写真实人物身份，也不要指定服装。',
    charLocalModelRun: '本地生成四方向标准模特图',
    charLocalModelQuota: '本地生成不计每日额度；四方向为正面 / 左侧面 / 背面 / 右侧面，双手张开标准站姿。',
    charLocalModelNeedLocal: '此模式只能走本地 RTX3060 通道，请先在生图设置中手动切换到「本地 RTX3060 生成」；不会自动切换。',
    charLocalModelNeedText: '请先填写纯文字虚拟角色描述。',
    charLocalModelResult: '虚拟角色 NSFW 标准图',
    charResult: '标准角色图',
    charDefaultTitle: '标准角色',
    needCharInput: '先上传/选择人物图，或填写文字描述。',
  },
  en: {
    title: 'Workshops',
    tabCostume: 'Costume',
    tabPose: 'Pose',
    tabCharacter: 'Character',
    loggedIn: 'Signed in to this site',
    notLoggedIn: 'Not signed in (use settings at top right)',
    loginRequired: 'Please sign in to this site first (in generation settings).',
    tokenInvalid: 'Your sign-in token is invalid or expired. Sign in again or paste a new token in generation settings.',
    invalid: 'Invalid image: PNG, JPG or WebP, up to 10 MB.',
    replace: 'Replace image',
    uploadHint: 'Click to choose, or drag and drop / paste. PNG, JPG, WebP, up to 10 MB.',
    mineOnly: 'My assets only',
    save: 'Save to library',
    saved: 'Saved',
    saving: 'Saving…',
    saveFailed: 'Save failed. Make sure you are signed in and retry.',
    apply: 'Apply to studio',
    titleLabel: 'Asset title',
    queued: 'Queued…',
    running: 'Generating…',
    retrying: 'Auto-retrying…',
    poseTitle: 'Pose workshop',
    poseIntro: 'Parse a pose into a standard mannequin reference, browse the pose library, or tweak a pose with text.',
    poseParse: 'Parse pose',
    poseUpload: 'Upload an image with a pose',
    poseTarget: 'Parse target (optional)',
    poseTargetPlaceholder: 'e.g. the person on the left / upper body only',
    poseParseRun: 'Parse into standard pose',
    poseParseQuota: 'Parsing uses 1 daily credit, refunded on failure.',
    poseBrowse: 'Browse pose library',
    poseSearch: 'Search poses…',
    poseDepth: 'Has depth map',
    posePreview: 'Pose preview',
    poseUseForTweak: 'Use for tweaking',
    poseTweak: 'Tweak pose',
    poseTweakHint: 'Parse a pose above or pick one from the library, then enter a tweak instruction.',
    poseTweakPlaceholder: 'e.g. raise the left hand / turn head right / sitting to standing / zoom out',
    poseTweakRun: 'Tweak pose',
    poseTweakQuota: 'Each tweak uses 1 credit. Tweaks can chain on the latest result.',
    poseResult: 'Pose result',
    poseDefaultTitle: 'My pose',
    needPoseSource: 'Upload an image or pick a pose from the library first.',
    needTweakInstruction: 'Enter a tweak instruction first.',
    charTitle: 'Character workshop',
    charIntro: 'Parse or upgrade a character into a standard character sheet (front/side/back full body + face close-up) for stable identity.',
    charUpload: 'Upload character image',
    charPick: 'Or pick from character library',
    charSearch: 'Search characters…',
    charDesc: 'Text description (optional)',
    charDescPlaceholder: 'Upgrade request or character description, e.g. long straight black hair, curvier figure',
    charRunWithImage: 'Generate character sheet',
    charRunTextOnly: 'Generate sheet from text',
    charQuota: 'With an image: profile analysis (1 credit) locks face/body proportions, then generation (1 credit) — 2 total, refunded on failure. Face cropping is local and free. Text-only: 1 credit.',
    charFaceCrop: 'Face close-up reference (dual reference locks the face, local crop is free)',
    charFaceCropHint: 'Generation attaches an enlarged face crop as the 2nd reference and locks the face to it. Adjust the sliders so the box frames just the face and bangs.',
    charFaceCropX: 'Left-right',
    charFaceCropY: 'Up-down',
    charFaceCropSize: 'Size',
    charProfile: 'Face & body profile (editable after analysis; generation locks to it)',
    charProfilePlaceholder: 'Run the analysis to fill this in, or type face, hair and body proportions manually. Generation follows it strictly without slimming.',
    charAnalyze: 'Analyze face & body',
    charReanalyze: 'Re-analyze',
    charAnalyzing: 'Analyzing face & body…',
    charProfileReady: 'Profile ready — edit if needed, then generate the sheet.',
    charDimension: 'Style (required, shared with studio)',
    charDimensionReal: 'Realistic 3D',
    charDimensionAnime: 'Anime 2D',
    charOutfit: 'Sheet outfit style',
    charOutfitHint: 'An outfit specified in the text description takes priority.',
    charOutfitAthleticHigh: 'High-exposure sport set',
    charOutfitSwimsuitOne: 'One-piece swimsuit',
    charOutfitSwimsuitTwo: 'Two-piece sport swimsuit',
    charOutfitSport: 'Sport set (covered waist)',
    charOutfitBodysuit: 'Gray bodysuit',
    charOutfitTshirt: 'T-shirt + jeans',
    charOutfitOriginal: 'Keep original outfit',
    charLocalModel: 'Local fictional four-direction model sheet (NSFW)',
    charLocalModelHint: 'Text-only fictional adult character. Photos, assets and character-library images are not accepted. Local RTX 3060 only, no daily credit. Turning this on clears the current image input. Saved assets get an NSFW tag automatically.',
    charLocalModelDesc: 'Fictional character text description (required)',
    charLocalModelPlaceholder: 'Describe only a fictional adult character: face, hairstyle, hair color, skin tone and body proportions. Do not name a real person or specify clothing.',
    charLocalModelRun: 'Generate four-direction model sheet locally',
    charLocalModelQuota: 'Local generation uses no daily credit. Four directions: front / left side / back / right side, arms opened in a standard model pose.',
    charLocalModelNeedLocal: 'This mode is local RTX 3060 only. Switch to “Local RTX 3060” in generation settings first; it will not switch automatically.',
    charLocalModelNeedText: 'Enter a text-only fictional character description first.',
    charLocalModelResult: 'Fictional NSFW character sheet',
    charResult: 'Standard character sheet',
    charDefaultTitle: 'Standard character',
    needCharInput: 'Upload/pick a character image, or enter a text description.',
  },
} as const;

type Copy = (typeof workshopsCopy)['zh'];

interface PageProps {
  lang: Lang;
  config: ImageConfig;
  items: Reference[];
  onApplyFile: (file: File, kind: Kind) => void;
  onSaved: () => void;
  onLoginRequired: () => void;
  notify: (message: string) => void;
}

function frontVariant(item: Reference) {
  return item.variants.find((variant) => variant.angle === 'front') || item.variants[0];
}

async function resultToFile(source: string, name: string, kind: Kind): Promise<File> {
  const response = await fetch(source, { credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new ImageGenerationError('invalidResult');
  const blob = await response.blob();
  const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[blob.type];
  if (!extension) throw new ImageGenerationError('invalidResult');
  const file = new File([blob], `${name}.${extension}`, { type: blob.type });
  await validateReferenceFile(file, kind);
  return file;
}

function useWorkshopHelpers(props: PageProps) {
  const t = workshopsCopy[props.lang] as Copy;
  function errorText(error: unknown): string {
    if (error instanceof Error && error.message === 'login_required') return t.loginRequired;
    if (error instanceof Error && error.message === 'token_invalid') return t.tokenInvalid;
    const code = error instanceof ImageGenerationError ? error.code : 'networkFailed';
    const summary =
      generationCopy[props.lang][code as keyof typeof generationCopy.zh] ||
      generationCopy[props.lang].networkFailed;
    if (error instanceof ImageGenerationError) return formatGenerationError(props.lang, error, summary);
    return error instanceof Error && error.message ? error.message : summary;
  }
  function requireLogin(): boolean {
    if (getAuthToken()) return true;
    props.notify(t.loginRequired);
    props.onLoginRequired();
    return false;
  }
  function configReady(): boolean {
    try {
      normalizeImageConfig(props.config);
      return true;
    } catch {
      props.notify(generationCopy[props.lang].missingConfig);
      props.onLoginRequired();
      return false;
    }
  }
  return { t, errorText, requireLogin, configReady };
}

function LibraryPicker({
  lang,
  items,
  kind,
  placeholder,
  onPick,
  pickedId,
  showDepth,
}: {
  lang: Lang;
  items: Reference[];
  kind: Kind;
  placeholder: string;
  onPick: (item: Reference) => void;
  pickedId?: string;
  showDepth?: boolean;
}) {
  const t = workshopsCopy[lang];
  const [query, setQuery] = useState('');
  const [mineOnly, setMineOnly] = useState(false);
  const filtered = useMemo(() => {
    const kw = query.trim().toLocaleLowerCase();
    return items
      .filter((item) => item.kind === kind)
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
  }, [items, kind, query, mineOnly]);
  return (
    <div className="workshop-picker">
      <div className="workshop-picker-tools">
        <label className="workshop-search">
          <Search size={15} />
          <input value={query} placeholder={placeholder} onChange={(e) => setQuery(e.target.value)} aria-label={placeholder} />
        </label>
        <label className="workshop-mine-toggle">
          <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} />
          <span>{t.mineOnly}</span>
        </label>
      </div>
      <div className="workshop-picker-grid">
        {filtered.map((item) => {
          const variant = frontVariant(item);
          const picked = pickedId === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`workshop-picker-item ${picked ? 'picked' : ''}`}
              onClick={() => onPick(item)}
              title={item.title[lang]}
            >
              <img src={variant.thumbnail || variant.image} alt={item.title[lang]} loading="lazy" />
              <span>{item.title[lang]}{showDepth && hasPoseDepth(item) ? ` · ${t.poseDepth}` : ''}</span>
              {picked && <Check size={14} className="workshop-picked-mark" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface SourceState {
  file: File | null;
  ref: Reference | null;
  name: string;
  preview: string;
}

const emptySource: SourceState = { file: null, ref: null, name: '', preview: '' };

function UploadBox({
  preview,
  name,
  label,
  hint,
  replaceLabel,
  icon,
  inputRef,
  onFile,
  disabled = false,
}: {
  preview: string;
  name: string;
  label: string;
  hint: string;
  replaceLabel: string;
  icon: React.ReactNode;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onFile: (file: File | undefined) => void;
  disabled?: boolean;
}) {
  return (
    <>
      <button type="button" className="analyze-upload" disabled={disabled} style={disabled ? { opacity: 0.45, cursor: 'not-allowed' } : undefined} onClick={() => inputRef.current?.click()} aria-label={label}>
        {preview ? (
          <>
            <img src={preview} alt={name || label} />
            <span className="analyze-replace"><ImagePlus size={14} /> {replaceLabel}</span>
          </>
        ) : (
          <span className="analyze-upload-empty">
            {icon}
            <strong>{label}</strong>
            <small>{hint}</small>
          </span>
        )}
      </button>
      <input
        ref={inputRef}
        hidden
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }}
      />
    </>
  );
}

function ResultCard({
  t,
  preview,
  title,
  setTitle,
  savedId,
  saving,
  onSave,
  onApply,
}: {
  t: Copy;
  preview: string;
  title: string;
  setTitle: (v: string) => void;
  savedId: string;
  saving: boolean;
  onSave: () => void;
  onApply: () => void;
}) {
  return (
    <div className="workshop-fusion-result analyze-card">
      <img src={preview} alt={title} />
      <label className="analyze-card-title">
        <span>{t.titleLabel}</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} disabled={!!savedId} />
      </label>
      <div className="analyze-card-actions">
        <button type="button" className="secondary-button" disabled={!!savedId || saving} onClick={onSave}>
          {saving ? <LoaderCircle size={15} className="spinner" /> : savedId ? <Check size={15} /> : <Bookmark size={15} />}
          {savedId ? t.saved : saving ? t.saving : t.save}
        </button>
        <button type="button" className="secondary-button" onClick={onApply}>
          <Sparkles size={15} /> {t.apply}
        </button>
      </div>
    </div>
  );
}

// 通用生成：源为上传文件 / 图库素材 / 无（纯文字），返回结果文件。
function uploadedReference(file: File, kind: Kind, id: string): ImageReference {
  return {
    kind,
    file,
    title: { zh: '上传参考', en: 'Uploaded reference' },
    keywords: { zh: '', en: '' },
    variant: { id, angle: 'front', label: { zh: '上传', en: 'Upload' }, thumbnail: '', image: '', original: '' },
  };
}

async function runWorkshopGeneration(
  config: ImageConfig,
  source: SourceState,
  kind: Kind,
  prompt: string,
  size: string,
  signal: AbortSignal,
  onJobStatus: (phase: string, queuePosition?: number) => void,
  extraFiles: File[] = [],
  category = 'other',
): Promise<File> {
  if (source.file && !extraFiles.length) {
    return extractUploadedReference({ ...config, size }, source.file, kind, prompt, signal, fetch, { onJobStatus, category });
  }
  const references: ImageReference[] = source.ref
    ? [{ kind, title: source.ref.title, keywords: source.ref.keywords, variant: frontVariant(source.ref) }]
    : source.file
      ? [uploadedReference(source.file, kind, `${kind}-upload`)]
      : [];
  extraFiles.forEach((file, index) => references.push(uploadedReference(file, kind, `${kind}-extra-${index}`)));
  const result = await generateReferenceImage({ ...config, size }, references, prompt, signal, fetch, { onJobStatus, category });
  return resultToFile(result, `${kind}-workshop`, kind);
}

// 本地裁切面部特写并放大到 1024，不计额度。
async function cropFaceFile(file: File, settings: FaceCropSettings): Promise<File> {
  const bitmap = await createImageBitmap(file);
  try {
    const rect = faceCropRect(bitmap.width, bitmap.height, settings);
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 1024;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new ImageGenerationError('invalidResult');
    ctx.drawImage(bitmap, rect.x, rect.y, rect.side, rect.side, 0, 0, 1024, 1024);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    if (!blob) throw new ImageGenerationError('invalidResult');
    return new File([blob], 'face-crop.jpg', { type: 'image/jpeg' });
  } finally {
    bitmap.close();
  }
}

export function PoseWorkshopPage(props: PageProps) {
  const { lang, config, items } = props;
  const { t, errorText, requireLogin, configReady } = useWorkshopHelpers(props);
  const [source, setSource] = useState<SourceState>(emptySource);
  const [sourceError, setSourceError] = useState('');
  const [target, setTarget] = useState('');
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState<'' | 'parse' | 'tweak'>('');
  const [phase, setPhase] = useState('');
  const [error, setError] = useState('');
  const [resultFile, setResultFile] = useState<File | null>(null);
  const [resultPreview, setResultPreview] = useState('');
  const [resultTitle, setResultTitle] = useState<string>(t.poseDefaultTitle);
  const [savedId, setSavedId] = useState('');
  const [saving, setSaving] = useState(false);
  const [previewItem, setPreviewItem] = useState<Reference | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function chooseFile(file: File | undefined) {
    if (!file) return;
    try {
      await validateReferenceFile(file, 'pose');
    } catch {
      setSourceError(t.invalid);
      return;
    }
    setSource({ file, ref: null, name: file.name.replace(/\.[^.]+$/, ''), preview: URL.createObjectURL(file) });
    setSourceError('');
    setPreviewItem(null);
  }

  async function pickRef(item: Reference) {
    setPreviewItem(item);
    const variant = frontVariant(item);
    if (isMineAsset(item)) {
      try {
        const file = await resultToFile(variant.original || variant.image, item.id, 'pose');
        setSource({ file, ref: null, name: item.title[lang], preview: URL.createObjectURL(file) });
      } catch (e) {
        setSourceError(errorText(e));
      }
      return;
    }
    setSource({ file: null, ref: item, name: item.title[lang], preview: variant.image || variant.thumbnail });
  }

  async function run(kind: 'parse' | 'tweak', prompt: string, from: SourceState) {
    if (!requireLogin() || !configReady() || busy) return;
    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    setBusy(kind);
    setPhase(t.running);
    setError('');
    try {
      const file = await runWorkshopGeneration(config, from, 'pose', prompt, '1024x1536', ctrl.signal,
        (p) => setPhase(p === 'queued' ? t.queued : p === 'retrying' ? t.retrying : t.running), [],
        kind === 'tweak' ? 'pose-tweak' : 'pose-extract');
      if (ctrl.signal.aborted) return;
      setResultFile(file);
      setResultPreview(URL.createObjectURL(file));
      setSavedId('');
      // 结果成为新的微调参考，可连续微调。
      setSource({ file, ref: null, name: resultTitle, preview: URL.createObjectURL(file) });
    } catch (e) {
      if (!ctrl.signal.aborted) setError(errorText(e));
    } finally {
      if (!ctrl.signal.aborted) { setBusy(''); setPhase(''); }
    }
  }

  function parse() {
    if (!source.file && !source.ref) { props.notify(t.needPoseSource); return; }
    void run('parse', poseParsePrompt(target), source);
  }
  function tweak() {
    if (!source.file && !source.ref) { props.notify(t.needPoseSource); return; }
    if (!instruction.trim()) { props.notify(t.needTweakInstruction); return; }
    void run('tweak', poseTweakPrompt(instruction), source);
  }

  async function save() {
    if (!resultFile || savedId || saving || !requireLogin()) return;
    setSaving(true);
    try {
      const asset = await saveAssetToLibrary({
        file: resultFile,
        kind: 'pose',
        title: resultTitle.trim() || t.poseDefaultTitle,
        keywords: [lang === 'zh' ? '姿势工坊' : 'pose workshop', instruction.trim(), target.trim()].filter(Boolean).join(' '),
        tags: [lang === 'zh' ? '微调姿势' : 'tweaked-pose'],
      });
      setSavedId(asset.id);
      props.onSaved();
    } catch (e) {
      props.notify(errorText(e) === t.loginRequired ? t.loginRequired : t.saveFailed);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="analyze-page workshop-page">
      <div className="analyze-head">
        <h2><PersonStanding size={22} /> {t.poseTitle}</h2>
        <p>{t.poseIntro}</p>
      </div>

      <h3 className="workshop-subtitle">{t.poseParse}</h3>
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); void chooseFile(e.dataTransfer.files?.[0]); }}
        onPaste={(e) => { const f = [...e.clipboardData.files][0]; if (f) void chooseFile(f); }}
      >
        <div className="analyze-upload-row">
          <UploadBox
            preview={source.preview}
            name={source.name}
            label={t.poseUpload}
            hint={t.uploadHint}
            replaceLabel={t.replace}
            icon={<PersonStanding size={36} strokeWidth={1.3} />}
            inputRef={inputRef}
            onFile={(f) => void chooseFile(f)}
          />
          <div className="analyze-actions">
            {source.name && <p className="workshop-source-name">{source.name}</p>}
            <label className="workshop-text-field">
              <span>{t.poseTarget}</span>
              <input value={target} placeholder={t.poseTargetPlaceholder} onChange={(e) => setTarget(e.target.value)} />
            </label>
            <button type="button" className="primary-button" disabled={!!busy || (!source.file && !source.ref)} onClick={parse}>
              {busy === 'parse' ? <LoaderCircle size={16} className="spinner" /> : <ScanFace size={16} />}
              {busy === 'parse' ? phase || t.running : t.poseParseRun}
            </button>
            <p className="analyze-quota">{t.poseParseQuota}</p>
            {sourceError && <p className="studio-inline-error" role="alert">{sourceError}</p>}
          </div>
        </div>
      </div>

      <h3 className="workshop-subtitle">{t.poseBrowse}</h3>
      <LibraryPicker
        lang={lang}
        items={items}
        kind="pose"
        placeholder={t.poseSearch}
        pickedId={source.ref?.id}
        showDepth
        onPick={(item) => void pickRef(item)}
      />
      {previewItem && (
        <div className="workshop-pose-preview">
          <img src={frontVariant(previewItem).image || frontVariant(previewItem).thumbnail} alt={previewItem.title[lang]} />
          <div>
            <strong>{t.posePreview}：{previewItem.title[lang]}</strong>
            {hasPoseDepth(previewItem) && <p className="analyze-quota">{t.poseDepth}</p>}
            <button type="button" className="secondary-button" onClick={() => void pickRef(previewItem)}>
              {t.poseUseForTweak}
            </button>
          </div>
          <button type="button" className="workshop-icon-button" aria-label="close" onClick={() => setPreviewItem(null)}>
            <X size={15} />
          </button>
        </div>
      )}

      <h3 className="workshop-subtitle">{t.poseTweak}</h3>
      <p className="analyze-quota">{t.poseTweakHint}</p>
      <div className="workshop-tweak-row">
        <input
          className="workshop-scope-text"
          value={instruction}
          placeholder={t.poseTweakPlaceholder}
          aria-label={t.poseTweakPlaceholder}
          onChange={(e) => setInstruction(e.target.value)}
        />
        <button type="button" className="primary-button" disabled={!!busy || (!source.file && !source.ref)} onClick={tweak}>
          {busy === 'tweak' ? <LoaderCircle size={16} className="spinner" /> : <WandSparkles size={16} />}
          {busy === 'tweak' ? phase || t.running : t.poseTweakRun}
        </button>
      </div>
      <p className="analyze-quota">{t.poseTweakQuota}</p>
      {error && <p className="studio-inline-error analyze-error" role="alert">{error}</p>}

      {resultFile && resultPreview && (
        <>
          <h3 className="workshop-subtitle">{t.poseResult}</h3>
          <ResultCard
            t={t}
            preview={resultPreview}
            title={resultTitle}
            setTitle={setResultTitle}
            savedId={savedId}
            saving={saving}
            onSave={() => void save()}
            onApply={() => props.onApplyFile(resultFile, 'pose')}
          />
        </>
      )}
    </section>
  );
}

export function CharacterWorkshopPage(props: PageProps) {
  const { lang, config, items } = props;
  const { t, errorText, requireLogin, configReady } = useWorkshopHelpers(props);
  const [source, setSource] = useState<SourceState>(emptySource);
  const [sourceError, setSourceError] = useState('');
  const [description, setDescription] = useState('');
  const [outfit, setOutfit] = useState<SheetOutfitStyle>(DEFAULT_SHEET_OUTFIT);
  const [localFictionalModel, setLocalFictionalModel] = useState(false);
  const [resultLocalFictionalModel, setResultLocalFictionalModel] = useState(false);
  const [dimension, setDimension] = useState<DimensionMode>(() => loadDimensionMode());
  const [profile, setProfile] = useState('');
  const [faceCropEnabled, setFaceCropEnabled] = useState(true);
  const [faceCrop, setFaceCrop] = useState<FaceCropSettings>(DEFAULT_FACE_CROP);
  const [sourceNatural, setSourceNatural] = useState<{ width: number; height: number } | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState('');
  const [error, setError] = useState('');
  const [resultFile, setResultFile] = useState<File | null>(null);
  const [resultPreview, setResultPreview] = useState('');
  const [resultTitle, setResultTitle] = useState<string>(t.charDefaultTitle);
  const [savedId, setSavedId] = useState('');
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const hasImage = !!(source.file || source.ref);

  function toggleLocalFictionalModel(enabled: boolean) {
    setLocalFictionalModel(enabled);
    setError('');
    setNotice('');
    if (enabled) {
      // 硬约束：该模式不接受任何图片输入，开启即清空上传/素材选择与图片档案。
      setSource(emptySource);
      setProfile('');
      setSourceNatural(null);
      setSourceError('');
    }
  }

  async function chooseFile(file: File | undefined) {
    if (!file || localFictionalModel) return;
    try {
      await validateReferenceFile(file, 'character');
    } catch {
      setSourceError(t.invalid);
      return;
    }
    setSource({ file, ref: null, name: file.name.replace(/\.[^.]+$/, ''), preview: URL.createObjectURL(file) });
    setProfile('');
    setFaceCrop(DEFAULT_FACE_CROP);
    setSourceNatural(null);
    setNotice('');
    setSourceError('');
  }

  async function pickRef(item: Reference) {
    if (localFictionalModel) return;
    const variant = frontVariant(item);
    if (isMineAsset(item)) {
      try {
        const file = await resultToFile(variant.original || variant.image, item.id, 'character');
        setSource({ file, ref: null, name: item.title[lang], preview: URL.createObjectURL(file) });
        setProfile('');
        setFaceCrop(DEFAULT_FACE_CROP);
        setSourceNatural(null);
        setNotice('');
      } catch (e) {
        setSourceError(errorText(e));
      }
      return;
    }
    setSource({ file: null, ref: item, name: item.title[lang], preview: variant.image || variant.thumbnail });
    setProfile('');
    setFaceCrop(DEFAULT_FACE_CROP);
    setSourceNatural(null);
    setNotice('');
  }

  async function analyzeProfile(): Promise<boolean> {
    if (!hasImage || analyzing) return false;
    if (!requireLogin()) return false;
    setAnalyzing(true);
    setError('');
    setNotice('');
    try {
      const file = source.file
        || await resultToFile(frontVariant(source.ref!).original || frontVariant(source.ref!).image, source.ref!.id, 'character');
      const result = await analyzeCharacterProfile(file);
      setProfile(result.text);
      setNotice(t.charProfileReady);
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setAnalyzing(false);
    }
  }

  async function run() {
    if (localFictionalModel && !description.trim()) {
      setError(t.charLocalModelNeedText);
      props.notify(t.charLocalModelNeedText);
      return;
    }
    if (!localFictionalModel && !hasImage && !description.trim()) { props.notify(t.needCharInput); return; }
    if (!requireLogin() || !configReady() || busy || analyzing) return;
    if (localFictionalModel && imageServiceForConfig(config) !== 'local') {
      setError(t.charLocalModelNeedLocal);
      props.notify(t.charLocalModelNeedLocal);
      return;
    }
    // 有图先分析锁定面部/身材，展示档案供编辑，确认后再生成，避免归一化纤细。
    if (!localFictionalModel && hasImage && !profile.trim()) { await analyzeProfile(); return; }
    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    setBusy(true);
    setPhase(t.running);
    setError('');
    try {
      const useFaceCrop = !localFictionalModel && hasImage && faceCropEnabled;
      const prompt = localFictionalModel
        ? localFictionalModelSheetPrompt(description)
        : hasImage
          ? characterSheetPrompt(description, profile, outfit, { faceCrop: useFaceCrop, dimension })
          : characterSheetFromTextPrompt(description, outfit, dimension);
      const extraFiles: File[] = [];
      if (useFaceCrop) {
        const sourceFile = source.file
          || await resultToFile(frontVariant(source.ref!).original || frontVariant(source.ref!).image, source.ref!.id, 'character');
        extraFiles.push(await cropFaceFile(sourceFile, faceCrop));
      }
      const file = await runWorkshopGeneration(
        config,
        localFictionalModel ? emptySource : source,
        'character', prompt, '1536x1024', ctrl.signal,
        (p) => setPhase(p === 'queued' ? t.queued : p === 'retrying' ? t.retrying : t.running), extraFiles,
        localFictionalModel ? LOCAL_FICTIONAL_MODEL_CATEGORY : 'character-sheet');
      if (ctrl.signal.aborted) return;
      setResultFile(file);
      setResultPreview(URL.createObjectURL(file));
      setResultLocalFictionalModel(localFictionalModel);
      setSavedId('');
      if (localFictionalModel) setResultTitle(t.charLocalModelResult);
      else if (source.name) setResultTitle(`${source.name} ${STANDARD_CHARACTER_TAG}`);
    } catch (e) {
      if (!ctrl.signal.aborted) setError(errorText(e));
    } finally {
      if (!ctrl.signal.aborted) { setBusy(false); setPhase(''); }
    }
  }

  async function save() {
    if (!resultFile || savedId || saving || !requireLogin()) return;
    setSaving(true);
    try {
      const asset = await saveAssetToLibrary({
        file: resultFile,
        kind: 'character',
        title: resultTitle.trim() || (resultLocalFictionalModel ? t.charLocalModelResult : t.charDefaultTitle),
        keywords: [
          STANDARD_CHARACTER_TAG, 'character reference sheet',
          ...(resultLocalFictionalModel ? [NSFW_CHARACTER_TAG, LOCAL_FICTIONAL_MODEL_TAG] : [source.name]),
          description.trim(),
          ...(resultLocalFictionalModel ? [] : [profile.trim().slice(0, 300)]),
        ].filter(Boolean).join(' '),
        tags: resultLocalFictionalModel
          ? [STANDARD_CHARACTER_TAG, NSFW_CHARACTER_TAG, LOCAL_FICTIONAL_MODEL_TAG]
          : [STANDARD_CHARACTER_TAG],
      });
      setSavedId(asset.id);
      props.onSaved();
    } catch (e) {
      props.notify(errorText(e) === t.loginRequired ? t.loginRequired : t.saveFailed);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="analyze-page workshop-page">
      <div className="analyze-head">
        <h2><UserRound size={22} /> {t.charTitle}</h2>
        <p>{t.charIntro}</p>
      </div>
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); void chooseFile(e.dataTransfer.files?.[0]); }}
        onPaste={(e) => { const f = [...e.clipboardData.files][0]; if (f) void chooseFile(f); }}
      >
        <div className="analyze-upload-row">
          <UploadBox
            preview={source.preview}
            name={source.name}
            label={t.charUpload}
            hint={t.uploadHint}
            replaceLabel={t.replace}
            icon={<UserRound size={36} strokeWidth={1.3} />}
            inputRef={inputRef}
            onFile={(f) => void chooseFile(f)}
            disabled={localFictionalModel}
          />
          <div className="analyze-actions">
            {source.name && <p className="workshop-source-name">{source.name}</p>}
            <div className="workshop-face-crop">
              <label className="workshop-face-crop-toggle">
                <input
                  type="checkbox"
                  checked={localFictionalModel}
                  disabled={busy || analyzing}
                  onChange={(e) => toggleLocalFictionalModel(e.target.checked)}
                />
                <span>{t.charLocalModel}</span>
              </label>
              <p className="analyze-quota">{t.charLocalModelHint}</p>
            </div>
            <label className="workshop-text-field">
              <span>{localFictionalModel ? t.charLocalModelDesc : t.charDesc}</span>
              <textarea
                value={description}
                placeholder={localFictionalModel ? t.charLocalModelPlaceholder : t.charDescPlaceholder}
                rows={4}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            {!localFictionalModel && hasImage && (
              <>
                <label className="workshop-text-field">
                  <span>{t.charProfile}</span>
                  <textarea
                    value={profile}
                    placeholder={t.charProfilePlaceholder}
                    rows={6}
                    onChange={(e) => setProfile(e.target.value)}
                  />
                </label>
                <button type="button" className="secondary-button" disabled={busy || analyzing} onClick={() => void analyzeProfile()}>
                  {analyzing ? <LoaderCircle size={16} className="spinner" /> : <ScanFace size={16} />}
                  {analyzing ? t.charAnalyzing : profile.trim() ? t.charReanalyze : t.charAnalyze}
                </button>
                <div className="workshop-face-crop">
                  <label className="workshop-face-crop-toggle">
                    <input
                      type="checkbox"
                      checked={faceCropEnabled}
                      disabled={busy || analyzing}
                      onChange={(e) => setFaceCropEnabled(e.target.checked)}
                    />
                    <span>{t.charFaceCrop}</span>
                  </label>
                  {faceCropEnabled && source.preview && (
                    <>
                      <div className="workshop-face-crop-preview">
                        <img
                          src={source.preview}
                          alt=""
                          onLoad={(e) => setSourceNatural({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
                          style={sourceNatural ? (() => {
                            const rect = faceCropRect(sourceNatural.width, sourceNatural.height, faceCrop);
                            return {
                              width: `${(sourceNatural.width / rect.side) * 100}%`,
                              left: `${(-rect.x / rect.side) * 100}%`,
                              top: `${(-rect.y / rect.side) * 100}%`,
                            };
                          })() : undefined}
                        />
                      </div>
                      {([
                        ['centerX', t.charFaceCropX, 0.1, 0.9],
                        ['centerY', t.charFaceCropY, 0.05, 0.85],
                        ['size', t.charFaceCropSize, 0.2, 0.9],
                      ] as const).map(([key, label, min, max]) => (
                        <label key={key} className="workshop-face-crop-slider">
                          <span>{label}</span>
                          <input
                            type="range"
                            min={min}
                            max={max}
                            step={0.01}
                            value={faceCrop[key]}
                            disabled={busy || analyzing}
                            onChange={(e) => setFaceCrop((prev) => ({ ...prev, [key]: Number(e.target.value) }))}
                          />
                        </label>
                      ))}
                      <p className="analyze-quota">{t.charFaceCropHint}</p>
                    </>
                  )}
                </div>
              </>
            )}
            {!localFictionalModel && (<>
            <div>
              <p className="analyze-quota">{t.charDimension}</p>
              <div className="workshop-scope-chips" role="group" aria-label={t.charDimension}>
                {(['real', 'anime'] as DimensionMode[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    className={dimension === key ? 'active' : ''}
                    disabled={busy || analyzing}
                    onClick={() => { setDimension(key); saveDimensionMode(key); }}
                  >
                    {key === 'real' ? t.charDimensionReal : t.charDimensionAnime}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="analyze-quota">{t.charOutfit}</p>
              <div className="workshop-scope-chips" role="group" aria-label={t.charOutfit}>
                {SHEET_OUTFIT_STYLES.map((style) => (
                  <button
                    key={style}
                    type="button"
                    className={outfit === style ? 'active' : ''}
                    disabled={busy || analyzing || (style === 'original' && !hasImage)}
                    onClick={() => setOutfit(style)}
                  >
                    {{
                      'athletic-high': t.charOutfitAthleticHigh,
                      'swimsuit-one': t.charOutfitSwimsuitOne,
                      'swimsuit-two': t.charOutfitSwimsuitTwo,
                      sport: t.charOutfitSport,
                      bodysuit: t.charOutfitBodysuit,
                      'tshirt-jeans': t.charOutfitTshirt,
                      original: t.charOutfitOriginal,
                    }[style]}
                  </button>
                ))}
              </div>
              <p className="analyze-quota">{t.charOutfitHint}</p>
            </div>
            </>)}
            <button type="button" className="primary-button" disabled={busy || analyzing || (!localFictionalModel && !hasImage && !description.trim()) || (localFictionalModel && !description.trim())} onClick={() => void run()}>
              {busy ? <LoaderCircle size={16} className="spinner" /> : <ScanFace size={16} />}
              {busy ? phase || t.running : localFictionalModel ? t.charLocalModelRun : hasImage ? t.charRunWithImage : t.charRunTextOnly}
            </button>
            <p className="analyze-quota">{localFictionalModel ? t.charLocalModelQuota : t.charQuota}</p>
            {notice && <p className="analyze-quota" role="status">{notice}</p>}
            {sourceError && <p className="studio-inline-error" role="alert">{sourceError}</p>}
            {error && <p className="studio-inline-error analyze-error" role="alert">{error}</p>}
          </div>
        </div>
      </div>

      <h3 className="workshop-subtitle">{t.charPick}</h3>
      <div
        aria-disabled={localFictionalModel}
        style={localFictionalModel ? { opacity: 0.45, pointerEvents: 'none' } : undefined}
      >
        <LibraryPicker
          lang={lang}
          items={items}
          kind="character"
          placeholder={t.charSearch}
          pickedId={source.ref?.id}
          onPick={(item) => void pickRef(item)}
        />
      </div>

      {resultFile && resultPreview && (
        <>
          <h3 className="workshop-subtitle">{resultLocalFictionalModel ? t.charLocalModelResult : t.charResult}</h3>
          <ResultCard
            t={t}
            preview={resultPreview}
            title={resultTitle}
            setTitle={setResultTitle}
            savedId={savedId}
            saving={saving}
            onSave={() => void save()}
            onApply={() => props.onApplyFile(resultFile, 'character')}
          />
        </>
      )}
    </section>
  );
}
