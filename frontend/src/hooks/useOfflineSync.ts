"use client";

/**
 * オフライン同期を管理するフック。
 * ブラウザのオンライン/オフライン状態を監視し、オンライン復帰時に IndexedDB の未同期キューをサーバーへ送信する。
 * 5秒ごとに未同期件数を更新し、forceSync で任意タイミングの強制同期も可能。
 *
 * 主なエクスポート:
 * - useOfflineSync: isOnline / syncStatus / pendingChangesCount / forceSync などを返す
 *
 * 呼び出し関係: useWorkspaceState から呼ばれる。
 */

import { useState, useEffect, useCallback, useRef } from "react";
import { notesDB } from "@/lib/indexedDB";
import { logger } from "@/lib/logger";
import { syncQueue, type SyncStatus } from "@/lib/syncQueue";
import { useTranslation } from "@/hooks/useTranslation";
import { useApi } from "./useApi";
import { useAuth } from "@/lib/auth-context";
import type { WorkspaceSnapshotResponse } from "@/types";

const NOOP_SNAPSHOT_SYNC: (snapshot: WorkspaceSnapshotResponse) => void = () => {};

interface UseOfflineSyncOptions {
  onSnapshotSynced?: (snapshot: WorkspaceSnapshotResponse) => void;
  onSyncCompleted?: (snapshot: WorkspaceSnapshotResponse) => void;
  enabled?: boolean;
}

interface UseOfflineSyncReturn {
  isOnline: boolean;
  syncStatus: SyncStatus;
  lastErrorMessage: string | null;
  pendingChangesCount: number;
  forceSync: () => Promise<void>;
  lastSyncTime: Date | null;
}

export function useOfflineSync(
  options: UseOfflineSyncOptions = {}
): UseOfflineSyncReturn {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("idle");
  const [lastErrorMessage, setLastErrorMessage] = useState<string | null>(null);
  const [pendingChangesCount, setPendingChangesCount] = useState(0);
  const [hasCheckedPendingCount, setHasCheckedPendingCount] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState<Date | null>(null);
  const { getApi } = useApi();
  const { sessionExpired, notifySessionExpired } = useAuth();
  const { t } = useTranslation();
  const syncInProgressRef = useRef(false);
  const onSnapshotSynced = options.onSnapshotSynced ?? NOOP_SNAPSHOT_SYNC;
  const onSyncCompleted = options.onSyncCompleted;
  const enabled = options.enabled ?? true;

  // Update pending changes count
  const updatePendingCount = useCallback(async () => {
    try {
      const count = await syncQueue.getPendingCount();
      setPendingChangesCount(count);
      return count;
    } catch (error) {
      logger.error("Failed to get pending count", error);
    } finally {
      setHasCheckedPendingCount(true);
    }
  }, []);

  // Sync function
  const performSync = useCallback(async () => {
    // セッション失効中はキュー処理をスキップする。再ログイン後に通常フローで再開される。
    if (!enabled || syncInProgressRef.current || !navigator.onLine || sessionExpired) {
      return;
    }

    syncInProgressRef.current = true;
    setSyncStatus("syncing");

    try {
      const apiClient = await getApi();
      const result = await syncQueue.processQueue(apiClient, { onSnapshotSynced });
      const remainingCount = await updatePendingCount();

      if (result.success) {
        if (result.snapshot && remainingCount === 0) onSyncCompleted?.(result.snapshot);
        setSyncStatus("idle");
        setLastErrorMessage(null);
        setLastSyncTime(new Date());
      } else if (result.errorCode === "conflict") {
        setSyncStatus("error");
        setLastErrorMessage(t("sync.conflictReloaded"));
      } else if (result.errorCode === "auth") {
        setSyncStatus("error");
        setLastErrorMessage(t("sync.sessionExpired"));
        notifySessionExpired();
      } else {
        setSyncStatus("error");
        setLastErrorMessage(t("sync.serverSyncFailed"));
        logger.warn("Sync errors", { errors: result.errors });
      }

    } catch (error) {
      logger.error("Sync failed", error);
      setSyncStatus("error");
      setLastErrorMessage(t("sync.serverSyncFailed"));
    } finally {
      syncInProgressRef.current = false;
    }
  }, [enabled, getApi, notifySessionExpired, onSnapshotSynced, onSyncCompleted, sessionExpired, t, updatePendingCount]);

  // Force sync exposed to consumers
  const forceSync = useCallback(async () => {
    if (isOnline) {
      await performSync();
    }
  }, [isOnline, performSync]);

  // Handle online/offline events
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setSyncStatus("idle");
      setLastErrorMessage(null);
      // Trigger sync when coming back online
      performSync();
    };

    const handleOffline = () => {
      setIsOnline(false);
      setSyncStatus("offline");
      setLastErrorMessage(null);
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    // Initial state check
    setIsOnline(navigator.onLine);
    if (!navigator.onLine) {
      setSyncStatus("offline");
    }

    // Initialize IndexedDB
    notesDB.init().catch((error) => {
      logger.error("Failed to initialize IndexedDB", error);
    });

    // Drain persisted edits on an online start and when authentication is restored.
    let active = true;
    void updatePendingCount().then((count) => {
      if (active && count && navigator.onLine && !sessionExpired) void performSync();
    });

    return () => {
      active = false;
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [performSync, sessionExpired, updatePendingCount]);

  // Periodically update pending count
  useEffect(() => {
    const interval = setInterval(updatePendingCount, 5000);
    return () => clearInterval(interval);
  }, [updatePendingCount]);

  return {
    isOnline,
    syncStatus: isOnline && !hasCheckedPendingCount ? "syncing" : syncStatus,
    lastErrorMessage,
    pendingChangesCount,
    forceSync,
    lastSyncTime,
  };
}
