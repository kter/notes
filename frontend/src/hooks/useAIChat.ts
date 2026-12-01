"use client";

/**
 * AIチャット・AI編集機能をまとめて管理するフック。
 * ノート要約・チャット送信・編集ジョブのポーリング・編集提案の承認/却下を担い、
 * トークン消費時は onTokenUsage コールバックで呼び出し元に通知する。
 *
 * 主なエクスポート:
 * - useAIChat: chatMessages / isAILoading / isEditMode / handleSummarize /
 *              handleSendMessage / handleSendEditRequest / handleAcceptEdit /
 *              handleRejectEdit / clearChat などを返す
 *
 * 呼び出し関係: useWorkspaceState から呼ばれる。
 */
import { useRef, useState } from "react";
import { useApi } from "./useApi";
import { useTranslation } from "./useTranslation";
import { logger } from "@/lib/logger";
import type { ChatMessage, ChatRequest, EditorSelection } from "@/types";

export type ChatScope = "note" | "folder" | "all" | "selection";
const JOB_POLL_INTERVAL_MS = 1500;
const JOB_TIMEOUT_MS = 120000;

function selectionMatches(content: string, { from, to, text }: EditorSelection) {
  return Number.isInteger(from) && Number.isInteger(to) &&
    from >= 0 && to > from && to <= content.length &&
    content.slice(from, to) === text;
}

function replaceSelection(content: string, { from, to }: EditorSelection, replacement: string) {
  return content.slice(0, from) + replacement + content.slice(to);
}

/**
 * 非同期 AI ジョブ（要約・チャット・編集）を完了/失敗まで一定間隔でポーリングする共通ヘルパ。
 * pending/running の間ポーリングし、タイムアウト時は例外を送出する。
 */
async function pollJob<T extends { id: string; status: string }>(
  initial: T,
  fetchJob: (id: string) => Promise<T>
): Promise<T> {
  const startedAt = Date.now();
  let job = initial;
  while (job.status === "pending" || job.status === "running") {
    if (Date.now() - startedAt >= JOB_TIMEOUT_MS) {
      throw new Error("AI job polling timed out");
    }
    await new Promise((resolve) => setTimeout(resolve, JOB_POLL_INTERVAL_MS));
    job = await fetchJob(job.id);
  }
  return job;
}

interface UseAIChatReturn {
  chatMessages: ChatMessage[];
  isAILoading: boolean;
  isEditMode: boolean;
  setIsEditMode: (v: boolean) => void;
  handleSummarize: (noteId: string) => Promise<void>;
  handleSendMessage: (
    message: string,
    scope: ChatScope,
    noteId?: string | null,
    folderId?: string | null,
    selectedContent?: string
  ) => Promise<void>;
  chatError: string | null;
  canRetryMessage: boolean;
  handleRetryMessage: () => Promise<void>;
  handleSendEditRequest: (
    instruction: string,
    currentContent: string,
    noteId: string,
    selection?: EditorSelection | null
  ) => Promise<void>;
  handleAcceptEdit: (
    messageIndex: number,
    noteId: string,
    currentContent: string
  ) => { noteId: string; content: string } | null;
  handleRejectEdit: (messageIndex: number) => void;
  clearChat: () => void;
}

