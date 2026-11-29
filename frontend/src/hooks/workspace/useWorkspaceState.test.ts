import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const useWorkspaceSnapshotStateMock = vi.fn();
const useOfflineSyncMock = vi.fn();
const useFoldersMock = vi.fn();
const useNoteSyncEngineMock = vi.fn();
const useTokenUsageMock = vi.fn();
const useAIChatMock = vi.fn();
const useNoteFilterMock = vi.fn();

const pushMock = vi.fn();
const searchParamsStub = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn(), back: vi.fn(), forward: vi.fn() }),
  useSearchParams: () => searchParamsStub,
  usePathname: () => "/",
}));

vi.mock("./useWorkspaceSnapshotState", () => ({
  useWorkspaceSnapshotState: (...args: unknown[]) =>
    useWorkspaceSnapshotStateMock(...args),
}));

vi.mock("@/hooks/useOfflineSync", () => ({
  useOfflineSync: (...args: unknown[]) => useOfflineSyncMock(...args),
}));

vi.mock("@/hooks/useFolders", () => ({
  useFolders: (...args: unknown[]) => useFoldersMock(...args),
}));

vi.mock("@/lib/sync", () => ({
  useNoteSyncEngine: (...args: unknown[]) => useNoteSyncEngineMock(...args),
}));

vi.mock("@/hooks/useTokenUsage", () => ({
  useTokenUsage: (...args: unknown[]) => useTokenUsageMock(...args),
}));

vi.mock("@/hooks/useAIChat", () => ({
  useAIChat: (...args: unknown[]) => useAIChatMock(...args),
}));

vi.mock("@/hooks/useNoteFilter", () => ({
  useNoteFilter: (...args: unknown[]) => useNoteFilterMock(...args),
}));

import { useWorkspaceState } from "./useWorkspaceState";

