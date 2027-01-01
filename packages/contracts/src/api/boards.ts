import type { ProjectFile } from './files.js';

/**
 * Design boards.
 *
 * A board is a `*.board.json` file inside a project. It stores LAYOUT only:
 * which project pages, documents and sketches are on the canvas, where they sit, and the notes, shapes,
 * groups, arrows and pages around them. The screens themselves stay ordinary project HTML
 * files, so an agent edits a screen by editing its file and never has to touch
 * the board.
 *
 * Everything here is pure so the daemon, the `od board` CLI and the web canvas
 * apply the same rules to the same bytes.
 */
export const DESIGN_BOARD_SCHEMA = 'open-design.board/1';
export const DESIGN_BOARD_FILE_SUFFIX = '.board.json';

export const DESIGN_BOARD_FRAMES = ['none', 'phone', 'tablet', 'desktop', 'browser'] as const;
export type DesignBoardFrame = (typeof DESIGN_BOARD_FRAMES)[number];

export const DESIGN_BOARD_NOTE_COLORS = ['yellow', 'orange', 'red', 'pink', 'purple', 'blue', 'teal', 'green', 'gray'] as const;
export type DesignBoardNoteColor = (typeof DESIGN_BOARD_NOTE_COLORS)[number];

/** `path` is a freehand drawing. */
export const DESIGN_BOARD_SHAPES = ['rectangle', 'ellipse', 'line', 'text', 'path'] as const;
export type DesignBoardShapeKind = (typeof DESIGN_BOARD_SHAPES)[number];

/** `none` is an outline without a fill, and plain ink for lines and text. */
export const DESIGN_BOARD_SHAPE_COLORS = ['none', ...DESIGN_BOARD_NOTE_COLORS] as const;
export type DesignBoardShapeColor = (typeof DESIGN_BOARD_SHAPE_COLORS)[number];

/** Content size (without device chrome) a frame preset gives a screen. */
export const DESIGN_BOARD_FRAME_SIZES: Record<DesignBoardFrame, { w: number; h: number }> = {
  none: { w: 1280, h: 800 },
  phone: { w: 390, h: 844 },
  tablet: { w: 834, h: 1194 },
  desktop: { w: 1440, h: 900 },
  browser: { w: 1280, h: 800 },
};

export const DESIGN_BOARD_MIN_SIZE = 80;
export const DESIGN_BOARD_MAX_SIZE = 10_000;
/** Drawings may be thinner than a page or a note: a level line has no height. */
export const DESIGN_BOARD_MIN_SHAPE_SIZE = 1;
export const DESIGN_BOARD_TEXT_SIZE = 32;
export const DESIGN_BOARD_NOTE_TEXT_SIZE = 18;
const TEXT_SIZE_RANGE = [8, 400] as const;
/** How large a document or a sketch is put on the board. */
const FILE_CARD_SIZES = { document: { w: 560, h: 720 }, sketch: { w: 640, h: 480 } };
export const DESIGN_BOARD_LINK_SIZE = { w: 480, h: 180 };
const FILE_CARD_GAP = 80;
const MAX_COORDINATE = 1_000_000;
/** Absolute commands with plain numbers, one letter each, single spaces. */
const PATH_DATA = /^M \d+(?:\.\d+)? \d+(?:\.\d+)?(?: L \d+(?:\.\d+)? \d+(?:\.\d+)?| C(?: \d+(?:\.\d+)?){6})+$/;
const MAX_PATH_LENGTH = 100_000;
const SCREEN_GAP = 120;
/** Vertical room kept for a screen's title and device chrome. */
const ROW_GAP = 180;
const SCREENS_PER_ROW = 5;

interface DesignBoardItemBase {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  groupId?: string;
  /** Set on every item once the board has pages, and on none before. */
  page?: string;
}

export interface DesignBoardScreen extends DesignBoardItemBase {
  type: 'screen';
  /** Project-relative path of the HTML page shown in this frame. */
  file: string;
  title?: string;
  frame: DesignBoardFrame;
  /** The page was asked for and its file is not there yet. */
  awaited?: true;
}

/** A document or a sketch of the project, shown as it is now. */
export interface DesignBoardFileCard extends DesignBoardItemBase {
  type: 'file';
  /** Project-relative path of a Markdown document or a sketch. */
  file: string;
}

/** A way to another board of this project, or to another project. */
export interface DesignBoardLink extends DesignBoardItemBase {
  type: 'link';
  title: string;
  /** Exactly one of these is set. */
  board?: string;
  project?: string;
}

export interface DesignBoardNote extends DesignBoardItemBase {
  type: 'note';
  text: string;
  color: DesignBoardNoteColor;
  /** Absent means DESIGN_BOARD_NOTE_TEXT_SIZE. */
  textSize?: number;
}

