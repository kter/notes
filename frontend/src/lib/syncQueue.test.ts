import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "./api";
import { syncQueue } from "./syncQueue";
import { notesDB, type PendingChange } from "./indexedDB";
import type { Note, WorkspaceChangesRequest } from "@/types";
import { mockWorkspaceServer } from "./sync/workspaceServer.test-support";

vi.mock("./indexedDB", () => ({
  notesDB: {
    getPendingChanges: vi.fn(),
    mergePendingChange: vi.fn(),
    removePendingChange: vi.fn(),
    clearPendingChanges: vi.fn(),
    deleteNote: vi.fn(),
    deleteFolder: vi.fn(),
    saveNotes: vi.fn(),
    getNote: vi.fn(),
    saveFolders: vi.fn(),
  },
}));

vi.mock("./workspaceSync", async (importOriginal) => ({
  ...await importOriginal<typeof import("./workspaceSync")>(),
  getWorkspaceSyncRequestMetadata: vi.fn(() => ({
    device_id: "device-1",
    base_cursor: "cursor-1",
  })),
  persistWorkspaceSnapshot: vi.fn(async (snapshot) => {
    await notesDB.saveFolders(snapshot.folders);
    await notesDB.saveNotes(snapshot.notes);
  }),
}));

function buildChange(overrides: Partial<PendingChange> = {}): PendingChange {
  return {
    id: overrides.id ?? "change-1",
    type: overrides.type ?? "update",
    entityType: overrides.entityType ?? "note",
    entityId: overrides.entityId ?? "note-1",
    data: overrides.data ?? { content: "content" },
    expectedVersion: overrides.expectedVersion,
    timestamp: overrides.timestamp ?? 1,
  };
}

function buildServerNote(id: string): Note {
  return {
    id, title: "Title", content: "Initial body", user_id: "user-1", folder_id: null,
    version: 1, created_at: "2024-01-01T00:00:00.000Z", updated_at: "2024-01-01T00:00:00.000Z",
    deleted_at: null,
  };
}