export function useAIChat(onTokenUsage?: (tokens: number) => void): UseAIChatReturn {
  const { getApi } = useApi();
  const { t } = useTranslation();
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [isAILoading, setIsAILoading] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [failedChat, setFailedChat] = useState<{
    request: ChatRequest;
    error: string;
    retryable: boolean;
  } | null>(null);
  const activeChatRequest = useRef<ChatRequest | null>(null);

  // We no longer clear chat automatically when note changes to allow persistent chat.
  // The user can clear it manually if needed.

  const handleSummarize = async (noteId: string) => {
    setIsAILoading(true);
    try {
      const apiClient = await getApi();
      // 非同期ジョブを作成しポーリングで結果を取得する（30 秒同期上限の回避）
      const created = await apiClient.createSummarizeJob({ note_id: noteId });
      const job = await pollJob(created, (id) => apiClient.getAIJob(id));

      if (job.status === "failed") {
        throw new Error(job.error_message || "Summarize failed");
      }

      if (job.tokens_used && onTokenUsage) {
        onTokenUsage(job.tokens_used);
      }

      const summaryMessage: ChatMessage = {
        role: "assistant",
        content: job.result ?? "",
      };
      setChatMessages((prev) => [...prev, summaryMessage]);
    } catch (error: unknown) {
      logger.error("Failed to summarize", error);
      if ((error as { status?: number })?.status === 429) {
        setChatMessages((prev) => [...prev, { role: "assistant", content: t("aiEdit.tokenLimitExceeded") }]);
      }
    } finally {
      setIsAILoading(false);
    }
  };

  const runChatRequest = async (request: ChatRequest) => {
    activeChatRequest.current = request;
    setFailedChat(null);
    setIsAILoading(true);

    try {
      const apiClient = await getApi();
      // 非同期ジョブを作成しポーリングで回答を取得する（30 秒同期上限の回避）
      const created = await apiClient.createChatJob(request);
      const job = await pollJob(created, (id) => apiClient.getAIJob(id));

      if (job.status === "failed") {
        throw new Error(job.error_message || "Chat failed");
      }

      if (job.tokens_used && onTokenUsage) {
        onTokenUsage(job.tokens_used);
      }

      const assistantMessage: ChatMessage = {
        role: "assistant",
        content: job.result ?? "",
      };
      if (activeChatRequest.current === request) {
        setChatMessages((prev) => [...prev, assistantMessage]);
      }
    } catch (error: unknown) {
      logger.error("Failed to chat", error);
      if (activeChatRequest.current === request) {
        const retryable = (error as { status?: number })?.status !== 429;
        setFailedChat({
          request,
          error: retryable ? t("ai.chatFailed") : t("aiEdit.tokenLimitExceeded"),
          retryable,
        });
      }
    } finally {
      if (activeChatRequest.current === request) {
        activeChatRequest.current = null;
      }
      if (!activeChatRequest.current) {
        setIsAILoading(false);
      }
    }
  };

  const handleSendMessage = async (
    message: string,
    scope: ChatScope,
    noteId?: string | null,
    folderId?: string | null,
    selectedContent?: string
  ) => {
    if (isAILoading || activeChatRequest.current || (scope === "note" && !noteId)) return;

    setChatMessages((prev) => [...prev, { role: "user", content: message }]);
    await runChatRequest({
      scope,
      note_id: noteId || undefined,
      folder_id: folderId || undefined,
      question: message,
      history: chatMessages,
      selected_content: scope === "selection" ? selectedContent : undefined,
    });
  };

  const handleRetryMessage = async () => {
    if (failedChat?.retryable && !isAILoading && !activeChatRequest.current) {
      await runChatRequest(failedChat.request);
    }
  };

  const handleSendEditRequest = async (
    instruction: string,
    currentContent: string,
    noteId: string,
    selection?: EditorSelection | null
  ) => {
    if (selection && !selectionMatches(currentContent, selection)) {
      setChatMessages((prev) => [...prev, { role: "assistant", content: t("aiEdit.contentChanged") }]);
      return;
    }

    const userMessage: ChatMessage = { role: "user", content: instruction };
    setChatMessages((prev) => [...prev, userMessage]);
    setIsAILoading(true);

    const contentToEdit = selection?.text ?? currentContent;

    try {
      const apiClient = await getApi();
      const createResult = await apiClient.createEditJob({
        content: contentToEdit,
        instruction,
        note_id: noteId,
      });

      const job = await pollJob(createResult.job, (id) =>
        apiClient.getEditJob(id)
      );

      if (job.status === "failed") {
        throw new Error(job.error_message || "Edit job failed");
      }

      if (job.tokens_used && onTokenUsage) {
        onTokenUsage(job.tokens_used);
      }

      if (!selection && currentContent.trim() && !job.edited_content?.trim()) {
        setChatMessages((prev) => [
          ...prev,
          { role: "assistant", content: t("aiEdit.editFailed") },
        ]);
        return;
      }

      const editedContent = job.edited_content ?? contentToEdit;
      if (editedContent === contentToEdit) {
        setChatMessages((prev) => [
          ...prev,
          { role: "assistant", content: t("aiEdit.noChanges") },
        ]);
      } else {
        setChatMessages((prev) => [...prev, {
          role: "assistant",
          content: "",
          editProposal: {
            noteId,
            originalContent: currentContent,
            editedContent: selection
              ? replaceSelection(currentContent, selection, editedContent)
              : editedContent,
            status: "pending",
            selection: selection ? { ...selection, replacement: editedContent } : undefined,
          },
        }]);
      }
    } catch (error: unknown) {
      logger.error("Failed to edit", error);
      if ((error as { status?: number })?.status === 429) {
        setChatMessages((prev) => [
          ...prev,
          { role: "assistant", content: t("aiEdit.tokenLimitExceeded") },
        ]);
      } else if (
        error instanceof Error &&
        error.message.toLowerCase().includes("monthly token limit exceeded")
      ) {
        setChatMessages((prev) => [
          ...prev,
          { role: "assistant", content: t("aiEdit.tokenLimitExceeded") },
        ]);
      } else {
        setChatMessages((prev) => [
          ...prev,
          { role: "assistant", content: t("aiEdit.editFailed") },
        ]);
      }
    } finally {
      setIsAILoading(false);
    }
  };

  const handleAcceptEdit: UseAIChatReturn["handleAcceptEdit"] = (messageIndex, noteId, currentContent) => {
    const proposal = chatMessages[messageIndex]?.editProposal;
    if (proposal?.noteId !== noteId || proposal.status !== "pending" || proposal.isStale) return null;

    const { selection } = proposal;
    const isStale = selection
      ? !selectionMatches(currentContent, selection)
      : currentContent !== proposal.originalContent;
    const updatedProposal = isStale
      ? { ...proposal, isStale: true }
      : { ...proposal, status: "accepted" as const };
    setChatMessages((prev) =>
      prev.map((m, i) =>
        i === messageIndex && m.editProposal === proposal
          ? { ...m, editProposal: updatedProposal }
          : m
      )
    );
    if (isStale) return null;

    const content = selection
      ? replaceSelection(currentContent, selection, selection.replacement)
      : proposal.editedContent;
    return { noteId: proposal.noteId, content };
  };

  const handleRejectEdit = (messageIndex: number) => {
    setChatMessages((prev) =>
      prev.map((m, i) =>
        i === messageIndex && m.editProposal
          ? { ...m, editProposal: { ...m.editProposal, status: "rejected" as const } }
          : m
      )
    );
  };

  const clearChat = () => {
    activeChatRequest.current = null;
    setFailedChat(null);
    setChatMessages([]);
  };

  return {
    chatMessages,
    isAILoading,
    isEditMode,
    setIsEditMode,
    handleSummarize,
    handleSendMessage,
    chatError: failedChat?.error ?? null,
    canRetryMessage: failedChat?.retryable ?? false,
    handleRetryMessage,
    handleSendEditRequest,
    handleAcceptEdit,
    handleRejectEdit,
    clearChat,
  };
}