/** Drawn on the canvas around the pages; never part of a page. */
export interface DesignBoardShape extends DesignBoardItemBase {
  type: 'shape';
  shape: DesignBoardShapeKind;
  color: DesignBoardShapeColor;
  /** A label inside the shape, or the text itself. Lines and paths have none. */
  text: string;
  textSize: number;
  bold?: true;
  /** A line runs from the top left corner of its box, or with this from the bottom left. */
  rising?: true;
  /** A line with a head, at the end or at the start of the run described above. */
  arrow?: 'start' | 'end';
  /** SVG path of a `path`, in thousandths of its box. Only `M`, `L` and `C`. */
  path?: string;
}

export type DesignBoardItem = DesignBoardScreen | DesignBoardFileCard | DesignBoardLink | DesignBoardNote | DesignBoardShape;

export interface DesignBoardGroup {
  id: string;
  title: string;
}

/**
 * A canvas of its own inside the board. An HTML page of the project is a
 * "screen" here; it is on one board page at a time.
 */
export interface DesignBoardPage {
  id: string;
  name: string;
}

export interface DesignBoardConnector {
  id: string;
  from: string;
  to: string;
  label?: string;
}

export interface DesignBoardDocument {
  schema: typeof DESIGN_BOARD_SCHEMA;
  /** New project pages join the board on their own. */
  autoAdd: boolean;
  /** Pages a person took off the board; auto-add must not bring them back. */
  hiddenFiles: string[];
  /** Empty while the board is a single canvas. */
  pages: DesignBoardPage[];
  /** Paint order: later items sit on top. */
  items: DesignBoardItem[];
  groups: DesignBoardGroup[];
  connectors: DesignBoardConnector[];
}

export interface DesignBoardSummary {
  path: string;
  mtime: number;
  screenCount: number;
  /** The file exists but is not a readable board. */
  invalid?: boolean;
}

export interface DesignBoardsResponse {
  boards: DesignBoardSummary[];
}

export interface DesignBoardResponse {
  path: string;
  board: DesignBoardDocument;
  /** Content hash of the stored bytes; echo it as `expectedRevision`. */
  revision: string;
  /** Malformed entries that were skipped while reading. */
  skipped: number;
}

/** A link between pages of a project that leads to nothing. */
export interface BrokenPageLink {
  /** The page the link is on. */
  file: string;
  href: string;
  problem: 'missing-page' | 'missing-place';
}

export interface ProjectLinksResponse {
  broken: BrokenPageLink[];
}

/** What a new board of the project starts with. Nothing is saved yet. */
export interface DesignBoardStartResponse {
  board: DesignBoardDocument;
  /** The Claude Design canvas its layout comes from, if the project has one. */
  canvas: string | null;
}

export interface SaveDesignBoardRequest {
  path: string;
  board: DesignBoardDocument;
  /** Revision this save was based on; `null` means "the board must not exist yet". */
  expectedRevision: string | null;
}

export interface SaveDesignBoardResponse {
  path: string;
  board: DesignBoardDocument;
  revision: string;
  file: ProjectFile;
}

export class DesignBoardParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DesignBoardParseError';
  }
}

export function isDesignBoardFileName(name: string): boolean {
  return name.toLowerCase().endsWith(DESIGN_BOARD_FILE_SUFFIX);
}

export function emptyDesignBoard(): DesignBoardDocument {
  return {
    schema: DESIGN_BOARD_SCHEMA,
    autoAdd: true,
    hiddenFiles: [],
    pages: [],
    items: [],
    groups: [],
    connectors: [],
  };
}