describe("syncQueue", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(notesDB.mergePendingChange).mockImplementation(async (merge) => {
      const { remove, change } = merge(await notesDB.getPendingChanges());
      for (const id of remove) await notesDB.removePendingChange(id);

      return change;
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    window.localStorage.clear();
    window.localStorage.setItem("notes-workspace-device-id", "device-1");
    window.localStorage.setItem("notes-workspace-cursor", "cursor-1");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("merges create followed by update into one create operation", async () => {
    vi.mocked(notesDB.getPendingChanges).mockResolvedValue([
      buildChange({
        id: "create-1",
        type: "create",
        data: { title: "Draft", content: "Before" },
      }),
    ]);

    const merged = await syncQueue.addChange("update", "note", "note-1", { content: "After" });

    expect(notesDB.removePendingChange).toHaveBeenCalledWith("create-1");
    expect(merged).toEqual(
      expect.objectContaining({
        type: "create",
        entityType: "note",
        entityId: "note-1",
        data: { title: "Draft", content: "After" },
      })
    );
  });

  it("drops create followed by delete without enqueueing anything", async () => {
    vi.mocked(notesDB.getPendingChanges).mockResolvedValue([
      buildChange({
        id: "create-1",
        type: "create",
        entityId: "temp-note-1",
      }),
    ]);

    const deleted = await syncQueue.addChange("delete", "note", "temp-note-1");

    expect(notesDB.removePendingChange).toHaveBeenCalledWith("create-1");
    expect(deleted).toBeUndefined();
  });

  it("removes permanent client errors from the queue and continues", async () => {
    vi.mocked(notesDB.getPendingChanges).mockResolvedValue([
      buildChange({
        id: "change-404",
        type: "update",
        entityId: "note-missing",
      }),
      buildChange({
        id: "change-success",
        type: "delete",
        entityId: "note-2",
      }),
    ]);

    const snapshot = { cursor: "c2", server_time: "2024-01-01T00:00:02.000Z", folders: [], notes: [] };
    const apiClient = {
      applyWorkspaceChanges: vi
        .fn()
        .mockRejectedValueOnce(new ApiError(404, "Not Found", { detail: "missing" }))
        .mockRejectedValueOnce(new ApiError(404, "Not Found", { detail: "missing" }))
        .mockResolvedValueOnce({ applied: [], snapshot }),
      getWorkspaceSnapshot: vi.fn(),
    };

    const result = await syncQueue.processQueue(apiClient);

    expect(notesDB.removePendingChange).toHaveBeenNthCalledWith(1, "change-404");
    expect(notesDB.removePendingChange).toHaveBeenNthCalledWith(2, "change-success");
    expect(result).toEqual({
      success: true,
      syncedCount: 1,
      failedCount: 0,
      errors: [],
      snapshot,
    });
  });

  it.each([
    new ApiError(429, "Too Many Requests", { detail: "retry later" }),
    new ApiError(408, "Request Timeout", {}),
    new DOMException("Request timed out", "TimeoutError"),
  ])("keeps transient errors in the queue for retry (%s)", async (error) => {
    vi.mocked(notesDB.getPendingChanges).mockResolvedValue([
      buildChange({
        id: "change-429",
        type: "update",
        entityId: "note-1",
      }),
    ]);

    const apiClient = {
      applyWorkspaceChanges: vi
        .fn()
        .mockRejectedValueOnce(error),
      getWorkspaceSnapshot: vi.fn(),
    };

    const result = await syncQueue.processQueue(apiClient);

    expect(notesDB.removePendingChange).not.toHaveBeenCalled();
    expect(result.success).toBe(false);
    expect(result.failedCount).toBe(1);
    expect(result.errors).toHaveLength(1);
  });

  it("batches pending changes through workspace changes and persists the snapshot", async () => {
    vi.mocked(notesDB.getPendingChanges).mockResolvedValue([
      buildChange({
        id: "change-create",
        type: "create",
        entityId: "temp-note-1",
        data: { title: "Draft", content: "" },
      }),
      buildChange({
        id: "change-update",
        type: "update",
        entityId: "note-1",
        data: { content: "After" },
        expectedVersion: 3,
      }),
    ]);

    const snapshot = {
      cursor: "cursor-1",
      server_time: "2024-01-01T00:00:00.000Z",
      folders: [],
      notes: [
        {
          id: "note-1",
          title: "Title",
          content: "After",
          user_id: "user-1",
          folder_id: null,
          version: 4,
          created_at: "2024-01-01T00:00:00.000Z",
          updated_at: "2024-01-01T00:00:01.000Z",
          deleted_at: null,
        },
      ],
    };

    const apiClient = {
      applyWorkspaceChanges: vi.fn().mockResolvedValue({
        applied: [],
        snapshot,
      }),
      getWorkspaceSnapshot: vi.fn(),
    };

    const result = await syncQueue.processQueue(apiClient);

    expect(apiClient.applyWorkspaceChanges).toHaveBeenCalledWith({
      device_id: "device-1",
      base_cursor: "cursor-1",
      changes: [
        {
          entity: "note",
          operation: "create",
          entity_id: undefined,
          client_mutation_id: "change-create",
          expected_version: undefined,
          payload: { title: "Draft", content: "" },
        },
        {
          entity: "note",
          operation: "update",
          entity_id: "note-1",
          client_mutation_id: "change-update",
          expected_version: 3,
          payload: { content: "After" },
        },
      ],
    });
    expect(notesDB.deleteNote).toHaveBeenCalledWith("temp-note-1");
    expect(notesDB.saveNotes).toHaveBeenCalledWith(snapshot.notes);
    expect(result.snapshot).toEqual(snapshot);
    expect(result.syncedCount).toBe(2);
  });

  it("calls the provided snapshot callback after a successful sync", async () => {
    vi.mocked(notesDB.getPendingChanges).mockResolvedValue([
      buildChange({
        id: "change-update",
        type: "update",
        entityId: "note-1",
        data: { content: "After" },
        expectedVersion: 3,
      }),
    ]);

    const snapshot = {
      cursor: "cursor-1",
      server_time: "2024-01-01T00:00:00.000Z",
      folders: [],
      notes: [],
    };

    const apiClient = {
      applyWorkspaceChanges: vi.fn().mockResolvedValue({
        applied: [],
        snapshot,
      }),
      getWorkspaceSnapshot: vi.fn(),
    };
    const onSnapshotSynced = vi.fn();

    await syncQueue.processQueue(apiClient, { onSnapshotSynced });

    expect(onSnapshotSynced).toHaveBeenCalledWith(snapshot);
  });

  it.each([true, false])("isolates a conflict and replays the other change with its mutation ID (conflict first: %s)", async (conflictFirst) => {
    const conflict = new ApiError(409, "Conflict", { detail: "stale version" });
    const conflictingChange = buildChange({ id: "change-409" });
    const otherChange = buildChange({ id: "change-other", entityId: "note-2" });
    vi.mocked(notesDB.getPendingChanges).mockResolvedValue([
      ...(conflictFirst ? [conflictingChange, otherChange] : [otherChange, conflictingChange]),
    ]);

    const snapshot = {
      cursor: "cursor-2",
      server_time: "2024-01-01T00:00:02.000Z",
      folders: [],
      notes: [],
    };

    const appliedIds = new Set<string>();
    const applyOtherChange = vi.fn();
    const apiClient = {
      applyWorkspaceChanges: vi.fn(async ({ changes }: WorkspaceChangesRequest) => {
        for (const change of changes) {
          if (change.client_mutation_id === conflictingChange.id) throw conflict;
          if (change.client_mutation_id && !appliedIds.has(change.client_mutation_id)) {
            applyOtherChange();
            appliedIds.add(change.client_mutation_id);
          }
        }
        return { applied: [], snapshot };
      }),
      getWorkspaceSnapshot: vi.fn().mockResolvedValue(snapshot),
    };

    const result = await syncQueue.processQueue(apiClient);

    expect(apiClient.getWorkspaceSnapshot).toHaveBeenCalledTimes(1);
    expect(apiClient.applyWorkspaceChanges).toHaveBeenCalledTimes(3);
    expect(applyOtherChange).toHaveBeenCalledTimes(1);
    expect(notesDB.removePendingChange).toHaveBeenCalledWith("change-409");
    expect(notesDB.removePendingChange).toHaveBeenCalledWith("change-other");
    expect(result).toEqual({
      success: false,
      syncedCount: 1,
      failedCount: 0,
      errors: [],
      errorCode: "conflict",
      snapshot,
    });
  });

  it("forwards the snapshot callback when refreshing after conflicts", async () => {
    vi.mocked(notesDB.getPendingChanges).mockResolvedValue([
      buildChange({
        id: "change-409",
        type: "update",
        entityId: "note-1",
      }),
    ]);

    const snapshot = {
      cursor: "cursor-2",
      server_time: "2024-01-01T00:00:02.000Z",
      folders: [],
      notes: [],
    };

    const apiClient = {
      applyWorkspaceChanges: vi
        .fn()
        .mockRejectedValueOnce(new ApiError(409, "Conflict", { detail: "stale version" })),
      getWorkspaceSnapshot: vi.fn().mockResolvedValue(snapshot),
    };
    const onSnapshotSynced = vi.fn();

    await syncQueue.processQueue(apiClient, { onSnapshotSynced });

    expect(onSnapshotSynced).toHaveBeenCalledWith(snapshot);
  });

  it("keeps an unrelated queued edit and its cached body when retrying it fails", async () => {
    const stale = buildChange({ id: "stale" });
    const pending = buildChange({ id: "pending", entityId: "note-2", data: { content: "offline draft" } });
    const note = {
      id: pending.entityId, title: "Title", content: "server body", user_id: "user-1",
      folder_id: null, version: 1, created_at: "2024-01-01T00:00:00.000Z",
      updated_at: "2024-01-01T00:00:00.000Z", deleted_at: null,
    };
    const snapshot = { cursor: "c2", server_time: note.updated_at, folders: [], notes: [note] };
    const conflict = new ApiError(409, "Conflict", {});
    const onSnapshotSynced = vi.fn();
    vi.mocked(notesDB.getPendingChanges).mockResolvedValue([stale, pending]);

    const result = await syncQueue.processQueue({
      applyWorkspaceChanges: vi.fn()
        .mockRejectedValueOnce(conflict)
        .mockRejectedValueOnce(conflict)
        .mockRejectedValueOnce(new DOMException("Timed out", "TimeoutError")),
      getWorkspaceSnapshot: vi.fn().mockResolvedValue(snapshot),
    }, { onSnapshotSynced });

    expect(result).toMatchObject({ success: false, failedCount: 1, errorCode: "conflict" });
    expect(notesDB.removePendingChange).toHaveBeenCalledExactlyOnceWith(stale.id);
    const localNotes = [{ ...note, content: "offline draft" }];
    expect(notesDB.saveNotes).toHaveBeenCalledWith(localNotes);
    expect(onSnapshotSynced).toHaveBeenCalledWith({ ...snapshot, notes: localNotes });
  });

  it("merges an offline edit into a queued update from an earlier session", async () => {
    const note = buildServerNote("note-1");
    const beforeReload = buildChange({
      id: "before-reload", entityId: note.id, expectedVersion: note.version,
      data: { title: "Offline title", content: "Earlier draft" },
    });
    const queue = new Map([[beforeReload.id, beforeReload]]);
    vi.mocked(notesDB.getPendingChanges).mockImplementation(async () => [...queue.values()]);
    vi.mocked(notesDB.mergePendingChange).mockImplementation(async (merge) => {
      const { remove, change } = merge([...queue.values()]);
      for (const id of remove) queue.delete(id);
      if (change) queue.set(change.id, change);
      return change;
    });
    vi.mocked(notesDB.removePendingChange).mockImplementation(async (id) => { queue.delete(id); });
    const server = mockWorkspaceServer([note]);

    await syncQueue.addChange("update", "note", note.id, { content: "Latest draft" }, { expectedVersion: 99 });

    expect(queue.size).toBe(1);
    expect(queue.has(beforeReload.id)).toBe(false);
    expect(await syncQueue.processQueue(server)).toMatchObject({ success: true, syncedCount: 1 });
    expect(server.conflicts).not.toHaveBeenCalled();
    expect(server.notes.get(note.id)).toMatchObject({ title: "Offline title", content: "Latest draft", version: 2 });
    expect(queue.size).toBe(0);
  });

  it("replays a committed create from a partial batch and sends changes after the conflict", async () => {
    const earlier = buildServerNote("earlier");
    const stale = buildServerNote("stale");
    const later = buildServerNote("later");
    const server = mockWorkspaceServer([earlier, stale, later]);
    vi.mocked(notesDB.getPendingChanges).mockResolvedValue([
      buildChange({ id: "create", type: "create", entityId: "temp-note-1", data: { content: "created once" } }),
      buildChange({ id: "before-conflict", entityId: earlier.id, expectedVersion: 1, data: { content: "earlier edit" } }),
      buildChange({ id: "conflict", entityId: stale.id, expectedVersion: 0, data: { content: "stale edit" } }),
      buildChange({ id: "after-conflict", entityId: later.id, expectedVersion: 1, data: { content: "later edit" } }),
    ]);

    const result = await syncQueue.processQueue(server);

    expect(result).toMatchObject({ success: false, errorCode: "conflict", syncedCount: 3 });
    expect(server.applyWorkspaceChanges.mock.calls.filter(([request]) =>
      request.changes.some((change) => change.client_mutation_id === "create")
    )).toHaveLength(2);
    expect(server.notes.size).toBe(4);
    expect(server.notes.get(server.applied.get("create")!.result.entity_id)?.content).toBe("created once");
    expect(server.notes.get(earlier.id)).toMatchObject({ content: "earlier edit", version: 2 });
    expect(server.notes.get(later.id)).toMatchObject({ content: "later edit", version: 2 });
    expect(notesDB.deleteNote).toHaveBeenCalledExactlyOnceWith("temp-note-1");
    expect(server.applied.has("conflict")).toBe(false);
  });

  it("does not replay a pending draft while the editor is saving the same note", async () => {
    const active = buildChange({ id: "editor-draft" });
    const other = buildChange({ id: "unrelated", entityId: "note-2" });
    vi.mocked(notesDB.getPendingChanges).mockResolvedValue([active, other]);
    const snapshot = { cursor: "c2", server_time: "2024-01-01T00:00:02.000Z", folders: [], notes: [] };
    const applyWorkspaceChanges = vi.fn().mockResolvedValue({ applied: [], snapshot });
    const release = syncQueue.reserveNoteSave(active.entityId);
    try {
      await syncQueue.processQueue({ applyWorkspaceChanges, getWorkspaceSnapshot: vi.fn() });
      expect(applyWorkspaceChanges).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        changes: [expect.objectContaining({ client_mutation_id: other.id })],
      }));
      expect(notesDB.removePendingChange).toHaveBeenCalledExactlyOnceWith(other.id);
    } finally {
      release();
    }
  });
});
