"use client";

/**
 * ワークスペース全体の状態・データ・操作を合成するルートフック。
 *
 * 実際の状態は責務ごとに分割されたフックが保持する:
 * - useWorkspaceSnapshotState : データ層（folders / notes）
 * - useOfflineSync            : オフライン同期ステータス
 * - useWorkspaceUIState       : パネル開閉・モバイルビュー・チャット幅
 * - useWorkspaceNavigationState: 選択・検索・URL 同期・絞り込み
 * - useWorkspaceAIState       : チャット・トークン使用量・AI 編集
 *
 * このフックはそれらを配線し、エディタ連携の橋渡しを加えて、ページコンポーネントへ
 * 従来どおり一括のフラットなインターフェースで提供する。
 *
 * 主なエクスポート:
 * - useWorkspaceState: ワークスペースに必要なすべての状態・ハンドラーを返す
 *
 * 呼び出し関係: WorkspacePage などのトップレベルページコンポーネントから呼ばれる。
 */
import { useCallback, useRef } from "react";

import { useFolders } from "@/hooks/useFolders";
import { useOfflineSync } from "@/hooks/useOfflineSync";
import { useNoteSyncEngine } from "@/lib/sync";
import { noteBodyStore } from "@/lib/sync/noteBodyStore";
import type { EditorSelection } from "@/types";

import { useWorkspaceAIState } from "./useWorkspaceAIState";
import { useWorkspaceNavigationState } from "./useWorkspaceNavigationState";
import { useWorkspaceSnapshotState } from "./useWorkspaceSnapshotState";
import { useWorkspaceUIState } from "./useWorkspaceUIState";