export function serializeDesignBoard(board: DesignBoardDocument): string {
  return `${JSON.stringify(normalizeDesignBoard(board), null, 2)}\n`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function isDesignBoardScreen(item: DesignBoardItem): item is DesignBoardScreen {
  return item.type === 'screen';
}

/** The board a project opens on: the main one, else the first by name. */
export function homeDesignBoard(files: readonly string[]): string | null {
  const names = files.filter(isDesignBoardFileName).sort();
  return names.find((name) => name === 'main.board.json') ?? names[0] ?? null;
}

/** What a project file is on a board; `null` is a file that has no place there. */
export function designBoardFileKind(file: string): 'page' | 'document' | 'sketch' | null {
  if (/\.html?$/i.test(file)) return 'page';
  if (/\.md$/i.test(file)) return 'document';
  return /\.(?:sketch\.json|svg)$/i.test(file) ? 'sketch' : null;
}

/** The project file an item shows. */
export function designBoardItemFile(item: DesignBoardItem): string | null {
  return item.type === 'screen' || item.type === 'file' ? item.file : null;
}

/** Whether a shape can carry words. */
export function hasDesignBoardLabel(shape: DesignBoardShapeKind): boolean {
  return shape !== 'line' && shape !== 'path';
}

export function isDesignBoardPath(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_PATH_LENGTH && PATH_DATA.test(value);
}

export function designBoardMinSize(type: unknown): number {
  return type === 'shape' ? DESIGN_BOARD_MIN_SHAPE_SIZE : DESIGN_BOARD_MIN_SIZE;
}

function readItem(value: unknown): DesignBoardItem | null {
  if (!isRecord(value)) return null;
  const id = nonEmptyString(value.id);
  const x = finite(value.x);
  const y = finite(value.y);
  const w = finite(value.w);
  const h = finite(value.h);
  if (!id || x === null || y === null || w === null || h === null) return null;
  const groupId = nonEmptyString(value.groupId);
  const page = nonEmptyString(value.page);
  const minSize = designBoardMinSize(value.type);
  const base = {
    id,
    x: clamp(x, -MAX_COORDINATE, MAX_COORDINATE),
    y: clamp(y, -MAX_COORDINATE, MAX_COORDINATE),
    w: clamp(w, minSize, DESIGN_BOARD_MAX_SIZE),
    h: clamp(h, minSize, DESIGN_BOARD_MAX_SIZE),
    ...(groupId ? { groupId } : {}),
    ...(page ? { page } : {}),
  };
  if (value.type === 'screen') {
    const file = nonEmptyString(value.file);
    if (!file || !isSafeProjectPagePath(file)) return null;
    const title = nonEmptyString(value.title);
    const frame = DESIGN_BOARD_FRAMES.find((candidate) => candidate === value.frame) ?? 'none';
    return { type: 'screen', ...base, file, ...(title ? { title } : {}), frame, ...(value.awaited === true ? { awaited: true } : {}) };
  }
  if (value.type === 'file') {
    const file = nonEmptyString(value.file);
    return file && isCardPath(file) ? { type: 'file', ...base, file } : null;
  }
  if (value.type === 'link') {
    const target = linkTarget({ board: value.board, project: value.project });
    return target ? { type: 'link', ...base, title: nonEmptyString(value.title) ?? '', ...target } : null;
  }
  if (value.type === 'note') {
    const color = DESIGN_BOARD_NOTE_COLORS.find((candidate) => candidate === value.color) ?? 'yellow';
    const textSize = finite(value.textSize);
    return {
      type: 'note',
      ...base,
      text: typeof value.text === 'string' ? value.text : '',
      color,
      ...(textSize !== null && textSize !== DESIGN_BOARD_NOTE_TEXT_SIZE ? { textSize: clamp(textSize, ...TEXT_SIZE_RANGE) } : {}),
    };
  }
  const shape = DESIGN_BOARD_SHAPES.find((candidate) => candidate === value.shape);
  if (value.type === 'shape' && shape) {
    const color = DESIGN_BOARD_SHAPE_COLORS.find((candidate) => candidate === value.color) ?? 'none';
    if (shape === 'path' && !isDesignBoardPath(value.path)) return null;
    const labelled = hasDesignBoardLabel(shape);
    const text = typeof value.text === 'string' && labelled ? value.text : '';
    const textSize = clamp(finite(value.textSize) ?? DESIGN_BOARD_TEXT_SIZE, ...TEXT_SIZE_RANGE);
    return {
      type: 'shape', ...base, shape, color, text, textSize,
      ...(value.bold === true && labelled ? { bold: true } : {}),
      ...(shape === 'line' && value.rising === true ? { rising: true } : {}),
      ...(shape === 'line' && (value.arrow === 'start' || value.arrow === 'end') ? { arrow: value.arrow } : {}),
      ...(shape === 'path' ? { path: value.path as string } : {}),
    };
  }
  return null;
}

/** Board files can be hand- or agent-written, so a path is data, not trust. */
function isSafeProjectPagePath(file: string): boolean {
  return designBoardFileKind(file) === 'page' && isSafeProjectPath(file);
}

function linkTarget(value: { board?: unknown; project?: unknown }): { board: string } | { project: string } | null {
  const [board, project] = [nonEmptyString(value.board), nonEmptyString(value.project)];
  if (board && !project) return isDesignBoardFileName(board) && isSafeProjectPath(board) ? { board } : null;
  return project && !board && /^[\w.-]{1,128}$/.test(project) ? { project } : null;
}

function isCardPath(file: string): boolean {
  const kind = designBoardFileKind(file);
  return (kind === 'document' || kind === 'sketch') && isSafeProjectPath(file);
}

function isSafeProjectPath(file: string): boolean {
  return !file.startsWith('/')
    && !file.includes('\\')
    && !file.includes('\0')
    && !file.split('/').some((segment) => segment === '' || segment === '.' || segment === '..');
}

/**
 * Read a board from unknown JSON. Individually malformed entries are skipped
 * and counted; a value that is not a board at all throws, so a caller can never
 * mistake a foreign JSON file for an empty board and save over it.
 */
export function parseDesignBoard(value: unknown): { board: DesignBoardDocument; skipped: number } {
  if (!isRecord(value)) throw new DesignBoardParseError('board must be a JSON object');
  if (value.schema !== DESIGN_BOARD_SCHEMA) {
    throw new DesignBoardParseError(`unsupported board schema; expected ${DESIGN_BOARD_SCHEMA}`);
  }
  if (!Array.isArray(value.items)) throw new DesignBoardParseError('board.items must be an array');
  let skipped = 0;

  const items: DesignBoardItem[] = [];
  const itemIds = new Set<string>();
  const files = new Set<string>();
  for (const raw of value.items) {
    const item = readItem(raw);
    if (!item || itemIds.has(item.id) || files.has(designBoardItemFile(item) ?? '')) {
      skipped += 1;
      continue;
    }
    itemIds.add(item.id);
    const file = designBoardItemFile(item);
    if (file) files.add(file);
    items.push(item);
  }

  const pages: DesignBoardPage[] = [];
  for (const raw of Array.isArray(value.pages) ? value.pages : []) {
    const id = isRecord(raw) ? nonEmptyString(raw.id) : null;
    if (!isRecord(raw) || !id || pages.some((page) => page.id === id)) {
      skipped += 1;
      continue;
    }
    pages.push({ id, name: typeof raw.name === 'string' ? raw.name : '' });
  }

  const groups: DesignBoardGroup[] = [];
  for (const raw of Array.isArray(value.groups) ? value.groups : []) {
    const id = isRecord(raw) ? nonEmptyString(raw.id) : null;
    if (!isRecord(raw) || !id || groups.some((group) => group.id === id)) {
      skipped += 1;
      continue;
    }
    groups.push({ id, title: typeof raw.title === 'string' ? raw.title : '' });
  }

  const connectors: DesignBoardConnector[] = [];
  for (const raw of Array.isArray(value.connectors) ? value.connectors : []) {
    const id = isRecord(raw) ? nonEmptyString(raw.id) : null;
    const from = isRecord(raw) ? nonEmptyString(raw.from) : null;
    const to = isRecord(raw) ? nonEmptyString(raw.to) : null;
    if (!isRecord(raw) || !id || !from || !to || connectors.some((item) => item.id === id)) {
      skipped += 1;
      continue;
    }
    const label = nonEmptyString(raw.label);
    connectors.push({ id, from, to, ...(label ? { label } : {}) });
  }

  const hiddenFiles = (Array.isArray(value.hiddenFiles) ? value.hiddenFiles : [])
    .filter((file): file is string => typeof file === 'string');
  return {
    board: pruneDesignBoard({
      schema: DESIGN_BOARD_SCHEMA,
      autoAdd: value.autoAdd !== false,
      hiddenFiles,
      pages,
      items,
      groups,
      connectors,
    }),
    skipped,
  };
}

export function parseDesignBoardText(text: string): { board: DesignBoardDocument; skipped: number } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new DesignBoardParseError('board is not valid JSON');
  }
  return parseDesignBoard(value);
}

