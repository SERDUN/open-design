import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import {
  DESIGN_BOARD_FILE_SUFFIX,
  DESIGN_BOARD_FRAMES,
  DESIGN_BOARD_SHAPES,
  DESIGN_BOARD_SHAPE_COLORS,
  DESIGN_BOARD_TEXT_SIZE,
  addDesignBoardPage,
  addDesignBoardFileCard,
  addDesignBoardScreen,
  addNewDesignBoardScreens,
  designBoardFileKind,
  designBoardItemFile,
  designBoardPageView,
  emptyDesignBoard,
  isDesignBoardFileName,
  moveToDesignBoardPage,
  normalizeDesignBoard,
  parseDesignBoardText,
  relatedOnDesignBoard,
  removeDesignBoardItems,
  removeDesignBoardPage,
  type DesignBoardDocument,
  type DesignBoardFrame,
  type DesignBoardResponse,
  type DesignBoardsResponse,
  type SaveDesignBoardResponse,
} from '@open-design/contracts';

export const BOARD_USAGE = `Usage:
  od board list    <projectId>
  od board read    <projectId> <board>
  od board create  <projectId> <board> [--empty]
                     A new board starts with every HTML page of the project.
  od board add     <projectId> <board> <page.html> [--x <n> --y <n>] [--width <n> --height <n>]
                     [--frame <none|phone|tablet|desktop|browser>] [--title <text>]
                     A document (.md) or a sketch (.sketch.json, .svg) can be added the same
                     way, without --frame and --title. It shows the file as it is now.
  od board remove  <projectId> <board> <file>
  od board connect <projectId> <board> <from file> <to file> [--label <text>]
  od board related <projectId> <board> <file>
                     The documents, sketches and notes that arrows connect to a file.
  od board note    <projectId> <board> (--prompt <text> | --prompt-file <path|->) [--x <n> --y <n>]
  od board shape   <projectId> <board> <rectangle|ellipse|line|text>
                     [--x <n> --y <n>] [--width <n> --height <n>] [--color <none|yellow|orange|red|pink|purple|blue|teal|green|gray>]
                     [--arrow]
                     [--prompt <text> | --prompt-file <path|->] [--text-size <n>]
  od board page    <projectId> <board> <add|remove> <name>
  od board page    <projectId> <board> rename <name> <new name>
  od board move    <projectId> <board> <file> --page <name>
  od board import  <canvas.zip>
                     A new project from an exported Claude Design canvas.
  od board write   <projectId> <board> [--expected-revision <revision>] < board.json

add, note and shape take --page <name> on a board with pages; without it they use
the first page.

<board> may omit the ${DESIGN_BOARD_FILE_SUFFIX} suffix.

Common options:
  --daemon-url <url>   OpenDesign daemon HTTP base.
  --workspace <id>     Exact Workspace for bound project requests.
  --workspace-member <id>
                       Exact caller membership for bound project requests.
  --json               Emit raw JSON.`;

export const BOARD_STRING_FLAGS = new Set([
  'daemon-url', 'workspace', 'workspace-member', 'x', 'y', 'width', 'height', 'frame', 'title',
  'label', 'prompt', 'prompt-file', 'expected-revision', 'color', 'text-size', 'page',
]);
export const BOARD_BOOLEAN_FLAGS = new Set(['help', 'h', 'json', 'empty', 'arrow']);

/** How often a read-modify-write starts over when someone else saved first. */
const MAX_ATTEMPTS = 5;
const NOTE_SIZE = { w: 280, h: 160 };

export interface BoardCliInput {
  positionals: string[];
  flags: Record<string, string | boolean | undefined>;
  baseUrl: string;
  headers: Record<string, string>;
}

class BoardUsageError extends Error {}
class BoardHttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function numberFlag(flags: BoardCliInput['flags'], name: string): number | undefined {
  const raw = flags[name];
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (typeof raw !== 'string' || !raw.trim() || !Number.isFinite(value)) {
    throw new BoardUsageError(`--${name} must be a number`);
  }
  return value;
}

function defined<T extends Record<string, unknown>>(value: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as never;
}

