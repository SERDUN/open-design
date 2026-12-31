import path from 'node:path';
import {
  DESIGN_BOARD_NOTE_COLORS,
  DESIGN_BOARD_NOTE_TEXT_SIZE,
  emptyDesignBoard,
  parseDesignBoard,
  serializeDesignBoard,
  designBoardScreenId,
  type DesignBoardNoteColor,
} from '@open-design/contracts';
import { DC_PAGE_RUNTIME } from './dc-page-runtime.js';

export interface ImportedFile { path: string; body: Buffer }

export interface ClaudeCanvasImport {
  files: ImportedFile[];
  boardFile: string;
  /** The page to treat as the project's main one. */
  entryPage: string | null;
}

export const CLAUDE_CANVAS_BOARD = 'canvas.board.json';

type Entry = Record<string, unknown>;
const isEntry = (value: unknown): value is Entry => typeof value === 'object' && value !== null && !Array.isArray(value);
const entries = (value: unknown): [string, Entry][] => (
  isEntry(value) ? Object.entries(value).filter((pair): pair is [string, Entry] => isEntry(pair[1])) : []
);
const number = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

const COLORS: Record<string, DesignBoardNoteColor> = { red: 'pink', teal: 'green' };
function color(value: unknown, otherwise: DesignBoardNoteColor): DesignBoardNoteColor {
  const name = typeof value === 'string' ? COLORS[value] ?? value : '';
  return DESIGN_BOARD_NOTE_COLORS.find((candidate) => candidate === name) ?? otherwise;
}

const TEXT_SIZES: Record<string, number> = { s: 14, m: DESIGN_BOARD_NOTE_TEXT_SIZE, l: 28, xl: 40, xxl: 64 };
const textSize = (value: unknown, otherwise: number): number => (
  number(value) ?? (typeof value === 'string' ? TEXT_SIZES[value] ?? otherwise : otherwise)
);
/** An average letter's share of the text size; the canvas grows notes, it does not measure them. */
const LETTER = 0.56;

function noteHeight(text: string, width: number, size: number): number {
  const perLine = Math.max(1, Math.floor((width - 32) / (size * LETTER)));
  const lines = text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / perLine)), 0);
  return Math.round(lines * size * 1.45 + 40);
}

function boardItem(id: string, note: Entry): Entry | null {
  const [x, y] = [number(note.x), number(note.y)];
  if (x === undefined || y === undefined) return null;
  const text = typeof note.text === 'string' ? note.text : '';
  const base = { id, x, y, ...(typeof note.page === 'string' ? { page: note.page } : {}) };
  const [w, h] = [number(note.w), number(note.h)];
  if (note.kind === 'title1') {
    // A title is one line: a longer one is set smaller instead of wrapping.
    const width = number(note.maxW) ?? 1600;
    const size = Math.round(Math.min(textSize(note.size, 72), width / Math.max(1, text.length * LETTER)));
    return { ...base, type: 'shape', shape: 'text', w: width, h: Math.round(size * 1.3), text, textSize: size, bold: true, color: typeof note.color === 'string' ? color(note.color, 'gray') : 'none' };
  }
  if (text || note.kind === undefined) {
    const width = w ?? 280;
    const size = textSize(note.size, DESIGN_BOARD_NOTE_TEXT_SIZE);
    return { ...base, type: 'note', w: width, h: Math.max(h ?? 0, noteHeight(text, width, size)), text, textSize: size, color: color(note.fill, 'yellow') };
  }
  if (w === undefined || h === undefined) return null;
  const shape = { rect: 'rectangle', oval: 'ellipse', line: 'line', arrow: 'line' }[String(note.kind)];
  return shape ? { ...base, type: 'shape', shape, w, h, text: '', color: typeof note.color === 'string' ? color(note.color, 'gray') : 'none' } : null;
}

const readJson = (body: Buffer): unknown => {
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    return null;
  }
};

/**
 * Turn an exported Claude Design canvas into a project with a design board:
 * artboards become its screens, and its pages, titles, notes, simple shapes and
 * sections are kept. Returns null for any other set of files.
 */
