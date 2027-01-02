import { designRoutes, type DesignFile, type DesignProjectDetail } from '../../../../shared/design-project';
import { DesignApiError, designClient } from '../../design/designClient';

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

