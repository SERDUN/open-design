// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  applyManualEditPatch,
  duplicateManualEditElement,
  moveManualEditElement,
  readManualEditFields,
} from '../../../src/edit-mode/source-patches';
import { emptyManualEditStyles, type ManualEditTarget } from '../../../src/edit-mode/types';
import { readPageLayers, textContrast } from '../../../src/components/design-board/page-layers';
import { buildSrcdoc } from '../../../src/runtime/srcdoc';

const page = '<!doctype html><html><head><style>p{}</style></head><body><main class="hero"><h1>Title</h1><p id="lead">One</p><p>Two</p></main><script>1</script></body></html>';
const text = (source: string) => new DOMParser().parseFromString(source, 'text/html').querySelector('main')!.textContent;

describe('page layers', () => {
  it('lists the elements a person sees, nested, with ids every edit understands', () => {
    const layers = readPageLayers(buildSrcdoc(page, { editBridge: true, selectionBridge: true }));
    expect(layers.map((layer) => [layer.label, layer.depth])).toEqual([
      ['main · hero', 0], ['Title', 1], ['One', 1], ['Two', 1],
    ]);
    for (const layer of layers.slice(1)) {
      expect(readManualEditFields(page, layer.id).text).toBe(layer.label);
      expect(applyManualEditPatch(page, { id: layer.id, kind: 'set-text', value: 'Changed' }).ok).toBe(true);
    }
  });
});

describe('structure edits', () => {
  it('duplicates an element next to itself without repeating its id', () => {
    const result = duplicateManualEditElement(page, 'path-0-1');
    expect(text(result.source)).toBe('TitleOneOneTwo');
    expect(result.source.match(/id="lead"/g)).toHaveLength(1);
    expect(readManualEditFields(result.source, result.id).text).toBe('One');
    expect(result.id).not.toBe('path-0-1');
  });

  it('moves an element among its siblings and stops at the ends', () => {
    const later = moveManualEditElement(page, 'path-0-1', 'later');
    expect(text(later.source)).toBe('TitleTwoOne');
    expect(readManualEditFields(later.source, later.id).text).toBe('One');
    expect(moveManualEditElement(page, 'path-0-0', 'earlier').source).toBe(page);
    // The script after <main> is not something to move past.
    expect(moveManualEditElement(page, 'path-0', 'later').source).toBe(page);
  });
});

describe('text contrast', () => {
  const target = (id: string, color: string, backgroundColor: string, kind: ManualEditTarget['kind'] = 'text') => ({
    id, kind, styles: emptyManualEditStyles(),
    computedSummary: { color, backgroundColor, fontSize: '16px', fontWeight: '400' },
  }) as ManualEditTarget;
  const layers = [
    { id: 'box', label: '', depth: 0, parentId: null },
    { id: 'text', label: '', depth: 1, parentId: 'box' },
  ];
  const ratio = (color: string, own: string, behind: string) => {
    const item = target('text', color, own);
    return textContrast(item, layers, new Map([['box', target('box', '', behind, 'container')], ['text', item]]));
  };

  it('uses the nearest solid colour behind the text', () => {
    expect(ratio('rgb(0, 0, 0)', 'rgba(0, 0, 0, 0)', 'rgb(255, 255, 255)')).toEqual({ ratio: 21, good: true });
    expect(ratio('rgb(119, 119, 119)', 'rgba(0, 0, 0, 0)', 'rgb(255, 255, 255)')).toEqual({ ratio: 4.4, good: false });
    expect(ratio('rgb(255, 255, 255)', 'rgba(0, 0, 0, 0)', 'rgb(0, 0, 0)')?.good).toBe(true);
    // Half-transparent black over white reads as grey.
    expect(ratio('rgb(255, 255, 255)', 'rgba(0, 0, 0, 0.5)', 'rgb(255, 255, 255)')?.good).toBe(false);
  });

  it('says nothing when it cannot read the colour', () => {
    expect(ratio('oklch(0.5 0.1 20)', 'rgba(0, 0, 0, 0)', 'rgb(255, 255, 255)')).toBeNull();
  });
});
