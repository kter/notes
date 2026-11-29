import { renderHook, act, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getApiMock = vi.fn();

vi.mock("./useApi", () => ({
  useApi: () => ({
    getApi: getApiMock,
  }),
}));

vi.mock("@/hooks/useTranslation", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { useAIChat } from "./useAIChat";

describe("useAIChat async jobs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates a summarize job, polls it, and appends the result", async () => {
    const createSummarizeJob = vi.fn().mockResolvedValue({
      id: "job-1",
      kind: "summarize",
      status: "completed",
      result: "A short summary",
      error_message: null,
      tokens_used: 42,
    });
    const getAIJob = vi.fn();
    getApiMock.mockResolvedValue({ createSummarizeJob, getAIJob });

    const onTokenUsage = vi.fn();
    const { result } = renderHook(() => useAIChat(onTokenUsage));

    await act(async () => {
      await result.current.handleSummarize("note-1");
    });

    expect(createSummarizeJob).toHaveBeenCalledWith({ note_id: "note-1" });
    expect(onTokenUsage).toHaveBeenCalledWith(42);
    await waitFor(() => {
      expect(result.current.chatMessages).toEqual([
        { role: "assistant", content: "A short summary" },
      ]);
    });
  });

  it("creates a chat job and appends question + answer", async () => {
    const createChatJob = vi.fn().mockResolvedValue({
      id: "job-2",
      kind: "chat",
      status: "completed",
      result: "The answer",
      error_message: null,
      tokens_used: 10,
    });
    getApiMock.mockResolvedValue({ createChatJob, getAIJob: vi.fn() });

    const { result } = renderHook(() => useAIChat());

    await act(async () => {
      await result.current.handleSendMessage("My question", "note", "note-1");
    });

    expect(createChatJob).toHaveBeenCalledWith(
      expect.objectContaining({ question: "My question", scope: "note" })
    );
    await waitFor(() => {
      expect(result.current.chatMessages).toEqual([
        { role: "user", content: "My question" },
        { role: "assistant", content: "The answer" },
      ]);
    });
  });

  it("does not send a Current Note question without a note ID", async () => {
    const { result } = renderHook(() => useAIChat());

    await act(async () => {
      await result.current.handleSendMessage("My question", "note");
    });

    expect(getApiMock).not.toHaveBeenCalled();
    expect(result.current.chatMessages).toEqual([]);
  });

  it.each(["HTTP 503", "failed poll"])("retries the same chat request after %s", async (failure) => {
    vi.useFakeTimers();
    try {
      const createChatJob = vi.fn();
      if (failure === "HTTP 503") {
        createChatJob.mockRejectedValueOnce({ status: 503 });
      } else {
        createChatJob.mockResolvedValueOnce({ id: "failed-job", status: "pending" });
      }
      createChatJob.mockResolvedValueOnce({ id: "retry-job", status: "completed", result: "The answer" });
      const getAIJob = vi.fn().mockResolvedValue({ id: "failed-job", status: "failed" });
      getApiMock.mockResolvedValue({ createChatJob, getAIJob });
      const { result } = renderHook(() => useAIChat());

      await act(async () => {
        const sent = result.current.handleSendMessage("My question", "selection", null, null, "Selected text");
        await vi.advanceTimersByTimeAsync(1500);
        await sent;
      });

      expect(result.current.chatError).toBe("ai.chatFailed");
      expect(result.current.canRetryMessage).toBe(true);
      expect(result.current.isAILoading).toBe(false);
      expect(result.current.chatMessages).toEqual([{ role: "user", content: "My question" }]);

      await act(async () => {
        await result.current.handleRetryMessage();
      });

      expect(createChatJob).toHaveBeenCalledTimes(2);
      expect(createChatJob).toHaveBeenNthCalledWith(2, {
        question: "My question",
        scope: "selection",
        selected_content: "Selected text",
        note_id: undefined,
        folder_id: undefined,
        history: [],
      });
      expect(createChatJob.mock.calls[1]).toEqual(createChatJob.mock.calls[0]);
      expect(result.current.chatError).toBeNull();
      expect(result.current.chatMessages).toEqual([
        { role: "user", content: "My question" },
        { role: "assistant", content: "The answer" },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not retry a chat request that reached the token limit", async () => {
    const createChatJob = vi.fn().mockRejectedValue({ status: 429 });
    getApiMock.mockResolvedValue({ createChatJob });
    const { result } = renderHook(() => useAIChat());

    await act(async () => {
      await result.current.handleSendMessage("My question", "all");
    });

    expect(result.current.chatError).toBe("aiEdit.tokenLimitExceeded");
    expect(result.current.canRetryMessage).toBe(false);

    await act(async () => {
      await result.current.handleRetryMessage();
    });

    expect(createChatJob).toHaveBeenCalledOnce();
    expect(result.current.chatError).toBe("aiEdit.tokenLimitExceeded");
  });

  it("keeps a newer chat active when a cleared request finishes", async () => {
    const firstJob = Promise.withResolvers<{ id: string; status: string; result: string }>();
    const nextJob = Promise.withResolvers<{ id: string; status: string; result: string }>();
    const createChatJob = vi.fn()
      .mockReturnValueOnce(firstJob.promise)
      .mockReturnValueOnce(nextJob.promise);
    getApiMock.mockResolvedValue({ createChatJob });
    const { result } = renderHook(() => useAIChat());

    let nextRequest: Promise<void>;
    await act(async () => {
      const firstRequest = result.current.handleSendMessage("First question", "all");
      result.current.clearChat();
      nextRequest = result.current.handleSendMessage("Next question", "all");
      firstJob.resolve({ id: "first-job", status: "completed", result: "First answer" });
      await firstRequest;
    });

    expect(result.current.isAILoading).toBe(true);

    await act(async () => {
      nextJob.resolve({ id: "next-job", status: "completed", result: "Next answer" });
      await nextRequest;
    });

    expect(result.current.isAILoading).toBe(false);
    expect(result.current.chatMessages).toEqual([
      { role: "user", content: "Next question" },
      { role: "assistant", content: "Next answer" },
    ]);
  });

  it.each(["", " \t\n", null, undefined])("rejects a blank whole-note result (%j)", async (editedContent) => {
    getApiMock.mockResolvedValue({
      createEditJob: vi.fn().mockResolvedValue({
        job: { id: "edit-job", status: "completed", edited_content: editedContent },
      }),
    });
    const { result } = renderHook(() => useAIChat());

    await act(async () => {
      await result.current.handleSendEditRequest("Rewrite this note", "Original content", "note-1");
    });

    expect(result.current.chatMessages).toEqual([
      { role: "user", content: "Rewrite this note" },
      { role: "assistant", content: "aiEdit.editFailed" },
    ]);
  });

  it("allows an empty edit result to delete the selected range", async () => {
    getApiMock.mockResolvedValue({
      createEditJob: vi.fn().mockResolvedValue({
        job: { id: "edit-job", status: "completed", edited_content: "" },
      }),
    });
    const { result } = renderHook(() => useAIChat());
    const original = "Prefix DROP suffix";
    const selection = { from: 7, to: 12, text: "DROP " };

    await act(async () => {
      await result.current.handleSendEditRequest("Delete this", original, "note-1", selection);
    });

    expect(result.current.chatMessages[1]?.editProposal).toEqual({
      noteId: "note-1",
      originalContent: original,
      editedContent: "Prefix suffix",
      status: "pending",
      selection: { ...selection, replacement: "" },
    });

    act(() => {
      expect(result.current.handleAcceptEdit(1, "note-1", original)).toEqual({
        noteId: "note-1", content: "Prefix suffix",
      });
    });
  });

  it("applies an edit only to its original note and selected occurrence", async () => {
    const createEditJob = vi.fn().mockResolvedValue({
      job: { id: "edit-job", status: "completed", edited_content: "Updated" },
    });
    getApiMock.mockResolvedValue({ createEditJob });
    const { result } = renderHook(() => useAIChat());
    const original = "Repeated text\nRepeated text";

    await act(async () => {
      await result.current.handleSendEditRequest("Replace this", original, "note-1", {
        from: 14, to: 27, text: "Repeated text",
      });
    });

    expect(createEditJob).toHaveBeenCalledWith({
      content: "Repeated text", instruction: "Replace this", note_id: "note-1",
    });
    expect(result.current.chatMessages[1]?.editProposal?.editedContent).toBe("Repeated text\nUpdated");

    act(() => {
      expect(result.current.handleAcceptEdit(1, "note-2", original)).toBeNull();
    });
    expect(result.current.chatMessages[1]?.editProposal?.status).toBe("pending");

    act(() => {
      expect(result.current.handleAcceptEdit(1, "note-1", original + "\nNew line")).toEqual({
        noteId: "note-1", content: "Repeated text\nUpdated\nNew line",
      });
    });
  });

  it("does not create an edit job if the selected text has already changed", async () => {
    const { result } = renderHook(() => useAIChat());
    await act(async () => {
      await result.current.handleSendEditRequest("Replace this", "Old\nNew", "note-1", {
        from: 4, to: 7, text: "Old",
      });
    });

    expect(getApiMock).not.toHaveBeenCalled();
    expect(result.current.chatMessages).toEqual([
      { role: "assistant", content: "aiEdit.contentChanged" },
    ]);
  });

  it("refuses a proposal if the original text has moved before acceptance", async () => {
    getApiMock.mockResolvedValue({
      createEditJob: vi.fn().mockResolvedValue({
        job: { id: "edit-job", status: "completed", edited_content: "Updated" },
      }),
    });
    const { result } = renderHook(() => useAIChat());
    await act(async () => {
      await result.current.handleSendEditRequest("Replace this", "Old\nOld", "note-1", {
        from: 4, to: 7, text: "Old",
      });
    });

    act(() => {
      expect(result.current.handleAcceptEdit(1, "note-1", "Old\nNew\nOld")).toBeNull();
    });
    expect(result.current.chatMessages[1]?.editProposal?.isStale).toBe(true);
  });

  it("polls a pending job until it completes", async () => {
    vi.useFakeTimers();
    try {
      const createSummarizeJob = vi.fn().mockResolvedValue({
        id: "job-3",
        kind: "summarize",
        status: "pending",
        result: null,
        error_message: null,
        tokens_used: 0,
      });
      const getAIJob = vi.fn().mockResolvedValue({
        id: "job-3",
        kind: "summarize",
        status: "completed",
        result: "Polled summary",
        error_message: null,
        tokens_used: 5,
      });
      getApiMock.mockResolvedValue({ createSummarizeJob, getAIJob });

      const { result } = renderHook(() => useAIChat());

      let done: Promise<void>;
      act(() => {
        done = result.current.handleSummarize("note-1");
      });

      // ポーリング間隔を進めて完了状態を取得させる
      await vi.advanceTimersByTimeAsync(1600);
      await act(async () => {
        await done;
      });

      expect(getAIJob).toHaveBeenCalledWith("job-3");
      expect(result.current.chatMessages).toEqual([
        { role: "assistant", content: "Polled summary" },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});