/** Canonical key order and values, so equal boards serialize to equal bytes. */
export function normalizeDesignBoard(board: DesignBoardDocument): DesignBoardDocument {
  return parseDesignBoard(board).board;
}

/** Drop references whose target is gone or on another page. */
function pruneDesignBoard(board: DesignBoardDocument): DesignBoardDocument {
  const itemIds = new Set(board.items.map((item) => item.id));
  const groupIds = new Set(board.groups.map((group) => group.id));
  const onBoard = new Set(board.items.map(designBoardItemFile));
  const pageIds = new Set(board.pages.map((page) => page.id));
  const groupPages = new Map<string, string | undefined>();
  const items = board.items.map((item) => {
    const { groupId, page: _page, ...rest } = item;
    // Whoever does not know about pages adds to the first one.
    const page = item.page && pageIds.has(item.page) ? item.page : board.pages[0]?.id;
    let inGroup = groupId !== undefined && groupIds.has(groupId);
    if (inGroup) {
      if (!groupPages.has(groupId!)) groupPages.set(groupId!, page);
      inGroup = groupPages.get(groupId!) === page;
    }
    return { ...rest, ...(inGroup ? { groupId } : {}), ...(page ? { page } : {}) } as DesignBoardItem;
  });
  const pageOf = new Map(items.map((item) => [item.id, item.page]));
  const usedGroups = new Set(items.flatMap((item) => (item.groupId ? [item.groupId] : [])));
  return {
    ...board,
    hiddenFiles: [...new Set(board.hiddenFiles)].filter((file) => !onBoard.has(file)).sort(),
    items,
    groups: board.groups.filter((group) => usedGroups.has(group.id)),
    connectors: board.connectors.filter(
      (connector) => connector.from !== connector.to
        && itemIds.has(connector.from)
        && itemIds.has(connector.to)
        && pageOf.get(connector.from) === pageOf.get(connector.to),
    ),
  };
}

/**
 * A screen's id comes from its file. Two writers that auto-add the same new
 * page therefore produce the same item, and a merge keeps one copy.
 */
export function designBoardScreenId(file: string): string {
  return fileItemId('screen', file, file.replace(/\.html?$/i, ''));
}

