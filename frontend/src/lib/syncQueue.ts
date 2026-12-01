/**
 * オフライン対応の同期キューマネージャー。
 * ネットワーク不在時の変更を IndexedDB に蓄積し、オンライン復帰後にサーバーへ一括送信する。
 *
 * 主なエクスポート:
 * - syncQueue: SyncQueueManager のシングルトンインスタンス
 * - SyncStatus: 同期状態の型
 *
 * 呼び出し関係: useNoteSyncEngine から変更追加・キュー処理のために使用される。
 */

import { notesDB, type PendingChange, type SyncOperationType } from "./indexedDB";
import { forgetNoteLocally } from "./sync/forgetNote";
import { isAuthApiError, isConflictApiError } from "./sync/changeOutcome";
import { ApiError } from "./api";
import {
  getWorkspaceSyncRequestMetadata,
  preservePendingWorkspaceChanges,
  preserveNoteDrafts,
  persistWorkspaceSnapshot,
} from "./workspaceSync";
import type {
  Folder,
  Note,
  WorkspaceChangeRequest,
  WorkspaceChangesResponse,
} from "@/types";

export type SyncStatus = "idle" | "syncing" | "error" | "offline";

interface SyncResult {
  success: boolean;
  syncedCount: number;
  failedCount: number;
  errors: Error[];
  snapshot?: WorkspaceChangesResponse["snapshot"];
  errorCode?: "conflict" | "auth";
}

interface ProcessQueueOptions {
  onSnapshotSynced?: (snapshot: WorkspaceChangesResponse["snapshot"]) => void;
}

type ApiClient = {
  applyWorkspaceChanges: (request: {
    device_id?: string;
    base_cursor?: string;
    changes: WorkspaceChangeRequest[];
  }) => Promise<WorkspaceChangesResponse>;
  getWorkspaceSnapshot: () => Promise<WorkspaceChangesResponse["snapshot"]>;
};

