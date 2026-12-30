import { useEffect, useRef, useState } from 'react';
import type { ProjectGroup, ProjectGroupCatalog, WorkspaceCollabContext } from '@open-design/contracts';
import { workspaceProjectHeaders } from './workspace-identity';

const EMPTY_GROUPS: ProjectGroup[] = [];
const ENDPOINT = '/api/project-groups';

export function saveProjectGroup(groups: ProjectGroup[], group: ProjectGroup): ProjectGroup[] {
  const members = new Set(group.projectIds);
  const updated = groups.map((item) => item.id === group.id
    ? { ...group, pinned: item.pinned, expanded: item.expanded }
    : { ...item, projectIds: item.projectIds.filter((id) => !members.has(id)) });
  return groups.some((item) => item.id === group.id) ? updated : [...updated, group];
}

export function useProjectGroups(context: WorkspaceCollabContext | null, enabled: boolean) {
  const scope = !enabled ? null : context ? JSON.stringify([context.workspaceId, context.workspaceMemberId]) : 'local';
  const [stored, setStored] = useState<{ scope: string; catalog: ProjectGroupCatalog } | null>(null);
  const [failedScope, setFailedScope] = useState<string | null>(null);
  const [pendingScope, setPendingScope] = useState<string | null>(null);
  const ownership = useRef({ scope, context });
  ownership.current = { scope, context };
  const inFlight = useRef<string | null>(null);

  function headers(): Record<string, string> {
    const source = ownership.current.context;
    return source ? Object.fromEntries(new Headers(workspaceProjectHeaders(source))) : {};
  }

  async function read(signal?: AbortSignal): Promise<ProjectGroupCatalog> {
    const response = await fetch(ENDPOINT, { headers: headers(), signal, cache: 'no-store' });
    if (!response.ok) throw new Error('Project groups could not be loaded');
    return response.json();
  }

  useEffect(() => {
    if (scope === null) return;
    const controller = new AbortController();
    void read(controller.signal).then((catalog) => {
      if (!controller.signal.aborted && ownership.current.scope === scope) setStored({ scope, catalog });
    }, () => {
      if (!controller.signal.aborted && ownership.current.scope === scope) setFailedScope(scope);
    });
    return () => controller.abort();
  }, [scope]);

  async function update(change: (groups: ProjectGroup[]) => ProjectGroup[]): Promise<boolean> {
    if (scope === null || stored?.scope !== scope || inFlight.current === scope) return false;
    inFlight.current = scope;
    setPendingScope(scope);
    setFailedScope(null);
    try {
      const response = await fetch(ENDPOINT, {
        method: 'PUT',
        headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: stored.catalog.revision, groups: change(stored.catalog.groups) }),
      });
      if (ownership.current.scope !== scope) return false;
      if (response.status === 409) {
        const catalog = await read();
        if (ownership.current.scope === scope) setStored({ scope, catalog });
      }
      if (!response.ok) throw new Error('Project groups could not be saved');
      const catalog: ProjectGroupCatalog = await response.json();
      if (ownership.current.scope !== scope) return false;
      setStored({ scope, catalog });
      return true;
    } catch {
      if (ownership.current.scope === scope) setFailedScope(scope);
      return false;
    } finally {
      if (inFlight.current === scope) inFlight.current = null;
      setPendingScope((pending) => pending === scope ? null : pending);
    }
  }

  return {
    enabled,
    ready: scope !== null && stored?.scope === scope,
    failed: scope !== null && failedScope === scope,
    pending: scope !== null && pendingScope === scope,
    groups: stored?.scope === scope ? stored.catalog.groups : EMPTY_GROUPS,
    update,
  };
}

export type ProjectGroups = ReturnType<typeof useProjectGroups>;
