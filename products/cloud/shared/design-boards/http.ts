import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import {
  DesignBoardParseError,
  isDesignBoardFileName,
  parseDesignBoard,
  parseDesignBoardText,
  serializeDesignBoard,
  type DesignBoardResponse,
  type ProjectLinksResponse,
  type SaveDesignBoardResponse,
} from '../design-board.ts';
import { brokenPageLinks } from './page-links.ts';
import { startDesignBoard } from './start.ts';

/** The parts of the design service that boards need. */
export interface BoardProjects {
  /** Every file of a project that is not in Trash. */
  filePaths(id: string): Promise<string[]>;
  readRawFile(id: string, path: string): Promise<{ body: Buffer }>;
  /** Writes one file without a version. `next` sees what is stored now, under the project lock. */
  saveLayout(id: string, path: string, next: (stored: Buffer | null) => Buffer): Promise<void>;
  importBinaryFile(id: string, input: { requestId: string; expectedRevision: string; sourcePath: string; bytes: Buffer; name: string; source: 'manual' }): Promise<{ path: string }>;
}

export class BoardError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'BoardError';
    this.status = status;
    this.code = code;
  }
}

const MAX_BOARD_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;

export function designBoardRevision(content: Buffer | string): string {
  return createHash('sha256').update(content).digest('hex').slice(0, 32);
}

function boardPath(value: unknown): string {
  if (typeof value !== 'string' || !isDesignBoardFileName(value)) {
    throw new BoardError(400, 'INVALID_ARGUMENT', 'path must name a .board.json file');
  }
  return value;
}

/** A board that cannot be read is the caller's problem to see, not a server fault. */
function parsed<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof DesignBoardParseError) throw new BoardError(400, 'INVALID_ARGUMENT', error.message);
    throw error;
  }
}

async function readBytes(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new BoardError(400, 'INVALID_ARGUMENT', 'The picture is too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Answers the board routes of a project; null leaves the request to the other design routes. */
export async function designBoardRequest(
  projects: BoardProjects,
  req: IncomingMessage,
  sub: string,
  query: URLSearchParams,
  readJson: (req: IncomingMessage, limit?: number) => Promise<unknown>,
): Promise<unknown | null> {
  const match = /^projects\/([^/]+)\/(board|board\/start|board\/image|links)$/.exec(sub);
  if (!match) return null;
  const [, id, action] = match;
  const readText = async (path: string) => (await projects.readRawFile(id, path)).body.toString('utf8');

  if (action === 'board' && req.method === 'GET') {
    const path = boardPath(query.get('path'));
    const { body } = await projects.readRawFile(id, path);
    const { board, skipped } = parsed(() => parseDesignBoardText(body.toString('utf8')));
    return { path, board, revision: designBoardRevision(body), skipped } satisfies DesignBoardResponse;
  }
  if (action === 'board' && req.method === 'PUT') {
    const input = await readJson(req, MAX_BOARD_BYTES) as { path?: unknown; board?: unknown; expectedRevision?: unknown } | null;
    const path = boardPath(input?.path);
    const expected = input?.expectedRevision;
    if (expected !== null && typeof expected !== 'string') {
      throw new BoardError(400, 'INVALID_ARGUMENT', 'expectedRevision must be a revision or null');
    }
    const { board, skipped } = parsed(() => parseDesignBoard(input?.board));
    if (skipped > 0) throw new BoardError(400, 'INVALID_ARGUMENT', `board has ${skipped} malformed or duplicate entries`);
    const content = Buffer.from(serializeDesignBoard(board), 'utf8');
    await projects.saveLayout(id, path, stored => {
      if ((stored && designBoardRevision(stored)) !== expected) {
        throw new BoardError(409, 'VERSION_CONFLICT', 'the board changed since it was read');
      }
      return content;
    });
    return { path, board, revision: designBoardRevision(content) } satisfies SaveDesignBoardResponse;
  }
  if (action === 'board/start' && req.method === 'GET') {
    const names = await projects.filePaths(id);
    try {
      return await startDesignBoard(names, readText, query.get('canvas') ?? undefined);
    } catch (error) {
      if (error instanceof DesignBoardParseError) throw new BoardError(400, 'INVALID_ARGUMENT', error.message);
      throw error;
    }
  }
  if (action === 'board/image' && req.method === 'POST') {
    const name = query.get('name') ?? '';
    const bytes = await readBytes(req, MAX_IMAGE_BYTES);
    const { path } = await projects.importBinaryFile(id, {
      requestId: query.get('requestId') ?? '', expectedRevision: query.get('revision') ?? '',
      sourcePath: name, name: name.replace(/\.[^.]+$/, ''), bytes, source: 'manual',
    });
    return { path };
  }
  if (action === 'links' && req.method === 'GET') {
    return { broken: await brokenPageLinks(await projects.filePaths(id), readText) } satisfies ProjectLinksResponse;
  }
  return null;
}
