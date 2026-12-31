import { MANUAL_EDIT_HOST_NODE_SELECTOR, MANUAL_EDIT_SOURCE_PATH_ATTR } from '../../edit-mode/bridge';
import type { ManualEditTarget } from '../../edit-mode/types';

export interface PageLayer {
  id: string;
  label: string;
  depth: number;
  parentId: string | null;
}

const NOT_A_LAYER = /^(script|style|link|meta|template|noscript|br|wbr|source|track|defs|helmet)$/i;
/** Template tags that leave no element of their own on the page. */
const SEE_THROUGH = /^(x-dc|sc-if|sc-for)$/i;

function layerLabel(el: Element): string {
  const named = el.getAttribute('data-od-label') || el.getAttribute('aria-label') || el.getAttribute('alt');
  if (named?.trim()) return named.trim();
  const text = el.childElementCount === 0 ? el.textContent?.replace(/\s+/g, ' ').trim() : '';
  if (text) return text.length > 40 ? `${text.slice(0, 40)}…` : text;
  const name = el.id || (el.getAttribute('class') ?? '').trim().split(/\s+/)[0];
  const tag = el.tagName.toLowerCase();
  return name ? `${tag} · ${name}` : tag;
}

/** The page's elements as a tree in document order, from an annotated preview document. */
export function readPageLayers(annotatedHtml: string): PageLayer[] {
  const doc = new DOMParser().parseFromString(annotatedHtml, 'text/html');
  const layers: PageLayer[] = [];
  const walk = (parent: Element, depth: number, parentId: string | null) => {
    for (const el of Array.from(parent.children)) {
      if (NOT_A_LAYER.test(el.tagName) || el.matches(MANUAL_EDIT_HOST_NODE_SELECTOR)) continue;
      if (SEE_THROUGH.test(el.tagName)) {
        walk(el, depth, parentId);
        continue;
      }
      const id = el.getAttribute('data-od-id') ?? el.getAttribute(MANUAL_EDIT_SOURCE_PATH_ATTR);
      if (id) layers.push({ id, label: layerLabel(el), depth, parentId });
      // The insides of a drawing are strokes, not layers.
      if (el.tagName.toLowerCase() !== 'svg') walk(el, id ? depth + 1 : depth, id ?? parentId);
    }
  };
  walk(doc.body, 0, null);
  return layers;
}

type Rgba = [number, number, number, number];

function parseRgb(value: string | undefined): Rgba | null {
  const match = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+)(%)?)?\s*\)$/i.exec(value?.trim() ?? '');
  if (!match) return null;
  const alpha = match[4] === undefined ? 1 : Number(match[4]) / (match[5] ? 100 : 1);
  return [Number(match[1]), Number(match[2]), Number(match[3]), alpha];
}

function over(top: Rgba, bottom: Rgba): Rgba {
  const mix = (index: 0 | 1 | 2) => top[index] * top[3] + bottom[index] * (1 - top[3]);
  return [mix(0), mix(1), mix(2), 1];
}

function luminance([r, g, b]: Rgba): number {
  const channel = (value: number) => {
    const share = value / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export interface TextContrast {
  ratio: number;
  good: boolean;
}

/**
 * WCAG AA contrast of an element's text against the solid colours behind it.
 * Images and gradients are not visible to this check.
 */
export function textContrast(
  target: ManualEditTarget,
  layers: readonly PageLayer[],
  targets: ReadonlyMap<string, ManualEditTarget>,
): TextContrast | null {
  if (target.kind !== 'text' && target.kind !== 'link') return null;
  const text = parseRgb(target.computedSummary?.color);
  if (!text) return null;
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  const stack: Rgba[] = [];
  let background = parseRgb(target.computedSummary?.backgroundColor);
  let parentId = byId.get(target.id)?.parentId ?? null;
  for (;;) {
    if (background && background[3] > 0) {
      stack.push(background);
      if (background[3] >= 1) break;
    }
    if (parentId === null) break;
    background = parseRgb(targets.get(parentId)?.computedSummary?.backgroundColor);
    parentId = byId.get(parentId)?.parentId ?? null;
  }
  const behind = stack.reduceRight<Rgba>((below, layer) => over(layer, below), [255, 255, 255, 1]);
  const [light, dark] = [luminance(over(text, behind)), luminance(behind)].sort((a, b) => b - a) as [number, number];
  const ratio = (light + 0.05) / (dark + 0.05);
  const size = Number.parseFloat(target.computedSummary?.fontSize ?? '');
  const weight = Number.parseInt(target.computedSummary?.fontWeight ?? '', 10);
  const large = size >= 24 || (size >= 18.66 && weight >= 700);
  return { ratio: Math.floor(ratio * 10) / 10, good: ratio >= (large ? 3 : 4.5) };
}