function createPendingChangeId(): string {
  return `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
}

function toWorkspaceChangeRequest(change: PendingChange): WorkspaceChangeRequest {
  return {
    entity: change.entityType,
    operation: change.type,
    entity_id: change.type === "create" ? undefined : change.entityId,
    client_mutation_id: change.id,
    expected_version: change.expectedVersion,
    payload: change.type === "delete" ? undefined : change.data,
  };
}

export function noteMatchesUpdate(note: Note, updates: Partial<Note> | Partial<Folder>): boolean {
  return Object.entries(updates).every(([key, value]) => note[key as keyof Note] === value);
}

/**
 * 未同期変更キューの管理クラス。
 * 変更の追加・マージ・送信・クリアを担い、同じ変更の同時送信を防ぐ。
 */
class SyncQueueManager {
  private activeNoteSaves = new Set<string>();
  private queueCompletion?: Promise<void>;

  private noteDrafts = new Map<string, Partial<Note>>();
  private draftVersions = new Map<string, number>();

  takeDraftVersion(id: string): number | undefined {
    const version = this.draftVersions.get(id);
    this.draftVersions.delete(id);
    return version;
  }

  setNoteDraft(id: string, updates?: Partial<Note>): void {
    if (updates) this.noteDrafts.set(id, { ...this.noteDrafts.get(id), ...updates });
    else {
      this.noteDrafts.delete(id);
      this.draftVersions.delete(id);
    }
  }

  hasNoteDraft(id: string): boolean {
    return this.noteDrafts.has(id);
  }

  withNoteDrafts(snapshot: WorkspaceChangesResponse["snapshot"]) {
    return preserveNoteDrafts(snapshot, this.noteDrafts);
  }

  reserveNoteSave(id: string): () => void {
    this.activeNoteSaves.add(id);
    return () => { this.activeNoteSaves.delete(id); };
  }

  async withNoteSave<T>(id: string, save: () => Promise<T>): Promise<T> {
    while (this.queueCompletion) await this.queueCompletion;
    const release = this.reserveNoteSave(id);
    try {
      // A queue drain in another tab must finish persisting its acknowledged
      // version before we read and send this note's next update.
      if (typeof navigator !== "undefined" && navigator.locks) {
        return await navigator.locks.request("notes-sync-queue", { mode: "shared" }, () =>
          navigator.locks.request(`notes-sync-note:${id}`, save)
        );
      }
      return await save();
    } finally {
      release();
    }
  }

  /** Add or replace a queued change. Only an unchanged request can retain its ID. */
  async addChange(
    type: SyncOperationType,
    entityType: "note" | "folder",
    entityId: string,
    data?: Partial<Note> | Partial<Folder>,
    options: { expectedVersion?: number; onlyIfUpdateQueued?: boolean } = {}
  ): Promise<PendingChange | undefined> {
    const change: PendingChange = {
      id: createPendingChangeId(),
      type,
      entityType,
      entityId,
      data,
      expectedVersion: options.expectedVersion,
      timestamp: Date.now(),
    };

    return notesDB.mergePendingChange((changes) => {
      const previous = changes.filter((entry) =>
        entry.entityType === entityType && entry.entityId === entityId && entry.type !== "delete"
      );
      const existing = previous[0];
      if (options.onlyIfUpdateQueued && existing?.type !== "update") return { remove: [] };
      if (!existing) return { remove: [], change };
      const remove = previous.map((entry) => entry.id);
      if (existing.type === "create" && type === "delete") return { remove };

      if (type === "update") {
        change.type = existing.type;
        change.data = Object.assign({}, ...previous.map((entry) => entry.data), data);
      }
      if (existing.type === "update") {
        change.expectedVersion = existing.expectedVersion;
        change.unconfirmed = existing.unconfirmed ??
          (existing.sent ? toWorkspaceChangeRequest(existing) : undefined);
      }
      return { remove, change };
    });
  }

  async submitNoteChange(apiClient: ApiClient, change: PendingChange): Promise<WorkspaceChangesResponse> {
    return this.sendChanges(apiClient, [await this.prepareChange(apiClient, change)]);
  }

  /** A draft can replace the queued record while the request for its old ID is running. */
  async acknowledgeNoteUpdate(id: string, note: Note): Promise<void> {
    await notesDB.mergePendingChange((entries) => {
      const draft = entries.find((entry) => entry.unconfirmed?.client_mutation_id === id);
      if (!draft) return { remove: [] };
      if (draft.type === "update" && draft.data && noteMatchesUpdate(note, draft.data)) {
        return { remove: [draft.id] };
      }
      return {
        remove: [],
        change: { ...draft, expectedVersion: note.version, unconfirmed: undefined },
      };
    });
  }

  private async prepareChange(apiClient: ApiClient, change: PendingChange): Promise<PendingChange> {
    if (!change.unconfirmed) return change;

    const response = await apiClient.applyWorkspaceChanges({
      ...getWorkspaceSyncRequestMetadata(),
      changes: [change.unconfirmed],
    });
    const version = response.applied[0]?.note?.version ?? response.applied[0]?.folder?.version;
    if (version === undefined) throw new Error("Missing version for the retried workspace change");

    const rebased = { ...change, expectedVersion: version, unconfirmed: undefined };
    await this.updateQueuedChange(rebased);
    return rebased;
  }

  private async updateQueuedChange(change: PendingChange): Promise<void> {
    const result = await notesDB.mergePendingChange((entries) => ({
      remove: [],
      change: entries.some((entry) => entry.id === change.id) ? change : undefined,
    }));
    if (!result) throw new Error("Workspace change was replaced before sending");
  }

  private async sendChanges(apiClient: ApiClient, changes: PendingChange[]): Promise<WorkspaceChangesResponse> {
    await Promise.all(changes
      .filter((change) => change.type === "update" && !change.sent)
      .map(async (change) => {
        await this.updateQueuedChange({ ...change, sent: true });
        change.sent = true;
      }));
    return apiClient.applyWorkspaceChanges({
      ...getWorkspaceSyncRequestMetadata(),
      changes: changes.map(toWorkspaceChangeRequest),
    });
  }

  /** キュー内の全未同期変更を返す。 */
  async getPendingChanges(): Promise<PendingChange[]> {
    return notesDB.getPendingChanges();
  }

  /** キュー内の未同期変更件数を返す。 */
  async getPendingCount(): Promise<number> {
    const changes = await notesDB.getPendingChanges();
    return changes.length;
  }

  /**
   * キューに溜まった全変更をサーバーへ一括送信する。
   * 409 や永続的な 4xx が複数件の送信で返った場合は、対象の変更を切り分ける。
   * 他のキュー処理や進行中のノート保存と同じ変更を送らない。
   */
  async processQueue(
    apiClient: ApiClient,
    options: ProcessQueueOptions = {}
  ): Promise<SyncResult> {
    // 既に処理中なら空の失敗結果を返して早期リターンする
    if (this.queueCompletion) {
      return { success: false, syncedCount: 0, failedCount: 0, errors: [] };
    }

    let complete!: () => void;
    this.queueCompletion = new Promise<void>((resolve) => { complete = resolve; });
    try {
      const drain = () => this.drainQueue(apiClient, options);
      if (typeof navigator !== "undefined" && navigator.locks) {
        return await navigator.locks.request("notes-sync-queue", drain);
      }
      return await drain();
    } finally {
      this.queueCompletion = undefined;
      complete();
    }
  }

  private async drainQueue(apiClient: ApiClient, options: ProcessQueueOptions): Promise<SyncResult> {
    const result: SyncResult = {
      success: true,
      syncedCount: 0,
      failedCount: 0,
      errors: [],
    };

    const changes = (await notesDB.getPendingChanges()).filter((change) =>
      change.entityType !== "note" || !this.activeNoteSaves.has(change.entityId)
    );
    if (changes.length === 0) {
      return result;
    }

    const synced: PendingChange[] = [];
    const conflicts: PendingChange[] = [];
    const permanentFailures: PendingChange[] = [];
    let snapshot: WorkspaceChangesResponse["snapshot"] | undefined;

    const sendBatch = async (batch: PendingChange[]): Promise<boolean> => {
      if (batch.length === 0) return true;
      const dependentIndex = batch.findIndex((change) => change.unconfirmed);
      if (dependentIndex !== -1 && batch.length > 1) {
        return await sendBatch(batch.slice(0, dependentIndex)) &&
          await sendBatch([batch[dependentIndex]]) &&
          await sendBatch(batch.slice(dependentIndex + 1));
      }
      try {
        const response = batch[0].unconfirmed
          ? await this.submitNoteChange(apiClient, batch[0])
          : await this.sendChanges(apiClient, batch);
        for (const applied of response.applied) {
          if (applied.operation === "update" && applied.note && applied.client_mutation_id) {
            await this.acknowledgeNoteUpdate(applied.client_mutation_id, applied.note);
          }
        }
        snapshot = response.snapshot;
        synced.push(...batch);
      } catch (error) {
        if (isAuthApiError(error)) {
          result.errorCode = "auth";
          return false;
        } else if (isConflictApiError(error) || this.isPermanentError(error)) {
          if (batch.length > 1) {
            // A later mutation can fail after earlier ones were committed. Keep
            // each client_mutation_id so the server can replay those results.
            const middle = Math.floor(batch.length / 2);
            return await sendBatch(batch.slice(0, middle)) &&
              await sendBatch(batch.slice(middle));
          } else if (isConflictApiError(error)) {
            conflicts.push(batch[0]);
          } else {
            permanentFailures.push(batch[0]);
          }
        } else {
          result.failedCount += batch.length;
          result.errors.push(error instanceof Error ? error : new Error(String(error)));
        }
      }
      return true;
    };

    await sendBatch(changes);

    if (conflicts.length && result.errorCode !== "auth") {
      snapshot = await apiClient.getWorkspaceSnapshot();
      result.errorCode = "conflict";
    }

    const settled = [
      ...permanentFailures,
      ...synced,
      ...(result.errorCode === "conflict" ? conflicts : []),
    ];
    if (snapshot) {
      const settledIds = new Set(settled.map((change) => change.id));
      const pending = (await notesDB.getPendingChanges()).filter((change) => !settledIds.has(change.id));
      const localSnapshot = await preservePendingWorkspaceChanges(snapshot, pending);
      await this.persistSuccessfulSync(synced, localSnapshot, pending, settledIds, options);
      result.snapshot = localSnapshot;
    }
    for (const change of settled) {
      await notesDB.removePendingChange(change.id);
    }

    result.syncedCount = synced.length;
    result.success = result.errorCode === undefined && result.failedCount === 0;
    return result;
  }

  /** 同期キューを全件クリアする。 */
  async clearQueue(): Promise<void> {
    await notesDB.clearPendingChanges();
  }

  /** 現在同期処理中かどうかを返す。 */
  get syncing(): boolean {
    return this.queueCompletion !== undefined;
  }

  /**
   * サーバー送信成功後にローカル状態を確定させる。
   * temp ID のエンティティを削除し、サーバースナップショットを IndexedDB に保存する。
   */
  private async persistSuccessfulSync(
    changes: PendingChange[],
    snapshot: WorkspaceChangesResponse["snapshot"],
    pending: PendingChange[],
    settledIds: ReadonlySet<string>,
    options: ProcessQueueOptions
  ): Promise<void> {
    const pendingEntities = new Set(pending.map((change) => `${change.entityType}:${change.entityId}`));
    for (const change of changes) {
      if (change.type === "create" && change.entityId.startsWith("temp-") &&
          !pendingEntities.has(`${change.entityType}:${change.entityId}`)) {
        if (change.entityType === "note") {
          await forgetNoteLocally(change.entityId);
        } else {
          await notesDB.deleteFolder(change.entityId);
        }
      }
    }

    const syncedNotes = new Set(changes.filter((change) => change.entityType === "note").map((change) => change.entityId));
    for (const note of snapshot.notes) {
      if (syncedNotes.has(note.id) && this.hasNoteDraft(note.id)) {
        this.draftVersions.set(note.id, note.version);
      }
    }
    await persistWorkspaceSnapshot(snapshot, (id) => this.hasNoteDraft(id), settledIds);
    options.onSnapshotSynced?.(this.withNoteDrafts(snapshot));
  }

  /**
   * リトライ不要な永続的エラーかを判定する。
   * 4xx のうち認証・権限・タイムアウト・競合・レート制限を除いたものを永続エラーとみなす。
   * 401 は auth 分岐で別処理（変更を保留したまま呼び出し元がバナーを表示する）。
   */
  private isPermanentError(error: unknown): boolean {
    if (!(error instanceof ApiError)) {
      return false;
    }

    const status = error.status;
    // 401 は isAuthApiError で先に捕捉される。403/408/409/429 はリトライ対象のため除外する
    return status >= 400 && status < 500 && ![401, 403, 408, 409, 429].includes(status);
  }
}

export const syncQueue = new SyncQueueManager();
