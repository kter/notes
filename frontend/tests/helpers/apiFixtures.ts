import { setTimeout as delay } from 'node:timers/promises';
import type { APIResponse, Page, Request } from '@playwright/test';

import { getAppliedWorkspaceChanges, isWorkspaceChangeRequest } from './workspaceSync';

interface FolderFixture {
  id: string;
  name: string;
}

interface NoteFixture {
  id: string;
  title: string;
  content: string;
  folder_id: string | null;
}

type JsonObject = Record<string, unknown>;

interface AuthenticatedRequestContext {
  token: string;
  apiOrigin: string;
}

interface AuthenticatedRawResponse {
  ok: boolean;
  status: number;
  text: string;
}

interface WorkspaceFixtureTracking {
  ids: { note: Set<string>; folder: Set<string> };
  pendingCreates: Promise<void>[];
  failures: unknown[];
  onRequest: (request: Request) => void;
}

const workspaceFixtures = new WeakMap<Page, WorkspaceFixtureTracking>();

// Specs that mock /api/workspace/changes with fake create IDs must not use tracking.
export function trackWorkspaceFixtures({ page }: { page: Page }): void {
  const tracking: WorkspaceFixtureTracking = {
    ids: { note: new Set(), folder: new Set() },
    pendingCreates: [],
    failures: [],
    onRequest: (request) => {
      const createsNote = isWorkspaceChangeRequest(request, 'note', 'create');
      const createsFolder = isWorkspaceChangeRequest(request, 'folder', 'create');
      if (!createsNote && !createsFolder) return;

      // Track the request before its response arrives so failed assertions can
      // still leave teardown enough time to learn the server-generated IDs.
      const pending = request.response().then(async (response) => {
        if (!response?.ok()) return;

        for (const change of await getAppliedWorkspaceChanges(response)) {
          if (change.operation !== 'create') continue;
          if (change.entity === 'note' && createsNote) tracking.ids.note.add(change.entity_id);
          if (change.entity === 'folder' && createsFolder) tracking.ids.folder.add(change.entity_id);
        }
      }).catch((error: unknown) => {
        tracking.failures.push(error);
      });
      tracking.pendingCreates.push(pending);
    },
  };
  workspaceFixtures.set(page, tracking);
  page.on('request', tracking.onRequest);
}

export async function cleanupWorkspaceFixtures({ page }: { page: Page }): Promise<void> {
  const tracking = workspaceFixtures.get(page);
  if (!tracking) return;
  page.off('request', tracking.onRequest);
  workspaceFixtures.delete(page);

  const creates = await Promise.race([
    Promise.all(tracking.pendingCreates),
    delay(10_000, null, { ref: false }),
  ]);
  if (creates === null) {
    tracking.failures.push(new Error('Timed out waiting for workspace create responses'));
  }

  for (const entity of ['note', 'folder'] as const) {
    const deletions = await Promise.allSettled([...tracking.ids[entity]].map((id) =>
      deleteWorkspaceFixture(page, `/api/${entity}s/${encodeURIComponent(id)}`),
    ));
    for (const deletion of deletions) {
      if (deletion.status === 'rejected') tracking.failures.push(deletion.reason);
    }
  }

  if (tracking.failures.length) {
    throw new AggregateError(tracking.failures, `Workspace fixture cleanup failed: ${tracking.failures.join('; ')}`);
  }
}

async function deleteWorkspaceFixture(page: Page, path: string): Promise<void> {
  const context = await getAuthenticatedRequestContext(page);

  for (const retryDelay of [500, 1500, null]) {
    const response = await rawRequest(page, context, path, 'DELETE', undefined, 10_000)
      .catch((cause: unknown) => new Error(`DELETE ${path} failed: ${String(cause)}`, { cause }));

    if (response instanceof Error) {
      if (retryDelay === null) throw response;
    } else {
      if (response.status === 204 || response.status === 404) return;
      if (retryDelay === null || response.status < 500 || response.status >= 600) {
        throw new Error(`DELETE ${path} failed: ${response.status} ${response.text}`);
      }
    }

    await delay(retryDelay);
  }
}

export async function getAuthenticatedRequestContext(page: Page): Promise<AuthenticatedRequestContext> {
  // In local bypass mode, use the hardcoded dev token and localhost API origin
  if (process.env.NEXT_PUBLIC_DEV_AUTH_BYPASS === 'true') {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';
    const apiOrigin = new URL(apiUrl).origin;
    return { token: 'local-dev-token', apiOrigin };
  }

  return page.evaluate(() => {
    const tokenKey = Object.keys(localStorage).find((key) => key.endsWith('.idToken'));
    if (!tokenKey) {
      throw new Error('Missing Cognito idToken in localStorage');
    }

    const idToken = localStorage.getItem(tokenKey);
    if (!idToken) {
      throw new Error('Cognito idToken value was empty');
    }

    return {
      token: idToken,
      apiOrigin: window.location.origin.replace('://notes.', '://api.notes.'),
    };
  });
}

export async function authenticatedRawRequest(
  page: Page,
  path: string,
  method: string,
  body?: JsonObject,
  timeoutMs = 30000
): Promise<AuthenticatedRawResponse> {
  const context = await getAuthenticatedRequestContext(page);
  return rawRequest(page, context, path, method, body, timeoutMs);
}

