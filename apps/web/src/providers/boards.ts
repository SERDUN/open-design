import type {
  DesignBoardDocument,
  DesignBoardResponse,
  DesignBoardStartResponse,
  SaveDesignBoardRequest,
  SaveDesignBoardResponse,
  WorkspaceCollabContext,
} from '@open-design/contracts';
import { workspaceProjectHeaders } from '../collab/workspace-identity';

export class BoardRequestError extends Error {
  constructor(readonly status: number) {
    super(`board request failed with status ${status}`);
    this.name = 'BoardRequestError';
  }
}

async function boardRequest<T>(
  url: string,
  workspaceContext: WorkspaceCollabContext | null | undefined,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(url, {
    ...init,
    cache: 'no-store',
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(workspaceContext ? workspaceProjectHeaders(workspaceContext) : {}),
    },
  });
  if (!response.ok) throw new BoardRequestError(response.status);
  return await response.json() as T;
}

export function fetchDesignBoard(
  projectId: string,
  path: string,
  workspaceContext?: WorkspaceCollabContext | null,
): Promise<DesignBoardResponse> {
  return boardRequest(
    `/api/projects/${encodeURIComponent(projectId)}/board?path=${encodeURIComponent(path)}`,
    workspaceContext,
  );
}

/** What a new board starts with, or how a Claude Design canvas lays the project out. */
export function fetchDesignBoardStart(
  projectId: string,
  canvas: string | null,
  workspaceContext?: WorkspaceCollabContext | null,
): Promise<DesignBoardStartResponse> {
  const query = canvas ? `?canvas=${encodeURIComponent(canvas)}` : '';
  return boardRequest(`/api/projects/${encodeURIComponent(projectId)}/board/start${query}`, workspaceContext);
}

export function saveDesignBoard(
  projectId: string,
  path: string,
  board: DesignBoardDocument,
  expectedRevision: string | null,
  workspaceContext?: WorkspaceCollabContext | null,
): Promise<SaveDesignBoardResponse> {
  const body: SaveDesignBoardRequest = { path, board, expectedRevision };
  return boardRequest(`/api/projects/${encodeURIComponent(projectId)}/board`, workspaceContext, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}
