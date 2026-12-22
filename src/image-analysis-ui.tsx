import { useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  ImagePlus,
  LoaderCircle,
  PersonStanding,
  RotateCcw,
  ScanSearch,
  Shirt,
  Sparkles,
  TextCursorInput,
} from 'lucide-react';
import { extractCostume } from './costume-extraction';
import { extractPose } from './pose-extraction';
import { analyzeBodyImage, createDescription } from './description-library';
import { defaultAssetTitle, saveAssetToLibrary } from './asset-library';
import {
  formatGenerationError,
  getAuthToken,
  ImageGenerationError,
  normalizeImageConfig,
  validateReferenceFile,
} from './generation';
import type { ImageConfig } from './generation';
import { generationCopy } from './generation-copy';
import {
  ANALYSIS_LANE_KEYS,
  analysisRunCost,
  initialAnalysisSelection,
  pendingAnalysisLanes,
  selectedLaneKeys,
  toggleAnalysisSelection,
  ANALYSIS_SAVE_TARGET,
  anyLaneRunning,
  initialAnalysisLanes,
  laneElapsedSeconds,
  laneFailed,
  laneSaved,
  laneSaving,
  lanePhase,
  laneStarted,
  laneSucceeded,
  unsavedSuccessLanes,
} from './image-analysis';
import type { AnalysisLaneKey, AnalysisLanes, AnalysisSelection } from './image-analysis';
import type { Kind, Lang } from './types';

const copy = {
  zh: {
    title: '一图解析',
    intro: '上传一张人物图片，勾选要解析的项目（服装、姿势、身材描述可单选也可多选），分别保存到素材库或直接应用到一键生图。',
    uploadTitle: '上传人物图片',
    uploadHint: '点击选择，或拖拽、粘贴图片。支持 PNG、JPG、WebP，最大 10 MB。',
    replace: '更换图片',
    start: '开始解析',
    selectLabel: '解析项目',
    selectAtLeastOne: '至少选择一项再开始解析。',
    notSelected: '未选择',
    reanalyze: '重新解析',
    quota: (count: number) =>
      count > 0
        ? `本次解析 ${count} 项，共消耗 ${count} 次每日额度（每项 1 次），失败各自自动回补。已解析成功的项目不会重复解析、不重复扣额度；服装与姿势提取在本站串行执行，后一路会显示排队中。`
        : '已选项目均已解析完成，不再消耗额度。勾选新项目可补解析，或在卡片上点重新解析。',
    loginRequired: '请先登录本站后再解析（在生图设置里登录）。',
    tokenInvalid: '登录 Token 无效或已过期，请到生图设置重新登录或粘贴新 Token。',
    invalid: '图片无效：仅支持 PNG、JPG、WebP，最大 10 MB。',
    lanes: {
      costume: '服装',
      pose: '姿势',
      description: '身材描述',
    } as Record<AnalysisLaneKey, string>,
    laneHints: {
      costume: '提取为白底服装图，保存到服饰库',
      pose: '提取为素体姿势图，保存到姿势库',
      description: 'AI 分析身材，生成详细描述文本，保存到描述库',
    } as Record<AnalysisLaneKey, string>,
    waiting: '等待解析',
    done: '完成',
    failed: '失败',
    running: '解析中…',
    queued: '排队中…',
    retrying: '自动重试中…',
    retry: '单独重试',
    save: '保存到素材库',
    saved: '已保存',
    saving: '保存中…',
    saveAll: '一键全部保存',
    apply: '应用到一键生图',
    titleLabel: '素材标题',
    descriptionTitle: '我的身材描述',
    saveFailed: '保存失败，请确认已登录本站后重试。',
    saveAllDone: '已全部保存到素材库',
    applied: '已应用到一键生图',
    seconds: '秒',
  },
  en: {
    title: 'Analyze one image',
    intro:
      'Upload one character image and tick what to analyze (outfit, pose and body description, one or several). Save each result to its library or apply it to the studio.',
    uploadTitle: 'Upload a character image',
    uploadHint: 'Click to choose, or drag and paste. PNG, JPG or WebP, up to 10 MB.',
    replace: 'Replace image',
    start: 'Start analysis',
    selectLabel: 'Analyze',
    selectAtLeastOne: 'Select at least one item to start.',
    notSelected: 'Not selected',
    reanalyze: 'Re-analyze',
    quota: (count: number) =>
      count > 0
        ? `This run analyzes ${count} item${count > 1 ? 's' : ''} and uses ${count} daily credit${count > 1 ? 's' : ''} (1 per item). Failures are refunded individually. Items already analyzed are not re-run or re-charged; outfit and pose extraction run serially, so the later lane shows as queued.`
        : 'All selected items are already analyzed, so no credits will be used. Tick a new item to analyze it, or re-analyze from its card.',
    loginRequired: 'Please log in to this site before analyzing (in generation settings).',
    tokenInvalid: 'Your sign-in token is invalid or expired. Sign in again or paste a new token in generation settings.',
    invalid: 'Invalid image: PNG, JPG or WebP only, up to 10 MB.',
    lanes: {
      costume: 'Outfit',
      pose: 'Pose',
      description: 'Body description',
    } as Record<AnalysisLaneKey, string>,
    laneHints: {
      costume: 'Extract a white-background outfit image for the costume library',
      pose: 'Extract a mannequin pose image for the pose library',
      description: 'AI body analysis producing a detailed description for the description library',
    } as Record<AnalysisLaneKey, string>,
    waiting: 'Waiting',
    done: 'Done',
    failed: 'Failed',
    running: 'Analyzing…',
    queued: 'Queued…',
    retrying: 'Retrying…',
    retry: 'Retry this lane',
    save: 'Save to library',
    saved: 'Saved',
    saving: 'Saving…',
    saveAll: 'Save all',
    apply: 'Apply to studio',
    titleLabel: 'Asset title',
    descriptionTitle: 'My body description',
    saveFailed: 'Save failed. Please confirm you are logged in and retry.',
    saveAllDone: 'All results saved to their libraries',
    applied: 'Applied to the studio',
    seconds: 's',
  },
} as const;

