"use client";

/**
 * ワークスペースの初期データ読み込みとスナップショット管理を担うフック。
 * マウント時に IndexedDB からローカルキャッシュを即時表示し、続いてサーバースナップショットを取得してマージする。
 * applySnapshot はオフライン同期完了後にも呼ばれ、最新状態をステートへ反映する。
 *
 * 主なエクスポート:
 * - useWorkspaceSnapshotState: folders / setFolders / notes / setNotes /
 *                               isLoading / applySnapshot を返す
 *
 * 呼び出し関係: useWorkspaceState および useHomeData から呼ばれる。
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { useAuth } from "@/lib/auth-context";
import { notesDB } from "@/lib/indexedDB";
import { logger } from "@/lib/logger";
import {
  mergeFolders,
  mergeNotes,
  reconcileFoldersDelta,
  reconcileNotesDelta,
} from "@/lib/merge";
import {
  getActiveFolders,
  getActiveNotes,
  getWorkspaceCursor,
  isDeletedEntity,
  preservePendingWorkspaceChanges,
  persistWorkspaceSnapshot,
  withSnippet,
} from "@/lib/workspaceSync";
import { chooseSnapshotStrategy } from "@/lib/sync/snapshotStrategy";
import { useApi } from "@/hooks/useApi";
import type { Folder, Note, WorkspaceSnapshotResponse } from "@/types";

export function useWorkspaceSnapshotState(isAuthenticated: boolean) {
  const [folders, setFolders] = useState<Folder[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(true);
  const [hasLoadError, setHasLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  const { isLoading: authLoading } = useAuth();
  const { getApi } = useApi();
  const hasFetchedRef = useRef(false);

  const retryLoad = useCallback(() => {
    setHasLoadError(false);
    setIsLoading(true);
    setIsRefreshing(true);
    setLoadAttempt((attempt) => attempt + 1);
  }, []);

  const applySnapshot = useCallback((snapshot: WorkspaceSnapshotResponse) => {
    setFolders(getActiveFolders(snapshot));
    setNotes(getActiveNotes(snapshot));
    setHasLoadError(false);
  }, []);

  useEffect(() => {
    let isActive = true;

    async function loadData() {
      if (!isAuthenticated) {
        if (isActive) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
        return;
      }

      if (hasFetchedRef.current) {
        return;
      }
      hasFetchedRef.current = true;

      let hasLocalCache = false;
      try {
        const [localFolders, localNotesRaw] = await Promise.all([
          notesDB.getAllFolders(),
          notesDB.getAllNotes(),
        ]);
        if (!isActive) return;
        const localNotes = localNotesRaw.map(withSnippet);
        hasLocalCache = localFolders.length > 0 || localNotes.length > 0;

        if (hasLocalCache) {
          setFolders(localFolders);
          setNotes(localNotes);
          setIsLoading(false);
        }

        // 取得方針の判断は snapshotStrategy が持つ。ここは結果に従うだけ。
        const strategy = chooseSnapshotStrategy({
          hasLocalCache,
          cursor: getWorkspaceCursor(),
          isOnline: navigator.onLine,
        });

        if (strategy.kind === "localOnly") {
          if (isActive && !hasLocalCache) setHasLoadError(true);
        } else {
          const apiClient = await getApi();
          const serverSnapshot = await apiClient.getWorkspaceSnapshot(
            strategy.kind === "delta" ? strategy.cursor : undefined
          );
          const pending = await notesDB.getPendingChanges();
          const snapshot = await preservePendingWorkspaceChanges(serverSnapshot, pending);
          if (!isActive) {
            return;
          }

          if (strategy.kind === "delta") {
            // 差分: tombstone を含む delta をローカルへ適用（取りこぼし防止）
            const deltaNotes = snapshot.notes.map((note) =>
              isDeletedEntity(note) ? note : withSnippet(note)
            );
            setFolders(reconcileFoldersDelta(localFolders, snapshot.folders));
            setNotes(reconcileNotesDelta(localNotes, deltaNotes));
          } else {
            const serverFolders = getActiveFolders(snapshot);
            const serverNotes = getActiveNotes(snapshot);
            setFolders(mergeFolders(localFolders, serverFolders));
            setNotes(mergeNotes(localNotes, serverNotes));
          }

          await persistWorkspaceSnapshot(snapshot);
        }
      } catch (error) {
        if (isActive) {
          logger.error("Failed to load workspace data", error);
          if (!hasLocalCache) setHasLoadError(true);
        }
      } finally {
        if (isActive) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    }

    if (!authLoading) {
      void loadData();
    }

    return () => {
      isActive = false;
      hasFetchedRef.current = false;
    };
  }, [authLoading, getApi, isAuthenticated, loadAttempt]);

  useEffect(() => {
    if (!isAuthenticated) {
      hasFetchedRef.current = false;
    }
  }, [isAuthenticated]);

  return { folders, setFolders, notes, setNotes, isLoading, isRefreshing, hasLoadError, retryLoad, applySnapshot };
}
