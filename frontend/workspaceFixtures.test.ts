// Vitest excludes tests/**, and Playwright would collect this file under its tests/ testDir.
import { EventEmitter } from 'node:events';
import type { Page } from '@playwright/test';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  cleanupWorkspaceFixtures,
  createFolderFixture,
  createNoteFixture,
  trackWorkspaceFixtures,
} from './tests/helpers/apiFixtures';

function apiResponse(status: number, body?: unknown) {
  return {
    ok: () => status >= 200 && status < 300,
    status: () => status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  };
}

function mockPage() {
  const events = new EventEmitter();
  const fetch = vi.fn<(url: string, options: { method: string }) => Promise<ReturnType<typeof apiResponse>>>();
  const page = Object.assign(events, { request: { fetch } }) as unknown as Page;
  const deletions = () => fetch.mock.calls
    .filter(([, options]) => options.method === 'DELETE')
    .map(([url]) => new URL(url).pathname);

  return { events, fetch, page, deletions };
}

describe('E2E workspace fixture cleanup', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_DEV_AUTH_BYPASS', 'true');
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost:8000');
  });

  it('deletes only the current case’s returned IDs, with notes before folders', async () => {
    const first = mockPage();
    const second = mockPage();
    trackWorkspaceFixtures(first);
    trackWorkspaceFixtures(second);

    first.fetch
      .mockResolvedValueOnce(apiResponse(201, { id: 'folder-1', name: 'Same name' }))
      .mockResolvedValueOnce(apiResponse(201, { id: 'note-1', title: 'Same title' }))
      .mockResolvedValue(apiResponse(204));
    second.fetch
      .mockResolvedValueOnce(apiResponse(201, { id: 'note-2', title: 'Same title' }))
      .mockResolvedValue(apiResponse(204));

    await createFolderFixture(first.page, 'Same name');
    await createNoteFixture(first.page, { title: 'Same title', content: '', folder_id: 'folder-1' });
    await createNoteFixture(second.page, { title: 'Same title', content: '' });

    await cleanupWorkspaceFixtures(first);
    expect(first.deletions()).toEqual(['/api/notes/note-1', '/api/folders/folder-1']);
    expect(second.deletions()).toEqual([]);

    await cleanupWorkspaceFixtures(second);
    expect(second.deletions()).toEqual(['/api/notes/note-2']);
  });

  it('cleans up fixtures created before a subsequent creation fails', async () => {
    const browser = mockPage();
    trackWorkspaceFixtures(browser);
    browser.fetch
      .mockResolvedValueOnce(apiResponse(201, { id: 'folder-1' }))
      .mockResolvedValueOnce(apiResponse(400))
      .mockResolvedValue(apiResponse(204));

    await createFolderFixture(browser.page, 'Test folder');
    await expect(createNoteFixture(browser.page, { title: 'Test note', content: '' })).rejects.toThrow('400');
    await cleanupWorkspaceFixtures(browser);

    expect(browser.deletions()).toEqual(['/api/folders/folder-1']);
  });

  it('waits for an in-flight API fixture creation at teardown', async () => {
    const browser = mockPage();
    trackWorkspaceFixtures(browser);
    const response = Promise.withResolvers<ReturnType<typeof apiResponse>>();
    browser.fetch.mockReturnValueOnce(response.promise).mockResolvedValue(apiResponse(204));

    const creation = createFolderFixture(browser.page, 'Test folder');
    const cleanup = cleanupWorkspaceFixtures(browser);
    expect(browser.deletions()).toEqual([]);
    response.resolve(apiResponse(201, { id: 'folder-1' }));
    await Promise.all([creation, cleanup]);

    expect(browser.deletions()).toEqual(['/api/folders/folder-1']);
  });

  it('waits for an in-flight UI create and ignores IDs of updated and pre-existing notes', async () => {
    const browser = mockPage();
    trackWorkspaceFixtures(browser);
    browser.fetch.mockResolvedValue(apiResponse(204));

    const response = Promise.withResolvers<unknown>();
    browser.events.emit('request', {
      method: () => 'POST',
      url: () => 'http://localhost:8000/api/workspace/changes',
      postDataJSON: () => ({ changes: [
        { entity: 'folder', operation: 'create' },
        { entity: 'note', operation: 'create' },
        { entity: 'note', operation: 'update' },
      ] }),
      response: () => response.promise,
    });

    const cleanup = cleanupWorkspaceFixtures(browser);
    expect(browser.deletions()).toEqual([]);
    response.resolve({
      ok: () => true,
      json: async () => ({
        applied: [
          { entity: 'folder', operation: 'create', entity_id: 'created-folder' },
          { entity: 'note', operation: 'create', entity_id: 'created-note' },
          { entity: 'note', operation: 'update', entity_id: 'updated-note' },
        ],
        snapshot: { notes: [{ id: 'existing-note' }] },
      }),
    });
    await cleanup;

    expect(browser.deletions()).toEqual(['/api/notes/created-note', '/api/folders/created-folder']);
    expect(browser.events.listenerCount('request')).toBe(0);
  });

  it('does not record a UI create when the request has no response', async () => {
    const browser = mockPage();
    trackWorkspaceFixtures(browser);
    browser.events.emit('request', {
      method: () => 'POST',
      url: () => 'http://localhost:8000/api/workspace/changes',
      postDataJSON: () => ({ changes: [{ entity: 'note', operation: 'create' }] }),
      response: async () => null,
    });

    await expect(cleanupWorkspaceFixtures(browser)).resolves.toBeUndefined();
    expect(browser.deletions()).toEqual([]);
  });

  it('retries a 503 and succeeds on a 204', async () => {
    const browser = mockPage();
    trackWorkspaceFixtures(browser);
    browser.fetch
      .mockResolvedValueOnce(apiResponse(201, { id: 'note-1' }))
      .mockResolvedValueOnce(apiResponse(503))
      .mockResolvedValueOnce(apiResponse(204));

    await createNoteFixture(browser.page, { title: 'Test note', content: '' });

    await expect(cleanupWorkspaceFixtures(browser)).resolves.toBeUndefined();
    expect(browser.deletions()).toEqual(['/api/notes/note-1', '/api/notes/note-1']);
  });

  it('retries a timed-out request and accepts a 404 on the next attempt', async () => {
    const browser = mockPage();
    trackWorkspaceFixtures(browser);
    browser.fetch
      .mockResolvedValueOnce(apiResponse(201, { id: 'note-1' }))
      .mockRejectedValueOnce(new Error('Request timed out'))
      .mockResolvedValueOnce(apiResponse(404));

    await createNoteFixture(browser.page, { title: 'Test note', content: '' });

    await expect(cleanupWorkspaceFixtures(browser)).resolves.toBeUndefined();
    expect(browser.deletions()).toEqual(['/api/notes/note-1', '/api/notes/note-1']);
  });

  it('reports a 503 after three attempts and still cleans up other fixtures', async () => {
    const browser = mockPage();
    trackWorkspaceFixtures(browser);
    browser.fetch
      .mockResolvedValueOnce(apiResponse(201, { id: 'folder-1' }))
      .mockResolvedValueOnce(apiResponse(201, { id: 'note-1' }))
      .mockResolvedValueOnce(apiResponse(201, { id: 'note-2' }))
      .mockResolvedValueOnce(apiResponse(503))
      .mockResolvedValueOnce(apiResponse(404))
      .mockResolvedValueOnce(apiResponse(503))
      .mockResolvedValueOnce(apiResponse(503))
      .mockResolvedValueOnce(apiResponse(204));

    await createFolderFixture(browser.page, 'Test folder');
    await createNoteFixture(browser.page, { title: 'Test note', content: '' });
    await createNoteFixture(browser.page, { title: 'Already deleted', content: '' });

    await expect(cleanupWorkspaceFixtures(browser)).rejects.toMatchObject({
      name: 'AggregateError',
      errors: [expect.objectContaining({ message: 'DELETE /api/notes/note-1 failed: 503 ' })],
    });
    expect(browser.deletions()).toEqual([
      '/api/notes/note-1',
      '/api/notes/note-2',
      '/api/notes/note-1',
      '/api/notes/note-1',
      '/api/folders/folder-1',
    ]);
  });

  it.each([403, 429])('fails immediately on a %i', async (status) => {
    const browser = mockPage();
    trackWorkspaceFixtures(browser);
    browser.fetch
      .mockResolvedValueOnce(apiResponse(201, { id: 'note-1' }))
      .mockResolvedValueOnce(apiResponse(status));

    await createNoteFixture(browser.page, { title: 'Test note', content: '' });

    await expect(cleanupWorkspaceFixtures(browser)).rejects.toThrow(`DELETE /api/notes/note-1 failed: ${status}`);
    expect(browser.deletions()).toEqual(['/api/notes/note-1']);
  });
});
