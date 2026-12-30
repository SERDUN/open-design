import { expect, test } from '@/playwright/suite';
import { openSettingsDialog } from '@/playwright/amr';
import { routeAppConfig, routeMockAgents, STORAGE_KEY, suppressWhatsNew } from '@/playwright/mock-factory';

test('[P1] saves the appearance preference and follows the OS in system mode', async ({ page }) => {
  await routeAppConfig(page);
  await routeMockAgents(page);
  await suppressWhatsNew(page);
  await page.addInitScript((key) => {
    localStorage.setItem('open-design:locale', 'en');
    localStorage.setItem('open-design:locale-source', 'manual');
    if (localStorage.getItem(key) == null) {
      localStorage.setItem(key, JSON.stringify({
        mode: 'daemon',
        agentId: 'mock',
        onboardingCompleted: true,
        privacyDecisionAt: 1,
        telemetry: { metrics: false, content: false, artifactManifest: false },
      }));
    }
  }, STORAGE_KEY);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');

  const settings = await openSettingsDialog(page);
  await settings.getByRole('button', { name: /^General\b/ }).click();
  const appearance = settings.getByRole('combobox', { name: 'Appearance' });
  const root = page.locator('html');

  await expect(appearance).toHaveValue('light');
  await appearance.selectOption('dark');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await expect(root).toHaveCSS('color-scheme', 'dark');
  await settings.getByRole('button', { name: 'Back to home', exact: true }).click();
  await expect(settings).toBeHidden();

  await page.reload();
  await expect(root).toHaveAttribute('data-theme', 'dark');
  await openSettingsDialog(page);
  await settings.getByRole('button', { name: /^General\b/ }).click();
  await expect(appearance).toHaveValue('dark');

  await appearance.selectOption('system');
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveAttribute('data-theme', 'dark');
});
