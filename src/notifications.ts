// 任务通知系统（分层降级）
// 本站是 HTTP IP 非安全上下文：Notification API / Service Worker / Web Push 在 http 下不可用
// （window.isSecureContext=false 时 Notification 未定义或 requestPermission 直接拒绝）。
// 因此：安全上下文（HTTPS/localhost）可用时用系统通知（仅用户手势时请求权限）；
// http 下降级为页面内通知中心 + toast + 标签页标题未读/闪烁 + 提示音 + 震动。
// 真实边界：切到其他 App 后网页被系统挂起，http 下无法推送；升级路径见设置面板说明
// （Tailscale HTTPS 域名 / 正式域名 + HTTPS 后即可启用系统通知与 Web Push）。

export interface NotificationSettings {
  enabled: boolean;
  sound: boolean;
  vibrate: boolean;
}
export interface TaskNotification {
  id: string;
  status: 'success' | 'failed';
  category: string;
  title: string;
  body: string;
  at: number;
  read: boolean;
}

export const NOTIFICATION_SETTINGS_KEY = 'opc-notification-settings';
export const NOTIFICATION_HISTORY_KEY = 'opc-notification-history';
export const NOTIFICATION_EVENT = 'opc-task-notification';
const MAX_HISTORY = 30;

export const defaultNotificationSettings: NotificationSettings = {
  enabled: true,
  sound: true,
  vibrate: true,
};

export function loadNotificationSettings(): NotificationSettings {
  try {
    const raw = localStorage.getItem(NOTIFICATION_SETTINGS_KEY);
    if (!raw) return { ...defaultNotificationSettings };
    const parsed = JSON.parse(raw) as Partial<NotificationSettings>;
    return {
      enabled: parsed.enabled !== false,
      sound: parsed.sound !== false,
      vibrate: parsed.vibrate !== false,
    };
  } catch {
    return { ...defaultNotificationSettings };
  }
}
export function saveNotificationSettings(settings: NotificationSettings) {
  try {
    localStorage.setItem(NOTIFICATION_SETTINGS_KEY, JSON.stringify(settings));
  } catch { /* storage unavailable */ }
}

export function loadNotificationHistory(): TaskNotification[] {
  try {
    const raw = localStorage.getItem(NOTIFICATION_HISTORY_KEY);
    const parsed = raw ? (JSON.parse(raw) as TaskNotification[]) : [];
    return Array.isArray(parsed) ? parsed.slice(0, MAX_HISTORY) : [];
  } catch {
    return [];
  }
}
function saveNotificationHistory(items: TaskNotification[]) {
  try {
    localStorage.setItem(NOTIFICATION_HISTORY_KEY, JSON.stringify(items.slice(0, MAX_HISTORY)));
  } catch { /* storage unavailable */ }
}
export function markAllNotificationsRead(): TaskNotification[] {
  const items = loadNotificationHistory().map((item) => ({ ...item, read: true }));
  saveNotificationHistory(items);
  return items;
}
export function unreadCount(items: TaskNotification[]): number {
  return items.filter((item) => !item.read).length;
}

