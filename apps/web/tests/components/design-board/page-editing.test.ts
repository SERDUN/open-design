// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  applyManualEditPatch,
  duplicateManualEditElements,
  groupManualEditElements,
  insertManualEditElement,
  moveManualEditElement,
  readManualEditFields,
  removeManualEditElements,
  styleManualEditElements,
  ungroupManualEditElements,
} from '../../../src/edit-mode/source-patches';
import { emptyManualEditStyles, type ManualEditTarget } from '../../../src/edit-mode/types';
import { readPageLayers, textContrast } from '../../../src/components/design-board/page-layers';
import { readPageTweaks, setPageTweak, tweakLabel } from '../../../src/components/design-board/page-tweaks';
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
    const result = duplicateManualEditElements(page, ['path-0-1'], 'g');
    expect(text(result.source)).toBe('TitleOneOneTwo');
    expect(result.source.match(/id="lead"/g)).toHaveLength(1);
    expect(readManualEditFields(result.source, result.ids[0]!).text).toBe('One');
    expect(result.ids).not.toEqual(['path-0-1']);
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

describe('tweaks of a component page', () => {
  const page = `<x-dc></x-dc><script type="text/x-dc" data-dc-script data-props='{"accentColor":{"editor":"color","default":"#112233","options":["#112233","#445566"]},"title":{"editor":"text","default":"Tom &amp; Al&#39;s > all"},"rows":{"editor":"int","default":3,"min":1},"item":{"editor":null},"$preview":{"width":10}}'>
class Component extends DCLogic {}
</script>`;

  it('reads the controls the page declares', () => {
    expect(readPageTweaks(page).map((tweak) => [tweak.name, tweak.editor, tweak.value])).toEqual([
      ['accentColor', 'color', '#112233'], ['title', 'text', "Tom & Al's > all"], ['rows', 'number', 3],
    ]);
    expect(readPageTweaks('<p>plain</p>')).toEqual([]);
    expect(tweakLabel('accentColor')).toBe('Accent color');
  });

  it('writes one value and leaves the rest of the file alone', () => {
    const next = setPageTweak(page, 'title', `It's "new" & <b>`).source;
    expect(readPageTweaks(next).map((tweak) => tweak.value)).toEqual(['#112233', `It's "new" & <b>`, 3]);
    expect(next.slice(next.indexOf('class'))).toBe(page.slice(page.indexOf('class')));
    expect(next).toContain('"$preview":{"width":10}');
    expect(setPageTweak(page, 'nothing', 1)).toEqual({ ok: false, source: page });
  });
});

describe('text contrast', () => {
  const target = (id: string, color: string, backgroundColor: string, kind: ManualEditTarget['kind'] = 'text') => ({
    id, kind, styles: emptyManualEditStyles(),
    computedSummary: { color, backgroundColor, fontSize: '16px', fontWeight: '400' },
  }) as ManualEditTarget;
  const layers = [
    { id: 'box', label: '', depth: 0, parentId: null, group: true },
    { id: 'text', label: '', depth: 1, parentId: 'box', group: false },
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

describe('drawing in a page', () => {
  it('adds an element after the content, before trailing scripts', () => {
    const element = { tag: 'p' as const, label: 'Text', text: 'Hi', styles: { position: 'absolute', left: '10px' } };
    const onPage = insertManualEditElement(page, null, element);
    expect(onPage.source).toMatch(/<\/main><p [^>]*left: 10px[^>]*>Hi<\/p><script>/);
    expect(readManualEditFields(onPage.source, onPage.ids[0]!).text).toBe('Hi');
    const inside = insertManualEditElement(page, 'path-0', element);
    expect(text(inside.source)).toBe('TitleOneTwoHi');
  });
});

describe('several elements', () => {
  it('groups anything with anything, without moving it in the document', () => {
    const grouped = groupManualEditElements(page, ['path-0-2', 'path-0-0'], 'g1');
    expect(grouped.source.match(/data-od-group="g1"/g)).toHaveLength(2);
    expect(text(grouped.source)).toBe('TitleOneTwo');
    expect(ungroupManualEditElements(grouped.source, grouped.ids).source).toBe(applyManualEditPatch(page, { id: 'path-0-0', kind: 'set-style', styles: {} }).source);
  });

  it('copies a whole group as a new one, and a single member as nobody', () => {
    const grouped = groupManualEditElements(page, ['path-0-1', 'path-0-2'], 'g1');
    const both = duplicateManualEditElements(grouped.source, grouped.ids, 'g2');
    expect(text(both.source)).toBe('TitleOneOneTwoTwo');
    expect(both.source.match(/data-od-group="g2"/g)).toHaveLength(2);
    expect(duplicateManualEditElements(grouped.source, ['path-0-1'], 'g2').source.match(/data-od-group/g)).toHaveLength(2);
  });

  it('writes the styles of several elements in one step, or of none', () => {
    const styles = { transform: 'translate(1px, 2px)', scale: '-1 1' };
    const flipped = styleManualEditElements(page, [{ id: 'path-0-1', styles }]);
    expect(flipped.source).toContain('scale: -1 1');
    expect(styleManualEditElements(flipped.source, [{ id: 'path-0-1', styles: { transform: '', scale: '' } }]).source).not.toMatch(/scale|transform/);
    expect(styleManualEditElements(page, [{ id: 'path-0-1', styles }, { id: 'path-0-2', styles }]).source.match(/translate\(1px, 2px\)/g)).toHaveLength(2);
    expect(styleManualEditElements(page, [{ id: 'path-0-1', styles }, { id: 'path-9', styles }])).toMatchObject({ ok: false, source: page });
  });

  it('removes several at once by the ids they had before', () => {
    expect(text(removeManualEditElements(page, ['path-0-0', 'path-0-2']).source)).toBe('One');
  });
});

describe('component pages', () => {
  const component = '<!doctype html><html><body><x-dc><helmet><style>p{}</style></helmet><sc-if value="{{ on }}"><p style="color: {{ink}}; margin: 0">Hi</p></sc-if></x-dc></body></html>';

  it('lists elements, not the template around them', () => {
    const layers = readPageLayers(buildSrcdoc(component, { editBridge: true, selectionBridge: true }));
    expect(layers.map((layer) => [layer.label, layer.depth])).toEqual([['Hi', 0]]);
  });

  it('restyles an element without losing its holes', () => {
    const result = applyManualEditPatch(component, { id: 'path-0-1-0', kind: 'set-style', styles: { margin: '4px', fontSize: '20px' } });
    expect(result.source).toContain('style="color: {{ink}}; margin: 4px; font-size: 20px"');
  });

  it('keeps a picture written into the style', () => {
    const picture = component.replace('margin: 0', 'background: url(data:image/png;base64,AA==)');
    const result = applyManualEditPatch(picture, { id: 'path-0-1-0', kind: 'set-style', styles: { color: '' } });
    expect(result.source).toContain('style="background: url(data:image/png;base64,AA==)"');
  });
});
