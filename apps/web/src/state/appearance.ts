import { getOpenDesignHost } from '@open-design/host';
import type { AppTheme } from '../types';

export const DEFAULT_ACCENT_COLOR = '#353535';
export const ACCENT_SWATCHES = [
  DEFAULT_ACCENT_COLOR,
  '#202020',
  '#848484',
  '#87ea5c',
  '#0d5400',
  '#1A74FF',
  '#FFBA12',
  '#FF7528',
  '#F04142',
] as const;

export function normalizeAccentColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toLowerCase() : null;
}

export function resolveAccentColor(value: unknown): string {
  return normalizeAccentColor(value) ?? DEFAULT_ACCENT_COLOR;
}

export const DEFAULT_APP_THEME: AppTheme = 'light';

const DARK_COLOR_SCHEME = '(prefers-color-scheme: dark)';

export function resolveAppTheme(value: unknown): AppTheme {
  return value === 'dark' || value === 'system' ? value : DEFAULT_APP_THEME;
}

/** Apply the preference before the first paint, using the same storage as loadConfig. */
export const themeInitScript = `(function () {
  var root = document.documentElement;
  root.dataset.theme = '${DEFAULT_APP_THEME}';
  try {
    var config = JSON.parse(localStorage.getItem('open-design:config') || '{}');
    if (config.theme === 'dark' || (config.theme === 'system' &&
        window.matchMedia('${DARK_COLOR_SCHEME}').matches)) {
      root.dataset.theme = 'dark';
    }
    var accent = typeof config.accentColor === 'string' ? config.accentColor.trim().toLowerCase() : '';
    if (/^#[0-9a-f]{6}$/.test(accent) && accent !== '${DEFAULT_ACCENT_COLOR}' &&
        (config.configMigrationVersion === 3 || (accent !== '#87ea5c' && accent !== '#c96442'))) {
      root.style.setProperty('--configured-accent', accent);
    }
  } catch {}
})();`;

export function applyAppearanceToDocument({
  theme = DEFAULT_APP_THEME,
  accentColor,
}: {
  theme?: AppTheme;
  accentColor?: string;
}): () => void {
  const root = document.documentElement;
  const system = theme === 'system' ? window.matchMedia?.(DARK_COLOR_SCHEME) : undefined;
  const applyTheme = () => {
    root.dataset.theme = theme === 'dark' || system?.matches ? 'dark' : 'light';
  };

  applyTheme();
  system?.addEventListener('change', applyTheme);
  getOpenDesignHost()?.appearance?.setTheme(theme);

  const accent = resolveAccentColor(accentColor);
  if (accent === DEFAULT_ACCENT_COLOR) {
    root.style.removeProperty('--configured-accent');
  } else {
    root.style.setProperty('--configured-accent', accent);
  }

  return () => system?.removeEventListener('change', applyTheme);
}
