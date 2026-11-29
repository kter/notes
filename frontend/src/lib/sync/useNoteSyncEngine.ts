/**
 * ノートの作成・更新・削除をローカルおよびサーバーと同期するカスタムフック。
 * ローカル保存（IndexedDB）・デバウンスサーバー同期・オフライン対応・リトライ制御を一元管理する。
 *
 * 主なエクスポート:
 * - useNoteSyncEngine: 同期エンジンフック
 *
 * 呼び出し関係: ノートエディタのページコンポーネントから使用し、syncQueue・notesDB・API クライアントを呼び出す。
 */
"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useTranslation } from "@/hooks/useTranslation";
import { notesDB, type PendingChange } from "@/lib/indexedDB";
import { logger } from "@/lib/logger";
import { noteMatchesUpdate, syncQueue } from "@/lib/syncQueue";
import { classifyChangeFailure } from "@/lib/sync/changeOutcome";
import { calculateHash } from "@/lib/utils";
import {
  getWorkspaceSyncRequestMetadata,
  persistWorkspaceSnapshotIncremental,
  refreshWorkspaceSnapshot,
  withSnippet,
} from "@/lib/workspaceSync";
import { useApi } from "@/hooks/useApi";
import { useAuth } from "@/lib/auth-context";
import type { Note, WorkspaceSnapshotResponse } from "@/types";

import { useDebouncedAsync } from "./useDebouncedAsync";
import { SYNC_RETRY_CONFIG } from "./syncConfig";
import type { LocalSyncStatus, RemoteSyncStatus, SyncStatus } from "./types";
import { noteBodyStore } from "./noteBodyStore";
import { forgetNoteLocally } from "./forgetNote";

const NOOP_SNAPSHOT_SYNC: (snapshot: WorkspaceSnapshotResponse) => void = () => {};

interface NoteSyncEngineParams {
  notes: Note[];
  setNotes: React.Dispatch<React.SetStateAction<Note[]>>;
  selectedFolderId: string | null;
  selectedNoteId: string | null;
  setSelectedNoteId: (id: string | null) => void;
  onSnapshotSynced?: (snapshot: WorkspaceSnapshotResponse) => void;
}

interface NoteSyncEngineResult {
  syncStatus: SyncStatus;
  handleCreateNote: () => Promise<void>;
  handleUpdateNote: (id: string, updates: NoteSyncUpdates, options?: { immediate?: boolean }) => void;
  handleDeleteNote: (id: string) => Promise<void>;
  triggerServerSync: (id: string) => Promise<void> | void;
  onQueueSyncCompleted: (snapshot: WorkspaceSnapshotResponse) => void;
  savedHashes: Record<string, string>;
}

type NoteSyncUpdates = {
  title?: string;
  content?: string;
  folder_id?: string | null;
};

/**
 * ノートの同期ロジックを提供するカスタムフック。
 * ローカル保存・サーバー同期・競合解決・オフライン時のキューイング・リトライをまとめて扱う。
 * setNotes でノートリストを更新し、onSnapshotSynced でスナップショット変更を親に通知する。
 */