/** A page by its name, or by its id when names repeat. */
function pageId(board: DesignBoardDocument, name: string): string {
  const found = board.pages.find((page) => page.id === name) ?? board.pages.find((page) => page.name === name);
  if (!found) throw new BoardUsageError(`no page "${name}"; this board has: ${board.pages.map((page) => page.name).join(', ') || 'no pages'}`);
  return found.id;
}

function promptText(flags: BoardCliInput['flags']): string {
  const file = flags['prompt-file'];
  if (typeof file === 'string') return readFileSync(file === '-' ? 0 : file, 'utf8').trim();
  return typeof flags.prompt === 'string' ? flags.prompt : '';
}

function fileItemId(board: DesignBoardDocument, file: string): string {
  const found = board.items.find((item) => designBoardItemFile(item) === file);
  if (!found) throw new BoardUsageError(`${file} is not on this board`);
  return found.id;
}

export async function runBoardCommand({ positionals, flags, baseUrl, headers }: BoardCliInput): Promise<number> {
  const [sub, projectId, boardName, ...rest] = positionals;
  const api = `${baseUrl}/api/projects/${encodeURIComponent(projectId ?? '')}`;

  async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(url, {
      ...init,
      headers: { ...headers, ...(typeof init.body === 'string' ? { 'content-type': 'application/json' } : {}) },
    });
    const text = await response.text();
    if (response.ok) return JSON.parse(text) as T;
    let message = text || response.statusText;
    try {
      const body = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
      message = (typeof body.error === 'string' ? body.error : body.error?.message) ?? body.message ?? message;
    } catch {
      // Not a structured error; the raw body is the best explanation there is.
    }
    throw new BoardHttpError(response.status, message);
  }

  const print = (data: unknown, line: string) => {
    process.stdout.write(flags.json ? `${JSON.stringify(data, null, 2)}\n` : `${line}\n`);
  };

  try {
    if (!sub || !projectId) throw new BoardUsageError('a subcommand and a project id (or a file to import) are required');
    if (sub === 'import') {
      const file = projectId;
      const form = new FormData();
      form.append('file', new Blob([readFileSync(file)]), basename(file));
      const data = await request<{ project: { id: string }; entryFile: string }>(
        `${baseUrl}/api/import/claude-design`, { method: 'POST', body: form },
      );
      print(data, `[board] imported ${file} as project ${data.project.id}; open ${data.entryFile}`);
      return 0;
    }
    if (sub === 'list') {
      const data = await request<DesignBoardsResponse>(`${api}/boards`);
      print(data, data.boards
        .map((board) => `${board.path}\t${board.invalid ? 'unreadable' : `${board.screenCount} screens`}`)
        .join('\n') || 'No boards.');
      return 0;
    }
    if (!boardName) throw new BoardUsageError('a board name is required');
    const path = isDesignBoardFileName(boardName) ? boardName : `${boardName}${DESIGN_BOARD_FILE_SUFFIX}`;
    const read = () => request<DesignBoardResponse>(`${api}/board?path=${encodeURIComponent(path)}`);
    const save = (board: DesignBoardDocument, expectedRevision: string | null) => (
      request<SaveDesignBoardResponse>(`${api}/board`, {
        method: 'PUT',
        body: JSON.stringify({ path, board, expectedRevision }),
      })
    );
    /** Re-read and re-apply on a conflict, so a parallel save is never lost. */
    const update = async (change: (board: DesignBoardDocument) => DesignBoardDocument) => {
      for (let attempt = 1; ; attempt += 1) {
        const current = await read();
        try {
          return await save(change(current.board), current.revision);
        } catch (error) {
          if (!(error instanceof BoardHttpError) || error.status !== 409 || attempt >= MAX_ATTEMPTS) throw error;
        }
      }
    };

    const wantedPage = (board: DesignBoardDocument): { page?: string } => (
      typeof flags.page === 'string' ? { page: pageId(board, flags.page) } : {}
    );

    /** What is already on the page a new item goes to. */
    const neighbours = (board: DesignBoardDocument) => designBoardPageView(board, wantedPage(board).page).items;

    switch (sub) {
      case 'read': {
        const data = await read();
        process.stdout.write(`${JSON.stringify(flags.json ? data : data.board, null, 2)}\n`);
        if (data.skipped > 0) console.error(`[board] warning: skipped ${data.skipped} malformed entries`);
        return 0;
      }
      case 'create': {
        let board = emptyDesignBoard();
        if (!flags.empty) {
          const { files } = await request<{ files: { name: string; kind: string }[] }>(`${api}/files`);
          board = addNewDesignBoardScreens(
            board,
            files.filter((file) => file.kind === 'html').map((file) => file.name),
          );
        }
        const data = await save(board, null);
        print(data, `[board] created ${data.path} with ${data.board.items.length} screens`);
        return 0;
      }
      case 'add': {
        const [file] = rest;
        if (!file) throw new BoardUsageError('a page, a document or a sketch is required');
        const isCard = designBoardFileKind(file) !== 'page';
        if (isCard && (flags.frame !== undefined || flags.title !== undefined)) {
          throw new BoardUsageError('--frame and --title are for pages');
        }
        const frame = DESIGN_BOARD_FRAMES.find((candidate) => candidate === flags.frame);
        if (flags.frame !== undefined && !frame) {
          throw new BoardUsageError(`--frame must be one of: ${DESIGN_BOARD_FRAMES.join(', ')}`);
        }
        const overrides = defined({
          x: numberFlag(flags, 'x'),
          y: numberFlag(flags, 'y'),
          w: numberFlag(flags, 'width'),
          h: numberFlag(flags, 'height'),
          frame: frame as DesignBoardFrame | undefined,
          title: typeof flags.title === 'string' ? flags.title : undefined,
        });
        const data = await update((board) => {
          const page = wantedPage(board);
          if (!board.items.some((item) => designBoardItemFile(item) === file)) {
            return (isCard ? addDesignBoardFileCard : addDesignBoardScreen)(board, file, { ...overrides, ...page });
          }
          // Already placed: the same command adjusts it instead of failing.
          return normalizeDesignBoard({
            ...board,
            items: board.items.map((item) => (
              designBoardItemFile(item) === file ? { ...item, ...overrides, ...page } as typeof item : item
            )),
          });
        });
        print(data, `[board] placed ${file} on ${data.path}`);
        return 0;
      }
      case 'remove': {
        const [file] = rest;
        if (!file) throw new BoardUsageError('a page, a document or a sketch is required');
        const data = await update((board) => removeDesignBoardItems(board, new Set([fileItemId(board, file)])));
        print(data, `[board] removed ${file} from ${data.path}`);
        return 0;
      }
      case 'connect': {
        const [from, to] = rest;
        if (!from || !to || from === to) throw new BoardUsageError('two different files are required');
        const id = `connector-${randomUUID()}`;
        const label = typeof flags.label === 'string' ? flags.label : undefined;
        const data = await update((board) => normalizeDesignBoard({
          ...board,
          connectors: [
            ...board.connectors,
            { id, from: fileItemId(board, from), to: fileItemId(board, to), ...(label ? { label } : {}) },
          ],
        }));
        print(data, `[board] connected ${from} to ${to}`);
        return 0;
      }
      case 'related': {
        const [file] = rest;
        if (!file) throw new BoardUsageError('a page, a document or a sketch is required');
        const { board } = await read();
        fileItemId(board, file);
        const data = relatedOnDesignBoard(board, file);
        print(data, [...data.files, ...data.texts.map((text) => `note: ${text}`)].join('\n') || 'Nothing is connected.');
        return 0;
      }
      case 'note': {
        const text = promptText(flags);
        if (!text) throw new BoardUsageError('--prompt or --prompt-file is required');
        const id = `note-${randomUUID()}`;
        const [x, y] = [numberFlag(flags, 'x'), numberFlag(flags, 'y')];
        const data = await update((board) => normalizeDesignBoard({
          ...board,
          items: [...board.items, {
            type: 'note',
            id,
            x: x ?? Math.min(0, ...neighbours(board).map((item) => item.x)),
            y: y ?? Math.min(0, ...neighbours(board).map((item) => item.y)) - NOTE_SIZE.h - 120,
            ...NOTE_SIZE,
            text,
            color: 'yellow',
            ...wantedPage(board),
          }],
        }));
        print(data, `[board] added a note to ${data.path}`);
        return 0;
      }
      case 'shape': {
        const shape = DESIGN_BOARD_SHAPES.find((candidate) => candidate === rest[0]);
        if (!shape || shape === 'path') throw new BoardUsageError(`a shape is required: ${DESIGN_BOARD_SHAPES.filter((kind) => kind !== 'path').join(', ')}`);
        if (flags.arrow && shape !== 'line') throw new BoardUsageError('--arrow is for lines');
        const color = DESIGN_BOARD_SHAPE_COLORS.find((candidate) => candidate === (flags.color ?? 'none'));
        if (!color) throw new BoardUsageError(`--color must be one of: ${DESIGN_BOARD_SHAPE_COLORS.join(', ')}`);
        const text = promptText(flags);
        if (shape === 'text' && !text) throw new BoardUsageError('--prompt or --prompt-file is required');
        if (shape === 'line' && text) throw new BoardUsageError('a line has no text');
        const id = `shape-${randomUUID()}`;
        const textSize = numberFlag(flags, 'text-size') ?? DESIGN_BOARD_TEXT_SIZE;
        const w = numberFlag(flags, 'width') ?? 320;
        const h = numberFlag(flags, 'height') ?? (shape === 'line' ? 1 : shape === 'text' ? Math.round(textSize * 1.3) : 200);
        const [x, y] = [numberFlag(flags, 'x'), numberFlag(flags, 'y')];
        const data = await update((board) => normalizeDesignBoard({
          ...board,
          items: [...board.items, {
            type: 'shape',
            id,
            x: x ?? Math.min(0, ...neighbours(board).map((item) => item.x)),
            y: y ?? Math.min(0, ...neighbours(board).map((item) => item.y)) - h - 120,
            w,
            h,
            shape,
            color,
            text,
            textSize,
            ...(flags.arrow ? { arrow: 'end' } : {}),
            ...wantedPage(board),
          }],
        }));
        print(data, `[board] added a ${shape} to ${data.path}`);
        return 0;
      }
      case 'page': {
        const [action, name, newName] = rest;
        if (!name) throw new BoardUsageError('a page name is required');
        if (action === 'add') {
          const page = { id: `page-${randomUUID()}`, name };
          const data = await update((board) => addDesignBoardPage(board, page, 'Page 1'));
          print(data, `[board] added page ${name} to ${data.path}`);
        } else if (action === 'remove') {
          const data = await update((board) => {
            if (board.pages.length < 2) throw new BoardUsageError('a board keeps at least one page');
            return removeDesignBoardPage(board, pageId(board, name));
          });
          print(data, `[board] removed page ${name} from ${data.path}`);
        } else if (action === 'rename' && newName) {
          const data = await update((board) => {
            const id = pageId(board, name);
            return { ...board, pages: board.pages.map((page) => (page.id === id ? { ...page, name: newName } : page)) };
          });
          print(data, `[board] renamed page ${name} to ${newName}`);
        } else throw new BoardUsageError('use: page add <name>, page remove <name> or page rename <name> <new name>');
        return 0;
      }
      case 'move': {
        const [file] = rest;
        const { page } = flags;
        if (!file || typeof page !== 'string') throw new BoardUsageError('a page file and --page are required');
        const data = await update((board) => moveToDesignBoardPage(board, new Set([fileItemId(board, file)]), pageId(board, page)));
        print(data, `[board] moved ${file} to ${page}`);
        return 0;
      }
      case 'write': {
        const { board, skipped } = parseDesignBoardText(readFileSync(0, 'utf8'));
        if (skipped > 0) throw new BoardUsageError(`the board has ${skipped} malformed or duplicate entries`);
        const expected = flags['expected-revision'];
        const data = await save(board, typeof expected === 'string' ? expected : null);
        print(data, `[board] wrote ${data.path} (${data.revision})`);
        return 0;
      }
      default:
        throw new BoardUsageError(`unknown subcommand: ${sub}`);
    }
  } catch (error) {
    console.error(`[board] ${error instanceof Error ? error.message : String(error)}`);
    if (!(error instanceof BoardUsageError)) return 1;
    console.error(BOARD_USAGE);
    return 2;
  }
}
