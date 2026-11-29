import { expect, test, type Page } from "@playwright/test";

import type { Note, WorkspaceChangesRequest, WorkspaceSnapshotResponse } from "../../src/types";

const timestamp = "2026-01-01T00:00:00Z";
const folder = {
  id: "08de39b0-7e2d-425f-b266-d7e374696e33",
  name: "Cached folder",
  user_id: "sync-regression-user",
  version: 1,
  created_at: timestamp,
  updated_at: timestamp,
  deleted_at: null,
};
const note: Note = {
  ...folder,
  id: "e1a32056-db9a-4ebc-a8ee-07595280b9c0",
  title: "Sync regression note",
  content: "Original line",
  folder_id: folder.id,
};
const snapshot = (currentNote = note): WorkspaceSnapshotResponse => ({
  folders: [folder],
  notes: [currentNote],
  cursor: String(currentNote.version),
  server_time: timestamp,
});
const apiHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "GET, POST, OPTIONS",
};
const snapshotUrl = /\/api\/workspace\/snapshot(?:\?|$)/;
const noteUrl = `/?note=${note.id}`;

function editor(page: Page) {
  const layout = page.getByTestId("desktop-layout");
  return {
    title: layout.getByTestId("editor-title-input"),
    body: layout.getByTestId("editor-content-input"),
  };
}

function pendingBodies(page: Page): Promise<string[]> {
  return page.evaluate(() => new Promise<string[]>((resolve, reject) => {
    const open = indexedDB.open("notes-app-db");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const request = db.transaction("sync-queue").objectStore("sync-queue").getAll();
      request.onerror = () => { db.close(); reject(request.error); };
      request.onsuccess = () => {
        db.close();
        resolve(request.result.map((change) => change.data?.content));
      };
    };
  }));
}

