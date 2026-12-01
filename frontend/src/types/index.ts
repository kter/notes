/**
 * アプリケーション全体で使用する型定義をまとめたモジュール。
 *
 * 主なエクスポート:
 * - Folder / Note: ワークスペースのデータエンティティ
 * - WorkspaceChangesRequest / WorkspaceChangesResponse: サーバー同期用リクエスト/レスポンス
 * - ChatRequest / EditJob: AI機能関連の型
 * - UserSettings / SettingsResponse: ユーザー設定関連の型
 *
 * 呼び出し関係: api.ts, indexedDB.ts, workspaceSync.ts, syncQueue.ts など全体から参照される。
 */

// ----- Folder types -----
export interface Folder {
  id: string;
  name: string;
  user_id: string;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface FolderCreate {
  name: string;
}

export interface FolderUpdate {
  name?: string;
}

// ----- Note types -----
export interface Note {
  id: string;
  title: string;
  content: string;
  snippet?: string;
  user_id: string;
  folder_id: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface NoteCreate {
  title?: string;
  content?: string;
  folder_id?: string | null;
}

export interface NoteUpdate {
  title?: string;
  content?: string;
  folder_id?: string | null;
}

// ----- Workspace Sync types -----

/** サーバーから返るワークスペース全体のスナップショット。cursor でインクリメンタル同期に使用する。 */
export interface WorkspaceSnapshotResponse {
  folders: Folder[];
  notes: Note[];
  cursor: string;
  server_time: string;
}

export type WorkspaceEntityType = "folder" | "note";
export type WorkspaceOperationType = "create" | "update" | "delete";

/** サーバーへ送信する単一の変更操作。entity/operation の組み合わせで CRUD を表現する。 */
export interface WorkspaceChangeRequest {
  entity: WorkspaceEntityType;
  operation: WorkspaceOperationType;
  entity_id?: string;
  client_mutation_id?: string;
  expected_version?: number;
  payload?: Record<string, unknown>;
}

export interface WorkspaceChangesRequest {
  device_id?: string;
  base_cursor?: string;
  changes: WorkspaceChangeRequest[];
}

export interface WorkspaceAppliedChange {
  entity: WorkspaceEntityType;
  operation: WorkspaceOperationType;
  entity_id: string;
  client_mutation_id: string | null;
  folder: Folder | null;
  note: Note | null;
}

export interface WorkspaceChangesResponse {
  applied: WorkspaceAppliedChange[];
  snapshot: WorkspaceSnapshotResponse;
}

// ----- AI types -----
export interface SummarizeRequest {
  note_id: string;
}

// 要約・チャットの非同期ジョブ。作成後 getAIJob でポーリングし result を取得する。
export interface AIJob {
  id: string;
  kind: "summarize" | "chat";
  status: "pending" | "running" | "completed" | "failed";
  result: string | null;
  error_message: string | null;
  tokens_used: number;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
}

export interface EditorSelection {
  from: number;
  to: number;
  text: string;
}

export interface EditProposal {
  noteId: string;
  originalContent: string;
  editedContent: string;
  status?: "pending" | "accepted" | "rejected";
  selection?: EditorSelection & { replacement: string };
  isStale?: boolean;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  editProposal?: EditProposal;
}

export interface ChatRequest {
  scope?: "note" | "folder" | "all" | "selection";
  note_id?: string;
  folder_id?: string;
  question: string;
  history?: ChatMessage[];
  selected_content?: string;
}

export interface EditRequest {
  content: string;
  instruction: string;
  note_id?: string;
}

export interface EditResponse {
  edited_content: string;
  tokens_used: number;
}

export interface EditJobRequest {
  content: string;
  instruction: string;
  note_id?: string;
}

export interface EditJob {
  id: string;
  note_id: string | null;
  status: "pending" | "running" | "completed" | "failed";
  edited_content: string | null;
  error_message: string | null;
  tokens_used: number;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
}

export interface EditJobCreateResponse {
  job: EditJob;
}

// Settings types
export interface UserSettings {
  user_id: string;
  llm_model_id: string;
  language: string;
  token_limit: number;
  created_at: string;
  updated_at: string;
}

export interface AvailableModel {
  id: string;
  name: string;
  description: string;
}

export interface AvailableLanguage {
  id: string;
  name: string;
  description: string;
}

export interface TokenUsageRead {
  tokens_used: number;
  token_limit: number;
  period_start: string;
  period_end: string;
}

export interface UserApiKey {
  id: string;
  user_id: string;
  name: string;
  token_prefix: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface UserApiKeyCreate {
  name: string;
}

export interface UserApiKeyCreateResponse {
  api_key: UserApiKey;
  token_plain: string;
}

export interface SettingsResponse {
  settings: UserSettings;
  available_models: AvailableModel[];
  available_languages: AvailableLanguage[];
  token_usage: TokenUsageRead;
}

export interface UserSettingsUpdate {
  llm_model_id?: string;
  language?: string;
}

export interface AppUser {
  user_id: string;
  email: string | null;
  display_name: string | null;
  admin: boolean;
  created_at: string;
  updated_at: string;
  last_seen_at: string;
}

export interface AdminUserSummary {
  user: AppUser;
  settings: UserSettings;
  token_usage: TokenUsageRead;
  note_count: number;
  folder_count: number;
}

export interface AdminUsersListResponse {
  users: AdminUserSummary[];
  total: number;
  limit: number;
  offset: number;
}

export interface AdminUserDetailResponse extends AdminUserSummary {
  available_models: AvailableModel[];
  available_languages: AvailableLanguage[];
}

export interface AdminUserUpdateRequest {
  admin?: boolean;
  llm_model_id?: string;
  language?: string;
  token_limit?: number;
}

// Share types
export interface NoteShare {
  id: string;
  note_id: string;
  share_token: string;
  created_at: string;
  expires_at: string | null;
}

export interface SharedNote {
  title: string;
  content: string;
  updated_at: string;
}