async function rawRequest(
  page: Page,
  { token, apiOrigin }: AuthenticatedRequestContext,
  path: string,
  method: string,
  body: JsonObject | undefined,
  timeoutMs: number,
): Promise<AuthenticatedRawResponse> {
  const response = await page.request.fetch(`${apiOrigin}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    data: body,
    timeout: timeoutMs,
  });

  return {
    ok: response.ok(),
    status: response.status(),
    text: await response.text(),
  };
}

async function authenticatedJsonRequest<T>(
  page: Page,
  path: string,
  method: string,
  body?: JsonObject,
  retries = 3
): Promise<T> {
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= retries; attempt++) {
    const response = await authenticatedRawRequest(page, path, method, body);
    if (response.ok) {
      return response.text ? JSON.parse(response.text) as T : null as T;
    }

    lastError = new Error(`${method} ${path} failed: ${response.status} ${response.text}`);

    // Retry on 5xx (Lambda cold start / throttle) but not on 4xx
    if (response.status < 500 || attempt === retries) {
      throw lastError;
    }

    console.log(`[fixture] ${method} ${path} got ${response.status}, retrying (${attempt}/${retries})...`);
    await page.waitForTimeout(3000 * attempt);
  }

  throw lastError!;
}

export async function waitForWorkspaceSnapshotReady(
  page: Page,
  options: {
    attempts?: number;
    delayMs?: number;
    timeoutMs?: number;
  } = {}
): Promise<void> {
  const attempts = options.attempts ?? 10;
  const delayMs = options.delayMs ?? 3000;
  const timeoutMs = options.timeoutMs ?? 30000;
  let lastFailure = 'unknown failure';

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const response = await authenticatedRawRequest(
      page,
      '/api/workspace/snapshot',
      'GET',
      undefined,
      timeoutMs
    );

    if (response.status === 200) {
      return;
    }

    lastFailure = `GET /api/workspace/snapshot failed: ${response.status} ${response.text}`;
    if (response.status < 500) {
      throw new Error(lastFailure);
    }

    console.log(`[fixture] Snapshot warmup got ${response.status}, retrying (${attempt}/${attempts})...`);
    if (attempt < attempts) {
      await page.waitForTimeout(delayMs);
    }
  }

  throw new Error(lastFailure);
}

function trackCreatedFixture<T extends { id: string }>(
  page: Page,
  entity: 'note' | 'folder',
  creation: Promise<T>,
): Promise<T> {
  const tracking = workspaceFixtures.get(page);
  if (!tracking) return creation;

  const trackedCreation = creation.then((fixture) => {
    tracking.ids[entity].add(fixture.id);
    return fixture;
  });
  // Creation errors already reach the caller. Teardown still waits for any ID.
  tracking.pendingCreates.push(trackedCreation.then(() => {}, () => {}));
  return trackedCreation;
}

export async function createFolderFixture(page: Page, name: string): Promise<FolderFixture> {
  return trackCreatedFixture(page, 'folder', authenticatedJsonRequest<FolderFixture>(page, '/api/folders', 'POST', { name }));
}

export async function getNoteFixture(page: Page, noteId: string): Promise<NoteFixture> {
  return authenticatedJsonRequest<NoteFixture>(page, `/api/notes/${noteId}`, 'GET');
}

export async function createNoteFixture(
  page: Page,
  data: { title: string; content: string; folder_id?: string | null }
): Promise<NoteFixture> {
  return trackCreatedFixture(page, 'note', authenticatedJsonRequest<NoteFixture>(page, '/api/notes', 'POST', data));
}

export async function deleteNoteFixture(page: Page, noteId: string): Promise<void> {
  await authenticatedJsonRequest<unknown>(page, '/api/workspace/changes', 'POST', {
    changes: [{ entity: 'note', operation: 'delete', entity_id: noteId }],
  });
}

export async function deleteFolderFixture(page: Page, folderId: string): Promise<void> {
  await authenticatedJsonRequest<unknown>(page, '/api/workspace/changes', 'POST', {
    changes: [{ entity: 'folder', operation: 'delete', entity_id: folderId }],
  });
}

export async function updateNoteFixture(
  page: Page,
  noteId: string,
  data: { title?: string; content?: string; folder_id?: string | null }
): Promise<NoteFixture> {
  const result = await authenticatedJsonRequest<{ applied: Array<{ note: NoteFixture }> }>(
    page,
    '/api/workspace/changes',
    'POST',
    {
      changes: [{ entity: 'note', operation: 'update', entity_id: noteId, payload: data }],
    }
  );
  return result.applied[0].note;
}

export async function apiKeyRawRequest(
  page: Page,
  path: string,
  method: string,
  apiKey: string,
  body?: JsonObject,
  timeoutMs = 30000
): Promise<APIResponse> {
  const { apiOrigin } = await getAuthenticatedRequestContext(page);
  return page.request.fetch(`${apiOrigin}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': apiKey,
    },
    data: body,
    timeout: timeoutMs,
  });
}

export async function waitForNoteContentFixture(
  page: Page,
  noteId: string,
  expectedContent: string,
  timeoutMs = 30000
): Promise<NoteFixture> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const note = await getNoteFixture(page, noteId);
    if (note.content === expectedContent) {
      return note;
    }

    await page.waitForTimeout(1000);
  }

  throw new Error(`Timed out waiting for note ${noteId} content to sync`);
}
