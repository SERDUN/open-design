import { expect, test } from '@/playwright/suite';
import type { Locator, Page } from '@playwright/test';
import { AMR_PERSONAL_WORKSPACE_ITEM, mockAmrPersonalWorkspace } from '@/playwright/amr';
import { ensureRailOpen } from '@/playwright/rail';
import { T } from '@/timeouts';
import {
  captureVisual,
  configureVisualPage,
  gotoVisualHome,
  mockSignedInVelaAccount,
  waitForVisualFonts,
  type VisualProject,
} from '@/playwright/visual';

const RAIL_PROJECTS: VisualProject[] = Array.from({ length: 24 }, (_, index) => {
  const ordinal = String(index + 1).padStart(2, '0');
  return {
    id: `visual-rail-project-${ordinal}`,
    name: `Rail project ${ordinal}`,
    skillId: null,
    designSystemId: null,
    createdAt: 1_700_000_000_000 + index * 1_000,
    updatedAt: 1_700_000_500_000 - index * 1_000,
    metadata: {},
  } as VisualProject;
});

async function expectInsideViewport(page: Page, locator: Locator): Promise<void> {
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  await expect.poll(async () => {
    const box = await locator.boundingBox();
    if (!box || !viewport) return null;
    return {
      left: Math.max(0, -box.x),
      top: Math.max(0, -box.y),
      right: Math.max(0, box.x + box.width - (viewport.width + 1)),
      bottom: Math.max(0, box.y + box.height - (viewport.height + 1)),
    };
  }).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
}

/** The element under the locator's centre is the locator itself (or a child
 *  of it): nothing that overflowed the rail is lying over the control. */
async function expectHitTargetIsSelf(locator: Locator): Promise<void> {
  await expect.poll(() => locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return hit !== null && (hit === element || element.contains(hit));
  })).toBe(true);
}

/** A workspace-bound Home lists projects through the workspace-scoped
 *  catalog (`GET /api/workspaces/:id/projects?view=drafts`), not the unscoped
 *  `/api/projects` the visual fixture already answers; wrap the same rows in
 *  the summary shape that read returns. */
async function mockWorkspaceProjectList(page: Page, projects: readonly VisualProject[]): Promise<void> {
  const summaries = projects.map((project) => ({
    ...project,
    workspaceId: AMR_PERSONAL_WORKSPACE_ITEM.workspaceId,
    visibility: 'personal',
    resourceState: 'active',
    createdByWorkspaceMemberId: AMR_PERSONAL_WORKSPACE_ITEM.workspaceMemberId,
    updatedByWorkspaceMemberId: AMR_PERSONAL_WORKSPACE_ITEM.workspaceMemberId,
    resourceHubResourceId: null,
    cloudTombstonedAt: null,
    syncState: 'local_only',
    currentUserAccess: {
      canOpen: true,
      canRename: true,
      canDelete: true,
      canDuplicate: true,
      canMoveToTeam: true,
      canMoveToPersonal: false,
      canExport: true,
      canSendTo: true,
      canRestoreVersion: true,
    },
    project,
  }));
  await page.route('**/api/workspaces/*/projects**', async (route) => {
    const request = route.request();
    if (request.method() !== 'GET' || !new URL(request.url()).pathname.endsWith('/projects')) {
      await route.fallback();
      return;
    }
    await route.fulfill({ json: { projects: summaries } });
  });
}

async function openRailWithProjects(page: Page): Promise<void> {
  await configureVisualPage(page, { projects: RAIL_PROJECTS });
  await mockSignedInVelaAccount(page);
  await mockAmrPersonalWorkspace(page);
  await mockWorkspaceProjectList(page, RAIL_PROJECTS);
  await page.route('**/api/project-groups', (route) => route.fulfill({ json: {
    revision: 1,
    groups: [{
      id: 'rail-designs',
      name: 'Pinned designs',
      projectIds: RAIL_PROJECTS.slice(0, 16).map((project) => project.id),
      pinned: true,
      expanded: true,
    }],
  } }));
  await gotoVisualHome(page);
  await ensureRailOpen(page);
  await expect(page.getByTestId('entry-nav-recent-item')).toHaveCount(RAIL_PROJECTS.length, {
    timeout: T.medium,
  });
}

test('[P1] scrolls expanded groups and recent projects above the account dock', async ({ page }) => {
  test.setTimeout(T.xlong);
  await page.setViewportSize({ width: 1280, height: 600 });
  await openRailWithProjects(page);

  const scrollArea = page.locator('.entry-nav-rail__projects');
  const group = scrollArea.getByRole('button', { name: 'Pinned designs' });
  const groupRows = scrollArea.locator('.project-groups__rail-members button');
  const recentRows = scrollArea.getByTestId('entry-nav-recent-item');
  const account = page.getByTestId('entry-nav-account');
  const settings = page.getByTestId('entry-settings-button');

  await expect(group).toHaveAttribute('aria-expanded', 'true');
  await expect(groupRows).toHaveCount(16);
  await expectInsideViewport(page, settings);
  await expectInsideViewport(page, account);
  await expectHitTargetIsSelf(account);
  await expect(page.getByTestId('entry-nav-rail-social')).toHaveCount(0);
  await expect.poll(() => scrollArea.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);
  await expect.poll(async () => {
    const area = await scrollArea.boundingBox();
    const dock = await account.boundingBox();
    return area !== null && dock !== null && area.y + area.height <= dock.y;
  }).toBe(true);
  await expect(groupRows.last()).not.toBeInViewport();
  await waitForVisualFonts(page);
  await captureVisual(page, 'visual-entry-rail-short');

  await groupRows.last().scrollIntoViewIfNeeded();
  await expect(groupRows.last()).toBeInViewport();
  await expectHitTargetIsSelf(groupRows.last());
  await recentRows.last().scrollIntoViewIfNeeded();
  await expect(recentRows.last()).toBeInViewport();
  await expectHitTargetIsSelf(account);

  const shortHeight = await scrollArea.evaluate((el) => el.clientHeight);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect.poll(() => scrollArea.evaluate((el) => el.clientHeight)).toBeGreaterThan(shortHeight);
  await expectInsideViewport(page, account);
  await captureVisual(page, 'visual-entry-rail-tall');
});
