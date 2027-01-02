/** A control a component page declares for itself in `data-props`. */
export interface PageTweak {
  name: string;
  editor: 'text' | 'color' | 'number' | 'range' | 'boolean' | 'enum';
  value: string | number | boolean;
  options: readonly (string | number)[];
  min?: number;
  max?: number;
  step?: number;
}

const TAG = /<script\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
const PROPS = /\sdata-props=(?:"([^"]*)"|'([^']*)')/i;
const EDITORS: Record<string, PageTweak['editor']> = {
  text: 'text', color: 'color', int: 'number', float: 'number', range: 'range', boolean: 'boolean', enum: 'enum',
};

type Spec = Record<string, Record<string, unknown>>;

function decode(value: string): string {
  return new DOMParser().parseFromString(`<i title="${value.replace(/"/g, '&quot;')}"></i>`, 'text/html')
    .querySelector('i')?.getAttribute('title') ?? '';
}

function find(source: string): { start: number; end: number; tag: string; spec: Spec } | null {
  for (const match of source.matchAll(TAG)) {
    const tag = match[0];
    const props = /\sdata-dc-script\b/i.test(tag) ? PROPS.exec(tag) : null;
    if (!props) continue;
    try {
      const spec: unknown = JSON.parse(decode(props[1] ?? props[2] ?? ''));
      if (typeof spec !== 'object' || spec === null || Array.isArray(spec)) return null;
      return { start: match.index, end: match.index + tag.length, tag, spec: spec as Spec };
    } catch {
      return null;
    }
  }
  return null;
}

const finite = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

export function readPageTweaks(source: string): PageTweak[] {
  const spec = find(source)?.spec ?? {};
  return Object.entries(spec).flatMap(([name, entry]): PageTweak[] => {
    const editor = typeof entry === 'object' && entry !== null ? EDITORS[String(entry.editor)] : undefined;
    if (!editor || name.startsWith('$')) return [];
    const options = Array.isArray(entry.options)
      ? entry.options.filter((option): option is string | number => typeof option === 'string' || typeof option === 'number') : [];
    const given = entry.default;
    const value = typeof given === 'string' || typeof given === 'number' || typeof given === 'boolean'
      ? given : editor === 'boolean' ? false : editor === 'number' || editor === 'range' ? 0 : options[0] ?? '';
    const [min, max] = [finite(entry.min), finite(entry.max)];
    const step = finite(entry.step) ?? (entry.editor === 'int' ? 1 : undefined);
    return [{
      name, editor, value, options,
      ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }), ...(step === undefined ? {} : { step }),
    }];
  });
}

/** Give a tweak another starting value. The rest of the file stays as it is. */
export function setPageTweak(source: string, name: string, value: PageTweak['value']): { ok: boolean; source: string } {
  const found = find(source);
  if (!found?.spec[name]) return { ok: false, source };
  const spec = { ...found.spec, [name]: { ...found.spec[name], default: value } };
  const json = JSON.stringify(spec).replace(/&/g, '&amp;').replace(/'/g, '&#39;');
  const tag = found.tag.replace(PROPS, () => ` data-props='${json}'`);
  return { ok: true, source: source.slice(0, found.start) + tag + source.slice(found.end) };
}

/** `accentColor` as a person would write it. */
export function tweakLabel(name: string): string {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
