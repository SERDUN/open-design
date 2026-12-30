// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCENT_COLOR,
  applyAppearanceToDocument,
  normalizeAccentColor,
  resolveAccentColor,
  themeInitScript,
} from '../../src/state/appearance';

const root = document.documentElement;

afterEach(() => {
  delete root.dataset.theme;
  root.style.removeProperty('--configured-accent');
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

function mockSystemTheme(initiallyDark: boolean) {
  let matches = initiallyDark;
  const query = new EventTarget();
  Object.defineProperty(query, 'matches', { get: () => matches });
  vi.stubGlobal('matchMedia', () => query);
  return (dark: boolean) => {
    matches = dark;
    query.dispatchEvent(new Event('change'));
  };
}

describe('accent color', () => {
  it('accepts six-digit hex colors and normalizes casing', () => {
    expect(normalizeAccentColor('  #4F46E5  ')).toBe('#4f46e5');
  });

  it('falls back to the default accent for missing or invalid colors', () => {
    expect(resolveAccentColor(undefined)).toBe(DEFAULT_ACCENT_COLOR);
    expect(resolveAccentColor('blue')).toBe(DEFAULT_ACCENT_COLOR);
    expect(resolveAccentColor('#123')).toBe(DEFAULT_ACCENT_COLOR);
    expect(resolveAccentColor('#12345g')).toBe(DEFAULT_ACCENT_COLOR);
  });

  it('lets the theme supply its default accent after clearing a custom one', () => {
    applyAppearanceToDocument({ theme: 'dark', accentColor: '#4F46E5' });
    expect(root.style.getPropertyValue('--configured-accent')).toBe('#4f46e5');

    applyAppearanceToDocument({ theme: 'dark', accentColor: DEFAULT_ACCENT_COLOR });
    expect(root.style.getPropertyValue('--configured-accent')).toBe('');
  });
});

describe('applyAppearanceToDocument', () => {
  it('defaults to light on a dark OS', () => {
    mockSystemTheme(true);
    applyAppearanceToDocument({});
    expect(root.dataset.theme).toBe('light');
  });

  it('applies explicit dark on a light OS', () => {
    const setSystemDark = mockSystemTheme(false);
    applyAppearanceToDocument({ theme: 'dark' });
    expect(root.dataset.theme).toBe('dark');
    setSystemDark(true);
    setSystemDark(false);
    expect(root.dataset.theme).toBe('dark');
  });

  it('tracks OS changes in system mode and stops after switching modes', () => {
    const setSystemDark = mockSystemTheme(false);
    const unsubscribe = applyAppearanceToDocument({ theme: 'system' });
    expect(root.dataset.theme).toBe('light');

    setSystemDark(true);
    expect(root.dataset.theme).toBe('dark');
    setSystemDark(false);
    expect(root.dataset.theme).toBe('light');

    unsubscribe();
    applyAppearanceToDocument({ theme: 'light' });
    setSystemDark(true);
    expect(root.dataset.theme).toBe('light');
  });
});

describe('theme before hydration', () => {
  it.each([
    ['light', true, 'light'],
    ['dark', false, 'dark'],
    ['system', true, 'dark'],
    ['system', false, 'light'],
    ['invalid', true, 'light'],
  ])('renders saved %s on OS dark=%s as %s', (theme, systemDark, resolved) => {
    mockSystemTheme(systemDark);
    localStorage.setItem('open-design:config', JSON.stringify({ theme }));
    new Function(themeInitScript)();
    expect(root.dataset.theme).toBe(resolved);
  });

  it('uses the light default when stored config cannot be parsed', () => {
    mockSystemTheme(true);
    localStorage.setItem('open-design:config', '{ bad json');
    new Function(themeInitScript)();
    expect(root.dataset.theme).toBe('light');
  });
});