export function importClaudeCanvas(input: readonly ImportedFile[]): ClaudeCanvasImport | null {
  const index = input.find((file) => path.posix.basename(file.path) === 'canvas.json' && isEntry((readJson(file.body) as Entry | null)?.boards));
  if (!index) return null;
  const canvas = readJson(index.body) as Entry;
  // The canvas keeps its files under `project/`; here the project is the root.
  const base = path.posix.dirname(index.path);
  const local = (name: string) => (base !== '.' && name.startsWith(`${base}/`) ? name.slice(base.length + 1) : name);

  const files = new Map<string, Buffer>();
  for (const file of input) if (file !== index) files.set(local(file.path), file.body);

  const uploads = new Map([...files.keys()].map((name) => [path.posix.basename(name).replace(/\.[^.]*$/, ''), name]));
  for (const [name, body] of files) {
    // Stylesheets and scripts name uploaded pictures and fonts too.
    if (!/\.(html?|css|js|json)$/i.test(name)) continue;
    const dir = path.posix.dirname(name);
    const source = body.toString('utf8').replace(/\/_blob\/([A-Za-z0-9_-]+)/g, (address, id: string) => {
      const upload = uploads.get(id);
      return upload ? path.posix.relative(dir, upload) : address;
    });
    files.set(name, Buffer.from(source, 'utf8'));
    if (!name.endsWith('.dc.html')) continue;
    const runtime = path.posix.join(dir, 'support.js');
    if (!files.has(runtime)) files.set(runtime, Buffer.from(DC_PAGE_RUNTIME, 'utf8'));
  }

  const isPage = (name: string) => /\.html?$/i.test(name);
  const screens = entries(canvas.boards).filter(([name]) => files.has(name) && isPage(name));
  const order = Array.isArray(canvas.order) ? canvas.order : [];
  const place = (name: string) => (order.includes(name) ? order.indexOf(name) : order.length);
  screens.sort(([a], [b]) => place(a) - place(b));
  const onBoard = new Set(screens.map(([name]) => name));

  // An entry without a page, or with an unknown one, is on the first.
  const pages = (Array.isArray(canvas.pages) ? canvas.pages : []).filter(isEntry);
  const pageOf = (entry: Entry) => (pages.some((page) => page.id === entry.page) ? entry.page : pages[0]?.id);
  const notes = entries(canvas.notes);
  const items = [
    ...screens.map(([file, screen]): Entry => ({
      type: 'screen',
      id: designBoardScreenId(file),
      file,
      frame: 'none',
      x: number(screen.x) ?? 0,
      y: number(screen.y) ?? 0,
      w: number(screen.w) ?? 1280,
      h: number(screen.h) ?? 800,
      ...(typeof screen.title === 'string' ? { title: screen.title } : {}),
      ...(typeof screen.page === 'string' ? { page: screen.page } : {}),
    })),
    ...notes.flatMap(([id, note]): Entry[] => {
      const item = boardItem(id, note);
      return item ? [item] : [];
    }),
  ];

  // A section holds what has its middle inside it, on the same page.
  const groups = notes.filter(([, note]) => note.kind === 'section' && !note.text).flatMap(([id, note]) => {
    const [x, y, w, h] = [note.x, note.y, note.w, note.h].map((value) => number(value) ?? 0) as [number, number, number, number];
    const inside = items.filter((item) => {
      const middle = { x: Number(item.x) + Number(item.w) / 2, y: Number(item.y) + Number(item.h) / 2 };
      return pageOf(item) === pageOf(note) && middle.x > x && middle.x < x + w && middle.y > y && middle.y < y + h;
    });
    for (const item of inside) item.groupId ??= id;
    return inside.length > 0 ? [{ id, title: typeof note.name === 'string' ? note.name : '' }] : [];
  });

  const { board } = parseDesignBoard({
    ...emptyDesignBoard(),
    pages,
    hiddenFiles: [...files.keys()].filter((name) => isPage(name) && !onBoard.has(name)),
    items,
    groups,
  });
  files.set(CLAUDE_CANVAS_BOARD, Buffer.from(serializeDesignBoard(board), 'utf8'));
  const launch = isEntry(canvas.launch) && typeof canvas.launch.file === 'string' ? canvas.launch.file : 'Main.dc.html';
  return {
    files: [...files].map(([name, body]) => ({ path: name, body })),
    boardFile: CLAUDE_CANVAS_BOARD,
    entryPage: onBoard.has(launch) ? launch : screens[0]?.[0] ?? null,
  };
}