describe("useWorkspaceState", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    searchParamsStub.delete("note");
    searchParamsStub.delete("folder");
    window.history.replaceState(null, "", "/");

    useWorkspaceSnapshotStateMock.mockReturnValue({
      folders: [{ id: "folder-1", name: "Folder 1" }, { id: "folder-2", name: "Folder 2" }],
      setFolders: vi.fn(),
      notes: [
        {
          id: "note-1",
          title: "Note 1",
          content: "Original content",
          user_id: "user-1",
          folder_id: "folder-1",
          created_at: "2024-01-01T00:00:00.000Z",
          updated_at: "2024-01-01T00:00:00.000Z",
        },
      ],
      setNotes: vi.fn(),
      isLoading: false,
    });
    useOfflineSyncMock.mockReturnValue({
      isOnline: true,
      syncStatus: "idle",
      lastErrorMessage: null,
      pendingChangesCount: 0,
    });
    useFoldersMock.mockReturnValue({
      handleCreateFolder: vi.fn(),
      handleRenameFolder: vi.fn(),
      handleDeleteFolder: vi.fn(),
    });
    useNoteSyncEngineMock.mockReturnValue({
      syncStatus: { local: "saved", remote: "synced", isSaving: false },
      handleCreateNote: vi.fn(),
      handleUpdateNote: vi.fn(),
      handleDeleteNote: vi.fn(),
      triggerServerSync: vi.fn(),
      savedHashes: { "note-1": "hash-1" },
    });
    useTokenUsageMock.mockReturnValue({
      tokenUsage: null,
      recordUsage: vi.fn(),
    });
    useAIChatMock.mockReturnValue({
      chatMessages: [],
      isAILoading: false,
      isEditMode: false,
      setIsEditMode: vi.fn(),
      handleSummarize: vi.fn(),
      handleSendMessage: vi.fn(),
      handleSendEditRequest: vi.fn(),
      handleAcceptEdit: vi.fn(),
      handleRejectEdit: vi.fn(),
      clearChat: vi.fn(),
    });
    useNoteFilterMock.mockImplementation((notes) => notes);
  });

  it("moves mobile navigation forward when selecting a folder and note", () => {
    const { result } = renderHook(() => useWorkspaceState(true));

    act(() => {
      result.current.setSearchQuery("python");
      result.current.handleSelectFolder("folder-1");
    });

    expect(result.current.selectedFolderId).toBe("folder-1");
    expect(result.current.searchQuery).toBe("");
    expect(result.current.mobileView).toBe("notes");

    act(() => {
      result.current.handleSelectNote("note-1");
    });

    expect(result.current.selectedNoteId).toBe("note-1");
    expect(result.current.mobileView).toBe("editor");
  });

  it("reports a pending queue in the editor while the note engine is idle", () => {
    useOfflineSyncMock.mockReturnValueOnce({
      isOnline: true,
      syncStatus: "idle",
      lastErrorMessage: null,
      pendingChangesCount: 1,
    });
    const { result } = renderHook(() => useWorkspaceState(true));
    expect(result.current.syncStatus.remote).toBe("unsynced");
  });

  it("triggers immediate server sync when accepting an AI edit", () => {
    const handleUpdateNote = vi.fn();
    const handleAcceptEdit = vi.fn().mockReturnValue({ noteId: "note-1", content: "AI edited content" });

    useNoteSyncEngineMock.mockReturnValue({
      syncStatus: { local: "saved", remote: "synced", isSaving: false },
      handleCreateNote: vi.fn(),
      handleUpdateNote,
      handleDeleteNote: vi.fn(),
      triggerServerSync: vi.fn(),
      savedHashes: {},
    });
    useAIChatMock.mockReturnValue({
      chatMessages: [
        {
          role: "assistant",
          content: "",
          editProposal: {
            noteId: "note-1",
            originalContent: "Original",
            editedContent: "AI edited content",
            status: "pending",
          },
        },
      ],
      isAILoading: false,
      isEditMode: true,
      setIsEditMode: vi.fn(),
      handleSummarize: vi.fn(),
      handleSendMessage: vi.fn(),
      handleSendEditRequest: vi.fn(),
      handleAcceptEdit,
      handleRejectEdit: vi.fn(),
      clearChat: vi.fn(),
    });

    const { result } = renderHook(() => useWorkspaceState(true));

    act(() => {
      result.current.handleSelectNote("note-1");
    });

    act(() => {
      result.current.handleAcceptEditAndApply(0);
    });

    expect(handleUpdateNote).toHaveBeenCalledWith(
      "note-1",
      { content: "AI edited content" },
      { immediate: true }
    );
  });

  it("applies accepted AI edits to the selected note", () => {
    const handleUpdateNote = vi.fn();
    const handleAcceptEdit = vi.fn().mockReturnValue({ noteId: "note-1", content: "Edited content" });

    useNoteSyncEngineMock.mockReturnValue({
      syncStatus: { local: "saved", remote: "synced", isSaving: false },
      handleCreateNote: vi.fn(),
      handleUpdateNote,
      handleDeleteNote: vi.fn(),
      triggerServerSync: vi.fn(),
      savedHashes: {},
    });
    useAIChatMock.mockReturnValue({
      chatMessages: [
        {
          role: "assistant",
          content: "",
          editProposal: {
            noteId: "note-1",
            originalContent: "Original content",
            editedContent: "Edited content",
            status: "pending",
          },
        },
      ],
      isAILoading: false,
      isEditMode: true,
      setIsEditMode: vi.fn(),
      handleSummarize: vi.fn(),
      handleSendMessage: vi.fn(),
      handleSendEditRequest: vi.fn(),
      handleAcceptEdit,
      handleRejectEdit: vi.fn(),
      clearChat: vi.fn(),
    });

    const { result } = renderHook(() => useWorkspaceState(true));

    act(() => {
      result.current.handleSelectNote("note-1");
    });

    act(() => {
      result.current.handleAcceptEditAndApply(0);
    });

    expect(handleAcceptEdit).toHaveBeenCalledWith(0, "note-1", "Original content");
    expect(handleUpdateNote).toHaveBeenCalledWith("note-1", {
      content: "Edited content",
    }, { immediate: true });
    expect(result.current.contentOverride).toEqual({
      noteId: "note-1",
      content: "Edited content",
      version: 1,
    });
  });

  it("scopes contentOverride to the note it was created for and clears it on note switch", () => {
    const handleAcceptEdit = vi.fn().mockReturnValue({ noteId: "note-1", content: "Edited content" });

    useNoteSyncEngineMock.mockReturnValue({
      syncStatus: { local: "saved", remote: "synced", isSaving: false },
      handleCreateNote: vi.fn(),
      handleUpdateNote: vi.fn(),
      handleDeleteNote: vi.fn(),
      triggerServerSync: vi.fn(),
      savedHashes: {},
    });
    useAIChatMock.mockReturnValue({
      chatMessages: [
        {
          role: "assistant",
          content: "",
          editProposal: {
            noteId: "note-1",
            originalContent: "Original content",
            editedContent: "Edited content",
            status: "pending",
          },
        },
      ],
      isAILoading: false,
      isEditMode: true,
      setIsEditMode: vi.fn(),
      handleSummarize: vi.fn(),
      handleSendMessage: vi.fn(),
      handleSendEditRequest: vi.fn(),
      handleAcceptEdit,
      handleRejectEdit: vi.fn(),
      clearChat: vi.fn(),
    });

    const { result } = renderHook(() => useWorkspaceState(true));

    act(() => {
      result.current.handleSelectNote("note-1");
    });
    expect(result.current.pendingEditEntry?.index).toBe(0);
    act(() => {
      result.current.handleAcceptEditAndApply(0);
    });

    // contentOverride is tagged with the source note id
    expect(result.current.contentOverride).toEqual({
      noteId: "note-1",
      content: "Edited content",
      version: 1,
    });

    // Switching to a different note clears contentOverride
    act(() => {
      result.current.handleSelectNote("note-2");
    });

    expect(result.current.contentOverride).toBeNull();
    expect(result.current.pendingEditEntry).toBeNull();
    expect(result.current.handlePendingAcceptEdit).toBeUndefined();
  });

  it("tracks editor selection offsets for the active note only", () => {
    const { result } = renderHook(() => useWorkspaceState(true));

    expect(result.current.getCurrentEditorSelection()).toBeNull();

    const selection = { from: 4, to: 17, text: "selected text" };
    act(() => {
      result.current.handleSelectNote("note-1");
    });
    act(() => {
      result.current.handleEditorSelectionChange(selection);
    });

    expect(result.current.getCurrentEditorSelection()).toEqual(selection);

    act(() => {
      result.current.handleSelectNote("note-2");
    });

    expect(result.current.getCurrentEditorSelection()).toBeNull();
  });

  it("notifies subscribers when editor selection changes", () => {
    const { result } = renderHook(() => useWorkspaceState(true));
    const callback = vi.fn();

    act(() => {
      result.current.subscribeToEditorSelectionChange(callback);
    });

    act(() => {
      result.current.handleEditorSelectionChange({ from: 0, to: 11, text: "hello world" });
    });

    expect(callback).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.handleEditorSelectionChange(null);
    });

    expect(callback).toHaveBeenCalledTimes(2);
  });

  it("unsubscribing stops further notifications", () => {
    const { result } = renderHook(() => useWorkspaceState(true));
    const callback = vi.fn();
    let unsubscribe: () => void;

    act(() => {
      unsubscribe = result.current.subscribeToEditorSelectionChange(callback);
    });

    act(() => {
      unsubscribe();
    });

    act(() => {
      result.current.handleEditorSelectionChange(null);
    });

    expect(callback).not.toHaveBeenCalled();
  });

  it("supports multiple subscribers and notifies all of them", () => {
    const { result } = renderHook(() => useWorkspaceState(true));
    const cb1 = vi.fn();
    const cb2 = vi.fn();

    act(() => {
      result.current.subscribeToEditorSelectionChange(cb1);
      result.current.subscribeToEditorSelectionChange(cb2);
    });

    act(() => {
      result.current.handleEditorSelectionChange({ from: 0, to: 5, text: "multi" });
    });

    expect(cb1).toHaveBeenCalledTimes(1);
    expect(cb2).toHaveBeenCalledTimes(1);
  });

  describe("URL sync", () => {
    it("updates the URL when a note is selected", () => {
      const { result } = renderHook(() => useWorkspaceState(true));

      act(() => {
        result.current.handleSelectNote("note-1");
      });

      expect(window.location.search).toBe("?note=note-1");
      expect(pushMock).not.toHaveBeenCalled();
    });

    it("clears the selected note and its URL param when switching folders", () => {
      searchParamsStub.set("folder", "folder-1");
      searchParamsStub.set("note", "note-1");
      const { result } = renderHook(() => useWorkspaceState(true));
      const pushState = vi.spyOn(window.history, "pushState").mockImplementation(() => {});

      act(() => {
        result.current.handleSelectFolder("folder-2");
      });

      expect(result.current.selectedFolderId).toBe("folder-2");
      expect(result.current.selectedNoteId).toBeNull();
      expect(result.current.selectedNote).toBeNull();
      expect(pushState).toHaveBeenLastCalledWith(null, "", "/?folder=folder-2");
      expect(pushMock).not.toHaveBeenCalled();
      pushState.mockRestore();
    });

    it("switches folders offline through browser history without the Next router", () => {
      searchParamsStub.set("note", "note-1");
      const { result } = renderHook(() => useWorkspaceState(true));
      const pushState = vi.spyOn(window.history, "pushState").mockImplementation(() => {});
      const onLine = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);

      act(() => {
        result.current.handleSelectFolder("folder-1");
      });

      expect(result.current.selectedFolderId).toBe("folder-1");
      expect(result.current.selectedNoteId).toBe("note-1");
      expect(pushState).toHaveBeenLastCalledWith(null, "", "/?folder=folder-1&note=note-1");
      expect(pushMock).not.toHaveBeenCalled();
      pushState.mockRestore();
      onLine.mockRestore();
    });

    it.each([
      { from: "folder-1", to: null, href: "/?note=note-1" },
      { from: null, to: "folder-1", href: "/?folder=folder-1&note=note-1" },
      { from: "folder-1", to: "folder-1", href: "/?folder=folder-1&note=note-1" },
    ])("keeps the open note when switching from $from to $to", ({ from, to, href }) => {
      if (from) searchParamsStub.set("folder", from);
      searchParamsStub.set("note", "note-1");
      const { result } = renderHook(() => useWorkspaceState(true));
      const pushState = vi.spyOn(window.history, "pushState").mockImplementation(() => {});

      act(() => {
        result.current.handleSelectFolder(to);
      });

      expect(result.current.selectedFolderId).toBe(to);
      expect(result.current.selectedNoteId).toBe("note-1");
      expect(pushState).toHaveBeenLastCalledWith(null, "", href);
      expect(pushMock).not.toHaveBeenCalled();
      pushState.mockRestore();
    });

    it("restores the Notes tab and then the Editor tab as history changes", () => {
      searchParamsStub.set("folder", "folder-1");
      searchParamsStub.set("note", "note-1");
      const { result, rerender } = renderHook(() => useWorkspaceState(true));
      expect(result.current.mobileView).toBe("editor");

      searchParamsStub.delete("note");
      rerender();

      expect(result.current.selectedFolderId).toBe("folder-1");
      expect(result.current.selectedNoteId).toBeNull();
      expect(result.current.mobileView).toBe("notes");

      searchParamsStub.set("note", "note-1");
      rerender();

      expect(result.current.selectedNoteId).toBe("note-1");
      expect(result.current.mobileView).toBe("editor");
      expect(pushMock).not.toHaveBeenCalled();
    });

    it("clears the note parameter when a note is deselected", () => {
      const { result } = renderHook(() => useWorkspaceState(true));

      act(() => {
        result.current.handleSelectNote(null);
      });

      expect(window.location.search).toBe("");
      expect(window.location.pathname).toBe("/");
    });

    it("hydrates selectedNoteId from URL params when data is loaded", () => {
      searchParamsStub.set("note", "note-1");

      const { result } = renderHook(() => useWorkspaceState(true));

      expect(result.current.selectedNoteId).toBe("note-1");
    });

    it("hydrates selectedFolderId from URL params when data is loaded", () => {
      searchParamsStub.set("folder", "folder-1");

      const { result } = renderHook(() => useWorkspaceState(true));

      expect(result.current.selectedFolderId).toBe("folder-1");
    });

    it("ignores invalid note ID in URL and leaves selectedNoteId null", () => {
      searchParamsStub.set("note", "nonexistent-id");

      const { result } = renderHook(() => useWorkspaceState(true));

      expect(result.current.selectedNoteId).toBeNull();
    });

    it("ignores invalid folder ID in URL and leaves selectedFolderId null", () => {
      searchParamsStub.set("folder", "nonexistent-folder");

      const { result } = renderHook(() => useWorkspaceState(true));

      expect(result.current.selectedFolderId).toBeNull();
    });

    it("skips URL hydration while data is loading", () => {
      searchParamsStub.set("note", "note-1");
      useWorkspaceSnapshotStateMock.mockReturnValue({
        folders: [],
        setFolders: vi.fn(),
        notes: [],
        setNotes: vi.fn(),
        isLoading: true,
        applySnapshot: vi.fn(),
      });

      const { result } = renderHook(() => useWorkspaceState(true));

      expect(result.current.selectedNoteId).toBeNull();
    });
  });
});
