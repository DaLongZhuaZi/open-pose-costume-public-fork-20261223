import { downloadFilename } from './download-filename';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  CircleHelp,
  Check,
  Download,
  Eye,
  EyeOff,
  ExternalLink,
  LoaderCircle,
  Maximize2,
  ZoomIn,
  ZoomOut,
  Settings,
  SlidersHorizontal,
  RotateCcw,
  Move,
  X,
} from 'lucide-react';
import { Modal, RemoteImage } from './ui';
import { apiGuideSteps, generationCopy } from './generation-copy';
import {
  clearImageConfig,
  defaultImageConfig,
  imageServiceForConfig,
  imageServicePresets,
  imageSizesForConfig,
  AuthError,
  getAuthToken,
  loadImageConfigState,
  loginSite,
  verifySiteToken,
  fetchLocalStatus,
  saveImageConfigState,
} from './generation';
import type { GenerationJob, ImageConfig, ImageService } from './generation';
import type { Lang } from './types';
import { isLocalReferenceAsset } from './custom-assets';
import { fetchSiteStats } from './server-history';
import type { SiteStats } from './server-history';

function imageExtension(type: string): string {
  return type === 'image/png'
    ? 'png'
    : type === 'image/jpeg'
      ? 'jpg'
      : type === 'image/webp'
        ? 'webp'
        : 'png';
}

async function downloadImageSource(source: string, filename: string): Promise<void> {
  const url = new URL(source, window.location.href);
  if (!['https:', 'blob:', 'data:'].includes(url.protocol) && !isLocalReferenceAsset(url.href))
    throw Error('invalidImageSource');
  const response = await fetch(url.href, {
    signal: AbortSignal.timeout(60_000),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  });
  if (!response.ok) throw Error('downloadFailed');
  const blob = await response.blob();
  if (!blob.size || !['image/png', 'image/jpeg', 'image/webp'].includes(blob.type))
    throw Error('downloadFailed');
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = downloadFilename(filename, imageExtension(blob.type));
  const dialogs = document.querySelectorAll('dialog[open]');
  (dialogs[dialogs.length - 1] || document.body).appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}

export function ImageDownloadButton({
  source,
  filename,
  lang,
  label,
  showLabel = false,
}: {
  source: string;
  filename: string;
  lang: Lang;
  label?: string;
  showLabel?: boolean;
}) {
  const t = generationCopy[lang];
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const inProgress = useRef(false);
  useEffect(() => setFailed(false), [source]);
  return (
    <span className="generation-download-control">
      <button
        type="button"
        className={showLabel ? 'secondary-button' : 'icon-button generation-image-action'}
        aria-label={busy ? t.downloading : label || t.downloadImage}
        title={busy ? t.downloading : label || t.downloadImage}
        aria-busy={busy}
        disabled={busy}
        onClick={async () => {
          if (inProgress.current) return;
          inProgress.current = true;
          setBusy(true);
          setFailed(false);
          try {
            await downloadImageSource(source, filename);
          } catch {
            setFailed(true);
          } finally {
            inProgress.current = false;
            setBusy(false);
          }
        }}
      >
        {busy ? <LoaderCircle size={15} className="spinner" /> : <Download size={15} />}
        {showLabel && (busy ? t.downloading : label || t.downloadImage)}
      </button>
      {failed && (
        <span className="generation-download-error" role="alert">
          {t.downloadFailed}
        </span>
      )}
    </span>
  );
}

export function ImageLightbox({
  source,
  downloadSource,
  filename,
  alt,
  lang,
  onClose,
}: {
  source: string;
  downloadSource: string;
  filename: string;
  alt: string;
  lang: Lang;
  onClose: () => void;
}) {
  const t = generationCopy[lang];
  const [fullSize, setFullSize] = useState(false);
  return (
    <Modal onClose={onClose} label={t.openImage} className="image-lightbox">
      <div className="image-lightbox-heading">
        <span>{alt}</span>
        <button type="button" className="icon-button" aria-label={t.close} onClick={onClose}>
          <X size={20} />
        </button>
      </div>
      <div className={`image-lightbox-canvas ${fullSize ? 'full-size' : ''}`}>
        <RemoteImage src={source} alt={alt} lang={lang} eager retryable />
      </div>
      <div className="image-lightbox-actions">
        <button
          type="button"
          className="secondary-button"
          aria-pressed={fullSize}
          onClick={() => setFullSize(!fullSize)}
        >
          {fullSize ? <ZoomOut size={15} /> : <ZoomIn size={15} />}
          {fullSize ? t.fitImage : t.actualSize}
        </button>
        <ImageDownloadButton source={downloadSource} filename={filename} lang={lang} showLabel />
      </div>
    </Modal>
  );
}

