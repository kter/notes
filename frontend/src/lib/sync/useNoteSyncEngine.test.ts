import { act, renderHook, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api";
import { notesDB, type PendingChange } from "@/lib/indexedDB";
import { syncQueue } from "@/lib/syncQueue";
import { calculateHash } from "@/lib/utils";
import type { Note, WorkspaceChangesResponse } from "@/types";
import { noteBodyStore } from "./noteBodyStore";
import { mockWorkspaceServer } from "./workspaceServer.test-support";

const getApiMock = vi.fn();
const getWorkspaceSyncRequestMetadataMock = vi.fn(() => ({
  device_id: "device-1",
  base_cursor: "cursor-1",
}));
const translationMap = {
  "sync.serverSyncFailed": "Failed to sync with the server",
  "sync.offlineSyncUnavailable": "Cannot sync while offline",
  "sync.localSaveFailed": "Failed to save locally",
  "sync.conflictReloaded": "Conflict reloaded",
  "sync.retryingIn": "Retrying in {{seconds}}s...",
  "sync.sessionExpired": "Your session expired. Please sign in again.",
  "sync.retryExhausted": "Sync failed after multiple attempts (saved locally).",
} as const;
const refreshWorkspaceSnapshotMock = vi.fn();
const onSnapshotSyncedMock = vi.fn();

vi.mock("@/hooks/useApi", () => ({
  useApi: () => ({
    getApi: getApiMock,
  }),
}));

vi.mock("@/hooks/useTranslation", () => ({
  useTranslation: () => ({
    t: (key: keyof typeof translationMap) => translationMap[key] ?? key,
  }),
}));

const queued = new Map<string, PendingChange>();
const cached = new Map<string, Note>();

vi.mock("@/lib/indexedDB", () => ({
  notesDB: {
    saveNote: vi.fn(),
    saveNoteBody: vi.fn(),
    deleteNote: vi.fn(),
    getNote: vi.fn(),
    saveNotes: vi.fn(),
    saveFolders: vi.fn(),
    deleteFolder: vi.fn(),
    getPendingChanges: vi.fn(),
    mergePendingChange: vi.fn(),
    removePendingChange: vi.fn(),
  },
}));

vi.mock("@/lib/utils", () => ({
  calculateHash: vi.fn(),
}));

vi.mock("@/lib/workspaceSync", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/workspaceSync")>(),
  refreshWorkspaceSnapshot: (...args: unknown[]) => refreshWorkspaceSnapshotMock(...args),
  getWorkspaceSyncRequestMetadata: () => getWorkspaceSyncRequestMetadataMock(),
}));

const notifySessionExpiredMock = vi.fn();
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    notifySessionExpired: notifySessionExpiredMock,
  }),
}));

import { useNoteSyncEngine } from "./useNoteSyncEngine";

function buildNote(overrides: Partial<Note> = {}): Note {
  return {
    id: overrides.id ?? "note-1",
    title: overrides.title ?? "Title",
    content: overrides.content ?? "Content",
    user_id: overrides.user_id ?? "user-1",
    folder_id: overrides.folder_id ?? null,
    version: overrides.version ?? 1,
    created_at: overrides.created_at ?? "2024-01-01T00:00:00.000Z",
    updated_at: overrides.updated_at ?? "2024-01-01T00:00:00.000Z",
    deleted_at: overrides.deleted_at ?? null,
  };
}

function useNoteSyncEngineHarness(
  initialNotes: Note[],
  selectedFolderId: string | null = null,
  initialSelectedNoteId: string | null = null
) {
  const [notes, setNotes] = useState(initialNotes);
  const [selectedNoteId, setSelectedNoteId] = useState(initialSelectedNoteId);

  return {
    notes,
    selectedNoteId,
    setSelectedNoteId,
    ...useNoteSyncEngine({
      notes,
      setNotes,
      selectedFolderId,
      selectedNoteId,
      setSelectedNoteId,
      onSnapshotSynced: onSnapshotSyncedMock,
    }),
  };
}

