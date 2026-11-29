import { test, expect } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } });

test.describe('Public landing page', () => {
  test.skip(process.env.NEXT_PUBLIC_DEV_AUTH_BYPASS === 'true', 'Requires public auth routes');
  test.use({ locale: 'en-US' });

  test('fits the heading and navigation at 320 CSS pixels', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');

    const heading = page.getByRole('heading', { level: 1, name: 'Your Notes, Supercharged with AI' });
    await expect(heading).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await expect(page.getByTestId('landing-header-register-button')).toBeInViewport({ ratio: 1 });
    expect(await heading.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(
      await heading.evaluate((element) => element.clientWidth)
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  });

  test('provides a single keyboard stop per action and orders its headings', async ({ page, browserName, isMobile }) => {
    test.skip(browserName !== 'chromium' || isMobile, 'Checks desktop Chrome keyboard navigation');
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 2 })).toHaveText([
      'Organize with Folders',
      'AI Summarization',
      'Chat with Your Notes',
    ]);

    const actions = [
      { id: 'landing-header-login-button', href: '/login/' },
      { id: 'landing-header-register-button', href: '/register/' },
      { id: 'landing-hero-register-button', href: '/register/' },
      { id: 'landing-hero-login-button', href: '/login/' },
    ];
    // Start inside the app so local Next.js developer controls do not affect the test.
    await page.getByTestId(actions[0].id).focus();
    for (const [index, { id, href }] of actions.entries()) {
      const link = page.getByTestId(id).and(page.getByRole('link'));
      if (index > 0) await page.keyboard.press('Tab');
      await expect(link).toBeFocused();
      await expect(link).toHaveAttribute('href', href);
      await expect(link.locator('button')).toHaveCount(0);
    }

    await page.keyboard.press('Enter');
    await expect(page.getByTestId('login-email-input')).toBeVisible();

    await page.goto('/');
    await page.getByTestId('landing-header-register-button').press('Enter');
    await expect(page.getByTestId('register-email-input')).toBeVisible();
  });
});

test.describe('Japanese browser preferences', () => {
  test.skip(process.env.NEXT_PUBLIC_DEV_AUTH_BYPASS === 'true', 'Requires public auth routes');
  test.use({ locale: 'ja-JP' });

  test('localizes unauthenticated pages and their document language', async ({ page }) => {
    const pages = [
      { path: '/', heading: 'AIでもっと便利に使えるノート', text: 'はじめる' },
      { path: '/login/', heading: 'おかえりなさい', label: 'メールアドレス' },
      { path: '/register/', heading: 'アカウントを作成', label: 'パスワード（確認）' },
      { path: '/shared/', heading: '見つかりません', text: 'ホームへ' },
    ];
    for (const { path, heading, text, label } of pages) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
      if (text) await expect(page.getByRole('link', { name: text, exact: true })).toBeVisible();
      if (label) await expect(page.getByLabel(label, { exact: true })).toBeVisible();
    }
  });
});

test('scrolls wide shared tables inside the page at 320 CSS pixels', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const token = 'wide-table';
  const tableContent = [
    '| First | Second | Third |',
    '| --- | --- | --- |',
    `| ${'a'.repeat(30)} | ${'b'.repeat(30)} | ${'c'.repeat(30)} |`,
  ].join('\n');
  await page.route(`**/api/shared/${token}`, (route) => route.fulfill({
    headers: { 'access-control-allow-origin': '*' },
    json: {
      id: 'wide-table-note',
      title: 'Wide shared table',
      content: tableContent,
      updated_at: '2026-11-27T00:00:00Z',
    },
  }));

  await page.goto(`/shared/?token=${token}`);
  const table = page.getByRole('table');
  const thirdColumn = table.getByRole('columnheader', { name: 'Third' });
  await expect(thirdColumn).toBeAttached();

  const scroll = await table.evaluate((element) => {
    const container = element.parentElement!;
    container.scrollLeft = container.scrollWidth;
    return {
      scrollLeft: container.scrollLeft,
      scrollWidth: container.scrollWidth,
      clientWidth: container.clientWidth,
      pageWidth: document.documentElement.scrollWidth,
    };
  });
  expect(scroll.pageWidth).toBe(320);
  expect(scroll.scrollWidth).toBeGreaterThan(scroll.clientWidth);
  expect(scroll.scrollLeft).toBeGreaterThan(0);
  await expect(thirdColumn).toBeInViewport({ ratio: 1 });
});
