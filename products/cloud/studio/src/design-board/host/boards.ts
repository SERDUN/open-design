import type {
  DesignBoardDocument,
  DesignBoardResponse,
  DesignBoardStartResponse,
  SaveDesignBoardRequest,
  SaveDesignBoardResponse,
} from '../../../../shared/design-board';
import { designRoutes } from '../../../../shared/design-project';

export class BoardRequestError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`board request failed with status ${status}`);
    this.name = 'BoardRequestError';
    this.status = status;
  }
}

async function boardRequest<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {
    ...init,
    cache: 'no-store',
    headers: init.body ? { 'Content-Type': 'application/json' } : {},
  });
  if (!response.ok) throw new BoardRequestError(response.status);
  return await response.json() as T;
}

export function fetchDesignBoard(projectId: string, path: string): Promise<DesignBoardResponse> {
  return boardRequest(`${designRoutes.board(projectId)}?path=${encodeURIComponent(path)}`);
}

/** What a new board starts with, or how a Claude Design canvas lays the project out. */
export function fetchDesignBoardStart(projectId: string, canvas: string | null): Promise<DesignBoardStartResponse> {
  return boardRequest(`${designRoutes.boardStart(projectId)}${canvas ? `?canvas=${encodeURIComponent(canvas)}` : ''}`);
}

export function saveDesignBoard(
  projectId: string,
  path: string,
  board: DesignBoardDocument,
  expectedRevision: string | null,
): Promise<SaveDesignBoardResponse> {
  const body: SaveDesignBoardRequest = { path, board, expectedRevision };
  return boardRequest(designRoutes.board(projectId), { method: 'PUT', body: JSON.stringify(body) });
}