describe("useNoteSyncEngine", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(calculateHash).mockResolvedValue("hash-123");
    queued.clear();
    cached.clear();
    noteBodyStore.delete("note-1");
    vi.mocked(notesDB.getPendingChanges).mockImplementation(async () =>
      structuredClone([...queued.values()])
    );
    vi.mocked(notesDB.mergePendingChange).mockImplementation(async (merge) => {
      const { change, remove } = merge(structuredClone([...queued.values()]));
      for (const id of remove) queued.delete(id);
      if (change) queued.set(change.id, structuredClone(change));
      return change;
    });
    vi.mocked(notesDB.removePendingChange).mockImplementation(async (id) => { queued.delete(id); });
    vi.mocked(notesDB.saveNote).mockImplementation(async (note) => { cached.set(note.id, note); });
    vi.mocked(notesDB.saveNoteBody).mockImplementation(async (id, content) => {
      const note = cached.get(id);
      if (note) cached.set(id, { ...note, content });
    });
    vi.mocked(notesDB.deleteNote).mockImplementation(async (id) => { cached.delete(id); });
    vi.mocked(notesDB.getNote).mockImplementation(async (id) => cached.get(id));
    vi.mocked(notesDB.saveNotes).mockImplementation(async (notes) => {
      for (const note of notes) cached.set(note.id, note);
    });
    vi.mocked(notesDB.saveFolders).mockResolvedValue();
    vi.mocked(notesDB.deleteFolder).mockResolvedValue();
    onSnapshotSyncedMock.mockReset();
    Object.defineProperty(window.navigator, "onLine", {
      configurable: true,
      value: true,
    });
  });

  it("replaces a temp note with the server note on create", async () => {
    const serverNote = buildNote({
      id: "server-note-1",
      content: "",
      folder_id: "folder-1",
    });

    getApiMock.mockResolvedValue({
      applyWorkspaceChanges: vi.fn().mockResolvedValue({
        applied: [
          {
            entity: "note",
            operation: "create",
            entity_id: serverNote.id,
            client_mutation_id: null,
            folder: null,
            note: serverNote,
          },
        ],
        snapshot: {
          folders: [],
          notes: [serverNote],
          cursor: "cursor-1",
          server_time: "2024-01-01T00:00:00.000Z",
        },
      }),
    });

    const { result } = renderHook(() =>
      useNoteSyncEngineHarness([], "folder-1")
    );

    await act(async () => {
      await result.current.handleCreateNote();
    });

    await waitFor(() => {
      expect(result.current.notes).toEqual([{ ...serverNote, snippet: "" }]);
      expect(result.current.selectedNoteId).toBe("server-note-1");
    });

    expect(onSnapshotSyncedMock).toHaveBeenCalledWith({
      folders: [],
      notes: [serverNote],
      cursor: "cursor-1",
      server_time: "2024-01-01T00:00:00.000Z",
    });
    expect(result.current.savedHashes).toEqual({ "server-note-1": "hash-123" });
    expect(result.current.syncStatus.remote).toBe("synced");
  });

  it("syncs to the server immediately when immediate option is set, without waiting for the debounce", async () => {
    const initialNote = buildNote();
    const updatedServerNote = buildNote({ content: "AI edit", version: 2 });
    const applyWorkspaceChanges = vi.fn().mockResolvedValue({
      applied: [
        {
          entity: "note",
          operation: "update",
          entity_id: initialNote.id,
          client_mutation_id: null,
          folder: null,
          note: updatedServerNote,
        },
      ],
      snapshot: {
        folders: [],
        notes: [updatedServerNote],
        cursor: "cursor-2",
        server_time: "2024-01-02T00:00:00.000Z",
      },
    });
    getApiMock.mockResolvedValue({ applyWorkspaceChanges });

    const { result } = renderHook(() =>
      useNoteSyncEngineHarness([initialNote], null, initialNote.id)
    );

    await act(async () => {
      await result.current.handleUpdateNote(
        initialNote.id,
        { content: "AI edit" },
        { immediate: true }
      );
    });

    // Server sync should fire without advancing the 5-second debounce timer
    await waitFor(() => {
      expect(applyWorkspaceChanges).toHaveBeenCalledTimes(1);
      expect(result.current.syncStatus.remote).toBe("synced");
    });
  });

  it("queues offline updates when the debounced remote sync runs", async () => {
    vi.useFakeTimers();
    Object.defineProperty(window.navigator, "onLine", {
      configurable: true,
      value: false,
    });

    const initialNote = buildNote();
    const { result } = renderHook(() =>
      useNoteSyncEngineHarness([initialNote], null, initialNote.id)
    );

    await act(async () => {
      await result.current.handleUpdateNote(initialNote.id, {
        content: "Offline update",
      });
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    expect([...queued.values()]).toMatchObject([{
      type: "update", entityId: initialNote.id, data: { content: "Offline update" }, expectedVersion: 1,
    }]);
    expect(result.current.syncStatus.remote).toBe("failed");
    expect(result.current.syncStatus.lastError).toBe("Cannot sync while offline");

    vi.useRealTimers();
  });

  it("saves a content-only edit locally before the debounce fires", async () => {
    vi.useFakeTimers();
    Object.defineProperty(window.navigator, "onLine", {
      configurable: true,
      value: true,
    });

    const initialNote = buildNote();
    const { result } = renderHook(() =>
      useNoteSyncEngineHarness([initialNote], null, initialNote.id)
    );

    await act(async () => {
      await result.current.handleUpdateNote(initialNote.id, {
        content: "Updated content",
      });
    });

    // ローカルには即座に書き込まれ、notes[] には snippet だけが反映される。
    expect(notesDB.saveNoteBody).toHaveBeenCalledWith(initialNote.id, "Updated content");
    expect(notesDB.saveNote).not.toHaveBeenCalled();
    expect(result.current.notes[0]?.snippet).toBe("Updated content");
    // デバウンスが発火するまでサーバーへは送られない。
    expect(result.current.syncStatus.remote).toBe("unsynced");

    vi.useRealTimers();
  });

  it("does not blank the stored body when only metadata changes on an unopened note", async () => {
    // 回帰テスト: 以前の優先順位式は
    //   bodyOnly ?? noteBodyStore.get(id) ?? note.content ?? ""
    // で、get が未登録でも "" を返すため第 3 項に到達せず、今セッションで
    // 一度も開いていないノートのタイトル変更が IndexedDB の本文を空にしていた。
    vi.useFakeTimers();
    Object.defineProperty(window.navigator, "onLine", {
      configurable: true,
      value: true,
    });

    const initialNote = buildNote({ content: "Body written in an earlier session" });
    noteBodyStore.delete(initialNote.id);

    const { result } = renderHook(() =>
      useNoteSyncEngineHarness([initialNote], null, initialNote.id)
    );

    await act(async () => {
      await result.current.handleUpdateNote(initialNote.id, { title: "Renamed" });
    });

    expect(notesDB.saveNote).toHaveBeenCalledWith(
      expect.objectContaining({
        id: initialNote.id,
        title: "Renamed",
        content: "Body written in an earlier session",
      })
    );

    vi.useRealTimers();
  });

  it("applies the synced snapshot after an online update succeeds", async () => {
    vi.useFakeTimers();

    const initialNote = buildNote();
    const updatedServerNote = buildNote({
      content: "Server update",
      version: 2,
      updated_at: "2024-01-02T00:00:00.000Z",
    });
    const snapshot = {
      folders: [],
      notes: [updatedServerNote],
      cursor: "cursor-2",
      server_time: "2024-01-02T00:00:00.000Z",
    };

    getApiMock.mockResolvedValue({
      applyWorkspaceChanges: vi.fn().mockResolvedValue({
        applied: [
          {
            entity: "note",
            operation: "update",
            entity_id: updatedServerNote.id,
            client_mutation_id: null,
            folder: null,
            note: updatedServerNote,
          },
        ],
        snapshot,
      }),
    });

    const { result } = renderHook(() =>
      useNoteSyncEngineHarness([initialNote], null, initialNote.id)
    );

    await act(async () => {
      await result.current.handleUpdateNote(initialNote.id, {
        content: "Local update",
      });
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
      await result.current.triggerServerSync(initialNote.id);
    });

    expect(onSnapshotSyncedMock).toHaveBeenCalledWith(snapshot);
    expect(result.current.syncStatus.remote).toBe("synced");

    vi.useRealTimers();
  });

  it("keeps the last acknowledged version across rapid debounced edits", async () => {
    vi.useFakeTimers();

    const initialNote = buildNote();
    const serverNote = buildNote({
      content: "second draft",
      version: 2,
      updated_at: "2024-01-02T00:00:00.000Z",
    });
    const applyWorkspaceChanges = vi.fn().mockResolvedValue({
      applied: [
        {
          entity: "note",
          operation: "update",
          entity_id: serverNote.id,
          client_mutation_id: null,
          folder: null,
          note: serverNote,
        },
      ],
      snapshot: {
        folders: [],
        notes: [serverNote],
        cursor: "cursor-2",
        server_time: "2024-01-02T00:00:00.000Z",
      },
    });
    getApiMock.mockResolvedValue({ applyWorkspaceChanges });

    const { result } = renderHook(() =>
      useNoteSyncEngineHarness([initialNote], null, initialNote.id)
    );

    await act(async () => {
      await result.current.handleUpdateNote(initialNote.id, {
        content: "first draft",
      });
    });

    await act(async () => {
      await result.current.handleUpdateNote(initialNote.id, {
        content: "second draft",
      });
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
      await result.current.triggerServerSync(initialNote.id);
    });

    expect(applyWorkspaceChanges).toHaveBeenCalledTimes(1);
    expect(applyWorkspaceChanges).toHaveBeenCalledWith({
      device_id: "device-1",
      base_cursor: "cursor-1",
      changes: [
        {
          entity: "note",
          operation: "update",
          entity_id: initialNote.id,
          client_mutation_id: expect.any(String),
          expected_version: 1,
          payload: { content: "second draft" },
        },
      ],
    });
    expect(result.current.syncStatus.remote).toBe("synced");

    vi.useRealTimers();
  });

  it("sends only the latest edit after the in-flight save supplies its version", async () => {
    const initialNote = buildNote();
    cached.set(initialNote.id, initialNote);
    const server = mockWorkspaceServer([initialNote]);
    let release!: (response: WorkspaceChangesResponse) => void;
    const firstResponse = new Promise<WorkspaceChangesResponse>((resolve) => { release = resolve; });
    server.applyWorkspaceChanges.mockReturnValueOnce(firstResponse);
    getApiMock.mockResolvedValue(server);
    const { result } = renderHook(() => useNoteSyncEngineHarness([initialNote]));

    await act(async () => {
      await result.current.handleUpdateNote(initialNote.id, { content: "A" }, { immediate: true });
    });
    await act(async () => {
      await result.current.handleUpdateNote(initialNote.id, { content: "A B" }, { immediate: true });
      await result.current.handleUpdateNote(initialNote.id, { content: "A B C" }, { immediate: true });
    });

    expect(server.applyWorkspaceChanges).toHaveBeenCalledTimes(1);
    expect(cached.get(initialNote.id)?.content).toBe("A B C");
    expect([...queued.values()]).toMatchObject([{ data: { content: "A B C" } }]);
    const [firstRequest] = server.applyWorkspaceChanges.mock.calls[0];
    await act(async () => {
      release(server.apply(firstRequest));
      await result.current.triggerServerSync(initialNote.id);
    });

    expect(server.applyWorkspaceChanges.mock.calls.map(([request]) => request.changes)).toMatchObject([
      [{ expected_version: 1, payload: { content: "A" } }],
      [{ expected_version: 2, payload: { content: "A B C" } }],
    ]);
    expect(onSnapshotSyncedMock).toHaveBeenCalledTimes(1);
    expect(server.conflicts).not.toHaveBeenCalled();
    expect(server.notes.get(initialNote.id)?.content).toBe("A B C");
    expect(cached.get(initialNote.id)?.content).toBe("A B C");
    expect(queued.size).toBe(0);
  });

  it("sends an immediate edit that arrives after the previous save releases its lock", async () => {
    const note = buildNote();
    const server = mockWorkspaceServer([note]);
    getApiMock.mockResolvedValue(server);
    const { result } = renderHook(() => useNoteSyncEngineHarness([note]));
    const withNoteSave = syncQueue.withNoteSave.bind(syncQueue);
    const saveSpy = vi.spyOn(syncQueue, "withNoteSave").mockImplementationOnce(async (id, save) => {
      const saved = await withNoteSave(id, save);
      // The save loop has exited, but the hook still holds the old promise.
      await result.current.handleUpdateNote(id, { content: "Latest edit" }, { immediate: true });
      return saved;
    });

    try {
      await act(async () => {
        await result.current.handleUpdateNote(note.id, { content: "First edit" }, { immediate: true });
      });

      expect(server.applyWorkspaceChanges.mock.calls.map(([request]) => request.changes)).toMatchObject([
        [{ expected_version: 1, payload: { content: "First edit" } }],
        [{ expected_version: 2, payload: { content: "Latest edit" } }],
      ]);
      expect(server.notes.get(note.id)?.content).toBe("Latest edit");
      expect(queued.size).toBe(0);
    } finally {
      saveSpy.mockRestore();
    }
  });

  it.each([false, true])("coalesces two offline edits after a TypeError (initial save committed: %s)", async (committed) => {
    vi.useFakeTimers();
    try {
      const note = buildNote();
      cached.set(note.id, note);
      const server = mockWorkspaceServer([note]);
      server.applyWorkspaceChanges.mockImplementationOnce(async (request) => {
        if (committed) server.apply(request);
        throw new TypeError("Connection lost");
      });
      getApiMock.mockResolvedValue(server);
      const { result } = renderHook(() => useNoteSyncEngineHarness([note]));

      await act(async () => {
        await result.current.handleUpdateNote(note.id, { title: "Renamed", content: "first" }, { immediate: true });
        await result.current.triggerServerSync(note.id);
      });
      const [initialId] = queued.keys();
      Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
      for (const content of ["offline 1", "offline 2"]) {
        await act(async () => {
          await result.current.handleUpdateNote(note.id, { content });
          await vi.advanceTimersByTimeAsync(5000);
        });
        expect([...queued.values()]).toMatchObject([{ data: { title: "Renamed", content } }]);
        expect(queued.has(initialId)).toBe(false);
      }

      Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
      expect(await syncQueue.processQueue(server)).toMatchObject({ success: true, syncedCount: 1 });
      expect(server.conflicts).not.toHaveBeenCalled();
      expect(server.notes.get(note.id)).toMatchObject({ title: "Renamed", content: "offline 2" });
      expect(queued.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a keystroke when the queue drain acknowledges an older mutation", async () => {
    vi.useFakeTimers();
    try {
      const note = buildNote();
      const queuedNote = { ...note, content: "queued edit" };
      cached.set(note.id, queuedNote);
      const oldChange = await syncQueue.addChange("update", "note", note.id, { content: queuedNote.content }, { expectedVersion: note.version });
      const server = mockWorkspaceServer([note]);
      let release!: (response: WorkspaceChangesResponse) => void;
      server.applyWorkspaceChanges.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
      getApiMock.mockResolvedValue(server);
      const { result } = renderHook(() => useNoteSyncEngineHarness([queuedNote]));
      const drain = syncQueue.processQueue(server, { onSnapshotSynced: onSnapshotSyncedMock });
      await vi.waitFor(() => expect(server.applyWorkspaceChanges).toHaveBeenCalledTimes(1));

      await act(async () => {
        await result.current.handleUpdateNote(note.id, { content: "new keystroke" });
        await vi.advanceTimersByTimeAsync(5000);
      });
      expect(server.applyWorkspaceChanges).toHaveBeenCalledTimes(1);
      expect(cached.get(note.id)?.content).toBe("new keystroke");

      await act(async () => {
        release(server.apply(server.applyWorkspaceChanges.mock.calls[0][0]));
        await drain;
        expect(cached.get(note.id)?.content).toBe("new keystroke");
        expect(onSnapshotSyncedMock).toHaveBeenCalledWith(expect.objectContaining({
          notes: [expect.objectContaining({ content: "new keystroke" })],
        }));
        await result.current.triggerServerSync(note.id);
      });
      expect(server.applyWorkspaceChanges.mock.calls[1][0].changes).toMatchObject([
        { expected_version: 2, payload: { content: "new keystroke" } },
      ]);
      expect(server.applyWorkspaceChanges.mock.calls[1][0].changes[0].client_mutation_id).not.toBe(oldChange?.id);
      expect(server.conflicts).not.toHaveBeenCalled();
      expect(cached.get(note.id)?.content).toBe("new keystroke");
      expect(server.notes.get(note.id)?.content).toBe("new keystroke");
      expect(queued.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("coalesces a rapid title + content edit into a single change so neither field is lost", async () => {
    vi.useFakeTimers();

    const initialNote = buildNote();
    const serverNote = buildNote({
      title: "New Title",
      content: "New body",
      version: 2,
      updated_at: "2024-01-02T00:00:00.000Z",
    });
    const applyWorkspaceChanges = vi.fn().mockResolvedValue({
      applied: [
        {
          entity: "note",
          operation: "update",
          entity_id: serverNote.id,
          client_mutation_id: null,
          folder: null,
          note: serverNote,
        },
      ],
      snapshot: {
        folders: [],
        notes: [serverNote],
        cursor: "cursor-2",
        server_time: "2024-01-02T00:00:00.000Z",
      },
    });
    getApiMock.mockResolvedValue({ applyWorkspaceChanges });

    const { result } = renderHook(() =>
      useNoteSyncEngineHarness([initialNote], null, initialNote.id)
    );

    // Title edit followed immediately by a content edit, both inside the debounce window.
    await act(async () => {
      await result.current.handleUpdateNote(initialNote.id, { title: "New Title" });
    });
    await act(async () => {
      await result.current.handleUpdateNote(initialNote.id, { content: "New body" });
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
      await result.current.triggerServerSync(initialNote.id);
    });

    // A single coalesced update carrying BOTH fields with one expected_version —
    // no second version-checked request that could 409 and drop the title.
    expect(applyWorkspaceChanges).toHaveBeenCalledTimes(1);
    expect(applyWorkspaceChanges).toHaveBeenCalledWith({
      device_id: "device-1",
      base_cursor: "cursor-1",
      changes: [
        {
          entity: "note",
          operation: "update",
          entity_id: initialNote.id,
          client_mutation_id: expect.any(String),
          expected_version: 1,
          payload: { title: "New Title", content: "New body" },
        },
      ],
    });
    expect(result.current.syncStatus.remote).toBe("synced");

    vi.useRealTimers();
  });

  it("metadata-only update calls saveNote, not saveNoteBody", async () => {
    const initialNote = buildNote();
    const { result } = renderHook(() =>
      useNoteSyncEngineHarness([initialNote], null, initialNote.id)
    );

    await act(async () => {
      await result.current.handleUpdateNote(initialNote.id, { title: "New Title" });
    });

    expect(notesDB.saveNote).toHaveBeenCalledWith(
      expect.objectContaining({ id: initialNote.id, title: "New Title" })
    );
    expect(notesDB.saveNoteBody).not.toHaveBeenCalled();
  });

  it("update with both content and title calls saveNote, not saveNoteBody", async () => {
    const initialNote = buildNote();
    const { result } = renderHook(() =>
      useNoteSyncEngineHarness([initialNote], null, initialNote.id)
    );

    await act(async () => {
      await result.current.handleUpdateNote(initialNote.id, {
        content: "New body",
        title: "New Title",
      });
    });

    expect(notesDB.saveNote).toHaveBeenCalledWith(
      expect.objectContaining({ id: initialNote.id, title: "New Title", content: "New body" })
    );
    expect(notesDB.saveNoteBody).not.toHaveBeenCalled();
  });

  it("surfaces translated local save failures", async () => {
    const initialNote = buildNote();
    vi.mocked(notesDB.saveNoteBody).mockRejectedValueOnce(new Error("indexeddb unavailable"));

    const { result } = renderHook(() =>
      useNoteSyncEngineHarness([initialNote], null, initialNote.id)
    );

    await act(async () => {
      await result.current.handleUpdateNote(initialNote.id, {
        content: "Offline update",
      });
    });

    expect(result.current.syncStatus.local).toBe("failed");
    expect(result.current.syncStatus.lastError).toBe("Failed to save locally");
  });

  it("does not restart the save immediately when reading the cached note fails", async () => {
    const note = buildNote();
    const server = mockWorkspaceServer([note]);
    getApiMock.mockResolvedValue(server);
    vi.mocked(notesDB.getNote).mockRejectedValueOnce(new Error("indexeddb unavailable"));
    const { result } = renderHook(() => useNoteSyncEngineHarness([note]));

    await act(async () => {
      await result.current.handleUpdateNote(note.id, { content: "New edit" }, { immediate: true });
    });

    expect(notesDB.getNote).toHaveBeenCalledTimes(1);
    expect(server.applyWorkspaceChanges).not.toHaveBeenCalled();
    expect(result.current.syncStatus.lastError).toBe("Failed to save locally");
  });

  it("purges the locally stored body when deleting a note offline", async () => {
    Object.defineProperty(window.navigator, "onLine", {
      configurable: true,
      value: false,
    });
    const initialNote = buildNote();
    vi.mocked(notesDB.getNote).mockResolvedValue(initialNote);
    noteBodyStore.set(initialNote.id, "body");
    const { result } = renderHook(() =>
      useNoteSyncEngineHarness([initialNote], null, initialNote.id)
    );

    await act(async () => {
      await result.current.handleDeleteNote(initialNote.id);
    });

    expect(noteBodyStore.has(initialNote.id)).toBe(false);
  });

  it("purges the locally stored body when deleting a note online", async () => {
    Object.defineProperty(window.navigator, "onLine", {
      configurable: true,
      value: true,
    });
    const initialNote = buildNote();
    vi.mocked(notesDB.getNote).mockResolvedValue(initialNote);
    noteBodyStore.set(initialNote.id, "body");
    const snapshot = {
      folders: [],
      notes: [],
      cursor: "cursor-2",
      server_time: "2024-01-02T00:00:00.000Z",
    };
    getApiMock.mockResolvedValue({
      applyWorkspaceChanges: vi.fn().mockResolvedValue({ applied: [], snapshot }),
    });
    const { result } = renderHook(() =>
      useNoteSyncEngineHarness([initialNote], null, initialNote.id)
    );

    await act(async () => {
      await result.current.handleDeleteNote(initialNote.id);
    });

    expect(noteBodyStore.has(initialNote.id)).toBe(false);
  });

  it("refreshes the workspace snapshot when an online update conflicts", async () => {
    const initialNote = buildNote();
    const applyWorkspaceChanges = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(409, "Conflict", { detail: "stale version" }));
    const apiClient = {
      applyWorkspaceChanges,
      getWorkspaceSnapshot: vi.fn(),
    };
    getApiMock.mockResolvedValue(apiClient);
    refreshWorkspaceSnapshotMock.mockResolvedValue(undefined);

    const { result } = renderHook(() =>
      useNoteSyncEngineHarness([initialNote], null, initialNote.id)
    );

    await act(async () => {
      await result.current.handleUpdateNote(initialNote.id, {
        content: "Conflict update",
      });
    });

    await act(async () => {
      await result.current.triggerServerSync(initialNote.id);
    });

    await waitFor(() => {
      expect(refreshWorkspaceSnapshotMock).toHaveBeenCalledWith(apiClient, {
        onSnapshotSynced: expect.any(Function),
        isNoteDirty: expect.any(Function),
      });
    });

    expect(queued.size).toBe(0);
    expect(result.current.syncStatus.remote).toBe("failed");
    expect(result.current.syncStatus.lastError).toBe("Conflict reloaded");
  });

  describe("retry behavior", () => {
    it("fires a first retry after 2s on server failure, then succeeds", async () => {
      vi.useFakeTimers();

      const initialNote = buildNote();
      const updatedServerNote = buildNote({ content: "Synced", version: 2 });
      const snapshot = {
        folders: [],
        notes: [updatedServerNote],
        cursor: "cursor-2",
        server_time: "2024-01-02T00:00:00.000Z",
      };
      const applyWorkspaceChanges = vi
        .fn()
        .mockRejectedValueOnce(new Error("Server error"))
        .mockResolvedValueOnce({
          applied: [{ entity: "note", operation: "update", entity_id: initialNote.id, client_mutation_id: null, folder: null, note: updatedServerNote }],
          snapshot,
        });
      getApiMock.mockResolvedValue({ applyWorkspaceChanges });

      const { result } = renderHook(() =>
        useNoteSyncEngineHarness([initialNote], null, initialNote.id)
      );

      await act(async () => {
        await result.current.handleUpdateNote(initialNote.id, { content: "New content" });
      });

      // Advance past debounce (5s) to trigger first sync attempt
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
        await result.current.triggerServerSync(initialNote.id);
      });

      // After failure, retryCountdown should be set to 2
      expect(result.current.syncStatus.remote).toBe("failed");
      expect(result.current.syncStatus.retryCountdown).toBe(2);

      // Advance 1s — countdown ticks to 1
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(result.current.syncStatus.retryCountdown).toBe(1);

      // Advance another 1s — retry fires, countdown clears
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });

      expect(result.current.syncStatus.remote).toBe("synced");
      expect(result.current.syncStatus.retryCountdown).toBeUndefined();
      expect(applyWorkspaceChanges).toHaveBeenCalledTimes(2);
      expect(applyWorkspaceChanges.mock.calls[1][0].changes).toEqual(
        applyWorkspaceChanges.mock.calls[0][0].changes
      );

      vi.useRealTimers();
    });

    it("countdown decrements each second after failure", async () => {
      vi.useFakeTimers();

      const initialNote = buildNote();
      const applyWorkspaceChanges = vi.fn().mockRejectedValue(new Error("Server error"));
      getApiMock.mockResolvedValue({ applyWorkspaceChanges });

      const { result } = renderHook(() =>
        useNoteSyncEngineHarness([initialNote], null, initialNote.id)
      );

      await act(async () => {
        await result.current.handleUpdateNote(initialNote.id, { content: "edit" });
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
        await result.current.triggerServerSync(initialNote.id);
      });

      expect(result.current.syncStatus.retryCountdown).toBe(2);

      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(result.current.syncStatus.retryCountdown).toBe(1);

      // At 2s: retry fires, fails, sets countdown for next attempt (4s)
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(result.current.syncStatus.retryCountdown).toBe(4);

      vi.useRealTimers();
    });

    it("uses exponential backoff delays: 2s, 4s, 8s", async () => {
      vi.useFakeTimers();

      const initialNote = buildNote();
      const applyWorkspaceChanges = vi.fn().mockRejectedValue(new Error("Server error"));
      getApiMock.mockResolvedValue({ applyWorkspaceChanges });

      const { result } = renderHook(() =>
        useNoteSyncEngineHarness([initialNote], null, initialNote.id)
      );

      await act(async () => {
        await result.current.handleUpdateNote(initialNote.id, { content: "edit" });
      });

      // First call via debounce
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
        await result.current.triggerServerSync(initialNote.id);
      });
      expect(result.current.syncStatus.retryCountdown).toBe(2);
      expect(applyWorkspaceChanges).toHaveBeenCalledTimes(1);

      // Retry attempt 0 → fires after 2s, next delay 4s
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(result.current.syncStatus.retryCountdown).toBe(4);
      expect(applyWorkspaceChanges).toHaveBeenCalledTimes(2);

      // Retry attempt 1 → fires after 4s, next delay 8s
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(result.current.syncStatus.retryCountdown).toBe(8);
      expect(applyWorkspaceChanges).toHaveBeenCalledTimes(3);

      vi.useRealTimers();
    });

    it("keeps retrying beyond 3 attempts until success (no upper limit)", async () => {
      vi.useFakeTimers();

      const initialNote = buildNote();
      const updatedServerNote = buildNote({ content: "Finally synced", version: 6 });
      const snapshot = {
        folders: [],
        notes: [updatedServerNote],
        cursor: "cursor-6",
        server_time: "2024-01-06T00:00:00.000Z",
      };
      // Fail 5 times, then succeed on the 6th call
      const applyWorkspaceChanges = vi
        .fn()
        .mockRejectedValueOnce(new Error("Server error"))
        .mockRejectedValueOnce(new Error("Server error"))
        .mockRejectedValueOnce(new Error("Server error"))
        .mockRejectedValueOnce(new Error("Server error"))
        .mockRejectedValueOnce(new Error("Server error"))
        .mockResolvedValueOnce({
          applied: [{ entity: "note", operation: "update", entity_id: initialNote.id, client_mutation_id: null, folder: null, note: updatedServerNote }],
          snapshot,
        });
      getApiMock.mockResolvedValue({ applyWorkspaceChanges });

      const { result } = renderHook(() =>
        useNoteSyncEngineHarness([initialNote], null, initialNote.id)
      );

      await act(async () => {
        await result.current.handleUpdateNote(initialNote.id, { content: "edit" });
      });

      // Initial call (via debounce) → fail → countdown 2s
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
        await result.current.triggerServerSync(initialNote.id);
      });
      expect(result.current.syncStatus.retryCountdown).toBe(2);

      // Attempt 0 (2s delay) → fail → countdown 4s
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(result.current.syncStatus.retryCountdown).toBe(4);

      // Attempt 1 (4s delay) → fail → countdown 8s
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      expect(result.current.syncStatus.retryCountdown).toBe(8);

      // Attempt 2 (8s delay) — would have been the last under old maxRetryAttempts=3, but now continues
      await act(async () => { await vi.advanceTimersByTimeAsync(8000); });
      expect(result.current.syncStatus.remote).toBe("failed");
      expect(result.current.syncStatus.retryCountdown).toBe(16); // still retrying!

      // Attempt 3 (16s delay) → fail → countdown 30s (clamped)
      await act(async () => { await vi.advanceTimersByTimeAsync(16000); });
      expect(result.current.syncStatus.retryCountdown).toBe(30);

      // Attempt 4 (30s delay) → finally succeeds
      await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
      expect(result.current.syncStatus.remote).toBe("synced");
      expect(result.current.syncStatus.retryCountdown).toBeUndefined();

      // 1 initial + 5 retries = 6 total calls
      expect(applyWorkspaceChanges).toHaveBeenCalledTimes(6);

      vi.useRealTimers();
    });

    it("clamps backoff delay at retryMaxDelayMs (30s) and holds steady", async () => {
      vi.useFakeTimers();

      const initialNote = buildNote();
      const applyWorkspaceChanges = vi.fn().mockRejectedValue(new Error("Server error"));
      getApiMock.mockResolvedValue({ applyWorkspaceChanges });

      const { result } = renderHook(() =>
        useNoteSyncEngineHarness([initialNote], null, initialNote.id)
      );

      await act(async () => {
        await result.current.handleUpdateNote(initialNote.id, { content: "edit" });
      });

      // Initial call → fail
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
        await result.current.triggerServerSync(initialNote.id);
      });

      // Advance through 2s, 4s, 8s, 16s attempts
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });  // attempt 0
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });  // attempt 1
      await act(async () => { await vi.advanceTimersByTimeAsync(8000); });  // attempt 2
      await act(async () => { await vi.advanceTimersByTimeAsync(16000); }); // attempt 3 → countdown 30s

      expect(result.current.syncStatus.retryCountdown).toBe(30);

      // attempt 4 also clamps to 30s (not 64s)
      await act(async () => { await vi.advanceTimersByTimeAsync(30000); }); // attempt 4 → countdown 30s
      expect(result.current.syncStatus.retryCountdown).toBe(30);

      vi.useRealTimers();
    });

    it("cancels pending retry when a new edit is made", async () => {
      vi.useFakeTimers();

      const initialNote = buildNote();
      const updatedServerNote = buildNote({ content: "New edit synced", version: 2 });
      const applyWorkspaceChanges = vi
        .fn()
        .mockRejectedValueOnce(new Error("Server error"))
        .mockResolvedValue({
          applied: [{ entity: "note", operation: "update", entity_id: initialNote.id, client_mutation_id: null, folder: null, note: updatedServerNote }],
          snapshot: { folders: [], notes: [updatedServerNote], cursor: "cursor-2", server_time: "2024-01-02T00:00:00.000Z" },
        });
      getApiMock.mockResolvedValue({ applyWorkspaceChanges });

      const { result } = renderHook(() =>
        useNoteSyncEngineHarness([initialNote], null, initialNote.id)
      );

      // First edit → debounce → fail → countdown starts
      await act(async () => {
        await result.current.handleUpdateNote(initialNote.id, { content: "edit 1" });
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
        await result.current.triggerServerSync(initialNote.id);
      });
      expect(result.current.syncStatus.retryCountdown).toBe(2);

      // New edit cancels retry
      await act(async () => {
        await result.current.handleUpdateNote(initialNote.id, { content: "edit 2" });
      });

      expect(result.current.syncStatus.retryCountdown).toBeUndefined();

      // Advance well past the old retry delay — old retry should NOT fire
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      // Only the initial failed call; no retry from old countdown
      expect(applyWorkspaceChanges).toHaveBeenCalledTimes(1);

      vi.useRealTimers();
    });

    it("cancels pending retry on note switch", async () => {
      vi.useFakeTimers();

      const initialNote = buildNote({ id: "note-1" });
      const applyWorkspaceChanges = vi.fn().mockRejectedValue(new Error("Server error"));
      getApiMock.mockResolvedValue({ applyWorkspaceChanges });

      const { result } = renderHook(() =>
        useNoteSyncEngineHarness([initialNote], null, "note-1")
      );

      await act(async () => {
        await result.current.handleUpdateNote(initialNote.id, { content: "edit" });
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
        await result.current.triggerServerSync(initialNote.id);
      });
      expect(result.current.syncStatus.retryCountdown).toBe(2);

      // Switch note — triggers useEffect([selectedNoteId]) which cancels retry
      await act(async () => {
        result.current.setSelectedNoteId("note-2");
      });
      expect(result.current.syncStatus.retryCountdown).toBeUndefined();

      // Advance past retry delay — retry should NOT fire
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(applyWorkspaceChanges).toHaveBeenCalledTimes(1);

      vi.useRealTimers();
    });

    it("does not retry on conflict errors (409)", async () => {
      vi.useFakeTimers();

      const initialNote = buildNote();
      const applyWorkspaceChanges = vi
        .fn()
        .mockRejectedValueOnce(new ApiError(409, "Conflict", { detail: "stale version" }));
      const apiClient = {
        applyWorkspaceChanges,
        getWorkspaceSnapshot: vi.fn(),
      };
      getApiMock.mockResolvedValue(apiClient);
      refreshWorkspaceSnapshotMock.mockResolvedValue(undefined);

      const { result } = renderHook(() =>
        useNoteSyncEngineHarness([initialNote], null, initialNote.id)
      );

      await act(async () => {
        await result.current.handleUpdateNote(initialNote.id, { content: "edit" });
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
        await result.current.triggerServerSync(initialNote.id);
      });

      expect(result.current.syncStatus.remote).toBe("failed");
      expect(result.current.syncStatus.retryCountdown).toBeUndefined();
      expect(applyWorkspaceChanges).toHaveBeenCalledTimes(1);

      vi.useRealTimers();
    });
  });
});
