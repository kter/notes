import { test, expect, type Locator, type Page, type Route } from "@playwright/test";
import type { Folder, Note, SettingsResponse, WorkspaceChangesRequest } from "../../src/types";

const timestamp = "2026-01-01T00:00:00Z";
const metadata = {
  user_id: "editor-regression",
  version: 1,
  created_at: timestamp,
  updated_at: timestamp,
  deleted_at: null,
};

async function openEditor(page: Page, content: string, folders: Folder[] = []) {
  let note: Note = {
    ...metadata,
    id: "editor-regression-note",
    title: "Editor regression note",
    content,
    folder_id: null,
  };
  const settings: SettingsResponse = {
    settings: { ...metadata, llm_model_id: "", language: "en", token_limit: 1 },
    available_models: [],
    available_languages: [],
    token_usage: { tokens_used: 0, token_limit: 1, period_start: timestamp, period_end: timestamp },
  };
  const snapshot = () => ({ folders, notes: [note], cursor: String(note.version), server_time: timestamp });
  await page.route("**/api/settings", (route) => route.fulfill({ json: settings }));
  await page.route("**/api/workspace/snapshot*", (route) => route.fulfill({ json: snapshot() }));
  await page.route("**/api/workspace/changes", (route) => {
    const { changes } = route.request().postDataJSON() as WorkspaceChangesRequest;
    const applied = changes.map((change) => {
      note = { ...note, ...change.payload, version: note.version + 1 };
      return {
        entity: "note",
        operation: "update",
        entity_id: note.id,
        client_mutation_id: change.client_mutation_id ?? null,
        folder: null,
        note,
      };
    });
    return route.fulfill({ json: { applied, snapshot: snapshot() } });
  });

  await page.addInitScript(() => localStorage.setItem("editor-display-mode", "raw"));
  await page.goto(`/?note=${note.id}`);
  const mobile = page.viewportSize()!.width < 768;
  const layout = page.getByTestId(mobile ? "mobile-layout-editor" : "desktop-layout");
  await expect(layout.getByTestId("editor-title-input")).toHaveValue(note.title);
  return layout;
}

test("changes made in mobile preview survive a reload (#210, #227)", async ({ page, browserName, isMobile }) => {
  test.skip(browserName !== "chromium" || isMobile, "Exercises the mobile layout in Chromium");
  await page.setViewportSize({ width: 390, height: 844 });
  const content = "- [ ] Plain\n\n> - [ ] Quoted\n\n1) [ ] Ordered";
  const layout = await openEditor(page, content);
  const toggle = layout.getByRole("button", { name: "Preview", exact: true });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(layout.getByTestId("editor-content-input")).toHaveCount(0);

  const saved = page.waitForResponse((response) =>
    response.url().endsWith("/api/workspace/changes") && response.ok() &&
    (response.request().postDataJSON() as WorkspaceChangesRequest).changes.some(
      (change) => change.payload?.content === content.replace(/\[ \]/g, "[x]"),
    ),
  );
  const preview = layout.getByTestId("editor-preview-pane");
  await expect(preview.getByRole("checkbox")).toHaveCount(3);
  for (const checkbox of await preview.getByRole("checkbox").all()) {
    await checkbox.check();
  }
  await saved;

  await page.reload();
  await layout.getByTestId("editor-preview-toggle").click();
  await expect(preview.getByRole("checkbox", { checked: true })).toHaveCount(3);
});