export function ImageSettings({
  config,
  lang,
  onSave,
  onClear,
  onClose,
}: {
  config: ImageConfig;
  lang: Lang;
  onSave: (config: ImageConfig) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const t = generationCopy[lang];
  const initialService = imageServiceForConfig(config);
  const [service, setService] = useState<ImageService>(initialService);
  const [draft, setDraft] = useState<ImageConfig>(config);
  const [initialDrafts] = useState(() => {
    const configs = loadImageConfigState().configs;
    configs[initialService] = { ...config };
    return configs;
  });
  const serviceDrafts = useRef(initialDrafts);
  const [showKey, setShowKey] = useState(false);
  const [sitePassword, setSitePassword] = useState('');
  const [siteTokenInput, setSiteTokenInput] = useState('');
  const [siteLoggedIn, setSiteLoggedIn] = useState(() => Boolean(getAuthToken()));
  const [siteLoginBusy, setSiteLoginBusy] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [error, setError] = useState('');
  const [siteStats, setSiteStats] = useState<SiteStats | null>(null);
  const [localOnline, setLocalOnline] = useState<boolean | null>(null);
  useEffect(() => {
    if (service !== 'local') return;
    let alive = true;
    setLocalOnline(null);
    void fetchLocalStatus()
      .then((status) => { if (alive) setLocalOnline(status.online); })
      .catch(() => { if (alive) setLocalOnline(false); });
    return () => { alive = false; };
  }, [service]);
  useEffect(() => {
    if (!siteLoggedIn) return;
    let alive = true;
    void fetchSiteStats().then((stats) => { if (alive) setSiteStats(stats); }).catch((failure) => {
      if (alive && failure instanceof Error && failure.message === 'token_invalid') {
        setSiteLoggedIn(false);
        setError(t.siteTokenInvalid);
      }
    });
    return () => { alive = false; };
  }, [siteLoggedIn]);
  const update = (key: keyof ImageConfig, value: string | boolean) => {
    setDraft((old) => {
      const next = { ...old, [key]: value };
      serviceDrafts.current[service] = next;
      return next;
    });
    setError('');
  };
  const chooseService = (next: ImageService) => {
    if (next === service) return;
    serviceDrafts.current[service] = draft;
    setService(next);
    setDraft({ ...serviceDrafts.current[next] });
    setError('');
  };
  const supportedSizes = imageSizesForConfig(draft);
  const guideTitle = service === 'openwego' ? t.openWegoGuideTitle : t.apiGuideTitle;
  const guideIntro = service === 'openwego' ? t.openWegoGuideIntro : t.apiGuideIntro;
  const guidePrivacy = service === 'openwego' ? t.openWegoGuidePrivacy : t.apiGuidePrivacy;
  return (
    <>
      <Modal onClose={onClose} label={t.settings} className="image-settings-modal">
        <div className="panel-heading">
          <div>
            <span className="section-kicker">IMAGE GENERATION</span>
            <h2>{t.settings}</h2>
          </div>
          <button className="icon-button" aria-label={t.close} onClick={onClose}>
            <X size={21} />
          </button>
        </div>
        <p className="panel-description">{t.settingsIntro}</p>
        <form
          className="image-settings-form"
          onSubmit={(event) => {
            event.preventDefault();
            try {
              if ((service === 'site' || service === 'local') && !getAuthToken() && !draft.apiKey) {
                setError(t.siteCaveat);
                return;
              }
              serviceDrafts.current[service] = draft;
              onSave(saveImageConfigState(serviceDrafts.current, service));
            } catch (failure) {
              const code = failure instanceof Error ? failure.message : '';
              setError(
                code === 'missingConfig' || code === 'invalidConfig'
                  ? t[code]
                  : code === 'invalidEndpoint' || failure instanceof TypeError
                    ? t.invalidEndpoint
                    : t.storageFailed,
              );
            }
          }}
        >
          <fieldset className="image-service-picker">
            <legend>{t.service}</legend>
            <div className="image-service-options">
              <label className={service === 'site' ? 'selected' : ''}>
                <input
                  type="radio"
                  name="image-service"
                  value="site"
                  checked={service === 'site'}
                  onChange={() => chooseService('site')}
                />
                <span className="image-service-copy">
                  <span>
                    <strong>{t.siteTitle}</strong>
                    <em>{t.siteTag}</em>
                  </span>
                  <small className="service-positive">{t.siteBenefit}</small>
                  <small className="service-caveat">{t.siteCaveat}</small>
                  <small>{imageServicePresets.site.model}</small>
                </span>
              </label>
              <label className={service === 'local' ? 'selected' : ''}>
                <input
                  type="radio"
                  name="image-service"
                  value="local"
                  checked={service === 'local'}
                  onChange={() => chooseService('local')}
                />
                <span className="image-service-copy">
                  <span>
                    <strong>{t.localTitle}</strong>
                    <em>{t.localTag}</em>
                  </span>
                  <small className="service-positive">{t.localBenefit}</small>
                  <small className="service-caveat">{t.localCaveat}</small>
                  <small>{imageServicePresets.local.model}</small>
                </span>
              </label>
              <label className={service === 'openwego' ? 'selected' : ''}>
                <input
                  type="radio"
                  name="image-service"
                  value="openwego"
                  checked={service === 'openwego'}
                  onChange={() => chooseService('openwego')}
                />
                <img
                  className="image-service-logo"
                  src={`${import.meta.env.BASE_URL}brand/openwego-logo.svg`}
                  alt=""
                />
                <span className="image-service-copy">
                  <span>
                    <strong>{t.openWegoTitle}</strong>
                    <em>{t.openWegoTag}</em>
                  </span>
                  <small className="service-positive">{t.openWegoBenefit}</small>
                  <small className="service-caveat">{t.openWegoCaveat}</small>
                  <small className="service-quota">{t.openWegoQuota}</small>
                </span>
              </label>
              <label className={service === 'atomflow' ? 'selected' : ''}>
                <input
                  type="radio"
                  name="image-service"
                  value="atomflow"
                  checked={service === 'atomflow'}
                  onChange={() => chooseService('atomflow')}
                />
                <img
                  className="image-service-logo atomflow"
                  src={`${import.meta.env.BASE_URL}brand/atomflow-logo.webp`}
                  alt=""
                />
                <span className="image-service-copy">
                  <span>
                    <strong>{t.atomflowTitle}</strong>
                    <em>{t.atomflowTag}</em>
                  </span>
                  <small className="service-positive">{t.atomflowBenefit}</small>
                  <small className="service-caveat">{t.atomflowCaveat}</small>
                  <small>{t.atomflowCompatible}</small>
                </span>
              </label>
            </div>
          </fieldset>
          {service === 'local' && (
            <div className="api-key-field">
              <small className="api-key-hint" role="status">
                {localOnline === null ? t.localChecking : localOnline ? `● ${t.localOnline}` : `● ${t.localOffline}`}
              </small>
              <small className="api-key-hint">{siteLoggedIn ? t.siteLoggedIn : t.siteNotLoggedIn}</small>
            </div>
          )}
          {service === 'atomflow' && (
            <label className="image-base-url-field">
              {t.baseUrl}
              <input
                type="url"
                required
                autoComplete="off"
                spellCheck={false}
                placeholder="https://api.example.com/v1"
                value={draft.baseUrl}
                onChange={(e) => update('baseUrl', e.target.value)}
              />
              <small>{t.atomflowBaseUrlHint}</small>
            </label>
          )}
          {service === 'site' && (
            <div className="api-key-field">
              <label htmlFor="site-password">{t.sitePassword}</label>
              <small className="api-key-hint" role="status">
                {siteLoggedIn ? t.siteLoggedIn : t.siteNotLoggedIn}
              </small>
              {siteLoggedIn ? (
                <>
                  {siteStats && (
                    <div className="site-stats-panel" role="status">
                      <strong>{t.siteStatsTitle}</strong>
                      <span>{t.siteStatsToday} {siteStats.today}</span>
                      <span>{t.siteStatsSuccess} {siteStats.succeeded}</span>
                      <span>{t.siteStatsFailed} {siteStats.failed}</span>
                      <span>{t.siteStatsAvg} {siteStats.avgDurationMs == null ? '—' : `${Math.round(siteStats.avgDurationMs / 1000)}${t.siteStatsSeconds}`}</span>
                      <span>{t.siteStatsRemaining} {siteStats.remaining}/{siteStats.dailyLimit}</span>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <span className="api-key-input">
                    <input
                      id="site-password"
                      type="password"
                      autoComplete="current-password"
                      value={sitePassword}
                      onChange={(e) => setSitePassword(e.target.value)}
                    />
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={siteLoginBusy || !sitePassword}
                      onClick={async () => {
                        setSiteLoginBusy(true);
                        setError('');
                        try {
                          const token = await loginSite(sitePassword);
                          setSiteLoggedIn(true);
                          setSitePassword('');
                          const next = { ...draft, apiKey: token, rememberKey: true };
                          serviceDrafts.current.site = next;
                          setDraft(next);
                        } catch (failure) {
                          setError(failure instanceof Error ? failure.message : t.storageFailed);
                        } finally {
                          setSiteLoginBusy(false);
                        }
                      }}
                    >
                      {t.siteLogin}
                    </button>
                  </span>
                  <small className="api-key-hint">{t.siteLoginHint}</small>
                  <label htmlFor="site-token">{t.siteTokenLabel}</label>
                  <span className="api-key-input">
                    <input
                      id="site-token"
                      type="password"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={t.siteTokenPlaceholder}
                      value={siteTokenInput}
                      onChange={(e) => setSiteTokenInput(e.target.value)}
                    />
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={siteLoginBusy || !siteTokenInput.trim()}
                      onClick={async () => {
                        setSiteLoginBusy(true);
                        setError('');
                        try {
                          const pasted = siteTokenInput.trim();
                          const stats = await verifySiteToken(pasted);
                          setSiteStats(stats as SiteStats);
                          setSiteLoggedIn(true);
                          setSiteTokenInput('');
                          const next = { ...draft, apiKey: pasted, rememberKey: true };
                          serviceDrafts.current.site = next;
                          setDraft(next);
                        } catch (failure) {
                          setError(
                            failure instanceof AuthError && failure.code === 'token_invalid'
                              ? `${t.siteTokenInvalid}${failure.message ? `（${failure.message}）` : ''}`
                              : failure instanceof Error && failure.message
                                ? failure.message
                                : t.storageFailed,
                          );
                        } finally {
                          setSiteLoginBusy(false);
                        }
                      }}
                    >
                      {t.siteTokenLogin}
                    </button>
                  </span>
                  <small className="api-key-hint">{t.siteTokenHint}</small>
                </>
              )}
            </div>
          )}
          {service !== 'site' && service !== 'local' && (
          <div className="api-key-field">
            <div className="api-key-label">
              <label htmlFor="image-api-key">{t.apiKeyRequired}</label>
              <span className="api-key-help-links">
                <a
                  href={
                    service === 'openwego'
                      ? 'https://openwego.com/account'
                      : imageServicePresets.atomflow.baseUrl
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {service === 'openwego' ? t.getOpenWegoKey : t.getApiKey}
                </a>
                <button type="button" onClick={() => setShowGuide(true)}>
                  <CircleHelp size={13} />
                  {t.apiGuide}
                </button>
              </span>
            </div>
            <span className="api-key-input">
              <input
                id="image-api-key"
                type={showKey ? 'text' : 'password'}
                required
                autoComplete="off"
                spellCheck={false}
                value={draft.apiKey}
                onChange={(e) => update('apiKey', e.target.value)}
              />
              <button
                type="button"
                className="icon-button"
                aria-label={showKey ? t.hideKey : t.showKey}
                onClick={() => setShowKey(!showKey)}
              >
                {showKey ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </span>
            <small className="api-key-hint">
              {service === 'openwego' ? t.openWegoKeyHint : t.atomflowKeyHint}
            </small>
          </div>
          )}
          {service !== 'site' && service !== 'local' && (
          <label className="image-model-field">
            {t.model}
            <input
              required
              autoComplete="off"
              spellCheck={false}
              value={draft.model}
              onChange={(e) => update('model', e.target.value)}
            />
            <small>{t.modelHint}</small>
          </label>
          )}
          {service !== 'site' && service !== 'local' && (service === 'atomflow' || draft.apiKey) && (
            <label className="remember-key">
              <input
                type="checkbox"
                checked={draft.rememberKey}
                onChange={(e) => update('rememberKey', e.target.checked)}
              />
              {t.rememberKey}
            </label>
          )}
          <details className="image-settings-advanced">
            <summary>
              <SlidersHorizontal size={15} />
              <span>
                <strong>{t.advancedSettings}</strong>
                <small>{t.advancedSettingsHint}</small>
              </span>
            </summary>
            <div className={`image-settings-row ${service === 'openwego' ? 'single' : ''}`}>
              <label>
                {t.size}
                <select value={draft.size} onChange={(e) => update('size', e.target.value)}>
                  {supportedSizes.map((size) => (
                    <option key={size} value={size}>
                      {size === 'auto' ? t.auto : size}
                    </option>
                  ))}
                </select>
              </label>
              {service === 'atomflow' && (
                <label>
                  {t.quality}
                  <select value={draft.quality} onChange={(e) => update('quality', e.target.value)}>
                    {(['auto', 'low', 'medium', 'high'] as const).map((quality) => (
                      <option key={quality} value={quality}>
                        {t[quality]}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </details>
          <p className={`settings-note ${service === 'openwego' ? 'openwego-credit' : ''}`}>
            {service === 'site' || service === 'local' ? (
              service === 'local' ? t.localCaveat : t.siteUsage
            ) : service === 'openwego' ? (
              <>
                {t.openWegoUsage}
                <strong>{t.openWegoThanks}</strong>
              </>
            ) : (
              t.atomflowUsage
            )}
          </p>
          {error && (
            <p className="generation-error" role="alert">
              {error}
            </p>
          )}
          <div className="image-settings-actions">
            <button
              className="secondary-button"
              type="button"
              onClick={() => {
                try {
                  clearImageConfig();
                  serviceDrafts.current = {
                    site: {
                      ...defaultImageConfig,
                      ...imageServicePresets.site,
                      apiKey: '',
                    },
                    local: {
                      ...defaultImageConfig,
                      ...imageServicePresets.local,
                      apiKey: '',
                    },
                    openwego: { ...defaultImageConfig },
                    atomflow: {
                      ...defaultImageConfig,
                      ...imageServicePresets.atomflow,
                      apiKey: '',
                    },
                  };
                  setService('site');
                  setSiteLoggedIn(false);
                  setDraft({
                    ...defaultImageConfig,
                    ...imageServicePresets.site,
                    apiKey: '',
                  });
                  onClear();
                } catch {
                  setError(t.storageFailed);
                }
              }}
            >
              {t.clear}
            </button>
            <button className="primary-button" type="submit">
              <Check size={16} />
              {t.save}
            </button>
          </div>
        </form>
      </Modal>
      {showGuide && (
        <Modal onClose={() => setShowGuide(false)} label={guideTitle} className="api-guide-modal">
          <div className="panel-heading">
            <div className="api-guide-heading">
              {service === 'openwego' && (
                <img
                  src={`${import.meta.env.BASE_URL}brand/openwego-logo.svg`}
                  alt=""
                  className="api-guide-logo"
                />
              )}
              <span>
                <span className="section-kicker">API QUICK START</span>
                <h2>{guideTitle}</h2>
              </span>
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label={t.close}
              onClick={() => setShowGuide(false)}
            >
              <X size={21} />
            </button>
          </div>
          <p className="api-guide-intro">{guideIntro}</p>
          <ol className="api-guide-steps">
            {apiGuideSteps[service === 'site' || service === 'local' ? 'openwego' : service][lang].map((step: string, index: number) => (
              <li key={step}>
                <span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                <p>{step}</p>
              </li>
            ))}
          </ol>
          <p className="api-guide-privacy">{guidePrivacy}</p>
          {service === 'openwego' && (
            <div className="openwego-tools-promo">
              <img src={`${import.meta.env.BASE_URL}brand/openwego-logo.svg`} alt="" />
              <span>
                <strong>{t.openWegoToolsTitle}</strong>
                <p>{t.openWegoToolsDescription}</p>
              </span>
            </div>
          )}
          <div className="api-guide-actions">
            {service === 'openwego' ? (
              <>
                <a
                  className="secondary-button"
                  href="https://openwego.com/tools"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t.openWegoToolsAction}
                  <ExternalLink size={14} />
                </a>
                <a
                  className="primary-button"
                  href="https://openwego.com/account"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t.openWegoAccountAction}
                  <ExternalLink size={14} />
                </a>
              </>
            ) : (
              <>
                <a
                  className="secondary-button"
                  href={`${import.meta.env.BASE_URL}guide/index.html`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t.apiGuideDocs}
                  <ExternalLink size={14} />
                </a>
                <a
                  className="primary-button"
                  href={imageServicePresets.atomflow.baseUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t.apiGuideOpenAtomflow}
                  <ExternalLink size={14} />
                </a>
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

export function ComparisonWipe({
  reference,
  generated,
  lang,
  onImageError,
  onOpenReference,
  onOpenGenerated,
}: {
  reference: GenerationJob['references'][number];
  generated: string;
  lang: Lang;
  onImageError: () => void;
  onOpenReference: () => void;
  onOpenGenerated: () => void;
}) {
  const t = generationCopy[lang];
  const [position, setPosition] = useState(50);
  const [aligning, setAligning] = useState(false);
  const [target, setTarget] = useState<'generated' | 'reference'>('reference');
  const [transforms, setTransforms] = useState({
    generated: { scale: 1, x: 0, y: 0 },
    reference: { scale: 1, x: 0, y: 0 },
  });
  const drag = useRef<{
    pointer: number;
    startX: number;
    startY: number;
    x: number;
    y: number;
  } | null>(null);
  useEffect(() => {
    setTransforms((old) => ({ ...old, reference: { scale: 1, x: 0, y: 0 } }));
    drag.current = null;
  }, [reference.variant.original]);
  useEffect(() => {
    setTransforms({ generated: { scale: 1, x: 0, y: 0 }, reference: { scale: 1, x: 0, y: 0 } });
    setPosition(50);
    drag.current = null;
  }, [generated]);
  const current = transforms[target];
  function updateScale(scale: number) {
    setTransforms((old) => ({
      ...old,
      [target]: { ...old[target], scale: Math.max(0.25, Math.min(4, scale)) },
    }));
  }
  const transformStyle = (kind: 'generated' | 'reference') => ({
    transform: `translate(${transforms[kind].x}%, ${transforms[kind].y}%) scale(${transforms[kind].scale})`,
  });
  return (
    <div className="comparison-workspace">
      <div className="comparison-alignment-toolbar">
        <button
          type="button"
          aria-pressed={aligning}
          onClick={() => {
            setAligning(!aligning);
            drag.current = null;
          }}
        >
          <SlidersHorizontal size={13} />
          {aligning ? t.finishAlignment : t.adjustAlignment}
        </button>
        <button
          type="button"
          onClick={() => {
            setTransforms({
              generated: { scale: 1, x: 0, y: 0 },
              reference: { scale: 1, x: 0, y: 0 },
            });
            setPosition(50);
          }}
        >
          <RotateCcw size={12} />
          {t.resetAlignment}
        </button>
      </div>
      {aligning && (
        <div className="comparison-alignment-controls">
          <div className="comparison-alignment-options">
            <label>
              {t.adjustImage}
              <select
                aria-label={t.adjustImage}
                value={target}
                onChange={(event) => {
                  setTarget(event.target.value as typeof target);
                  drag.current = null;
                }}
              >
                <option value="reference">{t.reference}</option>
                <option value="generated">{t.generated}</option>
              </select>
            </label>
            <div className="comparison-alignment-zoom">
              <button
                type="button"
                aria-label={t.zoomOut}
                disabled={current.scale <= 0.25}
                onClick={() => updateScale(current.scale - 0.1)}
              >
                <ZoomOut size={14} />
              </button>
              <input
                type="range"
                min="25"
                max="400"
                step="5"
                aria-label={t.imageScale}
                value={Math.round(current.scale * 100)}
                onChange={(event) => updateScale(Number(event.target.value) / 100)}
              />
              <button
                type="button"
                aria-label={t.zoomIn}
                disabled={current.scale >= 4}
                onClick={() => updateScale(current.scale + 0.1)}
              >
                <ZoomIn size={14} />
              </button>
              <output>{Math.round(current.scale * 100)}%</output>
            </div>
          </div>
          <p>
            <Move size={12} />
            {t.alignmentHint}
          </p>
        </div>
      )}
      <div className={`comparison-wipe ${aligning ? 'is-aligning' : ''}`}>
        <div className="comparison-wipe-layer">
          <div className="comparison-wipe-image" style={transformStyle('reference')}>
            <RemoteImage
              src={reference.variant.image}
              alt={reference.title[lang]}
              lang={lang}
              eager
              retryable
            />
          </div>
        </div>
        <div
          className="comparison-wipe-layer comparison-wipe-generated"
          style={{ clipPath: aligning ? 'none' : `inset(0 ${100 - position}% 0 0)` }}
        >
          <div className="comparison-wipe-image" style={transformStyle('generated')}>
            <img
              src={generated}
              alt={t.generated}
              referrerPolicy="no-referrer"
              onError={onImageError}
            />
          </div>
        </div>
        <div className="comparison-wipe-label generated">
          <button
            type="button"
            aria-label={`${t.openImage}: ${t.generated}`}
            title={t.openImage}
            onClick={onOpenGenerated}
          >
            <Maximize2 size={13} />
            {t.generated}
          </button>
          <ImageDownloadButton
            source={generated}
            filename="generated-character"
            lang={lang}
            label={`${t.downloadImage}: ${t.generated}`}
          />
        </div>
        <div className="comparison-wipe-label reference">
          <button
            type="button"
            aria-label={`${t.openImage}: ${t.reference}`}
            title={t.openImage}
            onClick={onOpenReference}
          >
            <Maximize2 size={13} />
            {t.reference}
          </button>
          <ImageDownloadButton
            source={reference.variant.original}
            filename={reference.variant.id}
            lang={lang}
            label={`${t.downloadImage}: ${t.reference}`}
          />
        </div>
        <div
          className="comparison-wipe-divider"
          style={{ left: `${position}%` }}
          aria-hidden="true"
        >
          <span>
            <ArrowLeftRight size={19} />
          </span>
        </div>
        {aligning ? (
          <div
            className="comparison-alignment-drag"
            role="group"
            tabIndex={0}
            aria-label={`${t.moveImage}: ${target === 'reference' ? t.reference : t.generated}`}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              event.currentTarget.focus();
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = {
                pointer: event.pointerId,
                startX: event.clientX,
                startY: event.clientY,
                x: current.x,
                y: current.y,
              };
            }}
            onPointerMove={(event) => {
              const start = drag.current;
              if (!start || start.pointer !== event.pointerId) return;
              const rect = event.currentTarget.getBoundingClientRect();
              const clamp = (value: number) => Math.max(-100, Math.min(100, value));
              setTransforms((old) => ({
                ...old,
                [target]: {
                  ...old[target],
                  x: clamp(start.x + ((event.clientX - start.startX) / rect.width) * 100),
                  y: clamp(start.y + ((event.clientY - start.startY) / rect.height) * 100),
                },
              }));
            }}
            onPointerUp={() => {
              drag.current = null;
            }}
            onPointerCancel={() => {
              drag.current = null;
            }}
            onLostPointerCapture={() => {
              drag.current = null;
            }}
            onKeyDown={(event) => {
              const direction = {
                ArrowLeft: [-1, 0],
                ArrowRight: [1, 0],
                ArrowUp: [0, -1],
                ArrowDown: [0, 1],
              }[event.key];
              if (!direction) return;
              event.preventDefault();
              const step = event.shiftKey ? 10 : 1;
              setTransforms((old) => ({
                ...old,
                [target]: {
                  ...old[target],
                  x: Math.max(-100, Math.min(100, old[target].x + direction[0] * step)),
                  y: Math.max(-100, Math.min(100, old[target].y + direction[1] * step)),
                },
              }));
            }}
          />
        ) : (
          <input
            className="comparison-wipe-range"
            type="range"
            min={0}
            max={100}
            value={position}
            aria-label={t.comparisonSlider}
            aria-valuetext={`${t.generated} ${position}% · ${t.reference} ${100 - position}%`}
            onChange={(event) => setPosition(Number(event.target.value))}
          />
        )}
      </div>
    </div>
  );
}

export function ImageSettingsButton({
  lang,
  ready,
  onClick,
}: {
  lang: Lang;
  ready: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className={`image-settings-button icon-button ${ready ? 'configured' : ''}`}
      aria-label={generationCopy[lang].settings}
      title={generationCopy[lang].settings}
      onClick={onClick}
    >
      <Settings size={18} />
      {ready && <span className="settings-ready-dot" />}
    </button>
  );
}
