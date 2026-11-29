import { expect, test } from '@playwright/test';

import {
  createNoteFixture,
  deleteNoteFixture,
  getNoteFixture,
  waitForWorkspaceSnapshotReady,
} from '../helpers/apiFixtures';
import { waitForWorkspaceChange } from '../helpers/workspaceSync';

test.describe('AI panel regressions', () => {
  test.skip(({ browserName, isMobile }) => browserName !== 'chromium' || isMobile);

  test('shows the edit only on its source note and updates the second occurrence (#190, #193)', async ({ page }) => {
    test.setTimeout(120000);
    await page.goto('/');
    const original = 'First example\nRepeated text\n\nSecond example\nRepeated text';
    const otherContent = 'This note must stay unchanged.';
    const noteA = await createNoteFixture(page, { title: `regression-ai-source-${Date.now()}`, content: original });
    try {
      const noteB = await createNoteFixture(page, { title: `regression-ai-other-${Date.now()}`, content: otherContent });
      try {
        await waitForWorkspaceSnapshotReady(page);
        await page.goto(`/?note=${noteA.id}`);
        const desktop = page.getByTestId('desktop-layout');
        const editor = desktop.getByTestId('editor-content-input');
        // The dev test account has a multi-megabyte snapshot; give the editor time to render.
        await expect(desktop.getByTestId('editor-title-input')).toHaveValue(noteA.title, { timeout: 60000 });

        await desktop.getByTestId('editor-chat-button').click();
        await desktop.getByTestId('mode-toggle-edit').click();
        await editor.press('Control+End');
        await editor.press('Shift+Home');

        await page.route('**/api/ai/edit-jobs', async (route) => {
          await route.fulfill({
            json: {
              job: { id: 'ai-edit-regression', status: 'completed', edited_content: 'Updated', note_id: noteA.id },
            },
          });
        });

        const panel = desktop.getByTestId('ai-chat-panel');
        await panel.getByRole('textbox').fill('Replace the selection with Updated.');
        const requestPromise = page.waitForRequest(
          (request) => request.url().endsWith('/api/ai/edit-jobs') && request.method() === 'POST'
        );
        await panel.getByTestId('ai-chat-send-button').click();
        const request = await requestPromise;
        expect(request.postDataJSON()).toMatchObject({ note_id: noteA.id, content: 'Repeated text' });

        const diff = desktop.getByTestId('editor-diff-panel');
        const accept = desktop.getByTestId('diff-accept-button');
        await expect(diff).toBeVisible();
        await expect(accept).toBeVisible();

        await desktop.getByTestId(`note-list-item-${noteB.id}`).click();
        await expect(desktop.getByTestId('editor-title-input')).toHaveValue(noteB.title);
        await expect(diff).toHaveCount(0);
        await expect(accept).toHaveCount(0);
        await expect(panel.getByTestId('diff-pending-indicator')).toHaveCount(0);
        expect((await getNoteFixture(page, noteB.id)).content).toBe(otherContent);

        await desktop.getByTestId(`note-list-item-${noteA.id}`).click();
        await expect(accept).toBeVisible();
        const saved = waitForWorkspaceChange(page, 'note', 'update');
        await accept.click();
        await saved;

        const expected = 'First example\nRepeated text\n\nSecond example\nUpdated';
        expect((await getNoteFixture(page, noteA.id)).content).toBe(expected);
        expect((await getNoteFixture(page, noteB.id)).content).toBe(otherContent);
      } finally {
        await deleteNoteFixture(page, noteB.id);
      }
    } finally {
      await deleteNoteFixture(page, noteA.id);
    }
  });

  test('fits the chat to the mobile screen and keeps tablet controls in view (#199)', async ({ page }) => {
    test.setTimeout(120000);
    await page.goto('/');
    const note = await createNoteFixture(page, { title: `regression-ai-width-${Date.now()}`, content: 'A note behind the chat.' });

    try {
      await waitForWorkspaceSnapshotReady(page);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`/?note=${note.id}`);
      const mobile = page.getByTestId('mobile-layout-editor');
      await expect(mobile.getByTestId('editor-title-input')).toHaveValue(note.title);
      await page.getByTestId('mobile-nav-chat').click();
      const mobilePanel = mobile.getByTestId('ai-chat-panel');
      await expect(mobilePanel).toBeVisible();
      expect(await mobilePanel.boundingBox()).toMatchObject({ x: 0, width: 390 });

      const closeName = /Close AI Chat|AIチャットを閉じる/;
      await mobilePanel.getByRole('button', { name: closeName }).click();
      await page.setViewportSize({ width: 768, height: 720 });
      const desktop = page.getByTestId('desktop-layout');
      await expect(desktop.getByTestId('sidebar-nav-all-notes')).toBeVisible();
      await expect(desktop.getByTestId(`note-list-item-${note.id}`)).toBeVisible();
      await desktop.getByTestId('editor-chat-button').click();
      const tabletPanel = desktop.getByTestId('ai-chat-panel');
      await tabletPanel.getByRole('textbox').fill('A question');
      for (const button of [
        tabletPanel.getByTestId('ai-chat-send-button'),
        tabletPanel.getByRole('button', { name: closeName }),
      ]) {
        await expect(button).toBeInViewport({ ratio: 1 });
        await button.click({ trial: true });
      }
      await tabletPanel.getByRole('button', { name: closeName }).click();
      await expect(tabletPanel).toHaveCount(0);
    } finally {
      await deleteNoteFixture(page, note.id);
    }
  });
});
