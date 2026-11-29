/**
 * ノート一覧をフォルダ絞り込みと全文検索で2段階フィルタリングするフック。
 * noteBodyStore の更新を購読してリアルタイムに検索結果を更新する。
 * フォルダ絞り込みはフォルダ所属の変化のみに反応し、自動保存による不要な再計算を防ぐ。
 *
 * 主なエクスポート:
 * - useNoteFilter: フィルタリング済みの Note 配列を返す
 *
 * 呼び出し関係: useWorkspaceState から呼ばれる。
 */
import { useMemo, useSyncExternalStore } from "react";
import { Note } from "@/types";
import { noteBodyStore } from "@/lib/sync/noteBodyStore";

function getSearchSnippet(body: string, query: string): string | undefined {
  const lowerBody = body.toLowerCase();
  const matchIndex = lowerBody.indexOf(query);
  if (matchIndex === -1) return undefined;

  let matchStart = matchIndex;
  let matchEnd = matchIndex + query.length;
  // Some characters (e.g. İ) take up more space after lowercasing.
  if (lowerBody.length !== body.length) {
    let offset = 0;
    let lowerOffset = 0;
    for (const character of body) {
      if (lowerOffset <= matchIndex) matchStart = offset;
      offset += character.length;
      lowerOffset += character.toLowerCase().length;
      if (lowerOffset >= matchEnd) {
        matchEnd = offset;
        break;
      }
    }
  }

  const contextLength = 20;
  const start = Math.max(0, matchStart - contextLength);
  const end = Math.min(body.length, matchEnd + contextLength);
  return `${start > 0 ? "…" : ""}${body.slice(start, end)}${end < body.length ? "…" : ""}`;
}

export function useNoteFilter(
  notes: Note[],
  selectedFolderId: string | null,
  searchQuery: string
) {
  // Subscribe to noteBodyStore so search results refresh when note bodies change.
  const bodyVersion = useSyncExternalStore(
    noteBodyStore.subscribe,
    () => noteBodyStore.version(),
    () => 0
  );

  // Fingerprint tracks only folder membership changes (id + folder_id), not snippet/updated_at.
  // This prevents folderFiltered from re-running on every auto-save that doesn't move notes.
  const folderFingerprint = useMemo(
    () => notes.map((n) => `${n.id}:${n.folder_id ?? ""}:${n.title ?? ""}`).join("|"),
    [notes]
  );

  // Stage 1: folder filter — never touches content
  const folderFiltered = useMemo(
    () => (selectedFolderId ? notes.filter((n) => n.folder_id === selectedFolderId) : notes),
    // Depend on folderFingerprint instead of notes to skip re-runs when only
    // snippet/updated_at/version change (which can't affect folder membership or display title).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [folderFingerprint, selectedFolderId]
  );

  // Stage 2: search filter — skipped entirely when query is empty
  const filteredNotes = useMemo(() => {
    if (!searchQuery) return folderFiltered;
    const query = searchQuery.toLowerCase();
    const results: Note[] = [];
    for (const note of folderFiltered) {
      const body = noteBodyStore.resolve(note.id, note.content ?? "");
      const snippet = getSearchSnippet(body, query);
      if (snippet !== undefined) {
        results.push({ ...note, snippet });
      } else if (note.title?.toLowerCase().includes(query)) {
        results.push(note);
      }
    }
    return results;
    // bodyVersion ensures re-evaluation when note bodies change in the store.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderFiltered, searchQuery, bodyVersion]);

  return filteredNotes;
}
