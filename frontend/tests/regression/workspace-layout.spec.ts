import { expect, test, type Locator, type Page } from '@playwright/test';

import {
  createFolderFixture,
  createNoteFixture,
  deleteFolderFixture,
  deleteNoteFixture,
  waitForWorkspaceSnapshotReady,
} from '../helpers/apiFixtures';

const LAST_LINE = 'LAST VISIBLE MARKER';
const LONG_NOTE = [
  ...Array.from({ length: 42 }, (_, index) => `Line ${index + 1}`),
  LAST_LINE,
].join('\n\n');

async function dragRight(page: Page, handle: Locator, distance: number) {
  await expect(handle).toBeVisible();
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + distance, y, { steps: 8 });
  await page.mouse.up();
}

const layoutTest = test.extend<{
  openFixture: (withNote?: boolean) => Promise<{ folderId: string; noteId?: string }>;
}>({
  openFixture: async ({ page }, runWithFixture) => {
    let folderId: string | undefined;
    let noteId: string | undefined;
    try {
      await runWithFixture(async (withNote = true) => {
        await page.goto('/');
        const folder = await createFolderFixture(page, `Layout ${Date.now()}`);
        folderId = folder.id;
        if (withNote) {
          const note = await createNoteFixture(page, {
            title: 'Layout regression',
            content: LONG_NOTE,
            folder_id: folderId,
          });
          noteId = note.id;
        }
        await waitForWorkspaceSnapshotReady(page);
        await page.reload({ waitUntil: 'domcontentloaded' });
        return { folderId, noteId };
      });
    } finally {
      if (noteId) await deleteNoteFixture(page, noteId);
      if (folderId) await deleteFolderFixture(page, folderId);
    }
  },
});

