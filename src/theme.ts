// 深色模式：跟随系统（默认）/ 浅色 / 深色，持久化 localStorage。
// index.html 内联脚本在首帧前按同一规则设置 data-theme，避免闪白。
export type ThemeMode = 'system' | 'light' | 'dark';
export const THEME_STORAGE_KEY = 'opc-theme-mode';

export function loadThemeMode(): ThemeMode {
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

export function resolveTheme(mode: ThemeMode, systemDark: boolean): 'light' | 'dark' {
  return mode === 'system' ? (systemDark ? 'dark' : 'light') : mode;
}

export function applyTheme(mode: ThemeMode): 'light' | 'dark' {
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolved = resolveTheme(mode, systemDark);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', resolved === 'dark' ? '#14161c' : '#f4f6f8');
  return resolved;
}

export function saveThemeMode(mode: ThemeMode): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    /* 隐私模式下仅本次生效 */
  }
  applyTheme(mode);
}

// 系统主题变化时自动切换（仅跟随系统模式）；返回取消监听函数。
export function watchSystemTheme(getMode: () => ThemeMode): () => void {
  const query = window.matchMedia('(prefers-color-scheme: dark)');
  const listener = () => {
    if (getMode() === 'system') applyTheme('system');
  };
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}