export function useNoteSyncEngine({
  notes,
  setNotes,
  selectedFolderId,
  selectedNoteId,
  setSelectedNoteId,
  onSnapshotSynced,
}: NoteSyncEngineParams): NoteSyncEngineResult {
  const { getApi } = useApi();
  const { notifySessionExpired, sessionExpired } = useAuth();
  const { t } = useTranslation();
  const [localStatus, setLocalStatus] = useState<LocalSyncStatus>("saved");
  const [remoteStatus, setRemoteStatus] = useState<RemoteSyncStatus>("synced");
  const [lastError, setLastError] = useState<string | undefined>(undefined);
  const [savedHashes, setSavedHashes] = useState<Record<string, string>>({});
  const [retryCountdown, setRetryCountdown] = useState<number | undefined>(undefined);
  const notesRef = useRef(notes);
  const sessionExpiredRef = useRef(sessionExpired);
  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);
  useEffect(() => {
    sessionExpiredRef.current = sessionExpired;
  }, [sessionExpired]);
  const activeSavesRef = useRef(new Map<string, Promise<void>>());
  const debouncedNoteIdRef = useRef<string | null>(null);
  const localSavesRef = useRef(new Map<string, Promise<void>>());
  const retryAttemptRef = useRef<number>(0);
  const retryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const syncNoteToServerRef = useRef<((id: string, retryId?: string) => Promise<void>) | null>(null);
  const serverVersionByNoteIdRef = useRef<Record<string, number>>({});
  // ノート ID ごとに、デバウンス窓の間に発生した更新フィールドを統合して保持する。
  // タイトルと本文を相次いで編集した場合に、両方を 1 件の変更にまとめて送ることで
  // 同一 expected_version の競合 (409) によるフィールド消失を防ぐ。
  const pendingUpdatesByNoteIdRef = useRef<Record<string, NoteSyncUpdates>>({});
  const handleSnapshotSynced = useCallback((snapshot: WorkspaceSnapshotResponse) => {
    (onSnapshotSynced ?? NOOP_SNAPSHOT_SYNC)(syncQueue.withNoteDrafts(snapshot));
  }, [onSnapshotSynced]);

  const cancelRetry = useCallback(() => {
    clearTimeout(retryTimeoutRef.current ?? undefined);
    clearInterval(retryIntervalRef.current ?? undefined);
    retryTimeoutRef.current = null;
    retryIntervalRef.current = null;
    retryAttemptRef.current = 0;
    setRetryCountdown(undefined);
  }, []);

  const runLocalSave = useCallback(async (id: string, save: () => Promise<void>) => {
    const previous = localSavesRef.current.get(id);
    const current = previous ? previous.then(save, save) : save();
    localSavesRef.current.set(id, current);
    try {
      await current;
    } finally {
      if (localSavesRef.current.get(id) === current) localSavesRef.current.delete(id);
    }
  }, []);

  /**
   * ノートの既知サーバーバージョンを返す。
   * 未登録の場合は fallbackVersion を登録してから返す。
   */
  const getExpectedVersion = useCallback(
    (noteId: string, fallbackVersion?: number) => {
      const knownVersion = serverVersionByNoteIdRef.current[noteId];
      if (knownVersion !== undefined && (fallbackVersion === undefined || knownVersion >= fallbackVersion)) {
        return knownVersion;
      }

      if (fallbackVersion !== undefined) {
        serverVersionByNoteIdRef.current[noteId] = fallbackVersion;
      }

      return fallbackVersion;
    },
    []
  );

  /**
   * サーバーから取得したノートバージョンを ref に記録する。
   */
  const setServerVersion = useCallback((noteId: string, version: number) => {
    serverVersionByNoteIdRef.current[noteId] = version;
  }, []);

  /**
   * スナップショット内の全ノートバージョンを ref に一括反映する。
   * 論理削除されたノートは ref から除去する。
   */
  const syncServerVersionsFromSnapshot = useCallback(
    (snapshot?: WorkspaceSnapshotResponse, refreshedNoteId?: string) => {
      if (!snapshot) {
        return;
      }

      const nextVersions = { ...serverVersionByNoteIdRef.current };
      for (const note of snapshot.notes) {
        if (note.id !== refreshedNoteId &&
          (activeSavesRef.current.has(note.id) || pendingUpdatesByNoteIdRef.current[note.id])) {
          continue;
        }
        if (note.deleted_at) {
          delete nextVersions[note.id];
          continue;
        }
        nextVersions[note.id] = note.version;
      }
      serverVersionByNoteIdRef.current = nextVersions;
    },
    []
  );

  const scheduleRetry = useCallback((change: PendingChange) => {
    clearTimeout(retryTimeoutRef.current ?? undefined);
    clearInterval(retryIntervalRef.current ?? undefined);
    const attempt = retryAttemptRef.current;
    if (attempt >= SYNC_RETRY_CONFIG.maxRetryAttempts) {
      setLastError(t("sync.retryExhausted"));
      return;
    }
    const delayMs = Math.min(
      SYNC_RETRY_CONFIG.retryBaseDelayMs * 2 ** attempt,
      SYNC_RETRY_CONFIG.retryMaxDelayMs
    );
    setRetryCountdown(Math.round(delayMs / 1000));

    retryIntervalRef.current = setInterval(() => {
      setRetryCountdown((seconds) => Math.max(0, (seconds ?? 0) - 1));
    }, 1000);
    retryTimeoutRef.current = setTimeout(() => {
      clearInterval(retryIntervalRef.current ?? undefined);
      retryIntervalRef.current = null;
      retryTimeoutRef.current = null;
      setRetryCountdown(undefined);
      retryAttemptRef.current += 1;
      void syncNoteToServerRef.current?.(change.entityId, change.id);
    }, delayMs);
  }, [t]);

  const syncNoteToServer = useCallback(async function syncNoteToServer(id: string, retryId?: string) {
    const active = activeSavesRef.current.get(id);
    if (active) return active;
    if (!pendingUpdatesByNoteIdRef.current[id] && retryId === undefined) return;

    let queueSaveFailed = false;
    const save = syncQueue.withNoteSave(id, async () => {
      let retry: PendingChange | undefined;
      do {
        await localSavesRef.current.get(id);
        const cachedNote = await notesDB.getNote(id);
        const updates = pendingUpdatesByNoteIdRef.current[id];
        const drainedVersion = syncQueue.takeDraftVersion(id);
        if (drainedVersion !== undefined) setServerVersion(id, drainedVersion);
        const change = updates
          ? await syncQueue.addChange("update", "note", id, updates, {
              expectedVersion: drainedVersion ?? getExpectedVersion(id, cachedNote?.version),
            })
          : (await syncQueue.getPendingChanges()).find((queued) => queued.id === retryId);
        if (pendingUpdatesByNoteIdRef.current[id] === updates) delete pendingUpdatesByNoteIdRef.current[id];
        retryId = undefined;
        if (!change) return;

        // Keep edits in one durable queue entry when this note is offline or
        // its previous attempt needs to wait for the normal retry.
        if (retry || sessionExpiredRef.current || !navigator.onLine || change.type !== "update") {
          if (retry) retry = change;
          setRemoteStatus("failed");
          if (sessionExpiredRef.current) {
            setLastError(t("sync.sessionExpired"));
          } else if (!navigator.onLine) {
            setLastError(t("sync.offlineSyncUnavailable"));
          }
          continue;
        }

        setRemoteStatus("syncing");
        setLastError(undefined);
        try {
          const apiClient = await getApi();
          const response = await syncQueue.submitNoteChange(apiClient, change);
          const serverNote = response.applied[0]?.note;
          if (!serverNote) throw new Error("Workspace changes response did not include the updated note");

          setServerVersion(id, serverNote.version);
          await runLocalSave(id, async () => {
            await syncQueue.acknowledgeNoteUpdate(change.id, serverNote);
            const next = pendingUpdatesByNoteIdRef.current[id];
            if (next && noteMatchesUpdate(serverNote, next)) delete pendingUpdatesByNoteIdRef.current[id];
            if (!pendingUpdatesByNoteIdRef.current[id]) {
              await persistWorkspaceSnapshotIncremental(response.snapshot, response.applied, new Set([change.id]));
            }
            await notesDB.removePendingChange(change.id);
          });
          if (!pendingUpdatesByNoteIdRef.current[id]) {
            syncQueue.setNoteDraft(id);
            setNotes((prev) => prev.map((note) =>
              note.id === id && !pendingUpdatesByNoteIdRef.current[id] ? withSnippet(serverNote) : note
            ));
            handleSnapshotSynced(response.snapshot);
          }
          const hash = await calculateHash(serverNote.content);
          setSavedHashes((prev) => ({ ...prev, [id]: hash }));

          cancelRetry();
          setRemoteStatus(pendingUpdatesByNoteIdRef.current[id] ? "unsynced" : "synced");
          setLocalStatus("saved");
        } catch (error) {
          const failure = classifyChangeFailure(error);
          setRemoteStatus("failed");
          if (failure.kind === "conflict") {
            await notesDB.removePendingChange(change.id);
            if (!pendingUpdatesByNoteIdRef.current[id]) syncQueue.setNoteDraft(id);
            const snapshot = await refreshWorkspaceSnapshot(await getApi(), {
              onSnapshotSynced: handleSnapshotSynced,
              isNoteDirty: (noteId) => syncQueue.hasNoteDraft(noteId),
            });
            syncServerVersionsFromSnapshot(snapshot, id);
            const refreshed = snapshot?.notes.find((note) => note.id === id && !note.deleted_at);
            if (refreshed) await syncQueue.acknowledgeNoteUpdate(change.id, refreshed);
            setLastError(t("sync.conflictReloaded"));
          } else if (failure.kind === "sessionExpired") {
            sessionExpiredRef.current = true;
            cancelRetry();
            setLastError(t("sync.sessionExpired"));
            notifySessionExpired();
          } else {
            logger.error("Failed to sync note to server", error);
            setLastError(t("sync.serverSyncFailed"));
            retry = change;
          }
        }
      } while (pendingUpdatesByNoteIdRef.current[id]);

      if (retry && navigator.onLine) scheduleRetry(retry);
    }).catch((error) => {
      queueSaveFailed = true;
      logger.error("Failed to save the note sync queue", error);
      setLocalStatus("failed");
      setRemoteStatus("failed");
      setLastError(t("sync.localSaveFailed"));
    }).finally(() => {
      activeSavesRef.current.delete(id);
      if (!pendingUpdatesByNoteIdRef.current[id]) {
        syncQueue.setNoteDraft(id);
      } else if (!queueSaveFailed) {
        // An edit can arrive after the save loop exits while callers still see the old promise.
        void syncNoteToServer(id);
      }
    });
    activeSavesRef.current.set(id, save);
    return save;
  }, [
    cancelRetry, getApi, getExpectedVersion, handleSnapshotSynced, notifySessionExpired,
    runLocalSave, scheduleRetry, setNotes, setServerVersion, syncServerVersionsFromSnapshot, t,
  ]);

  useEffect(() => {
    syncNoteToServerRef.current = syncNoteToServer;
  }, [syncNoteToServer]);

  const {
    debounced: debouncedServerSync,
    flush: flushServerSync,
    cancel: cancelServerSync,
  } = useDebouncedAsync((id: string) => {
    debouncedNoteIdRef.current = null;
    return syncNoteToServer(id);
  }, 5000);

  /**
   * 新規ノートを作成し、ローカル（IndexedDB）とサーバーに保存する。
   * オフライン時は temp ID のままキューに追加し、オンライン時に temp エンティティを本 ID に置き換える。
   */
  const handleCreateNote = useCallback(async () => {
    const tempId = `temp-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
    const now = new Date().toISOString();

    const newNote: Note = {
      id: tempId,
      title: "",
      content: "",
      snippet: "",
      folder_id: selectedFolderId,
      user_id: "",
      version: 1,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    };

    setNotes((prev) => [newNote, ...prev]);
    setSelectedNoteId(tempId);

    try {
      await notesDB.saveNote(newNote);
      setLocalStatus("saved");
    } catch {
      setLocalStatus("failed");
    }

    if (navigator.onLine) {
      setRemoteStatus("syncing");
      try {
        const apiClient = await getApi();
        const response = await apiClient.applyWorkspaceChanges({
          ...getWorkspaceSyncRequestMetadata(),
          changes: [
            {
              entity: "note",
              operation: "create",
              payload: {
                title: "",
                content: "",
                folder_id: selectedFolderId,
              },
            },
          ],
        });
        const serverNote = response.applied[0]?.note;
        if (!serverNote) {
          throw new Error("Workspace changes response did not include the created note");
        }

        const hash = await calculateHash(serverNote.content);
        setSavedHashes((prev) => ({ ...prev, [serverNote.id]: hash }));

        setNotes((prev) =>
          prev.map((note) => (note.id === tempId ? withSnippet(serverNote) : note))
        );
        setSelectedNoteId(serverNote.id);
        setServerVersion(serverNote.id, serverNote.version);
        delete serverVersionByNoteIdRef.current[tempId];

        await forgetNoteLocally(tempId);
        await persistWorkspaceSnapshotIncremental(response.snapshot, response.applied);
        syncServerVersionsFromSnapshot(response.snapshot);
        handleSnapshotSynced(response.snapshot);
        setRemoteStatus("synced");
      } catch (error) {
        const failure = classifyChangeFailure(error);
        if (failure.kind === "conflict") {
          const apiClient = await getApi();
          const snapshot = await refreshWorkspaceSnapshot(apiClient, {
            onSnapshotSynced: handleSnapshotSynced,
          });
          syncServerVersionsFromSnapshot(snapshot);
          setRemoteStatus("failed");
          setLastError(t("sync.conflictReloaded"));
          return;
        }
        if (failure.kind === "sessionExpired") {
          logger.warn("Session expired during note create", error);
          await syncQueue.addChange("create", "note", tempId, {
            title: "",
            content: "",
            folder_id: selectedFolderId,
          });
          setRemoteStatus("failed");
          setLastError(t("sync.sessionExpired"));
          notifySessionExpired();
          return;
        }
        logger.error("Failed to create note on server", error);
        await syncQueue.addChange("create", "note", tempId, {
          title: "",
          content: "",
          folder_id: selectedFolderId,
        });
        setRemoteStatus("failed");
      }
      return;
    }

    await syncQueue.addChange("create", "note", tempId, {
      title: "",
      content: "",
      folder_id: selectedFolderId,
    });
    setRemoteStatus("failed");
  }, [
    getApi,
    handleSnapshotSynced,
    notifySessionExpired,
    selectedFolderId,
    setNotes,
    setSelectedNoteId,
    setServerVersion,
    syncServerVersionsFromSnapshot,
    t,
  ]);

  /**
   * ノートの更新をローカルに即座に反映し、デバウンスまたは即時でサーバーへ同期する。
   * content のみの変更（isContentOnly）と、タイトル・フォルダを含む変更で保存処理を切り替える。
   * options.immediate が true の場合はデバウンスをキャンセルして即送信する。
   */
  const handleUpdateNote = useCallback(
    (id: string, updates: NoteSyncUpdates, options?: { immediate?: boolean }) => {
      cancelRetry();

      const mergedUpdates = { ...pendingUpdatesByNoteIdRef.current[id], ...updates };
      pendingUpdatesByNoteIdRef.current[id] = mergedUpdates;
      syncQueue.setNoteDraft(id, mergedUpdates);
      if (updates.content !== undefined) noteBodyStore.set(id, updates.content);
      setRemoteStatus("unsynced");
      const noteForLocalSave = notesRef.current.find((note) => note.id === id);
      getExpectedVersion(id, noteForLocalSave?.version);

      const { content, ...metadata } = updates;
      const isContentOnly = content !== undefined && Object.keys(metadata).length === 0;
      const now = new Date().toISOString();
      const snippet = content === undefined ? {} : { snippet: content.slice(0, 80) };
      setNotes((prev) => prev.map((note) =>
        note.id === id ? { ...note, ...metadata, ...snippet, updated_at: now, deleted_at: null } : note
      ));

      return runLocalSave(id, async () => {
        if (!noteForLocalSave) return;
        try {
          // An existing queued save may be in flight in another tab.
          await syncQueue.addChange("update", "note", id, mergedUpdates, { onlyIfUpdateQueued: true });
          if (isContentOnly) {
            await notesDB.saveNoteBody(id, content);
          } else {
            const localNote = await notesDB.getNote(id) ?? noteForLocalSave;
            // On unopened notes, preserve the body from IndexedDB during a metadata-only edit.
            await notesDB.saveNote({
              ...localNote,
              ...metadata,
              ...snippet,
              content: content ?? noteBodyStore.bodyForPersist(id) ?? localNote.content,
              updated_at: now,
              deleted_at: null,
            });
          }
          setLocalStatus("saved");
        } catch (error) {
          logger.error("Failed to save locally", error);
          setLocalStatus("failed");
          setLastError(t("sync.localSaveFailed"));
        }
      }).then(() => {
        if (pendingUpdatesByNoteIdRef.current[id] !== mergedUpdates) return;
        if (debouncedNoteIdRef.current && debouncedNoteIdRef.current !== id) {
          void flushServerSync();
        }

        if (options?.immediate) {
          cancelServerSync();
          debouncedNoteIdRef.current = null;
          void syncNoteToServer(id);
        } else {
          debouncedNoteIdRef.current = id;
          debouncedServerSync(id);
        }
      });
    },
    [cancelRetry, cancelServerSync, debouncedServerSync, flushServerSync, getExpectedVersion, runLocalSave, setNotes, syncNoteToServer, t]
  );

  /**
   * ノートをローカルと UI から削除し、サーバーへ削除操作を送信する。
   * temp ID のノートはサーバーに存在しないため同期キューに追加しない。
   */
  const handleDeleteNote = useCallback(
    async (id: string) => {
      try {
        if (debouncedNoteIdRef.current === id) {
          cancelServerSync();
          debouncedNoteIdRef.current = null;
        }
        delete pendingUpdatesByNoteIdRef.current[id];
        syncQueue.setNoteDraft(id);
        await localSavesRef.current.get(id);
        await activeSavesRef.current.get(id);
        const noteToDelete = await notesDB.getNote(id);
        const expectedVersion = getExpectedVersion(id, noteToDelete?.version);

        setNotes((prev) => prev.filter((note) => note.id !== id));
        if (selectedNoteId === id) {
          setSelectedNoteId(null);
        }

        setSavedHashes((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });

        await forgetNoteLocally(id);

        if (navigator.onLine) {
          try {
            const apiClient = await getApi();
            const response = await apiClient.applyWorkspaceChanges({
              ...getWorkspaceSyncRequestMetadata(),
              changes: [
                {
                  entity: "note",
                  operation: "delete",
                  entity_id: id,
                  expected_version: expectedVersion,
                },
              ],
            });
            await persistWorkspaceSnapshotIncremental(response.snapshot, response.applied);
            syncServerVersionsFromSnapshot(response.snapshot);
            delete serverVersionByNoteIdRef.current[id];
            handleSnapshotSynced(response.snapshot);
          } catch (error) {
            const failure = classifyChangeFailure(error);
            if (failure.kind === "conflict") {
              const apiClient = await getApi();
              const snapshot = await refreshWorkspaceSnapshot(apiClient, {
                onSnapshotSynced: handleSnapshotSynced,
              });
              syncServerVersionsFromSnapshot(snapshot);
              setRemoteStatus("failed");
              setLastError(t("sync.conflictReloaded"));
              return;
            }
            if (failure.kind === "sessionExpired") {
              logger.warn("Session expired during note delete", error);
              if (!id.startsWith("temp-")) {
                await syncQueue.addChange("delete", "note", id, undefined, {
                  expectedVersion,
                });
              }
              setRemoteStatus("failed");
              setLastError(t("sync.sessionExpired"));
              notifySessionExpired();
              return;
            }
            logger.error("Failed to delete note on server", error);
            if (!id.startsWith("temp-")) {
              await syncQueue.addChange("delete", "note", id, undefined, {
                expectedVersion,
              });
            }
          }
          return;
        }

        if (!id.startsWith("temp-")) {
          await syncQueue.addChange("delete", "note", id, undefined, {
            expectedVersion,
          });
        }
      } catch (error) {
        logger.error("Failed to delete note", error);
      }
    },
    [
      cancelServerSync,
      getApi,
      getExpectedVersion,
      handleSnapshotSynced,
      notifySessionExpired,
      selectedNoteId,
      setNotes,
      setSelectedNoteId,
      syncServerVersionsFromSnapshot,
      t,
    ]
  );

  /**
   * デバウンス中のサーバー同期を即時フラッシュし、進行中の保存が完了するまで待機する。
   * AI 編集確定後など、即座にサーバーへ反映したい場面で使用する。
   */
  const triggerServerSync = useCallback(
    async (id: string) => {
      await localSavesRef.current.get(id);
      await (debouncedNoteIdRef.current === id ? flushServerSync() : syncNoteToServer(id));
    },
    [flushServerSync, syncNoteToServer]
  );

  const onQueueSyncCompleted = useCallback((snapshot: WorkspaceSnapshotResponse) => {
    syncServerVersionsFromSnapshot(snapshot);
    if (activeSavesRef.current.size || Object.keys(pendingUpdatesByNoteIdRef.current).length) return;
    cancelRetry();
    setRemoteStatus("synced");
    setLastError(undefined);
  }, [cancelRetry, syncServerVersionsFromSnapshot]);

  // Cancel retry on note switch
  useEffect(() => {
    cancelRetry();
  }, [cancelRetry, selectedNoteId]);

  // Cancel retry on unmount
  useEffect(() => {
    return () => {
      if (retryTimeoutRef.current) clearTimeout(retryTimeoutRef.current);
      if (retryIntervalRef.current) clearInterval(retryIntervalRef.current);
    };
  }, []);

  return {
    syncStatus: {
      local: localStatus,
      remote: remoteStatus,
      lastError,
      isSaving: remoteStatus === "syncing",
      retryCountdown,
    },
    savedHashes,
    handleCreateNote,
    handleUpdateNote,
    handleDeleteNote,
    triggerServerSync,
    onQueueSyncCompleted,
  };
}
