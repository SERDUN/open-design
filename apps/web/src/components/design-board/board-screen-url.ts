import type { WorkspaceCollabContext } from '@open-design/contracts';
import { appendResourceQuery } from '../../collab/workspace-identity';
import { projectRawUrl } from '../../providers/registry';

/** Same isolation as the file preview: scripts run, but in an opaque origin. */
export const BOARD_SCREEN_SANDBOX = 'allow-scripts';

/**
 * The guards keep one page from taking the canvas down: storage shim, no focus
 * stealing, no redirect loop. `snapshot` lets the board take its picture and
 * `selection` answers the comment tool; both sleep until asked.
 */
const BRIDGES = ['sandbox', 'focus', 'redirect', 'snapshot', 'selection'].map((name) => `odPreviewBridge=${name}`).join('&');

export function boardScreenUrl(
  projectId: string,
  file: string,
  version: string,
  workspaceContext?: WorkspaceCollabContext | null,
): string {
  return appendResourceQuery(
    projectRawUrl(projectId, file, workspaceContext),
    `v=${encodeURIComponent(version)}&${BRIDGES}`,
  );
}
