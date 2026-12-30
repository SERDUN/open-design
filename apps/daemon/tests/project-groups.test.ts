import Database from 'better-sqlite3';
import type { ProjectGroup } from '@open-design/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProjectGroupStore, migrateProjectGroups } from '../src/storage/project-group-store.js';

const alice = { workspaceId: 'studio', memberId: 'alice', allowLegacyPersonal: false };
const bob = { workspaceId: 'studio', memberId: 'bob', allowLegacyPersonal: false };
const local = { workspaceId: '', memberId: '', allowLegacyPersonal: false };
const games: ProjectGroup = { id: 'games', name: 'Games', projectIds: ['alias', 'halepa'], pinned: true, expanded: true };

let db: Database.Database;
beforeEach(() => {
  db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY);
    CREATE TABLE workspace_projects (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      workspace_id TEXT, created_by_workspace_member_id TEXT, visibility TEXT,
      resource_state TEXT, cloud_tombstoned_at INTEGER
    );
    INSERT INTO projects VALUES ('alias'), ('halepa'), ('montazhna'), ('team'), ('local-1'), ('legacy');
    INSERT INTO workspace_projects VALUES
      ('alias', 'studio', 'alice', 'personal', 'active', NULL),
      ('halepa', 'studio', 'alice', 'personal', 'active', NULL),
      ('montazhna', 'studio', 'bob', 'personal', 'active', NULL),
      ('team', 'studio', 'alice', 'team', 'active', NULL),
      ('legacy', 'studio', NULL, 'personal', 'active', NULL);
  `);
  migrateProjectGroups(db);
});
afterEach(() => db.close());

describe('personal project groups', () => {
  it('persists pin and expansion while keeping groups scoped to the owner', () => {
    const store = createProjectGroupStore(db);
    expect(store.replace(alice, { revision: 0, groups: [games] })).toEqual({ revision: 1, groups: [games] });
    const collapsed = { ...games, expanded: false };
    store.replace(alice, { revision: 1, groups: [collapsed] });
    expect(createProjectGroupStore(db).read(alice)).toEqual({ revision: 2, groups: [collapsed] });
    expect(store.read(bob)).toEqual({ revision: 0, groups: [] });
    expect(store.read(local)).toEqual({ revision: 0, groups: [] });
  });

  it('rejects shared and foreign projects, while allowing local projects in local groups', () => {
    const store = createProjectGroupStore(db);
    for (const project of ['team', 'local-1', 'montazhna']) {
      expect(store.replace(alice, { revision: 0, groups: [{ ...games, projectIds: [project] }] })).toBe('ineligible');
    }
    expect(store.replace(local, { revision: 0, groups: [{ ...games, projectIds: ['alias'] }] })).toBe('ineligible');
    expect(store.replace(local, { revision: 0, groups: [{ ...games, projectIds: ['local-1'] }] })).toMatchObject({ revision: 1 });
  });

  it('supports adopted personal projects only for their verified workspace owner', () => {
    const store = createProjectGroupStore(db);
    const catalog = { revision: 0, groups: [{ ...games, projectIds: ['legacy'] }] };
    expect(store.replace(alice, catalog)).toBe('ineligible');
    expect(store.replace({ ...alice, allowLegacyPersonal: true }, catalog)).toMatchObject({ revision: 1 });
    expect(store.read({ ...alice, allowLegacyPersonal: true }).groups[0]?.projectIds).toEqual(['legacy']);
    expect(store.read(alice).groups[0]?.projectIds).toEqual([]);
  });

  it('rejects stale writes and removes only memberships when their group or project is deleted', () => {
    const store = createProjectGroupStore(db);
    store.replace(alice, { revision: 0, groups: [games] });
    expect(store.replace(alice, { revision: 0, groups: [] })).toBe('conflict');
    db.prepare('DELETE FROM projects WHERE id = ?').run('alias');
    expect(store.read(alice).groups[0]?.projectIds).toEqual(['halepa']);
    expect(store.replace(alice, { revision: 1, groups: [] })).toEqual({ revision: 2, groups: [] });
    expect(db.prepare('SELECT id FROM projects WHERE id = ?').get('halepa')).toEqual({ id: 'halepa' });
  });
});