test.describe("Workspace sync regressions", () => {
  test.skip(({ isMobile }) => isMobile, "These regressions use the desktop workspace");

  test("retries the initial snapshot and opens the note from the original URL (#197)", async ({ page }) => {
    let retryRequested = false;
    let successfulRequests = 0;
    await page.route(snapshotUrl, async (route) => {
      if (!retryRequested) {
        await route.fulfill({ status: 503, headers: apiHeaders, json: {} });
      } else {
        successfulRequests += 1;
        await route.fulfill({ headers: apiHeaders, json: snapshot() });
      }
    });

    await page.goto(noteUrl);
    await expect(page.getByRole("alert").filter({ hasText: /Could not load the workspace|ワークスペースを読み込めませんでした/ })).toBeVisible();
    retryRequested = true;
    await page.getByRole("button", { name: /^(Retry|再試行)$/ }).click();

    await expect(editor(page).title).toHaveValue(note.title);
    await expect(editor(page).body).toHaveText(note.content);
    expect(new URL(page.url()).searchParams.get("note")).toBe(note.id);
    expect(successfulRequests).toBe(1);
  });

  test("opens a folder created offline without navigating the document (#211)", async ({ page, context }) => {
    await page.route(snapshotUrl, (route) => route.fulfill({ headers: apiHeaders, json: snapshot() }));
    await page.goto("/");
    const layout = page.getByTestId("desktop-layout");
    await expect(layout.getByTestId(`sidebar-folder-item-${folder.id}`)).toBeVisible();
    let documentRequests = 0;
    page.on("request", (request) => {
      if (request.resourceType() === "document") documentRequests += 1;
    });

    await context.setOffline(true);
    await layout.getByTestId("sidebar-add-folder-button").click();
    await layout.getByTestId("sidebar-new-folder-input").fill("Offline folder");
    await layout.getByTestId("sidebar-new-folder-confirm").click();
    const newFolder = layout.getByRole("button", { name: "Offline folder", exact: true });
    await newFolder.click();
    await expect(page).toHaveURL(/\?folder=temp-/);
    await expect(newFolder).toBeVisible();

    await layout.getByTestId(`sidebar-folder-item-${folder.id}`).click();
    await expect(page).toHaveURL((url) => url.searchParams.get("folder") === folder.id);
    await layout.getByTestId(`note-list-item-${note.id}`).click();
    await expect(editor(page).body).toHaveText(note.content);
    await expect(page).toHaveURL((url) => url.searchParams.get("note") === note.id);
    expect(documentRequests).toBe(0);
  });

  test("syncs an offline edit on online startup and reports progress until acknowledgement (#208)", async ({ page, context, browserName }) => {
    test.skip(browserName !== "chromium", "This regression drives the CodeMirror editor in Chromium");
    const offlineBody = "Updated while offline";
    const saved = { ...note, content: offlineBody, version: 2 };
    let request: WorkspaceChangesRequest | undefined;
    let releaseSave!: () => void;
    const saveResponse = new Promise<void>((resolve) => { releaseSave = resolve; });
    await context.route(snapshotUrl, (route) => route.fulfill({ headers: apiHeaders, json: snapshot() }));
    await context.route("**/api/workspace/changes", async (route) => {
      if (route.request().method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: apiHeaders });
        return;
      }
      request = route.request().postDataJSON();
      await saveResponse;
      await route.fulfill({
        headers: apiHeaders,
        json: {
          applied: [{ entity: "note", operation: "update", entity_id: note.id, note: saved }],
          snapshot: snapshot(saved),
        },
      });
    });

    await page.goto(noteUrl);
    const { body, title } = editor(page);
    await expect(body).toHaveText(note.content);
    await context.setOffline(true);
    await body.fill(offlineBody);
    await title.focus();
    await expect.poll(() => pendingBodies(page)).toContain(offlineBody);
    await page.close();

    await context.setOffline(false);
    const reopened = await context.newPage();
    const status = reopened.getByTestId("desktop-layout").getByTestId("sync-status");
    try {
      await reopened.goto(noteUrl);
      await expect.poll(() => request?.changes[0]).toMatchObject({
        entity_id: note.id,
        expected_version: 1,
        payload: { content: offlineBody },
      });
      await expect(editor(reopened).body).toHaveText(offlineBody);
      await expect(status).not.toHaveText(/^(Saved|保存しました)$/);
    } finally {
      releaseSave();
    }
    await expect(status).toHaveText(/^(Saved|保存しました)$/);
    await expect.poll(() => pendingBodies(reopened)).toEqual([]);
  });

  test("waits for the first save's version and preserves later typing on reload (#209)", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "This regression drives the CodeMirror editor in Chromium");
    let serverNote = note;
    const versions: Array<number | undefined> = [];
    let releaseFirstSave!: () => void;
    const firstSaveResponse = new Promise<void>((resolve) => { releaseFirstSave = resolve; });
    await page.route(snapshotUrl, (route) => route.fulfill({ headers: apiHeaders, json: snapshot(serverNote) }));
    await page.route("**/api/workspace/changes", async (route) => {
      if (route.request().method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: apiHeaders });
        return;
      }
      const { changes }: WorkspaceChangesRequest = route.request().postDataJSON();
      const change = changes[0];
      versions.push(change.expected_version);
      if (change.expected_version !== serverNote.version) {
        await route.fulfill({ status: 409, headers: apiHeaders, json: {} });
        return;
      }
      serverNote = { ...serverNote, ...change.payload, version: serverNote.version + 1 };
      const savedNote = serverNote;
      if (versions.length === 1) await firstSaveResponse;
      await route.fulfill({
        headers: apiHeaders,
        json: {
          applied: [{ entity: "note", operation: "update", entity_id: note.id, note: savedNote }],
          snapshot: snapshot(savedNote),
        },
      });
    });

    const { title, body } = editor(page);
    try {
      await page.goto(noteUrl);
      await expect(body).toHaveText("Original line");
      await body.fill("Original line A");
      await title.focus();
      await expect.poll(() => serverNote.content).toBe("Original line A");
      await body.fill("Original line A B");
      await title.focus();
      // The queue already holds the latest body while the first response is still held.
      await expect.poll(() => pendingBodies(page)).toEqual(["Original line A B"]);
      expect(versions).toEqual([1]);
    } finally {
      releaseFirstSave();
    }

    await expect.poll(() => serverNote.content).toBe("Original line A B");
    await expect(page.getByTestId("desktop-layout").getByTestId("sync-status")).toHaveText(/^(Saved|保存しました)$/);
    expect(versions).toEqual([1, 2]);
    await page.reload();
    await expect(body).toHaveText("Original line A B");
  });
});