export function useWorkspaceState(isAuthenticated: boolean) {
  // データ層: フォルダ・ノート
  const {
    folders,
    setFolders,
    notes,
    setNotes,
    isLoading: isDataLoading,
    isRefreshing,
    hasLoadError,
    retryLoad,
    applySnapshot,
  } = useWorkspaceSnapshotState(isAuthenticated);

  // UI 層: パネル開閉・モバイルビュー
  const ui = useWorkspaceUIState();

  // ナビゲーション層: 選択・検索・URL 同期・派生値
  const nav = useWorkspaceNavigationState({
    isDataLoading,
    folders,
    notes,
    setMobileView: ui.setMobileView,
  });

  const { handleCreateFolder, handleRenameFolder, handleDeleteFolder } = useFolders(
    folders,
    setFolders,
    nav.selectedFolderId,
    nav.setSelectedFolderId,
    { onSnapshotSynced: applySnapshot }
  );

  const {
    syncStatus,
    handleCreateNote,
    handleUpdateNote,
    handleDeleteNote,
    triggerServerSync,
    onQueueSyncCompleted,
    savedHashes,
  } = useNoteSyncEngine({
    notes,
    setNotes,
    selectedFolderId: nav.selectedFolderId,
    selectedNoteId: nav.selectedNoteId,
    setSelectedNoteId: nav.handleSelectNote,
    onSnapshotSynced: applySnapshot,
  });

  // オフライン同期は初回のスナップショット反映後に開始する。
  const {
    isOnline,
    syncStatus: offlineSyncStatus,
    lastErrorMessage: offlineSyncErrorMessage,
    pendingChangesCount,
  } = useOfflineSync({
    onSnapshotSynced: applySnapshot,
    onSyncCompleted: onQueueSyncCompleted,
    enabled: isAuthenticated && !isRefreshing,
  });

  const editorSelectionRef = useRef<{ noteId: string | null; selection: EditorSelection } | null>(null);
  const selectionSubscribersRef = useRef(new Set<() => void>());

  const handleEditorContentChange = useCallback(
    (content: string) => {
      if (nav.selectedNoteId) noteBodyStore.set(nav.selectedNoteId, content);
    },
    [nav.selectedNoteId]
  );

  const handleEditorSelectionChange = useCallback((selection: EditorSelection | null) => {
    editorSelectionRef.current = selection ? { noteId: nav.selectedNoteId, selection } : null;
    selectionSubscribersRef.current.forEach((cb) => cb());
  }, [nav.selectedNoteId]);

  const getCurrentEditorSelection = useCallback(() => {
    const current = editorSelectionRef.current;
    return current?.noteId === nav.selectedNoteId ? current.selection : null;
  }, [nav.selectedNoteId]);

  const subscribeToEditorSelectionChange = useCallback((callback: () => void) => {
    selectionSubscribersRef.current.add(callback);
    return () => {
      selectionSubscribersRef.current.delete(callback);
    };
  }, []);

  const getCurrentEditorContent = useCallback((): string => {
    return noteBodyStore.resolve(nav.selectedNoteId, nav.selectedNote?.content ?? "");
  }, [nav.selectedNoteId, nav.selectedNote?.content]);

  // AI 層: チャット・トークン使用量・AI 編集（ノート更新と UI トグルへ橋渡し）
  const ai = useWorkspaceAIState({
    isAuthenticated,
    selectedNoteId: nav.selectedNoteId,
    getCurrentEditorContent,
    setContentOverride: nav.setContentOverride,
    handleUpdateNote,
    triggerServerSync,
    setIsChatOpen: ui.setIsChatOpen,
    setMobileView: ui.setMobileView,
  });

  return {
    selectedFolderId: nav.selectedFolderId,
    selectedNoteId: nav.selectedNoteId,
    searchQuery: nav.searchQuery,
    isChatOpen: ui.isChatOpen,
    isSidebarOpen: ui.isSidebarOpen,
    isNoteListOpen: ui.isNoteListOpen,
    isSettingsOpen: ui.isSettingsOpen,
    mobileView: ui.mobileView,
    folders,
    notes,
    isDataLoading,
    hasLoadError,
    retryLoad,
    syncStatus: offlineSyncStatus === "syncing"
      ? { ...syncStatus, remote: "syncing" as const, isSaving: true }
      : pendingChangesCount > 0 && syncStatus.remote === "synced"
        ? {
            ...syncStatus,
            remote: offlineSyncStatus === "error" ? "failed" as const : "unsynced" as const,
            lastError: offlineSyncErrorMessage ?? undefined,
          }
        : syncStatus,
    savedHashes,
    isOnline,
    offlineSyncStatus,
    offlineSyncErrorMessage,
    pendingChangesCount,
    tokenUsage: ai.tokenUsage,
    chatMessages: ai.chatMessages,
    chatError: ai.chatError,
    canRetryMessage: ai.canRetryMessage,
    isAILoading: ai.isAILoading,
    isEditMode: ai.isEditMode,
    contentOverride: nav.contentOverride,
    selectedNote: nav.selectedNote,
    selectedFolder: nav.selectedFolder,
    selectedFolderName: nav.selectedFolderName,
    filteredNotes: nav.filteredNotes,
    pendingEditEntry: ai.pendingEditEntry,
    setSearchQuery: nav.setSearchQuery,
    setIsChatOpen: ui.setIsChatOpen,
    setIsSidebarOpen: ui.setIsSidebarOpen,
    setIsNoteListOpen: ui.setIsNoteListOpen,
    setIsSettingsOpen: ui.setIsSettingsOpen,
    setMobileView: ui.setMobileView,
    setIsEditMode: ai.setIsEditMode,
    handleCreateFolder,
    handleRenameFolder,
    handleDeleteFolder,
    handleSelectFolder: nav.handleSelectFolder,
    handleSelectNote: nav.handleSelectNote,
    handleCreateNote,
    handleUpdateNote,
    handleDeleteNote,
    triggerServerSync,
    handleSummarize: ai.handleSummarize,
    handleSendMessage: ai.handleSendMessage,
    handleRetryMessage: ai.handleRetryMessage,
    handleSendEditRequest: ai.handleSendEditRequest,
    handleAcceptEditAndApply: ai.handleAcceptEditAndApply,
    handleRejectEdit: ai.handleRejectEdit,
    clearChat: ai.clearChat,
    handleEditorContentChange,
    handleEditorSelectionChange,
    handleToggleSidebar: ui.handleToggleSidebar,
    handleToggleNoteList: ui.handleToggleNoteList,
    handleToggleChat: ui.handleToggleChat,
    handleMobileViewChange: ui.handleMobileViewChange,
    handleSummarizeNote: ai.handleSummarizeNote,
    handlePendingAcceptEdit: ai.handlePendingAcceptEdit,
    handlePendingRejectEdit: ai.handlePendingRejectEdit,
    getCurrentEditorContent,
    getCurrentEditorSelection,
    subscribeToEditorSelectionChange,
  };
}