export function designBoardFileCardId(file: string): string {
  return fileItemId('file', file, file.replace(/(?:\.sketch\.json|\.[^./]+)$/i, ''));
}

function fileItemId(type: string, file: string, name: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < file.length; index += 1) {
    hash = Math.imul(hash ^ file.charCodeAt(index), 0x01000193) >>> 0;
  }
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `${type}-${slug ? `${slug.slice(0, 40)}-` : ''}${hash.toString(36)}`;
}

/** `screens/home-variant-2.html` is a variant of `screens/home.html`. */
export function designBoardVariantSource(file: string): string | null {
  const match = /^(.*)-variant-\d+(\.html?)$/i.exec(file);
  return match ? `${match[1]}${match[2]}` : null;
}

/** The next `count` free variant names for a page. */
export function designBoardVariantFiles(
  file: string,
  count: number,
  existingFiles: readonly string[],
): string[] {
  const source = designBoardVariantSource(file) ?? file;
  const match = /^(.*)(\.html?)$/i.exec(source);
  if (!match) return [];
  const taken = new Set(existingFiles.map((name) => name.toLowerCase()));
  const names: string[] = [];
  for (let index = 1; names.length < count; index += 1) {
    const name = `${match[1]}-variant-${index}${match[2]}`;
    if (!taken.has(name.toLowerCase())) names.push(name);
  }
  return names;
}

function guessFrame(file: string): DesignBoardFrame {
  if (/(^|[^a-z])(mobile|phone|iphone|ios|android)([^a-z]|$)/i.test(file)) return 'phone';
  if (/(^|[^a-z])(tablet|ipad)([^a-z]|$)/i.test(file)) return 'tablet';
  return 'none';
}

function parentDir(file: string): string {
  const slash = file.lastIndexOf('/');
  return slash < 0 ? '' : file.slice(0, slash);
}

