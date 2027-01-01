import path from 'node:path';
import {
  DESIGN_BOARD_NOTE_COLORS,
  emptyDesignBoard,
  parseDesignBoard,
  serializeDesignBoard,
  designBoardScreenId,
  isDesignBoardPath,
  type DesignBoardDocument,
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

function color(value: unknown, otherwise: DesignBoardNoteColor): DesignBoardNoteColor {
  return DESIGN_BOARD_NOTE_COLORS.find((candidate) => candidate === value) ?? otherwise;
}

const NOTE_TEXT = 14;
const TEXT_SIZES: Record<string, number> = { s: NOTE_TEXT, m: 24, l: 40, xl: 72, xxl: 96 };
const textSize = (value: unknown, otherwise: number): number => (
  number(value) ?? (typeof value === 'string' ? TEXT_SIZES[value] ?? otherwise : otherwise)
);
/** An average letter's share of the text size; the canvas grows notes, it does not measure them. */
const LETTER = 0.6;

function noteHeight(text: string, width: number, size: number): number {
  const perLine = Math.max(1, Math.floor((width - 32) / (size * LETTER)));
  const lines = text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / perLine)), 0);
  return Math.round(lines * size * 1.45 + 36);
}

/** The length a line has when only its start is known. */
const LINE_LENGTH = 160;

/** Pen strokes are in canvas pixels; the board keeps paths in thousandths of their box. */
function penPath(source: string, w: number, h: number): string | null {
  let index = 0;
  const path = source.trim().replace(/\s+/g, ' ').replace(/\d+(?:\.\d+)?/g, (value) => {
    const side = index % 2 === 0 ? w : h;
    index += 1;
    return String(Math.round((Number(value) / Math.max(1, side)) * 1000));
  });
  return isDesignBoardPath(path) ? path : null;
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
    const size = textSize(note.size, NOTE_TEXT);
    if (note.plain === true) return { ...base, type: 'shape', shape: 'text', w: width, h: noteHeight(text, width, size), text, textSize: size, color: 'none' };
    return { ...base, type: 'note', w: width, h: Math.max(h ?? 0, noteHeight(text, width, size)), text, textSize: size, color: color(note.fill, 'yellow') };
  }
  const ink = color(note.color, 'gray');
  if (note.kind === 'line' || note.kind === 'arrow') {
    // Both ends are places on the canvas; without the second the line is level.
    const [x2, y2] = [number(note.x2) ?? x + LINE_LENGTH, number(note.y2) ?? y];
    const rising = x2 !== x && (x2 > x) !== (y2 > y) && y2 !== y;
    const tip = x2 > x || (x2 === x && y2 > y) ? 'end' : 'start';
    return {
      ...base, type: 'shape', shape: 'line', text: '', color: ink,
      x: Math.min(x, x2), y: Math.min(y, y2), w: Math.abs(x2 - x), h: Math.abs(y2 - y),
      ...(rising ? { rising: true } : {}),
      ...(note.kind === 'arrow' ? { arrow: tip } : {}),
    };
  }
  if (w === undefined || h === undefined) return null;
  if (note.kind === 'pen') {
    const path = penPath(`${note.d ?? ''}${note.d1 ?? ''}`, w, h);
    return path ? { ...base, type: 'shape', shape: 'path', w, h, text: '', color: ink, path } : null;
  }
  const shape = { rect: 'rectangle', oval: 'ellipse' }[String(note.kind)];
  return shape ? { ...base, type: 'shape', shape, w, h, text: '', color: ink } : null;
}

/** The size and width every text of an older canvas was given at first. */
const OLDER_DEFAULT = { size: 24, w: 240 };
/** A comfortable line for text that never got a width of its own. */
const TEXT_LINE = 1_200;

function olderNote(note: Entry): Entry {
  if (note.size !== OLDER_DEFAULT.size || note.w !== OLDER_DEFAULT.w) return note;
  // The canvas drew titles large and let text run on, whatever these say.
  if (note.kind === 'title1') return { ...note, size: undefined };
  const text = typeof note.text === 'string' ? note.text : '';
  return { ...note, plain: note.fill === undefined, w: Math.min(TEXT_LINE, Math.ceil(text.length * OLDER_DEFAULT.size * LETTER) + 40) };
}

/**
 * A board laid out as a Claude Design canvas: its artboards among `names` become
 * screens, and its pages, titles, notes, simple shapes and sections are kept.
 * `dir` is where the canvas and its pages are in the project.
 */
export function boardFromCanvas(canvas: Entry, names: readonly string[], dir = ''): DesignBoardDocument {
  const isPage = (name: string) => /\.html?$/i.test(name);
  const known = new Set(names);
  // Older canvases list artboards and annotations; newer ones key them by name.
  const older = Array.isArray(canvas.artboards);
  const listed = (value: unknown, key: string) => (Array.isArray(value) ? value : [])
    .filter(isEntry).map((entry, index): [string, Entry] => [String(entry[key] ?? `${key}-${index}`), entry]);
  const screens = (older ? listed(canvas.artboards, 'file') : entries(canvas.boards))
    .map(([name, screen]): [string, Entry] => [dir ? path.posix.join(dir, name) : name, screen])
    .filter(([name]) => known.has(name) && isPage(name));
  const places = new Map((Array.isArray(canvas.order) ? canvas.order : []).map((name, index) => [dir ? path.posix.join(dir, String(name)) : name, index]));
  const place = (name: string) => (places.get(name) ?? places.size);
  screens.sort(([a], [b]) => place(a) - place(b));
  const onBoard = new Set(screens.map(([name]) => name));

  // An entry without a page, or with an unknown one, is on the first.
  const pages = (Array.isArray(canvas.pages) ? canvas.pages : []).filter(isEntry);
  const pageOf = (entry: Entry) => (pages.some((page) => page.id === entry.page) ? entry.page : pages[0]?.id);
  const notes = older ? listed(canvas.annotations, 'id').map(([id, note]): [string, Entry] => [id, olderNote(note)]) : entries(canvas.notes);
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

  return parseDesignBoard({
    ...emptyDesignBoard(),
    pages,
    hiddenFiles: names.filter((name) => isPage(name) && !onBoard.has(name)),
    items,
    groups,
  }).board;
}

export function readCanvas(text: string): Entry | null {
  const canvas = readJson(Buffer.from(text, 'utf8'));
  return isEntry(canvas) && (Array.isArray(canvas.artboards) || isEntry(canvas.boards)) ? canvas : null;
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

  const names = [...files.keys()];
  const board = boardFromCanvas(canvas, names);
  files.set(CLAUDE_CANVAS_BOARD, Buffer.from(serializeDesignBoard(board), 'utf8'));
  const screens = board.items.flatMap((item) => (item.type === 'screen' ? [item.file] : []));
  const launch = isEntry(canvas.launch) && typeof canvas.launch.file === 'string' ? canvas.launch.file : 'Main.dc.html';
  return {
    files: [...files].map(([name, body]) => ({ path: name, body })),
    boardFile: CLAUDE_CANVAS_BOARD,
    entryPage: screens.includes(launch) ? launch : screens[0] ?? null,
  };
}