// 系统通知能力：必须是安全上下文且浏览器提供 Notification。
export function systemNotificationState(): 'unsupported-insecure' | 'unsupported' | NotificationPermission {
  if (typeof window === 'undefined') return 'unsupported';
  if (!window.isSecureContext) return 'unsupported-insecure';
  if (!('Notification' in window)) return 'unsupported';
  return Notification.permission;
}
// 只在用户手势（点击按钮/开关）里调用，绝不进站自动弹权限。
export async function requestSystemNotificationPermission(): Promise<string> {
  const state = systemNotificationState();
  if (state !== 'default') return state;
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

const CATEGORY_LABELS: Record<string, { zh: string; en: string }> = {
  studio: { zh: '一键生图', en: 'Studio generation' },
  analyze: { zh: '一图解析', en: 'Image analysis' },
  'costume-extract': { zh: '服饰提取', en: 'Costume extraction' },
  'pose-extract': { zh: '姿势提取', en: 'Pose extraction' },
  'character-extract': { zh: '人物提取', en: 'Character extraction' },
  'costume-decompose': { zh: '服装拆解', en: 'Costume decomposition' },
  'costume-fusion': { zh: '服装融合', en: 'Costume fusion' },
  'pose-tweak': { zh: '姿势微调', en: 'Pose fine-tune' },
  'character-sheet': { zh: '角色标准图', en: 'Character sheet' },
  'character-sheet-nsfw': { zh: 'NSFW 标准图', en: 'NSFW character sheet' },
  mcp: { zh: 'MCP 生图', en: 'MCP generation' },
  other: { zh: '生图任务', en: 'Image task' },
};
export function categoryLabel(category: string, lang: 'zh' | 'en'): string {
  return CATEGORY_LABELS[category]?.[lang] || CATEGORY_LABELS.other[lang];
}
function currentLang(): 'zh' | 'en' {
  try {
    return localStorage.getItem('opc-language') === 'en' ? 'en' : 'zh';
  } catch {
    return 'zh';
  }
}

let audioContext: AudioContext | null = null;
// 提示音需要用户手势解锁 AudioContext：在首次 pointerdown/keydown 时预创建。
export function primeNotificationSound() {
  if (typeof window === 'undefined' || audioContext) return;
  const unlock = () => {
    try {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor && !audioContext) audioContext = new Ctor();
      void audioContext?.resume().catch(() => undefined);
    } catch { /* no audio */ }
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}
function playChime(success: boolean) {
  try {
    if (!audioContext) return;
    const notes = success ? [880, 1318] : [440, 330];
    notes.forEach((freq, index) => {
      const osc = audioContext!.createOscillator();
      const gain = audioContext!.createGain();
      osc.frequency.value = freq;
      osc.type = 'sine';
      const start = audioContext!.currentTime + index * 0.16;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.32);
      osc.connect(gain).connect(audioContext!.destination);
      osc.start(start);
      osc.stop(start + 0.36);
    });
  } catch { /* no audio */ }
}

// 统一出图入口完成/失败时调用（取消不通知）。覆盖全部工作流。
export function notifyTaskFinished(input: {
  status: 'success' | 'failed';
  category?: string;
  detail?: string;
}): TaskNotification | null {
  const settings = loadNotificationSettings();
  if (!settings.enabled || typeof window === 'undefined') return null;
  const lang = currentLang();
  const category = input.category || 'studio';
  const label = categoryLabel(category, lang);
  const title =
    input.status === 'success'
      ? lang === 'zh' ? `${label}完成` : `${label} finished`
      : lang === 'zh' ? `${label}失败` : `${label} failed`;
  const body =
    input.detail?.slice(0, 160) ||
    (input.status === 'success'
      ? lang === 'zh' ? '图片已生成，可在图库查看。' : 'Image ready in the gallery.'
      : lang === 'zh' ? '任务未完成，点开查看原因。' : 'Task did not finish.');
  const item: TaskNotification = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    status: input.status,
    category,
    title,
    body,
    at: Date.now(),
    read: false,
  };
  saveNotificationHistory([item, ...loadNotificationHistory()]);
  window.dispatchEvent(new CustomEvent<TaskNotification>(NOTIFICATION_EVENT, { detail: item }));
  if (settings.sound) playChime(input.status === 'success');
  if (settings.vibrate) {
    try { navigator.vibrate?.(input.status === 'success' ? [80, 40, 80] : [160]); } catch { /* unsupported */ }
  }
  // 安全上下文 + 已授权才发系统通知；http 下静默降级到页面内中心。
  if (systemNotificationState() === 'granted') {
    try {
      const notification = new Notification(title, { body, tag: item.id });
      notification.onclick = () => { window.focus(); notification.close(); };
    } catch { /* fall back to in-page center */ }
  }
  return item;
}
