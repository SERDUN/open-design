// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ProjectGroupCatalog, WorkspaceCollabContext } from '@open-design/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { useProjectGroups } from '../../src/collab/useProjectGroups';
import { PinnedProjectGroups } from '../../src/components/ProjectGroupControls';
import { RecentProjectsStrip } from '../../src/components/RecentProjectsStrip';
import type { Project } from '../../src/types';

vi.mock('../../src/providers/registry', () => ({
  fetchProjectFileText: vi.fn(async () => null),
  fetchProjectFiles: vi.fn(async () => []),
  projectFileUrl: (id: string, file: string) => `/api/projects/${id}/files/${file}`,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function project(id: string, name: string): Project {
  return { id, name, createdAt: 1, updatedAt: 2, skillId: null, designSystemId: null, status: { value: 'not_started' } };
}

it('separates other projects and restores a pinned group with its expanded state', async () => {
  const context = {
    workspaceId: 'ws-personal', workspaceMemberId: 'member', workspaceType: 'personal', role: 'owner',
    memberStatus: 'active', lifecycleState: 'active', permissions: { canShareProjects: true, canWriteSyncedFiles: true },
  } as WorkspaceCollabContext;
  let saved: ProjectGroupCatalog = { revision: 0, groups: [] };
  vi.stubGlobal('fetch', vi.fn(async (url, init?: RequestInit) => {
    if (url !== '/api/project-groups') return Response.json([]);
    // The app fetch wrapper merges request headers as a plain object.
    const headers = new Headers({ ...init?.headers });
    expect(headers.get('x-od-workspace-id')).toBe('ws-personal');
    expect(headers.get('x-od-workspace-member-id')).toBe('member');
    if (init?.method === 'PUT') {
      expect(headers.get('content-type')).toBe('application/json');
      const body: ProjectGroupCatalog = JSON.parse(String(init.body));
      expect(body.revision).toBe(saved.revision);
      saved = { ...body, revision: body.revision + 1 };
    }
    return Response.json(saved);
  }));
  const projects = [project('alias', 'Alias'), project('montazhna', 'Montazhna')];
  const open = vi.fn();
  function Catalog() {
    const catalog = useProjectGroups(context, true);
    return <>
      <nav aria-label="Pinned">
        <PinnedProjectGroups catalog={catalog} projects={projects} onOpen={open} />
      </nav>
      <RecentProjectsStrip heading="All projects" space="drafts" projects={projects} projectGroups={catalog} onOpen={open} />
    </>;
  }
  const root = render(<Catalog />);
  fireEvent.click(await screen.findByRole('button', { name: 'New group' }));
  const form = within(screen.getByRole('dialog', { name: 'New group' }));
  fireEvent.change(form.getByRole('textbox', { name: 'Group name' }), { target: { value: 'Baydyk' } });
  fireEvent.click(form.getByRole('checkbox', { name: 'Alias' }));
  fireEvent.click(form.getByRole('button', { name: 'OK' }));

  await screen.findByRole('button', { name: 'Pin to sidebar' });
  expect(saved.groups[0]?.projectIds).toEqual(['alias']);
  expect(screen.queryByText('Montazhna')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Ungrouped' }));
  expect(screen.queryByText('Alias')).toBeNull();
  expect(screen.getByText('Montazhna')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Baydyk' }));
  fireEvent.click(screen.getByRole('button', { name: 'Pin to sidebar' }));
  const rail = within(screen.getByRole('navigation', { name: 'Pinned' }));
  fireEvent.click(await rail.findByRole('button', { name: 'Alias' }));
  expect(open).toHaveBeenCalledWith('alias');
  expect(rail.queryByRole('button', { name: 'Montazhna' })).toBeNull();
  fireEvent.click(rail.getByRole('button', { name: 'Baydyk', expanded: true }));
  await rail.findByRole('button', { name: 'Baydyk', expanded: false });
  expect(saved.groups[0]?.expanded).toBe(false);

  root.unmount();
  render(<Catalog />);
  const restoredRail = within(screen.getByRole('navigation', { name: 'Pinned' }));
  fireEvent.click(await restoredRail.findByRole('button', { name: 'Baydyk', expanded: false }));
  await waitFor(() => expect(restoredRail.getByRole('button', { name: 'Alias' })).toBeTruthy());
});
