// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react';
import type { WorkspaceCollabContext } from '@open-design/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EntryNavRail, resetWorkspaceDirectoryCache } from '../../src/components/EntryNavRail';
import { WORKSPACE_CHROME_ACCOUNT_ACTIONS_ID } from '../../src/components/workspaceChromeActions';
import { resetProjectRunStatusStore } from '../../src/hooks/useProjectRunStatuses';
import { I18nProvider } from '../../src/i18n';

function expectSocialLinksAbsent() {
  for (const href of [
    'https://discord.gg/mHAjSMV6gz',
    'https://x.com/OpenDesignHQ',
    'mailto:support@open-design.ai',
  ]) {
    expect(document.querySelector(`.entry-nav-rail a[href="${href}"]`)).toBeNull();
  }
  expect(screen.queryByTestId('entry-nav-rail-social')).toBeNull();
}

function teamContext(): WorkspaceCollabContext {
  return {
    workspaceId: 'ws-team',
    workspaceType: 'team',
    workspaceMemberId: 'wm-1',
    role: 'owner',
    memberStatus: 'active',
    lifecycleState: 'active',
    billingState: 'active',
    planId: 'team_plus',
    displayName: 'Leaf',
    seatSummary: { seatLimit: 5, usedSeats: 1, availableSeats: 4, isSeatFull: false },
    permissions: { canInviteMembers: true, canViewWorkspaceSettings: true },
  } as unknown as WorkspaceCollabContext;
}

function stubFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/messages?')) {
        return Response.json({ messages: [], nextCursor: null, unreadCount: 0 });
      }
      if (url.includes('/status')) return Response.json({ loggedIn: false });
      if (url.includes('/api/runs?')) return Response.json({ runs: [], awaitingInputProjectIds: [] });
      return Response.json({ items: [] });
    }),
  );
}

function renderRail(context: WorkspaceCollabContext | null) {
  return render(
    <I18nProvider initial="en">
      <EntryNavRail
        view="home"
        onViewChange={() => {}}
        onNewProject={() => {}}
        open
        context={context}
        billing={null}
        footerNotice={context ? undefined : <div data-testid="local-sign-in-card">Sign in</div>}
      />
    </I18nProvider>,
  );
}

let chromeActionsHost: HTMLDivElement;

beforeEach(() => {
  localStorage.clear();
  resetWorkspaceDirectoryCache();
  resetProjectRunStatusStore();
  stubFetch();
  const chrome = document.createElement('header');
  chrome.className = 'workspace-tabs-chrome';
  chromeActionsHost = document.createElement('div');
  chromeActionsHost.id = WORKSPACE_CHROME_ACCOUNT_ACTIONS_ID;
  chrome.append(chromeActionsHost);
  document.body.append(chrome);
});

afterEach(() => {
  cleanup();
  resetWorkspaceDirectoryCache();
  resetProjectRunStatusStore();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.querySelector('.workspace-tabs-chrome')?.remove();
});

describe('EntryNavRail footer', () => {
  it('keeps the signed-in account controls free of external social links', async () => {
    renderRail(teamContext());
    await act(async () => {});
    expect(screen.getByTestId('entry-nav-account')).toBeTruthy();
    expectSocialLinksAbsent();
  });

  it('keeps the signed-out sign-in card free of external social links', async () => {
    renderRail(null);
    await act(async () => {});
    expect(screen.getByTestId('local-sign-in-card')).toBeTruthy();
    expectSocialLinksAbsent();
  });
});
