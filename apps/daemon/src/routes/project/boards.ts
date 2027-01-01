import { createHash } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import {
  DesignBoardParseError,
  isDesignBoardFileName,
  parseDesignBoard,
  parseDesignBoardText,
  renameDesignBoardFile,
  serializeDesignBoard,
  type DesignBoardResponse,
  type DesignBoardStartResponse,
  type ProjectLinksResponse,
  type DesignBoardsResponse,
  type DesignBoardSummary,
  type ProjectFile,
  type SaveDesignBoardResponse,
} from '@open-design/contracts';
import { brokenPageLinks } from '../../design/page-links.js';
import { startDesignBoard } from '../../design/board-start.js';
import type { PublicFileMutations } from '../../collab/public-file-mutations.js';
import { publicFileMutationHandler } from '../public-file-mutation-handler.js';

interface BoardProject {
  id: string;
  metadata?: unknown;
}

interface BoardFileStore {
  list: (project: BoardProject) => Promise<ProjectFile[]>;
  read: (project: BoardProject, path: string) => Promise<{ buffer: Buffer; name: string }>;
  write: (project: BoardProject, path: string, content: string) => Promise<ProjectFile>;
}

export interface RegisterProjectBoardRoutesDeps {
  publicFileMutations?: PublicFileMutations | undefined;
  sendApiError: (res: Response, status: number, code: any, message: string) => unknown;
  getProject: (projectId: string) => BoardProject | null | undefined;
  /** Each gate answers the request itself when it returns false. */
  authorizeRead: (req: Request, res: Response, projectId: string) => Promise<boolean>;
  authorizeWrite: (req: Request, res: Response, projectId: string) => Promise<boolean>;
  sanitizePath: (path: string) => string;
  files: BoardFileStore;
}

export function designBoardRevision(content: Buffer | string): string {
  return createHash('sha256').update(content).digest('hex').slice(0, 32);
}

function isMissingFile(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';
}

/**
 * Serializes the compare-and-write of one board. Without it, two saves could
 * both read the same revision, both pass the check, and the second would
 * silently erase the first.
 */
const boardLocks = new Map<string, Promise<unknown>>();
async function withBoardLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = boardLocks.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(task);
  boardLocks.set(key, current);
  try {
    return await current;
  } finally {
    if (boardLocks.get(key) === current) boardLocks.delete(key);
  }
}

/**
 * Keep every board pointing at a file after the file is renamed. A board that
 * cannot be read is left exactly as it is.
 */
export async function renameFileOnBoards(
  files: BoardFileStore,
  project: BoardProject,
  from: string,
  to: string,
): Promise<void> {
  const boards = (await files.list(project)).filter((file) => isDesignBoardFileName(file.name));
  for (const { name } of boards) {
    await withBoardLock(`${project.id}:${name}`, async () => {
      try {
        const { board, skipped } = parseDesignBoardText((await files.read(project, name)).buffer.toString('utf8'));
        const next = renameDesignBoardFile(board, from, to);
        if (next !== board && skipped === 0) await files.write(project, name, serializeDesignBoard(next));
      } catch (error) {
        console.warn('[boards] could not follow a file rename', name, error);
      }
    });
  }
}

