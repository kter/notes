import { test, expect, type Locator, type Page } from '@playwright/test';

import { waitForWorkspaceSnapshotReady } from '../helpers/apiFixtures';

const CONSENT_KEY = 'weather-geolocation-consent';
const SNAPSHOT_WARMUP = { attempts: 12, delayMs: 5000, timeoutMs: 30000 };

async function openWorkspaceWithoutConsent(page: Page) {
  await page.goto('/');
  await waitForWorkspaceSnapshotReady(page, SNAPSHOT_WARMUP);
  await page.evaluate((key) => localStorage.removeItem(key), CONSENT_KEY);
  await page.reload({ waitUntil: 'domcontentloaded' });
}

async function openFirstNote(list: Locator, editor: Locator) {
  const firstNote = list.locator('[data-testid^="note-list-item-"]').first();
  await expect(firstNote).toBeVisible({ timeout: 30000 });
  await firstNote.click();
  await expect(editor.getByTestId('editor-title-input')).toBeVisible({ timeout: 15000 });
}

test.describe('Regression: WeatherWidget geolocation consent', () => {
  test('opens the consent dialog by tapping on mobile', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Requires a touch-enabled mobile project');
    test.setTimeout(120000);

    await page.setViewportSize({ width: 390, height: 844 });
    await openWorkspaceWithoutConsent(page);
    const mobileEditor = page.getByTestId('mobile-layout-editor');
    await page.getByTestId('mobile-nav-notes').tap();
    await openFirstNote(page.getByTestId('mobile-layout-notes'), mobileEditor);

    const chip = mobileEditor.getByTestId('weather-consent-chip');
    await chip.tap();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Open-Meteo');
    await expect(dialog.getByTestId('weather-consent-allow')).toBeVisible();
    expect(await page.evaluate((key) => localStorage.getItem(key), CONSENT_KEY)).toBeNull();
  });

  test('grants consent by keyboard and shares weather across viewports and reload', async ({ page, context, isMobile, browserName }) => {
    test.skip(isMobile || browserName !== 'chromium', 'Requires desktop Chromium');
    test.setTimeout(120000);

    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 35.6762, longitude: 139.6503 });
    let weatherRequests = 0;
    await page.route(/^https:\/\/api\.open-meteo\.com\/v1\/forecast\?/, async (route) => {
      weatherRequests += 1;
      await route.fulfill({ json: { current: { temperature_2m: 18, weathercode: 0 } } });
    });

    await openWorkspaceWithoutConsent(page);
    const desktopLayout = page.getByTestId('desktop-layout');
    const mobileEditor = page.getByTestId('mobile-layout-editor');
    await openFirstNote(desktopLayout, desktopLayout);

    const chip = desktopLayout.getByTestId('weather-consent-chip');
    await chip.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Open-Meteo');
    expect(weatherRequests).toBe(0);

    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await expect(chip).toBeFocused();
    await page.keyboard.press('Space');
    const allow = dialog.getByTestId('weather-consent-allow');
    await expect(allow).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(allow).toBeFocused();
    await page.keyboard.press('Enter');

    const desktopWeather = desktopLayout.getByTestId('weather-widget');
    await expect(desktopWeather).toContainText('18°');
    expect(await page.evaluate((key) => localStorage.getItem(key), CONSENT_KEY)).toBe('granted');
    expect(weatherRequests).toBe(1);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('mobile-nav-editor').click();
    const mobileWeather = mobileEditor.getByTestId('weather-widget');
    await expect(mobileWeather).toBeVisible();
    await expect(mobileWeather).toContainText('18°');
    await expect(mobileEditor.getByTestId('weather-consent-chip')).toHaveCount(0);
    expect(weatherRequests).toBe(1);

    weatherRequests = 0;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(mobileWeather).toBeVisible({ timeout: 30000 });
    await expect(desktopWeather).toContainText('18°');
    expect(weatherRequests).toBe(1);
  });
});