layoutTest.describe('Workspace layout regressions', () => {
  layoutTest.setTimeout(120000);

  layoutTest('clamps dragged and restored panel widths on a narrow desktop (#223)', async ({ page, isMobile, openFixture }) => {
    layoutTest.skip(isMobile, 'Desktop resize handles');
    await page.setViewportSize({ width: 1440, height: 900 });
    const { folderId, noteId } = await openFixture();
    const layout = page.getByTestId('desktop-layout');
    await layout.getByTestId(`sidebar-folder-item-${folderId}`).click();
    await layout.getByTestId(`note-list-item-${noteId}`).click();
    await expect(page).toHaveURL(/[?&]note=/);

    const sidebarHandle = layout.getByTestId('sidebar-resize-handle');
    const noteListHandle = layout.getByTestId('note-list-resize-handle');
    await dragRight(page, sidebarHandle, 200);
    await dragRight(page, noteListHandle, 250);
    await expect.poll(() => page.evaluate(() => [
      localStorage.getItem('notes-sidebar-width'),
      localStorage.getItem('notes-notelist-width'),
    ])).toEqual(['400', '500']);

    const title = layout.getByTestId('editor-title-input');
    const expectUsableEditor = async () => {
      await expect(title).toHaveValue('Layout regression');
      // The title has 24px padding on each side inside the editor.
      await expect.poll(async () => (await title.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(232);
      await title.click({ trial: true });
    };
    await page.setViewportSize({ width: 820, height: 720 });
    await expectUsableEditor();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expectUsableEditor();
    await dragRight(page, sidebarHandle, 100);
    await dragRight(page, noteListHandle, 100);
    await expectUsableEditor();
  });

  layoutTest('keeps the editor usable at 820px with AI chat open (#223)', async ({ page, isMobile, openFixture }) => {
    layoutTest.skip(isMobile, 'Desktop AI chat panel');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => localStorage.setItem('notes-chat-width', '600'));
    const { folderId, noteId } = await openFixture();
    const layout = page.getByTestId('desktop-layout');
    await layout.getByTestId(`sidebar-folder-item-${folderId}`).click();
    await layout.getByTestId(`note-list-item-${noteId}`).click();

    await layout.getByTitle(/^(Open AI Chat|AIチャットを開く)$/).click();
    await expect(layout.getByTestId('mode-toggle')).toBeVisible();
    await page.setViewportSize({ width: 820, height: 720 });
    const title = layout.getByTestId('editor-title-input');
    await expect(title).toHaveValue('Layout regression');
    await expect.poll(async () => (await title.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(232);
    await title.click({ trial: true });
    expect(await page.evaluate(() => localStorage.getItem('notes-chat-width'))).toBe('600');
  });

  layoutTest('hides list collapse controls on mobile and keeps both desktop panels open (#212)', async ({ page, isMobile, openFixture }) => {
    layoutTest.skip(isMobile, 'Resizes from mobile to desktop');
    await page.setViewportSize({ width: 390, height: 844 });
    const { folderId } = await openFixture(false);
    const folders = page.getByTestId('mobile-layout-folders');
    const notes = page.getByTestId('mobile-layout-notes');
    await expect(folders.getByTestId(`sidebar-folder-item-${folderId}`)).toBeVisible({ timeout: 60000 });
    await expect(folders.getByTestId('sidebar-collapse-button')).toBeHidden();
    await folders.getByTestId(`sidebar-folder-item-${folderId}`).click();
    await expect(notes).toBeVisible();
    await expect(notes.getByTestId('note-list-collapse-button')).toBeHidden();

    await page.setViewportSize({ width: 1440, height: 900 });
    const desktop = page.getByTestId('desktop-layout');
    await expect(desktop.getByTestId('sidebar-collapse-button')).toBeVisible();
    await expect(desktop.getByTestId('note-list-collapse-button')).toBeVisible();
  });

  layoutTest('restores the same folder notes on Back and reopens the note on Forward (#195)', async ({ page, isMobile, openFixture }) => {
    layoutTest.skip(!isMobile, 'Mobile tab navigation');
    await page.setViewportSize({ width: 320, height: 568 });
    const { folderId, noteId } = await openFixture();
    const notes = page.getByTestId('mobile-layout-notes');
    const title = page.getByTestId('mobile-layout-editor').getByTestId('editor-title-input');
    await page.getByTestId('mobile-layout-folders').getByTestId(`sidebar-folder-item-${folderId}`).click();
    await expect(page).toHaveURL((url) => url.searchParams.get('folder') === folderId && !url.searchParams.has('note'));
    await notes.getByTestId(`note-list-item-${noteId}`).click();
    await expect(page).toHaveURL((url) => url.searchParams.get('note') === noteId);
    await expect(title).toHaveValue('Layout regression');

    await page.goBack();
    await expect(page).toHaveURL((url) => url.searchParams.get('folder') === folderId && !url.searchParams.has('note'));
    await expect(notes.getByTestId(`note-list-item-${noteId}`)).toBeVisible({ timeout: 60000 });
    await page.goForward();
    await expect(title).toBeVisible();
    await expect(title).toHaveValue('Layout regression');
  });

  layoutTest('makes the final editor line fully visible and clickable above mobile navigation (#198)', async ({ page, isMobile, openFixture }) => {
    layoutTest.skip(!isMobile, 'Mobile editor and bottom navigation');
    await page.setViewportSize({ width: 320, height: 568 });
    const { folderId, noteId } = await openFixture();
    await page.goto(`/?folder=${folderId}&note=${noteId}`);
    const editor = page.getByTestId('mobile-layout-editor');
    const scroller = editor.locator('.cm-scroller');
    const lastLine = scroller.getByText(LAST_LINE, { exact: true });
    await expect(editor.getByTestId('editor-content-input')).toBeVisible();
    await scroller.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await expect(lastLine).toBeInViewport({ ratio: 1 });
    const nav = page.getByRole('navigation').filter({ has: page.getByTestId('mobile-nav-editor') });
    const navTop = (await nav.boundingBox())!.y;
    const line = (await lastLine.boundingBox())!;
    expect(line.y + line.height).toBeLessThanOrEqual(navTop);
    await lastLine.click({ trial: true });
  });

  layoutTest('lays out every status item without overlap at narrow widths (#200)', async ({ page, isMobile, openFixture }) => {
    const sizes = isMobile ? [320, 390] : [1024];
    await page.setViewportSize({ width: sizes[0], height: isMobile ? 568 : 768 });
    await page.addInitScript(() => localStorage.removeItem('weather-geolocation-consent'));
    const { folderId, noteId } = await openFixture();
    await page.goto(`/?folder=${folderId}&note=${noteId}`);
    const layout = page.getByTestId(isMobile ? 'mobile-layout-editor' : 'desktop-layout');
    const items = [
      layout.getByTestId('sync-status'),
      layout.getByText(/^(Characters|文字数):/),
      layout.locator('[aria-label="Current time"]'),
      layout.getByTestId('weather-consent-chip'),
      layout.getByTestId('token-usage-indicator'),
      layout.getByText(/^(Last saved|最終保存):/),
    ];

    for (const width of sizes) {
      await page.setViewportSize({ width, height: isMobile ? 568 : 768 });
      for (const item of items) await expect(item).toBeInViewport({ ratio: 1 });
      const boxes = await Promise.all(items.map(async (item) => (await item.boundingBox())!));
      for (const [index, box] of boxes.entries()) {
        for (const other of boxes.slice(index + 1)) {
          const overlaps = box.x < other.x + other.width && other.x < box.x + box.width &&
            box.y < other.y + other.height && other.y < box.y + box.height;
          expect(overlaps).toBe(false);
        }
      }
    }
  });

  layoutTest('tabs from a folder to its named rename and delete actions (#192)', async ({ page, isMobile, openFixture }) => {
    layoutTest.skip(isMobile, 'Desktop sidebar keyboard navigation');
    const { folderId } = await openFixture(false);
    const layout = page.getByTestId('desktop-layout');
    const folder = layout.getByTestId(`sidebar-folder-item-${folderId}`);
    const row = layout.getByTestId(`sidebar-folder-row-${folderId}`);
    const rename = row.getByRole('button', { name: /^(Rename folder|フォルダ名を変更)$/ });
    const remove = row.getByRole('button', { name: /^(Delete folder|フォルダを削除)$/ });

    // The test account has thousands of folders; the new one can take a while to appear.
    await expect(folder).toBeVisible({ timeout: 60000 });
    await page.mouse.move(700, 100);
    await folder.focus();
    await page.keyboard.press('Tab');
    await expect(rename).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(remove).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: /^(Delete folder|フォルダを削除)$/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await folder.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(layout.getByTestId('sidebar-folder-edit-input')).toBeFocused();
    await page.keyboard.press('Escape');
  });
});
