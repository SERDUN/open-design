import type Database from 'better-sqlite3';
import type { ProjectGroup, ProjectGroupCatalog } from '@open-design/contracts';

export interface ProjectGroupOwner {
  workspaceId: string;
  memberId: string;
  allowLegacyPersonal: boolean;
}

export function migrateProjectGroups(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_group_catalogs (
      scope TEXT PRIMARY KEY,
      revision INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS project_groups (
      scope TEXT NOT NULL REFERENCES project_group_catalogs(scope) ON DELETE CASCADE,
      id TEXT NOT NULL,
      name TEXT NOT NULL,
      position INTEGER NOT NULL,
      pinned INTEGER NOT NULL,
      expanded INTEGER NOT NULL,
      PRIMARY KEY (scope, id)
    );
    CREATE TABLE IF NOT EXISTS project_group_members (
      scope TEXT NOT NULL,
      group_id TEXT NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      PRIMARY KEY (scope, project_id),
      FOREIGN KEY (scope, group_id) REFERENCES project_groups(scope, id) ON DELETE CASCADE
    );
  `);
}

interface ProjectGroupStore {
  read(owner: ProjectGroupOwner): ProjectGroupCatalog;
  replace(owner: ProjectGroupOwner, catalog: ProjectGroupCatalog): ProjectGroupCatalog | 'conflict' | 'ineligible';
}

export function createProjectGroupStore(db: Database.Database): ProjectGroupStore {
  const getRevision = db.prepare('SELECT revision FROM project_group_catalogs WHERE scope = ?');
  const getGroups = db.prepare('SELECT id, name, pinned, expanded FROM project_groups WHERE scope = ? ORDER BY position');
  const personalProject = `((@workspaceId = '' AND p.project_id IS NULL)
    OR (p.workspace_id = @workspaceId AND p.visibility = 'personal'
      AND p.resource_state != 'deleted' AND p.cloud_tombstoned_at IS NULL
      AND (p.created_by_workspace_member_id = @memberId
        OR (@allowLegacyPersonal = 1 AND p.created_by_workspace_member_id IS NULL))))`;
  const getMembers = db.prepare(`
    SELECT m.group_id AS groupId, m.project_id AS projectId
    FROM project_group_members m LEFT JOIN workspace_projects p ON p.project_id = m.project_id
    WHERE m.scope = @scope AND ${personalProject}
  `);
  const isEligible = db.prepare(`
    SELECT 1 FROM projects x LEFT JOIN workspace_projects p ON p.project_id = x.id
    WHERE x.id = @projectId AND ${personalProject}
  `);
  const advanceRevision = db.prepare(`INSERT INTO project_group_catalogs (scope, revision) VALUES (?, ?)
    ON CONFLICT(scope) DO UPDATE SET revision = excluded.revision`);
  const deleteGroups = db.prepare('DELETE FROM project_groups WHERE scope = ?');
  const insertGroup = db.prepare('INSERT INTO project_groups (scope, id, name, position, pinned, expanded) VALUES (?, ?, ?, ?, ?, ?)');
  const insertMember = db.prepare('INSERT INTO project_group_members (scope, group_id, project_id) VALUES (?, ?, ?)');
  const scopeFor = (owner: ProjectGroupOwner) => JSON.stringify([owner.workspaceId, owner.memberId]);
  const parameters = (owner: ProjectGroupOwner) => ({
    ...owner, allowLegacyPersonal: Number(owner.allowLegacyPersonal),
  });
  const revisionFor = (scope: string) => (getRevision.get(scope) as { revision: number } | undefined)?.revision ?? 0;

  const read = db.transaction((owner: ProjectGroupOwner): ProjectGroupCatalog => {
    const scope = scopeFor(owner);
    const groups = (getGroups.all(scope) as Array<Pick<ProjectGroup, 'id' | 'name'> & { pinned: number; expanded: number }>).map(({ id, name, pinned, expanded }) => ({
      id, name, pinned: Boolean(pinned), expanded: Boolean(expanded), projectIds: [] as string[],
    }));
    const indexed = new Map(groups.map((group) => [group.id, group]));
    for (const member of getMembers.all({ scope, ...parameters(owner) }) as { groupId: string; projectId: string }[]) {
      indexed.get(member.groupId)?.projectIds.push(member.projectId);
    }
    return { revision: revisionFor(scope), groups };
  });

  const replace = db.transaction((owner: ProjectGroupOwner, catalog: ProjectGroupCatalog) => {
    const scope = scopeFor(owner);
    if (revisionFor(scope) !== catalog.revision) return 'conflict' as const;
    if (catalog.groups.some((group) => group.projectIds.some((projectId) => !isEligible.get({ ...parameters(owner), projectId })))) {
      return 'ineligible' as const;
    }
    const revision = catalog.revision + 1;
    advanceRevision.run(scope, revision);
    deleteGroups.run(scope);
    for (const [position, group] of catalog.groups.entries()) {
      insertGroup.run(scope, group.id, group.name, position, Number(group.pinned), Number(group.expanded));
      for (const projectId of group.projectIds) insertMember.run(scope, group.id, projectId);
    }
    return { revision, groups: catalog.groups };
  });

  return { read, replace: replace.immediate };
}
