import type { Express, Request } from 'express';
import { createApiError, createApiErrorResponse, type ProjectGroup, type ProjectGroupCatalog, type WorkspaceCollabContext } from '@open-design/contracts';
import { workspaceResourceContextFromRequest } from '../../collab/workspace-resource-mutation.js';
import type { RouteDeps } from '../../server-context.js';
import { createProjectGroupStore, type ProjectGroupOwner } from '../../storage/project-group-store.js';

export interface RegisterProjectGroupRoutesDeps extends RouteDeps<'db'> {
  verify: (request: Request) => Promise<{ ok: boolean; context?: WorkspaceCollabContext }>;
}

function parseCatalog(value: unknown): ProjectGroupCatalog | null {
  const body = value as { revision?: unknown; groups?: unknown } | null;
  if (!body || typeof body.revision !== 'number' || !Number.isSafeInteger(body.revision)
    || body.revision < 0 || !Array.isArray(body.groups)) return null;
  const ids = new Set<string>();
  const names = new Set<string>();
  const projects = new Set<string>();
  const groups: ProjectGroup[] = [];
  for (const value of body.groups as Partial<ProjectGroup>[]) {
    if (!value || typeof value.id !== 'string' || value.id.length === 0 || value.id.length > 128
      || typeof value.name !== 'string' || !value.name.trim() || value.name.trim().length > 80
      || typeof value.pinned !== 'boolean' || typeof value.expanded !== 'boolean' || !Array.isArray(value.projectIds)) return null;
    const name = value.name.trim();
    if (ids.has(value.id) || names.has(name.toLowerCase())) return null;
    ids.add(value.id);
    names.add(name.toLowerCase());
    for (const id of value.projectIds) {
      if (typeof id !== 'string' || !id || projects.has(id)) return null;
      projects.add(id);
    }
    groups.push({ id: value.id, name, pinned: value.pinned, expanded: value.expanded, projectIds: value.projectIds });
  }
  return { revision: body.revision, groups };
}

export function registerProjectGroupRoutes(app: Express, deps: RegisterProjectGroupRoutesDeps): void {
  const store = createProjectGroupStore(deps.db);
  async function owner(request: Request): Promise<ProjectGroupOwner | null> {
    const scope = workspaceResourceContextFromRequest(request);
    if (scope === null) return { workspaceId: '', memberId: '', allowLegacyPersonal: false };
    if (scope === 'missing') return null;
    const verified = await deps.verify(request);
    if (!verified.ok || !verified.context) return null;
    const context = verified.context;
    return {
      workspaceId: context.workspaceId,
      memberId: context.workspaceMemberId,
      allowLegacyPersonal: context.workspaceType === 'personal' && context.role === 'owner',
    };
  }

  app.get('/api/project-groups', async (req, res) => {
    const scope = await owner(req);
    if (!scope) return res.status(403).json(createApiErrorResponse(createApiError('FORBIDDEN', 'Workspace access denied')));
    return res.json(store.read(scope));
  });

  app.put('/api/project-groups', async (req, res) => {
    const scope = await owner(req);
    if (!scope) return res.status(403).json(createApiErrorResponse(createApiError('FORBIDDEN', 'Workspace access denied')));
    const catalog = parseCatalog(req.body);
    if (!catalog) return res.status(400).json(createApiErrorResponse(createApiError('BAD_REQUEST', 'Invalid project groups')));
    const result = store.replace(scope, catalog);
    if (result === 'conflict' || result === 'ineligible') {
      return res.status(409).json(createApiErrorResponse(createApiError('CONFLICT', 'Project catalog changed. Reload and retry.')));
    }
    return res.json(result);
  });
}
