"use client";

/**
 * ワークスペースの AI 関連状態（チャット・トークン使用量・AI 編集の受理/適用）を集約するフック。
 * AI が生成した編集をノートへ反映する際に、ノート更新ハンドラーや UI トグルへ橋渡しする。
 *
 * 主なエクスポート:
 * - useWorkspaceAIState: チャット状態・トークン使用量・AI 編集ハンドラーを返す
 *
 * 呼び出し関係: useWorkspaceState から合成される。ノート更新・サーバー同期・
 *   UI トグルなどを依存として受け取る。
 */
import { useCallback, useMemo } from "react";

import type { MobileView } from "@/components/layout";
import { useAIChat } from "@/hooks/useAIChat";
import { useTokenUsage } from "@/hooks/useTokenUsage";

interface ContentOverride {
  noteId: string;
  content: string;
  version: number;
}

interface AIStateOptions {
  isAuthenticated: boolean;
  selectedNoteId: string | null;
  getCurrentEditorContent: () => string;
  setContentOverride: (
    updater: (prev: ContentOverride | null) => ContentOverride | null
  ) => void;
  handleUpdateNote: (
    id: string,
    updates: { content?: string; title?: string; folder_id?: string | null },
    options?: { immediate?: boolean }
  ) => void;
  triggerServerSync: (id: string) => void | Promise<void>;
  setIsChatOpen: (open: boolean) => void;
  setMobileView: (view: MobileView) => void;
}

export function useWorkspaceAIState({
  isAuthenticated,
  selectedNoteId,
  getCurrentEditorContent,
  setContentOverride,
  handleUpdateNote,
  triggerServerSync,
  setIsChatOpen,
  setMobileView,
}: AIStateOptions) {
  const { tokenUsage, recordUsage } = useTokenUsage(isAuthenticated);
  const {
    chatMessages,
    isAILoading,
    isEditMode,
    setIsEditMode,
    handleSummarize,
    handleSendMessage,
    chatError,
    canRetryMessage,
    handleRetryMessage,
    handleSendEditRequest,
    handleAcceptEdit,
    handleRejectEdit,
    clearChat,
  } = useAIChat(recordUsage);

  const handleAcceptEditAndApply = useCallback(
    (messageIndex: number) => {
      if (!selectedNoteId) return;
      const accepted = handleAcceptEdit(messageIndex, selectedNoteId, getCurrentEditorContent());
      if (!accepted) return;

      const { noteId, content } = accepted;
      setContentOverride((prev) => ({
        noteId,
        content,
        version: (prev?.version ?? 0) + 1,
      }));
      handleUpdateNote(noteId, { content }, { immediate: true });
    },
    [getCurrentEditorContent, handleAcceptEdit, handleUpdateNote, selectedNoteId, setContentOverride]
  );

  const pendingEditEntry = useMemo(
    () =>
      chatMessages.reduce<{
        message: (typeof chatMessages)[0];
        index: number;
      } | null>(
        (found, message, index) =>
          message.editProposal?.status === "pending" && message.editProposal.noteId === selectedNoteId
            ? { message, index }
            : found,
        null
      ),
    [chatMessages, selectedNoteId]
  );

  const handleSummarizeNote = useCallback(
    async (id: string) => {
      await triggerServerSync(id);
      await handleSummarize(id);
      setIsChatOpen(true);
      setMobileView("chat");
    },
    [triggerServerSync, handleSummarize, setIsChatOpen, setMobileView]
  );

  const handlePendingAcceptEdit = useMemo(
    () =>
      pendingEditEntry
        ? () => handleAcceptEditAndApply(pendingEditEntry.index)
        : undefined,
    [pendingEditEntry, handleAcceptEditAndApply]
  );

  const handlePendingRejectEdit = useMemo(
    () =>
      pendingEditEntry
        ? () => handleRejectEdit(pendingEditEntry.index)
        : undefined,
    [pendingEditEntry, handleRejectEdit]
  );

  return {
    tokenUsage,
    chatMessages,
    chatError,
    canRetryMessage,
    isAILoading,
    isEditMode,
    setIsEditMode,
    handleSummarize,
    handleSendMessage,
    handleRetryMessage,
    handleSendEditRequest,
    handleAcceptEditAndApply,
    handleRejectEdit,
    clearChat,
    pendingEditEntry,
    handleSummarizeNote,
    handlePendingAcceptEdit,
    handlePendingRejectEdit,
  };
}