function overlaps(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** First position at or right of `start`, on the same row, that covers nothing. */
export function freeDesignBoardSpot(
  items: readonly DesignBoardItem[],
  start: { x: number; y: number; w: number; h: number },
): { x: number; y: number } {
  const spot = { ...start };
  for (;;) {
    // Drawn shapes frame and underline pages; only words must stay readable.
    const hit = items.find((item) => (item.type !== 'shape' || item.shape === 'text') && overlaps(spot, item));
    if (!hit) return { x: spot.x, y: spot.y };
    spot.x = hit.x + hit.w + SCREEN_GAP;
  }
}

export function addDesignBoardScreen(
  board: DesignBoardDocument,
  file: string,
  overrides: Partial<Pick<DesignBoardScreen, 'x' | 'y' | 'w' | 'h' | 'frame' | 'title' | 'page' | 'awaited'>> = {},
): DesignBoardDocument {
  if (!isSafeProjectPagePath(file)) throw new DesignBoardParseError(`not a project page: ${file}`);
  if (board.items.some((item) => item.type === 'screen' && item.file === file)) return board;
  const everyScreen = board.items.filter(isDesignBoardScreen);
  const variantSource = designBoardVariantSource(file);
  const source = variantSource ? everyScreen.find((screen) => screen.file === variantSource) : undefined;
  const page = overrides.page
    ?? (source ?? everyScreen.filter((screen) => parentDir(screen.file) === parentDir(file)).at(-1))?.page
    ?? board.pages[0]?.id;
  // Everything about where it goes concerns its own page only.
  const items = board.items.filter((item) => item.page === page);
  const screens = items.filter(isDesignBoardScreen);
  // A page looks like its neighbours more often than like a global default.
  const sibling = source
    ?? screens.filter((screen) => parentDir(screen.file) === parentDir(file)).at(-1);
  const guessed = guessFrame(file);
  const frame = overrides.frame ?? (guessed !== 'none' ? guessed : sibling?.frame) ?? 'none';
  const like = sibling?.frame === frame ? sibling : DESIGN_BOARD_FRAME_SIZES[frame];
  const w = overrides.w ?? like.w;
  const h = overrides.h ?? like.h;

  let spot = { x: 0, y: 0 };
  if (source && source.page === page) {
    // Variants line up under the page they came from.
    spot = freeDesignBoardSpot(items, { x: source.x, y: source.y + source.h + ROW_GAP, w, h });
  } else if (items.length > 0) {
    const lastRowY = Math.max(...(screens.length > 0 ? screens : items).map((item) => item.y));
    const lastRow = screens.filter((item) => item.y === lastRowY);
    spot = lastRow.length > 0 && lastRow.length < SCREENS_PER_ROW
      ? freeDesignBoardSpot(items, { x: Math.min(...lastRow.map((item) => item.x)), y: lastRowY, w, h })
      : {
          x: Math.min(...(screens.length > 0 ? screens : items).map((item) => item.x)),
          y: Math.max(...items.map((item) => item.y + item.h)) + ROW_GAP,
        };
  }
  const screen: DesignBoardScreen = {
    type: 'screen',
    id: designBoardScreenId(file),
    x: overrides.x ?? spot.x,
    y: overrides.y ?? spot.y,
    w,
    h,
    file,
    ...(overrides.title ? { title: overrides.title } : {}),
    frame,
    ...(overrides.awaited ? { awaited: true } : {}),
    ...(page ? { page } : {}),
  };
  return normalizeDesignBoard({
    ...board,
    hiddenFiles: board.hiddenFiles.filter((hidden) => hidden !== file),
    items: [...board.items, screen],
  });
}

/**
 * Put a document or a sketch on the board: left of everything there is, where
 * the reading starts, or under the last one already there.
 */
export function addDesignBoardFileCard(
  board: DesignBoardDocument,
  file: string,
  overrides: Partial<Pick<DesignBoardFileCard, 'x' | 'y' | 'w' | 'h' | 'page'>> = {},
): DesignBoardDocument {
  const kind = designBoardFileKind(file);
  if (!isCardPath(file) || !kind || kind === 'page') throw new DesignBoardParseError(`not a document or a sketch: ${file}`);
  if (board.items.some((item) => designBoardItemFile(item) === file)) return board;
  const page = overrides.page ?? board.pages[0]?.id;
  const items = board.items.filter((item) => item.page === page);
  const size = { ...FILE_CARD_SIZES[kind], ...overrides };
  const spot = { ...readingSpot(items, size), ...size };
  return normalizeDesignBoard({
    ...board,
    items: [...board.items, { type: 'file', id: designBoardFileCardId(file), ...spot, file, ...(page ? { page } : {}) }],
  });
}

/** Put a way to another board or project among the documents. One per target. */
export function addDesignBoardLink(
  board: DesignBoardDocument,
  to: { board: string } | { project: string },
  title: string,
  overrides: Partial<Pick<DesignBoardLink, 'x' | 'y' | 'w' | 'h' | 'page'>> = {},
): DesignBoardDocument {
  const target = linkTarget(to);
  if (!target) throw new DesignBoardParseError('a link needs a board of this project or a project id');
  const name = 'board' in target ? target.board : target.project;
  const id = fileItemId('link', JSON.stringify(target), name.replace(/\.board\.json$/i, ''));
  if (board.items.some((item) => item.id === id)) return board;
  const page = overrides.page ?? board.pages[0]?.id;
  const size = { ...DESIGN_BOARD_LINK_SIZE, ...overrides };
  const spot = { ...readingSpot(board.items.filter((item) => item.page === page), size), ...size };
  return normalizeDesignBoard({
    ...board,
    items: [...board.items, { type: 'link', id, ...spot, title, ...target, ...(page ? { page } : {}) }],
  });
}

/** Left of everything, where the reading starts, or under the last card there. */
function readingSpot(items: readonly DesignBoardItem[], size: { w: number; h: number }): { x: number; y: number } {
  const last = items.filter((item) => item.type === 'file' || item.type === 'link').at(-1);
  const spot = last
    ? { x: last.x, y: last.y + last.h + FILE_CARD_GAP }
    : {
        x: items.length > 0 ? Math.min(...items.map((item) => item.x)) - size.w - SCREEN_GAP : 0,
        y: items.length > 0 ? Math.min(...items.map((item) => item.y)) : 0,
      };
  for (;;) {
    const hit = items.find((item) => overlaps({ ...spot, w: size.w, h: size.h }, item));
    if (!hit) break;
    spot.y = hit.y + hit.h + FILE_CARD_GAP;
  }
  return spot;
}

/**
 * Keep a place for a page that is being made from `sources`, beside or below
 * the first of them, whichever is nearer, with an arrow from each.
 */
export function awaitDesignBoardScreen(
  board: DesignBoardDocument,
  file: string,
  sources: readonly DesignBoardItem[],
): DesignBoardDocument {
  const [source] = sources;
  if (!source) return board;
  const next = addDesignBoardScreen(board, file, { awaited: true, ...(source.page ? { page: source.page } : {}) });
  const screen = next.items.at(-1);
  if (next === board || screen?.type !== 'screen') return board;
  const items = board.items.filter((item) => item.page === source.page);
  const start = { x: source.x + source.w + SCREEN_GAP, y: source.y, w: screen.w, h: screen.h };
  // Nothing closer than this to its neighbours, titles and device frames included.
  const roomy = items.map((item) => ({ ...item, x: item.x - FILE_CARD_GAP, y: item.y - FILE_CARD_GAP, w: item.w + FILE_CARD_GAP * 2, h: item.h + FILE_CARD_GAP * 2 }));
  const beside = freeDesignBoardSpot(roomy, start);
  const below = { ...start };
  for (let hit; (hit = roomy.find((item) => overlaps(below, item)));) below.y = hit.y + hit.h;
  const spot = beside.x - start.x <= below.y - start.y ? beside : { x: below.x, y: below.y };
  return normalizeDesignBoard({
    ...next,
    items: next.items.map((item) => (item === screen ? { ...screen, ...spot } : item)),
    connectors: [
      ...next.connectors,
      ...sources.map((from) => ({ id: `connector-${from.id}-${screen.id}`, from: from.id, to: screen.id })),
    ],
  });
}

/**
 * Bring pages that appeared in the project onto the board, and into the places
 * kept for them. Returns the same reference when nothing changes.
 */
export function addNewDesignBoardScreens(
  board: DesignBoardDocument,
  projectPages: readonly string[],
): DesignBoardDocument {
  if (board.items.some((item) => item.type === 'screen' && item.awaited && projectPages.includes(item.file))) {
    board = normalizeDesignBoard({
      ...board,
      items: board.items.map((item) => {
        if (item.type !== 'screen' || !projectPages.includes(item.file)) return item;
        const { awaited: _awaited, ...rest } = item;
        return rest;
      }),
    });
  }
  if (!board.autoAdd) return board;
  const known = new Set([
    ...board.hiddenFiles,
    ...board.items.flatMap((item) => (item.type === 'screen' ? [item.file] : [])),
  ]);
  return projectPages
    .filter((file) => !known.has(file) && isSafeProjectPagePath(file))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .reduce((next, file) => addDesignBoardScreen(next, file), board);
}

/** Remove items. Removed screens are remembered so auto-add leaves them off. */
export function removeDesignBoardItems(
  board: DesignBoardDocument,
  ids: ReadonlySet<string>,
): DesignBoardDocument {
  const removedFiles = board.items.flatMap((item) => (
    // A page that never came is not one the person took off.
    item.type === 'screen' && !item.awaited && ids.has(item.id) ? [item.file] : []
  ));
  return normalizeDesignBoard({
    ...board,
    hiddenFiles: [...board.hiddenFiles, ...removedFiles],
    items: board.items.filter((item) => !ids.has(item.id)),
    connectors: board.connectors.filter((connector) => !ids.has(connector.id)),
  });
}

/**
 * What arrows connect to a file: documents, sketches and words, also through
 * one another. Another page ends the trail, because an arrow between two pages
 * is a step in a flow and not what either is made from.
 */
export function relatedOnDesignBoard(board: DesignBoardDocument, file: string): { files: string[]; texts: string[] } {
  const start = board.items.find((item) => designBoardItemFile(item) === file);
  const related = { files: [] as string[], texts: [] as string[] };
  if (!start) return related;
  const byId = new Map(board.items.map((item) => [item.id, item]));
  const seen = new Set([start.id]);
  for (const id of seen) {
    for (const { from, to } of board.connectors) {
      const other = from === id ? to : to === id ? from : null;
      const item = other && !seen.has(other) ? byId.get(other) : undefined;
      if (!item || item.type === 'screen') continue;
      seen.add(item.id);
      if (item.type === 'file') related.files.push(item.file);
      else if (item.type !== 'link' && item.text.trim()) related.texts.push(item.text.trim());
    }
  }
  return related;
}

/** One page of the board, as a board of its own. */
export function designBoardPageView(board: DesignBoardDocument, pageId: string | undefined): DesignBoardDocument {
  if (board.pages.length === 0) return board;
  const page = board.pages.find((entry) => entry.id === pageId) ?? board.pages[0]!;
  const items = board.items.filter((item) => item.page === page.id);
  const [ids, groups] = [new Set(items.map((item) => item.id)), new Set(items.map((item) => item.groupId))];
  return {
    ...board,
    items,
    groups: board.groups.filter((group) => groups.has(group.id)),
    connectors: board.connectors.filter((connector) => ids.has(connector.from) && ids.has(connector.to)),
  };
}

/**
 * Add a page at the end. What the board held before its first page was added
 * becomes a page too, called `firstName`.
 */
export function addDesignBoardPage(board: DesignBoardDocument, page: DesignBoardPage, firstName: string): DesignBoardDocument {
  return normalizeDesignBoard({
    ...board,
    pages: [...(board.pages.length > 0 ? board.pages : [{ id: FIRST_PAGE_ID, name: firstName }]), page],
  });
}

/** Two people adding a second page at once must mean the same first one. */
const FIRST_PAGE_ID = 'page-1';

/** Remove a page with what is on it. The files stay in the project. */
export function removeDesignBoardPage(board: DesignBoardDocument, pageId: string): DesignBoardDocument {
  if (board.pages.length < 2 || !board.pages.some((page) => page.id === pageId)) return board;
  const gone = new Set(board.items.filter((item) => item.page === pageId).map((item) => item.id));
  const rest = removeDesignBoardItems(board, gone);
  return normalizeDesignBoard({ ...rest, pages: rest.pages.filter((page) => page.id !== pageId) });
}

export function moveToDesignBoardPage(board: DesignBoardDocument, ids: ReadonlySet<string>, pageId: string): DesignBoardDocument {
  // A group moves whole or stays: whoever leaves it alone leaves the group.
  const staying = new Set(board.items.flatMap((item) => (item.groupId && !ids.has(item.id) ? [item.groupId] : [])));
  return normalizeDesignBoard({
    ...board,
    items: board.items.map((item) => {
      if (!ids.has(item.id)) return item;
      const { groupId, ...rest } = item;
      return { ...rest, ...(groupId && !staying.has(groupId) ? { groupId } : {}), page: pageId } as DesignBoardItem;
    }),
  });
}

/** Follow a project file rename, so the screen or card keeps its place. */
export function renameDesignBoardFile(
  board: DesignBoardDocument,
  from: string,
  to: string,
): DesignBoardDocument {
  if (isDesignBoardFileName(from)) {
    const leads = (item: DesignBoardItem) => item.type === 'link' && item.board === from;
    if (!linkTarget({ board: to }) || !board.items.some(leads)) return board;
    return normalizeDesignBoard({
      ...board,
      items: board.items.map((item) => (item.type === 'link' && item.board === from ? { ...item, board: to } : item)),
    });
  }
  const renamed = board.items.find((item) => designBoardItemFile(item) === from);
  if (!renamed || !(renamed.type === 'screen' ? isSafeProjectPagePath(to) : isCardPath(to))) return board;
  return normalizeDesignBoard({
    ...board,
    items: board.items
      .filter((item) => designBoardItemFile(item) !== to)
      .map((item) => (item === renamed ? { ...renamed, file: to } : item)),
  });
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function mergeEntity<T extends { id: string }>(
  base: T | undefined,
  mine: T | undefined,
  theirs: T | undefined,
): T | undefined {
  if (sameValue(mine, base)) return theirs;
  if (sameValue(theirs, base)) return mine;
  // One side deleted what the other changed: the change is the newer intent
  // about something that still matters to someone, so it survives.
  if (!mine) return theirs;
  if (!theirs) return mine;
  const merged: Record<string, unknown> = {};
  const before = (base ?? {}) as Record<string, unknown>;
  const left = mine as Record<string, unknown>;
  const right = theirs as Record<string, unknown>;
  for (const key of new Set([...Object.keys(right), ...Object.keys(left)])) {
    const value = sameValue(left[key], before[key]) ? right[key] : left[key];
    if (value !== undefined) merged[key] = value;
  }
  return merged as T;
}

function mergeEntities<T extends { id: string }>(
  base: readonly T[],
  mine: readonly T[],
  theirs: readonly T[],
): T[] {
  const byId = (list: readonly T[]) => new Map(list.map((entry) => [entry.id, entry]));
  const [b, m, t] = [byId(base), byId(mine), byId(theirs)];
  // Keep whichever side actually reordered; the paint order is user intent too.
  const reordered = !sameValue(
    mine.filter((entry) => b.has(entry.id)).map((entry) => entry.id),
    base.filter((entry) => m.has(entry.id)).map((entry) => entry.id),
  );
  const [leading, other] = (reordered ? [mine, theirs] : [theirs, mine]).map((list) => list.map((entry) => entry.id)) as [string[], string[]];
  const ids = [...leading];
  // What only the other side has goes where it stood there, so taking back a
  // delete does not move the thing to the end.
  other.forEach((id, index) => {
    if (!ids.includes(id)) ids.splice(index === 0 ? 0 : ids.indexOf(other[index - 1]!) + 1, 0, id);
  });
  return ids.flatMap((id) => mergeEntity(b.get(id), m.get(id), t.get(id)) ?? []);
}

/**
 * Three-way merge of two edits that started from the same board. Edits to
 * different items (or different fields of one item) both survive; for the same
 * field `mine` wins. Undo uses it too: reverting `after` to `before` on top of
 * the current board only takes back the undone change.
 */
export function mergeDesignBoards(
  base: DesignBoardDocument,
  mine: DesignBoardDocument,
  theirs: DesignBoardDocument,
): DesignBoardDocument {
  const [b, m, t] = [base, mine, theirs].map(normalizeDesignBoard) as [
    DesignBoardDocument, DesignBoardDocument, DesignBoardDocument,
  ];
  const hidden = new Set([...m.hiddenFiles, ...t.hiddenFiles].filter((file) => {
    if (!b.hiddenFiles.includes(file)) return true;
    return m.hiddenFiles.includes(file) && t.hiddenFiles.includes(file);
  }));
  return normalizeDesignBoard({
    schema: DESIGN_BOARD_SCHEMA,
    autoAdd: m.autoAdd === b.autoAdd ? t.autoAdd : m.autoAdd,
    hiddenFiles: [...hidden],
    pages: mergeEntities(b.pages, m.pages, t.pages),
    items: mergeEntities(b.items, m.items, t.items),
    groups: mergeEntities(b.groups, m.groups, t.groups),
    connectors: mergeEntities(b.connectors, m.connectors, t.connectors),
  });
}