export function registerProjectBoardRoutes(app: Express, deps: RegisterProjectBoardRoutesDeps): void {
  const { sendApiError, files } = deps;

  function boardPath(value: unknown): string | null {
    if (typeof value !== 'string' || !isDesignBoardFileName(value)) return null;
    try {
      const path = deps.sanitizePath(value);
      return isDesignBoardFileName(path) ? path : null;
    } catch {
      return null;
    }
  }

  function sendBoardError(res: Response, error: unknown): void {
    if (isMissingFile(error)) sendApiError(res, 404, 'FILE_NOT_FOUND', 'board not found');
    else if (error instanceof DesignBoardParseError) sendApiError(res, 422, 'VALIDATION_FAILED', error.message);
    else sendApiError(res, 400, 'BAD_REQUEST', error instanceof Error ? error.message : String(error));
  }

  app.get('/api/projects/:id/boards', async (req, res) => {
    try {
      const project = deps.getProject(req.params.id);
      if (!project) return void sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      if (!await deps.authorizeRead(req, res, project.id)) return;
      const boards: DesignBoardSummary[] = [];
      for (const file of await files.list(project)) {
        if (!isDesignBoardFileName(file.name)) continue;
        try {
          const { board } = parseDesignBoardText((await files.read(project, file.name)).buffer.toString('utf8'));
          const screenCount = board.items.filter((item) => item.type === 'screen').length;
          boards.push({ path: file.name, mtime: file.mtime, screenCount });
        } catch {
          boards.push({ path: file.name, mtime: file.mtime, screenCount: 0, invalid: true });
        }
      }
      const body: DesignBoardsResponse = { boards };
      res.json(body);
    } catch (error) {
      sendBoardError(res, error);
    }
  });

  app.get('/api/projects/:id/board', async (req, res) => {
    try {
      const project = deps.getProject(req.params.id);
      if (!project) return void sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      if (!await deps.authorizeRead(req, res, project.id)) return;
      const path = boardPath(req.query.path);
      if (!path) return void sendApiError(res, 400, 'BAD_REQUEST', 'path must name a .board.json file');
      const { buffer } = await files.read(project, path);
      const { board, skipped } = parseDesignBoardText(buffer.toString('utf8'));
      const body: DesignBoardResponse = { path, board, revision: designBoardRevision(buffer), skipped };
      res.setHeader('Cache-Control', 'no-store');
      res.json(body);
    } catch (error) {
      sendBoardError(res, error);
    }
  });

  app.get('/api/projects/:id/links', async (req, res) => {
    try {
      const project = deps.getProject(req.params.id);
      if (!project) return void sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      if (!await deps.authorizeRead(req, res, project.id)) return;
      const body: ProjectLinksResponse = {
        broken: await brokenPageLinks(
          (await files.list(project)).map((file) => file.name),
          async (name) => (await files.read(project, name)).buffer.toString('utf8'),
        ),
      };
      res.setHeader('Cache-Control', 'no-store');
      res.json(body);
    } catch (error) {
      sendBoardError(res, error);
    }
  });

  app.get('/api/projects/:id/board/start', async (req, res) => {
    try {
      const project = deps.getProject(req.params.id);
      if (!project) return void sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      if (!await deps.authorizeRead(req, res, project.id)) return;
      const body: DesignBoardStartResponse = await startDesignBoard(
        (await files.list(project)).map((file) => file.name),
        async (name) => (await files.read(project, name)).buffer.toString('utf8'),
        typeof req.query.canvas === 'string' ? req.query.canvas : undefined,
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json(body);
    } catch (error) {
      sendBoardError(res, error);
    }
  });

  app.put('/api/projects/:id/board', publicFileMutationHandler(deps.publicFileMutations, async (req, res) => {
    try {
      const project = deps.getProject(String(req.params.id ?? ''));
      if (!project) return void sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      if (!await deps.authorizeWrite(req, res, project.id)) return;
      const path = boardPath(req.body?.path);
      if (!path) return void sendApiError(res, 400, 'BAD_REQUEST', 'path must name a .board.json file');
      const expected: unknown = req.body?.expectedRevision;
      if (expected !== null && typeof expected !== 'string') {
        return void sendApiError(res, 400, 'BAD_REQUEST', 'expectedRevision must be a revision or null');
      }
      const { board, skipped } = parseDesignBoard(req.body?.board);
      if (skipped > 0) {
        return void sendApiError(res, 422, 'VALIDATION_FAILED', `board has ${skipped} malformed or duplicate entries`);
      }
      await withBoardLock(`${project.id}:${path}`, async () => {
        const stored = await files.read(project, path).then(
          (file) => designBoardRevision(file.buffer),
          (error: unknown) => {
            if (isMissingFile(error)) return null;
            throw error;
          },
        );
        if (stored !== expected) {
          return void sendApiError(res, 409, 'CONFLICT', 'the board changed since it was read');
        }
        const content = serializeDesignBoard(board);
        const file = await files.write(project, path, content);
        const body: SaveDesignBoardResponse = { path, board, revision: designBoardRevision(content), file };
        res.json(body);
      });
    } catch (error) {
      sendBoardError(res, error);
    }
  }));
}
