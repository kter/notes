import { test, expect } from '@playwright/test';

import {
  createFolderFixture,
  createNoteFixture,
  deleteFolderFixture,
  deleteNoteFixture,
  waitForWorkspaceSnapshotReady,
} from '../helpers/apiFixtures';

const SNAPSHOT_WARMUP = { attempts: 12, delayMs: 5000, timeoutMs: 30000 };

test.describe('Regression: A4 portrait printing', () => {
  test.skip(({ isMobile, browserName }) => isMobile || browserName !== 'chromium', 'Requires desktop Chromium PDF output');

  test('prints a short note with wide Markdown on one page', async ({ page }, testInfo) => {
    test.setTimeout(120000);

    const folderName = `regression-print-folder-${Date.now()}`;
    const noteTitle = `regression-print-note-${Date.now()}`;
    const noteContent = [
      '# Print Test',
      '',
      'This content must appear in the print preview.',
      '',
      '| First column | Second column | Third column |',
      '| --- | --- | --- |',
      `| ${'a'.repeat(80)} | ${'b'.repeat(80)} | ${'c'.repeat(80)} |`,
      '',
      '```text',
      `${'x'.repeat(240)} CODE END MARKER`,
      '```',
    ].join('\n');

    await page.goto('/');
    const folder = await createFolderFixture(page, folderName);
    let noteId: string | undefined;
    try {
      const note = await createNoteFixture(page, { title: noteTitle, content: noteContent, folder_id: folder.id });
      noteId = note.id;
      await waitForWorkspaceSnapshotReady(page, SNAPSHOT_WARMUP);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForLoadState('networkidle');

      const layout = page.getByTestId('desktop-layout');
      const folderItem = layout.getByTestId(`sidebar-folder-item-${folder.id}`);
      await expect(folderItem).toBeVisible({ timeout: 30000 });
      await folderItem.click();

      const noteItem = layout.locator('[data-testid^="note-list-item-"]').filter({ hasText: noteTitle }).first();
      await expect(noteItem).toBeVisible({ timeout: 30000 });
      await noteItem.click();
      await expect(layout.getByTestId('editor-title-input')).toHaveValue(noteTitle, { timeout: 20000 });

      // Keep the print portal mounted so Chromium can print it using page.pdf().
      await page.evaluate(() => { window.print = () => {}; });
      await layout.getByTestId('editor-print-button').click();

      await page.setViewportSize({ width: 794, height: 1123 }); // A4 portrait at 96 CSS pixels per inch
      await page.emulateMedia({ media: 'print' });
      const printPreview = page.getByTestId('editor-print-preview');
      await expect(printPreview).toBeVisible();
      await expect(layout).toBeHidden();
      await expect(printPreview.locator('.note-print-title')).toHaveText(noteTitle);
      await expect(printPreview).toContainText('This content must appear');
      await expect(printPreview.locator('th').last()).toHaveText('Third column');
      await expect(printPreview.locator('pre code')).toContainText('CODE END MARKER');
      await page.evaluate(() => document.fonts.ready);

      const portalOverflows = await printPreview.evaluate((element) => element.scrollWidth > element.clientWidth + 1);
      expect(portalOverflows).toBe(false);
      const overflows = await printPreview.locator('table, th, td, pre').evaluateAll((elements) =>
        elements.filter((element) => element.scrollWidth > element.clientWidth + 1).map((element) => element.tagName)
      );
      expect(overflows).toEqual([]);
      const pdf = await page.pdf({ format: 'A4', landscape: false });
      await testInfo.attach('A4 note PDF', { body: pdf, contentType: 'application/pdf' });
      // Chromium emits one /Type /Page dictionary per physical page.
      expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
    } finally {
      if (noteId) await deleteNoteFixture(page, noteId);
      await deleteFolderFixture(page, folder.id);
    }
  });
});