for (const viewport of [{ width: 320, height: 568 }, { width: 1440, height: 900 }]) {
  test(`folder menu fits and scrolls at ${viewport.width}px (#201)`, async ({ page, browserName, isMobile }) => {
    test.skip(browserName !== "chromium" || isMobile, "Runs both viewports in Chromium");
    await page.setViewportSize(viewport);
    const folders: Folder[] = Array.from({ length: 35 }, (_, index) => ({
      ...metadata,
      id: `editor-folder-${index}`,
      name: `Folder ${String(index + 1).padStart(2, "0")}`,
    }));
    const layout = await openEditor(page, "Body", folders);
    const folderButton = layout.getByTestId("editor-folder-dropdown");
    if (viewport.width < 640) await expect(folderButton).toHaveAccessibleName("Move note to folder");
    await folderButton.click();

    const menu = layout.getByTestId("editor-folder-menu");
    await expect(menu).toBeVisible();
    expect(await menu.evaluate((element) => element.getBoundingClientRect().bottom)).toBeLessThanOrEqual(viewport.height);
    await menu.hover();
    await page.mouse.wheel(0, 1800);
    await expect.poll(() => menu.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    const lastFolder = folders[folders.length - 1];
    const lastFolderButton = menu.getByRole("button", { name: lastFolder.name });
    await expect(lastFolderButton).toBeInViewport();
    await lastFolderButton.click();
    await expect(menu).toBeHidden();
    await expect(folderButton).toContainText(lastFolder.name);
    if (viewport.width >= 640) await expect(folderButton).toHaveAccessibleName(lastFolder.name);
  });
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test(`fullscreen shortcut targets the visible editor at ${viewport.width}px (#203)`, async ({ page, browserName, isMobile }) => {
    test.skip(browserName !== "chromium" || isMobile, "Runs both viewports in Chromium");
    await page.setViewportSize(viewport);
    const layout = await openEditor(page, "Body");
    const fullscreenButton = layout.getByTestId("editor-fullscreen-button");
    const buttonIsInFullscreen = () => fullscreenButton.evaluate(
      (element) => document.fullscreenElement?.contains(element) ?? false,
    );

    await layout.getByTestId("editor-title-input").press("Control+Shift+F");
    await expect.poll(buttonIsInFullscreen).toBe(true);
    await fullscreenButton.click();
    await expect.poll(buttonIsInFullscreen).toBe(false);
    await fullscreenButton.click();
    await expect.poll(buttonIsInFullscreen).toBe(true);
  });
}

async function sendImage(editor: Locator, filename: string, dropLine?: number) {
  await editor.evaluate((content, { filename, dropLine }) => {
    const transfer = new DataTransfer();
    const file = filename.endsWith(".svg")
      ? new File(["<svg xmlns='http://www.w3.org/2000/svg'/>"], filename, { type: "image/svg+xml" })
      : new File([new Uint8Array([0, 1, 2, 3])], filename, { type: "image/png" });
    transfer.items.add(file);
    if (dropLine == null) {
      content.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
      return;
    }

    const line = content.querySelectorAll(".cm-line")[dropLine];
    const range = document.createRange();
    range.selectNodeContents(line);
    const { right, top, height } = range.getBoundingClientRect();
    line.dispatchEvent(new DragEvent("drop", {
      clientX: right + 1,
      clientY: top + height / 2,
      dataTransfer: transfer,
      bubbles: true,
      cancelable: true,
    }));
  }, { filename, dropLine });
}

test("paste and drop keep their positions when images complete out of order (#205)", async ({ page, browserName, isMobile }) => {
  test.skip(browserName !== "chromium" || isMobile, "Exercises desktop drag-and-drop in Chromium");
  const first = "First insertion point";
  const second = "Second insertion point";
  const layout = await openEditor(page, `${first}\n${second}`);
  const uploads = new Map<string, Route>();
  await page.route("**/api/images", (route) => {
    const filename = route.request().postData()?.includes('filename="first.png"') ? "first.png" : "second.png";
    uploads.set(filename, route);
  });
  const input = layout.getByTestId("editor-content-input");
  await input.press("Control+Home");
  await input.press("End");
  await sendImage(input, "first.png");
  await expect.poll(() => uploads.has("first.png")).toBe(true);
  await page.keyboard.insertText(" trailing text");

  // The caret is still on the first line when the second image is dropped.
  await sendImage(input, "second.png", 1);
  await expect.poll(() => uploads.has("second.png")).toBe(true);
  await input.press("Control+Home");
  await page.keyboard.insertText("Prefix ");

  const secondUrl = "https://example.com/second.png";
  await input.press("Control+End");
  await uploads.get("second.png")!.fulfill({ json: { url: secondUrl } });
  await expect(input.locator(".cm-line").nth(1)).toHaveText(`${second}![image](${secondUrl})`);
  await page.keyboard.insertText(" after image");
  await expect(input.locator(".cm-line").nth(1)).toHaveText(`${second}![image](${secondUrl}) after image`);
  await expect(input.locator(".cm-line").first()).toHaveText(`Prefix ${first} trailing text`);

  const firstUrl = "https://example.com/first.png";
  await uploads.get("first.png")!.fulfill({ json: { url: firstUrl } });
  await expect(input.locator(".cm-line").first()).toHaveText(`Prefix ${first}![image](${firstUrl}) trailing text`);
  await expect(input.locator(".cm-line").nth(1)).toHaveText(`${second}![image](${secondUrl}) after image`);
});

test("a failed image drop shows retry instructions and leaves the body intact (#206)", async ({ page, browserName, isMobile }) => {
  test.skip(browserName !== "chromium" || isMobile, "Exercises desktop drag-and-drop in Chromium");
  const layout = await openEditor(page, "Original body");
  const input = layout.getByTestId("editor-content-input");
  const alert = layout.getByRole("alert");
  await page.route("**/api/images", (route) => route.fulfill({ status: 503, json: {} }));

  await sendImage(input, "failed.svg", 0);
  await expect(alert).toHaveText("Image upload failed. Drop or paste the image again to retry.");
  await expect(input).toHaveText("Original body");

  await page.unroute("**/api/images");
  const url = "https://example.com/retried.png";
  await page.route("**/api/images", (route) => route.fulfill({ json: { url } }));
  await sendImage(input, "retried.png", 0);
  await expect(alert).toBeHidden();
  await expect(input).toHaveText(`Original body![image](${url})`);
});
