import path from 'node:path';
import {
  DesignBoardParseError,
  addNewDesignBoardScreens,
  emptyDesignBoard,
  type DesignBoardStartResponse,
} from '@open-design/contracts';
import { boardFromCanvas, readCanvas } from './claude-canvas-import.js';

const CANVAS = /(^|\/)canvas\.json$/;
const CONTENTS = /(^|\/)(index|project)\.html?$/i;
const MIN_LINKS = 3;
const LINK_SHARE = 1 / 3;

/**
 * Whether a page is a list of the other pages. A board takes its place, so it is
 * not a screen. A real screen links too, but has more to say than its links.
 */
export function isContentsPage(name: string, html: string, pages: ReadonlySet<string>): boolean {
  if (!CONTENTS.test(name) || /<script\b/i.test(html)) return false;
  const words = (source: string) => source.replace(/<(style|title)\b[\s\S]*?<\/\1>/gi, '').replace(/<[^>]*>/g, '').replace(/\s+/g, '').length;
  const links = [...html.matchAll(/<a\b[^>]*?\bhref=["']([^"'#?]+)[^>]*>([\s\S]*?)<\/a>/gi)];
  const targets = new Set(links.map(([, href]) => path.posix.join(path.posix.dirname(name), href!)).filter((target) => pages.has(target)));
  const linked = links.reduce((sum, [, , label]) => sum + words(label!), 0);
  return targets.size >= MIN_LINKS && linked >= words(html) * LINK_SHARE;
}

/**
 * The board a project starts with: laid out as its Claude Design canvas when it
 * has one, otherwise its pages in rows.
 */
export async function startDesignBoard(
  names: readonly string[],
  readText: (name: string) => Promise<string>,
  requested?: string,
): Promise<DesignBoardStartResponse> {
  const canvases = names.filter((name) => CANVAS.test(name));
  const canvas = requested ?? canvases.find((name) => name === 'canvas.json') ?? (canvases.length === 1 ? canvases[0] : undefined);
  if (canvas !== undefined) {
    const content = canvases.includes(canvas) ? readCanvas(await readText(canvas)) : null;
    if (content) {
      const dir = path.posix.dirname(canvas);
      const board = boardFromCanvas(content, names, dir === '.' ? '' : dir);
      if (requested !== undefined || board.items.some((item) => item.type === 'screen')) return { board, canvas };
    } else if (requested !== undefined) {
      throw new DesignBoardParseError(`${requested} is not a Claude Design canvas of this project`);
    }
  }
  const pages = new Set(names.filter((name) => /\.html?$/i.test(name)));
  const hiddenFiles: string[] = [];
  for (const name of pages) {
    if (CONTENTS.test(name) && isContentsPage(name, await readText(name), pages)) hiddenFiles.push(name);
  }
  return { board: addNewDesignBoardScreens({ ...emptyDesignBoard(), hiddenFiles }, [...pages]), canvas: null };
}
