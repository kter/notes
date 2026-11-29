/**
 * ノート一覧を表示するカラムコンポーネント。
 * フォルダ名のインライン編集・削除、ノートの新規作成、キーワード検索によるフィルタリングを提供する。
 *
 * 主なエクスポート:
 * - NoteList: ノート一覧コンポーネント
 *
 * 呼び出し関係: ThreeColumnLayout の noteList スロット（AuthenticatedWorkspace 経由）で使用される。
 */
"use client";

import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Input } from "@/components/ui/input";
import { logger } from "@/lib/logger";
import type { Note } from "@/types";
import { cn } from "@/lib/utils";
import { 
  FilePlusIcon, 
  FileTextIcon, 
  PencilIcon, 
  TrashIcon, 
  CheckIcon, 
  XIcon,
  SearchIcon,
  PanelLeftCloseIcon,
  Loader2Icon
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { enUS, ja } from "date-fns/locale";
import { useState, useEffect, memo } from "react";
import { useTranslation } from "@/hooks";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";

interface NoteListProps {
  notes: Note[];
  selectedNoteId: string | null;
  onSelectNote: (id: string) => void;
  onCreateNote: () => Promise<void>;
  folderName?: string;
  folderId?: string | null;
  onRenameFolder?: (id: string, name: string) => void;
  onDeleteFolder?: (id: string) => void;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  onToggleCollapse?: () => void;
}

/**
 * ノート一覧本体。
 * フォルダが切り替わると編集状態をリセットし、検索クエリにマッチするテキストをハイライト表示する。
 * ノートが 0 件の場合は「作成する」リンクを表示して空状態を示す。
 */
export const NoteList = memo(function NoteList({
  notes,
  selectedNoteId,
  onSelectNote,
  onCreateNote,
  folderName,
  folderId,
  onRenameFolder,
  onDeleteFolder,
  searchQuery = "",
  onSearchChange,
  onToggleCollapse,
}: NoteListProps) {
  const { t, effectiveLanguage } = useTranslation();
  const dateLocale = effectiveLanguage === "ja" ? ja : enUS;
  const [isEditing, setIsEditing] = useState(false);
  const [editingName, setEditingName] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const handleCreate = async () => {
    setIsCreating(true);
    try {
      await onCreateNote();
    } catch (error) {
      logger.error("Failed to create note", error);
    } finally {
      setIsCreating(false);
    }
  };

  // Cancel editing when folder changes
  useEffect(() => {

    setIsEditing(false);
    setEditingName("");
  }, [folderId]);

  const handleStartEdit = () => {
    setEditingName(folderName || "");
    setIsEditing(true);
  };

  const handleConfirmEdit = () => {
    if (folderId && editingName.trim() && onRenameFolder) {
      onRenameFolder(folderId, editingName.trim());
    }
    setIsEditing(false);
    setEditingName("");
  };

  const handleCancelEdit = () => {
    setIsEditing(false);
    setEditingName("");
  };

  const handleDelete = () => {
    if (folderId && onDeleteFolder) {
      setConfirmDeleteOpen(true);
    }
  };

  // 検索クエリと一致する部分を <span class="search-highlight"> でラップして強調表示するヘルパーコンポーネント
  const HighlightedText = ({ text, highlight }: { text: string; highlight: string }) => {
    if (!highlight.trim()) return <>{text}</>;

    const escaped = highlight.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const parts = text.split(new RegExp(`(${escaped})`, "gi"));
    return (
      <>
        {parts.map((part, i) => 
          part.toLowerCase() === highlight.toLowerCase() ? (
            <span key={i} className="search-highlight">
              {part}
            </span>
          ) : (
            part
          )
        )}
      </>
    );
  };

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div className="p-4 border-b border-border/50 space-y-3">
        <div className="flex items-center justify-between gap-2">
          {isEditing ? (
            <div className="flex items-center gap-1 flex-1 min-w-0">
              <Input
                autoFocus
                value={editingName}
                onChange={(e) => setEditingName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleConfirmEdit();
                  if (e.key === "Escape") handleCancelEdit();
                }}
                className="h-7 text-sm"
              />
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-green-600 hover:text-green-700"
                onClick={handleConfirmEdit}
              >
                <CheckIcon className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-muted-foreground"
                onClick={handleCancelEdit}
              >
                <XIcon className="h-4 w-4" />
              </Button>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2 min-w-0 flex-1">
                {onToggleCollapse && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="hidden h-7 w-7 -ml-2 text-muted-foreground hover:text-foreground md:inline-flex"
                    onClick={onToggleCollapse}
                    title={t("noteList.collapseNoteList")}
                    data-testid="note-list-collapse-button"
                  >
                    <PanelLeftCloseIcon className="h-4 w-4" />
                  </Button>
                )}
                <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider truncate">
                  {folderName || t("sidebar.allNotes")}
                </h2>
                {folderId && onRenameFolder && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 flex-shrink-0"
                    onClick={handleStartEdit}
                    aria-label={t("noteList.renameFolder")}
                    title={t("noteList.renameFolder")}
                    data-testid="note-list-rename-folder-button"
                  >
                    <PencilIcon className="h-3 w-3" />
                  </Button>
                )}
                {folderId && onDeleteFolder && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 flex-shrink-0 text-destructive hover:text-destructive"
                    onClick={handleDelete}
                    aria-label={t("noteList.deleteFolder")}
                    title={t("noteList.deleteFolder")}
                    data-testid="note-list-delete-folder-button"
                  >
                    <TrashIcon className="h-3 w-3" />
                  </Button>
                )}
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 flex-shrink-0"
                onClick={handleCreate}
                disabled={isCreating}
                aria-label={t("noteList.addNote")}
                data-testid="note-list-add-note-button"
              >
                {isCreating ? (
                  <Loader2Icon className="h-4 w-4 animate-spin" />
                ) : (
                  <FilePlusIcon className="h-4 w-4" />
                )}
              </Button>
            </>
          )}
        </div>

        {/* Search Bar */}
        <div className="relative">
          <SearchIcon className="absolute left-2 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground/50" />
          <Input
            value={searchQuery}
            onChange={(e) => onSearchChange?.(e.target.value)}
            placeholder={t("noteList.searchPlaceholder")}
            className="h-8 pl-8 text-sm bg-muted/50 border-transparent focus:bg-background focus:border-input transition-colors"
            data-testid="note-list-search-input"
          />
          {searchQuery && (
            <button
              onClick={() => onSearchChange?.("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground/50 hover:text-foreground"
            >
              <XIcon className="h-3 w-3" />
            </button>
          )}
        </div>

        <p className="text-xs text-muted-foreground">
          {notes.length === 1 
            ? t("noteList.noteCountSingular").replace("{{count}}", "1")
            : t("noteList.noteCount").replace("{{count}}", String(notes.length))}
        </p>
      </div>

      <ConfirmDialog
        open={confirmDeleteOpen}
        onOpenChange={setConfirmDeleteOpen}
        title={t("noteList.deleteFolder")}
        description={t("sidebar.deleteConfirm")}
        onConfirm={() => { if (folderId && onDeleteFolder) onDeleteFolder(folderId); }}
      />

      {/* Note list */}
      <ScrollArea className="flex-1 min-h-0">
        <div className="p-2 space-y-1">
          {notes.length === 0 ? (
            <div className="p-4 text-center text-muted-foreground text-sm">
              {searchQuery ? (
                <span>{t("noteList.noSearchResults").replace("{{query}}", () => searchQuery)}</span>
              ) : (
                <>
                  {t("noteList.noNotes")}
                  <br />
                  <button
                    className="text-primary hover:underline mt-2 flex items-center gap-1 mx-auto"
                    onClick={handleCreate}
                    disabled={isCreating}
                    data-testid="note-list-empty-create-button"
                  >
                    {isCreating && <Loader2Icon className="h-3 w-3 animate-spin" />}
                    {t("noteList.createOne")}
                  </button>
                </>
              )}
            </div>
          ) : (
            notes?.map((note) => (
              <button
                key={note.id}
                className={cn(
                  "w-full text-left p-3 rounded-lg transition-colors",
                  selectedNoteId === note.id
                    ? "bg-primary/10"
                    : "hover:bg-accent"
                )}
                onClick={() => onSelectNote(note.id)}
                data-testid={`note-list-item-${note.id}`}
              >
                <div className="flex items-start gap-2">
                  <FileTextIcon className="h-4 w-4 mt-0.5 text-muted-foreground flex-shrink-0" />
                  <div className="flex-1 min-w-0">
                    <h3 className="font-medium text-sm truncate">
                      <HighlightedText 
                        text={note.title || t("noteList.untitled")} 
                        highlight={searchQuery} 
                      />
                    </h3>
                    <p className="text-xs text-muted-foreground truncate mt-0.5 has-[.search-highlight]:whitespace-normal has-[.search-highlight]:wrap-anywhere">
                      <HighlightedText 
                        text={(note.snippet ?? note.content.slice(0, 50)) || t("noteList.noContent")} 
                        highlight={searchQuery} 
                      />
                    </p>
                    <p className="text-xs text-muted-foreground/70 mt-1">
                      {formatDistanceToNow(new Date(note.updated_at), {
                        addSuffix: true,
                        locale: dateLocale,
                      })}
                    </p>
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </ScrollArea>
    </div>
  );
});