export const analyzeCopy = copy;

const laneIcons = { costume: Shirt, pose: PersonStanding, description: TextCursorInput };

export function ImageAnalysisPage({
  lang,
  config,
  onApplyFile,
  onApplyDescription,
  onSaved,
  onLoginRequired,
  notify,
}: {
  lang: Lang;
  config: ImageConfig;
  onApplyFile: (file: File, kind: Kind) => void;
  onApplyDescription: (text: string) => void;
  onSaved: () => void;
  onLoginRequired: () => void;
  notify: (message: string) => void;
}) {
  const t = copy[lang];
  const [source, setSource] = useState<File | null>(null);
  const [sourcePreview, setSourcePreview] = useState('');
  const [sourceError, setSourceError] = useState('');
  const [lanes, setLanes] = useState<AnalysisLanes>(initialAnalysisLanes);
  const [selection, setSelection] = useState<AnalysisSelection>(initialAnalysisSelection);
  const [resultFiles, setResultFiles] = useState<Partial<Record<'costume' | 'pose', File>>>({});
  const [resultPreviews, setResultPreviews] = useState<Partial<Record<'costume' | 'pose', string>>>({});
  const [descriptionText, setDescriptionText] = useState('');
  const [titles, setTitles] = useState<Record<AnalysisLaneKey, string>>({
    costume: defaultAssetTitle('costume', lang),
    pose: defaultAssetTitle('pose', lang),
    description: t.descriptionTitle,
  });
  const [saveAllBusy, setSaveAllBusy] = useState(false);
  const [, setTick] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const controllers = useRef<Partial<Record<AnalysisLaneKey, AbortController>>>({});
  const runId = useRef(0);

  useEffect(() => {
    if (!anyLaneRunning(lanes)) return;
    const timer = setInterval(() => setTick((v) => v + 1), 1000);
    return () => clearInterval(timer);
  }, [lanes]);
  useEffect(
    () => () => {
      runId.current++;
      Object.values(controllers.current).forEach((c) => c?.abort());
    },
    [],
  );
  useEffect(() => () => {
    if (sourcePreview) URL.revokeObjectURL(sourcePreview);
  }, [sourcePreview]);
  useEffect(() => () => {
    Object.values(resultPreviews).forEach((url) => url && URL.revokeObjectURL(url));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function chooseFile(file: File | undefined) {
    if (!file) return;
    try {
      await validateReferenceFile(file, 'character');
    } catch {
      setSourceError(t.invalid);
      return;
    }
    runId.current++;
    Object.values(controllers.current).forEach((c) => c?.abort());
    controllers.current = {};
    setSource(file);
    setSourcePreview(URL.createObjectURL(file));
    setSourceError('');
    setLanes(initialAnalysisLanes());
    setResultFiles({});
    setResultPreviews((old) => {
      Object.values(old).forEach((url) => url && URL.revokeObjectURL(url));
      return {};
    });
    setDescriptionText('');
    setTitles({
      costume: defaultAssetTitle('costume', lang),
      pose: defaultAssetTitle('pose', lang),
      description: t.descriptionTitle,
    });
  }

  function laneErrorText(error: unknown): string {
    if (error instanceof Error && error.message === 'login_required') return t.loginRequired;
    if (error instanceof Error && error.message === 'token_invalid') return t.tokenInvalid;
    const code = error instanceof ImageGenerationError ? error.code : 'networkFailed';
    const summary =
      generationCopy[lang][code as keyof typeof generationCopy.zh] ||
      generationCopy[lang].networkFailed;
    // 上游错误原文透传（formatGenerationError 拼来源+状态+原文）。
    if (error instanceof ImageGenerationError) return formatGenerationError(lang, error, summary);
    return error instanceof Error && error.message ? error.message : summary;
  }

  async function runLane(key: AnalysisLaneKey, file: File, id: number) {
    controllers.current[key]?.abort();
    const controller = new AbortController();
    controllers.current[key] = controller;
    setLanes((old) => laneStarted(old, key));
    try {
      if (key === 'description') {
        const result = await analyzeBodyImage(file);
        if (id !== runId.current) return;
        setDescriptionText(result.text);
      } else {
        const extracted = await (key === 'pose' ? extractPose : extractCostume)(
          config,
          file,
          controller.signal,
          fetch,
          {
            category: 'analyze',
            onJobStatus: (phase, queuePosition) => {
              if (id === runId.current)
                setLanes((old) => lanePhase(old, key, phase, queuePosition));
            },
          },
        );
        if (id !== runId.current) return;
        setResultFiles((old) => ({ ...old, [key]: extracted }));
        setResultPreviews((old) => {
          if (old[key]) URL.revokeObjectURL(old[key]!);
          return { ...old, [key]: URL.createObjectURL(extracted) };
        });
      }
      if (id === runId.current) setLanes((old) => laneSucceeded(old, key));
    } catch (error) {
      if (id !== runId.current || controller.signal.aborted) return;
      setLanes((old) => laneFailed(old, key, laneErrorText(error)));
    }
  }

  function startAll() {
    if (!source) return;
    const pending = pendingAnalysisLanes(selection, lanes);
    if (!selectedLaneKeys(selection).length) {
      notify(t.selectAtLeastOne);
      return;
    }
    if (!pending.length) return;
    if (!getAuthToken()) {
      notify(t.loginRequired);
      onLoginRequired();
      return;
    }
    try {
      normalizeImageConfig(config);
    } catch {
      notify(generationCopy[lang].missingConfig);
      onLoginRequired();
      return;
    }
    const id = runId.current;
    // 只跑选中且未成功的路（补解析不重复已完成项），各路互不阻塞。
    for (const key of pending) void runLane(key, source, id);
  }

  function retryLane(key: AnalysisLaneKey) {
    if (!source) return;
    if (!getAuthToken()) {
      notify(t.loginRequired);
      onLoginRequired();
      return;
    }
    void runLane(key, source, runId.current);
  }

  async function saveLane(key: AnalysisLaneKey): Promise<boolean> {
    const title = titles[key].trim();
    if (!title || lanes[key].status !== 'success' || lanes[key].savedId) return false;
    if (!getAuthToken()) {
      notify(t.loginRequired);
      onLoginRequired();
      return false;
    }
    setLanes((old) => laneSaving(old, key, true));
    try {
      const target = ANALYSIS_SAVE_TARGET[key];
      let savedId: string;
      if (target.library === 'description') {
        if (!descriptionText.trim()) throw Error('empty');
        const item = await createDescription({
          title,
          keywords: lang === 'zh' ? '一图解析 身材' : 'image analysis body',
          category: lang === 'zh' ? '身材' : 'Body',
          tags: [lang === 'zh' ? '一图解析' : 'image-analysis'],
          text: descriptionText.trim(),
        });
        savedId = item.id;
      } else {
        const file = resultFiles[key as 'costume' | 'pose'];
        if (!file || !target.kind) throw Error('empty');
        const asset = await saveAssetToLibrary({
          file,
          kind: target.kind,
          title,
          keywords: lang === 'zh' ? '一图解析' : 'image analysis',
        });
        savedId = asset.id;
      }
      setLanes((old) => laneSaved(old, key, savedId));
      onSaved();
      return true;
    } catch (error) {
      setLanes((old) => laneSaving(old, key, false));
      notify(
        error instanceof Error && error.message === 'login_required' ? t.loginRequired : t.saveFailed,
      );
      return false;
    }
  }

  async function saveAll() {
    const pending = unsavedSuccessLanes(lanes, selection);
    if (!pending.length || saveAllBusy) return;
    setSaveAllBusy(true);
    let allOk = true;
    for (const key of pending) {
      if (!(await saveLane(key))) allOk = false;
    }
    setSaveAllBusy(false);
    if (allOk) notify(t.saveAllDone);
  }

  function applyLane(key: AnalysisLaneKey) {
    if (key === 'description') {
      if (!descriptionText.trim()) return;
      onApplyDescription(descriptionText.trim());
    } else {
      const file = resultFiles[key];
      if (!file) return;
      onApplyFile(file, key);
    }
    notify(t.applied);
  }

  const unsaved = unsavedSuccessLanes(lanes, selection);
  const selectedCount = selectedLaneKeys(selection).length;
  const runCost = analysisRunCost(selection, lanes);

  return (
    <section
      className="analyze-page"
      aria-label={t.title}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        void chooseFile(e.dataTransfer.files?.[0]);
      }}
      onPaste={(e) => {
        const file = [...e.clipboardData.files][0];
        if (file) void chooseFile(file);
      }}
    >
      <div className="analyze-head">
        <span className="section-kicker">IMAGE ANALYSIS</span>
        <h2>{t.title}</h2>
        <p>{t.intro}</p>
      </div>
      <div className="analyze-upload-row">
        <button
          type="button"
          className="analyze-upload"
          onClick={() => inputRef.current?.click()}
          aria-label={t.uploadTitle}
        >
          {sourcePreview ? (
            <>
              <img src={sourcePreview} alt={t.uploadTitle} />
              <span className="analyze-replace">
                <ImagePlus size={14} /> {t.replace}
              </span>
            </>
          ) : (
            <span className="analyze-upload-empty">
              <ImagePlus size={36} strokeWidth={1.3} />
              <strong>{t.uploadTitle}</strong>
              <small>{t.uploadHint}</small>
            </span>
          )}
        </button>
        <input
          ref={inputRef}
          hidden
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            void chooseFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <div className="analyze-actions">
          <fieldset className="analyze-select" aria-label={t.selectLabel}>
            <legend>{t.selectLabel}</legend>
            {ANALYSIS_LANE_KEYS.map((key) => {
              const Icon = laneIcons[key];
              return (
                <label
                  key={key}
                  className={`analyze-select-item ${selection[key] ? 'selected' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={selection[key]}
                    disabled={lanes[key].status === 'running'}
                    onChange={() => setSelection((old) => toggleAnalysisSelection(old, key))}
                  />
                  <Icon size={15} />
                  <span>{t.lanes[key]}</span>
                </label>
              );
            })}
          </fieldset>
          <button
            type="button"
            className="primary-button"
            disabled={!source || anyLaneRunning(lanes) || !selectedCount || !runCost}
            onClick={startAll}
          >
            {anyLaneRunning(lanes) ? (
              <LoaderCircle size={16} className="spinner" />
            ) : (
              <ScanSearch size={16} />
            )}
            {t.start}
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={!unsaved.length || saveAllBusy}
            onClick={() => void saveAll()}
          >
            {saveAllBusy ? <LoaderCircle size={15} className="spinner" /> : <Bookmark size={15} />}
            {t.saveAll}
            {unsaved.length ? ` (${unsaved.length})` : ''}
          </button>
          <p className="analyze-quota">{selectedCount ? t.quota(runCost) : t.selectAtLeastOne}</p>
          {sourceError && (
            <p className="studio-inline-error" role="alert">
              {sourceError}
            </p>
          )}
        </div>
      </div>
      <div className="analyze-grid">
        {ANALYSIS_LANE_KEYS.map((key) => {
          const lane = lanes[key];
          const Icon = laneIcons[key];
          const preview = key === 'description' ? '' : resultPreviews[key];
          return (
            <article className={`analyze-card ${selection[key] ? '' : 'analyze-card-unselected'}`} key={key} aria-label={t.lanes[key]}>
              <header>
                <Icon size={18} />
                <strong>{t.lanes[key]}</strong>
                <span className={`analyze-status analyze-status-${lane.status}`}>
                  {!selection[key] && lane.status !== 'success'
                    ? t.notSelected
                    : lane.status === 'running'
                    ? `${lane.phase === 'queued' ? t.queued : lane.phase === 'retrying' ? t.retrying : t.running} ${laneElapsedSeconds(lane)}${t.seconds}`
                    : lane.status === 'success'
                      ? `${t.done} ${laneElapsedSeconds(lane)}${t.seconds}`
                      : lane.status === 'error'
                        ? t.failed
                        : t.waiting}
                </span>
              </header>
              <p className="analyze-lane-hint">{t.laneHints[key]}</p>
              {key === 'description' ? (
                <textarea
                  className="analyze-description"
                  value={descriptionText}
                  placeholder={lane.status === 'running' ? t.running : t.laneHints.description}
                  disabled={lane.status !== 'success'}
                  onChange={(e) => setDescriptionText(e.target.value)}
                  aria-label={t.lanes.description}
                />
              ) : (
                <div className="analyze-preview" aria-busy={lane.status === 'running'}>
                  {preview ? (
                    <img src={preview} alt={t.lanes[key]} />
                  ) : (
                    <span className="analyze-preview-empty">
                      {lane.status === 'running' ? (
                        <LoaderCircle size={28} className="spinner" />
                      ) : (
                        <Sparkles size={28} strokeWidth={1.3} />
                      )}
                      <small>{lane.status === 'running' ? (lane.phase === 'queued' ? t.queued : lane.phase === 'retrying' ? t.retrying : t.running) : t.waiting}</small>
                    </span>
                  )}
                </div>
              )}
              {lane.status === 'error' && (
                <p className="studio-inline-error analyze-error" role="alert">
                  {lane.error}
                </p>
              )}
              <label className="analyze-title-field">
                <span>{t.titleLabel}</span>
                <input
                  value={titles[key]}
                  disabled={!!lane.savedId}
                  onChange={(e) => setTitles((old) => ({ ...old, [key]: e.target.value }))}
                />
              </label>
              <div className="analyze-card-actions">
                {lane.status === 'error' && (
                  <button type="button" className="secondary-button" onClick={() => retryLane(key)}>
                    <RotateCcw size={14} /> {t.retry}
                  </button>
                )}
                {lane.status === 'success' && (
                  <button type="button" className="secondary-button" onClick={() => retryLane(key)}>
                    <RotateCcw size={14} /> {t.reanalyze}
                  </button>
                )}
                <button
                  type="button"
                  className="secondary-button"
                  disabled={lane.status !== 'success' || !!lane.savedId || lane.saving}
                  onClick={() => void saveLane(key)}
                >
                  {lane.saving ? (
                    <LoaderCircle size={14} className="spinner" />
                  ) : lane.savedId ? (
                    <Check size={14} />
                  ) : (
                    <Bookmark size={14} />
                  )}
                  {lane.savedId ? t.saved : lane.saving ? t.saving : t.save}
                </button>
                <button
                  type="button"
                  className="primary-button"
                  disabled={lane.status !== 'success'}
                  onClick={() => applyLane(key)}
                >
                  {t.apply}
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
