import path from 'node:path';
import type { BrokenPageLink } from '../design-board.ts';

const PAGE = /\.html?$/i;
const ELSEWHERE = /^(?:[a-z][a-z\d+.-]*:|\/)/i;
/** Written by a template or a script, so its value is not known here. */
const UNKNOWN = /\{\{|\$\{|<%/;
const MAX_LISTED = 20;

const decode = (value: string) => {
  try { return decodeURIComponent(value); } catch { return value; }
};
const hidden = (name: string) => name.split('/').some((part) => part.startsWith('.'));

/** Where a page's links and `location` changes lead, as written. */
function destinations(html: string): string[] {
  const markup = html.replace(/<!--[\s\S]*?-->/g, '');
  const tags = markup.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '');
  const scripts = [...markup.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((match) => match[1]!);
  const handlers = [...tags.matchAll(/\son\w+\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((match) => match[1] ?? match[2] ?? '');
  const links = [...tags.matchAll(/<(?:a|area)\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((match) => match[1] ?? match[2] ?? '');
  const jumps = [...scripts, ...handlers].flatMap((code) => [
    ...code.matchAll(/\blocation(?:\.href)?\s*=\s*(["'`])([^"'`]+?\.html?(?:[?#][^"'`]*)?)\1/gi),
    ...code.matchAll(/\blocation\.(?:assign|replace)\(\s*(["'`])([^"'`]+?\.html?(?:[?#][^"'`]*)?)\1/gi),
  ].map((match) => match[2]!));
  return [...new Set([...links, ...jumps].map((value) => value.replace(/&amp;/g, '&').trim()))];
}

const hasAnchor = (html: string, id: string) => [...html.matchAll(/\s(?:id|name)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)]
  .some((match) => (match[1] ?? match[2] ?? match[3]) === id);

/**
 * Links between the pages of a project that lead to a page or a place on a page
 * that is not there. Links to other sites are not followed.
 */
export async function brokenPageLinks(
  names: readonly string[],
  readText: (name: string) => Promise<string>,
): Promise<BrokenPageLink[]> {
  const files = new Set(names);
  const pages = names.filter((name) => PAGE.test(name) && !hidden(name)).sort();
  const sources = new Map(await Promise.all(pages.map(async (name) => [name, await readText(name)] as const)));
  const broken: BrokenPageLink[] = [];
  for (const [file, html] of sources) {
    for (const href of destinations(html)) {
      if (!href || href === '#' || ELSEWHERE.test(href) || UNKNOWN.test(href)) continue;
      const [address = '', ...rest] = href.split('#');
      const local = decode(address.split('?')[0]!);
      const target = local === '' ? file : path.posix.join(path.posix.dirname(file), local);
      if (!files.has(target)) {
        // A folder address opens its index page.
        if (!files.has(path.posix.join(target, 'index.html'))) broken.push({ file, href, problem: 'missing-page' });
        continue;
      }
      const anchor = decode(rest.join('#'));
      // `#/route` and `#a=b` are for the page's script, not places on it.
      if (!anchor || anchor === 'top' || !/^[\w-]+$/.test(anchor)) continue;
      const page = sources.get(target);
      // A page that builds itself may add the place, or read the hash, later.
      if (page && !/<script\b/i.test(page) && !hasAnchor(page, anchor)) broken.push({ file, href, problem: 'missing-place' });
    }
  }
  return broken;
}
