import { cleanBoardAssetName } from '../../../../shared/design-board-files';
import { designRoutes, type DesignFile, type DesignProject, type DesignProjectDetail } from '../../../../shared/design-project';
import { DesignApiError, designClient, makeRequestId } from '../../design/designClient';

/** A project file as the board sees it. */
export interface ProjectFile {
  name: string;
  kind: DesignFile['kind'];
  size: number;
  /** Changes whenever the content does. */
  version: string;
}

export function boardProjectFiles(project: DesignProjectDetail): ProjectFile[] {
  return project.files.map(file => ({ name: file.path, kind: file.kind, size: file.size, version: file.sha256.slice(0, 16) }));
}

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

export function projectRawUrl(projectId: string, file: string): string {
  return designRoutes.raw(projectId, encodePath(file));
}

export function versionedUrl(url: string, query: string): string {
  return `${url}${url.includes('?') ? '&' : '?'}${query}`;
}

export async function fetchProjectFileText(projectId: string, file: string): Promise<string | null> {
  try {
    const response = await fetch(projectRawUrl(projectId, file), { cache: 'no-store' });
    return response.ok ? await response.text() : null;
  } catch {
    return null;
  }
}

/** Where a page's own relative addresses lead from. */
export function projectBaseHref(projectId: string, file: string): string {
  return new URL('.', new URL(projectRawUrl(projectId, file), window.location.href)).href;
}

export function projectImageUrl(projectId: string, page: string, src: string): string {
  return new URL(src, projectBaseHref(projectId, page)).href;
}

const MAX_ATTEMPTS = 4;

/**
 * A change to the project as it is right now. The board checks the one page it
 * changes itself, so work on other files must not stand in its way.
 */
async function onCurrentRevision<T>(projectId: string, change: (revision: string) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    const { revision } = await designClient.getState(projectId);
    try {
      return await change(revision);
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS || !(error instanceof DesignApiError) || error.code !== 'VERSION_CONFLICT') throw error;
    }
  }
}

export async function writeProjectTextFile(projectId: string, name: string, content: string, summary?: string): Promise<{ name: string } | null> {
  try {
    await onCurrentRevision(projectId, expectedRevision => designClient.writeFiles(projectId, {
      expectedRevision,
      files: [{ path: name, content }],
      summary: summary ?? name,
    }));
    return { name };
  } catch {
    return null;
  }
}

/** Put a picture into the project. Resolves with the path it was stored under. */
export async function uploadProjectImage(projectId: string, image: File): Promise<string | null> {
  try {
    const { path } = await onCurrentRevision(projectId, async revision => {
      const query = new URLSearchParams({ name: cleanBoardAssetName(image.name), revision, requestId: makeRequestId('board-image') });
      const response = await fetch(`${designRoutes.boardImage(projectId)}?${query}`, { method: 'POST', body: image });
      const body = await response.json().catch(() => null) as { path?: string; error?: { code?: string; message?: string } } | null;
      if (!response.ok || !body?.path) throw new DesignApiError(body?.error?.code ?? 'REQUEST_FAILED', body?.error?.message ?? '', response.status);
      return { path: body.path };
    });
    return path;
  } catch {
    return null;
  }
}

/** Hand a file to the person. */
export function downloadFile(name: string, content: Blob): void {
  const url = URL.createObjectURL(content);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadProjectArchive(projectId: string): Promise<boolean> {
  try {
    await designClient.downloadExport(projectId, { format: 'open-design' });
    return true;
  } catch {
    return false;
  }
}

export async function listProjects(): Promise<DesignProject[]> {
  try {
    return (await designClient.listProjects()).projects;
  } catch {
    return [];
  }
}
