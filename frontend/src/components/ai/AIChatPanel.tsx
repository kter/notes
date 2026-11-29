/**
 * AIチャットパネルコンポーネント。チャットモードと AI Edit モードの両方を担う。
 * チャットモードではスコープ（ノート/フォルダ/全体/選択範囲）を指定した質問応答を行い、
 * AI Edit モードではエディタの現在内容を渡して編集指示を送信し、diff 表示・承認/拒否フローを提供する。
 *
 * 主なエクスポート:
 * - AIChatPanel: AIチャット・AI Edit パネル本体
 *
 * 呼び出し関係: AuthenticatedWorkspace から直接マウントされる。
 */
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select";
import type { ChatMessage, EditorSelection, Note, Folder } from "@/types";
import type { ChatScope } from "@/hooks/useAIChat";
import { DiffView } from "./DiffView";
import {
  SendIcon,
  Loader2Icon,
  SparklesIcon,
  Trash2Icon,
  ChevronRightIcon,
  ChevronLeftIcon,
  FileTextIcon,
  FolderIcon,
  GlobeIcon,
  MessageSquareIcon,
  PencilIcon,
} from "lucide-react";
import { useState, useRef, useEffect, memo, useSyncExternalStore, type CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { useTranslation } from "@/hooks";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

interface AIChatPanelProps {
  isOpen: boolean;
  onClose: () => void;
  messages: ChatMessage[];
  onSendMessage: (
    message: string,
    scope: ChatScope,
    noteId?: string | null,
    folderId?: string | null,
    selectedContent?: string
  ) => void;
  chatError?: string | null;
  canRetryMessage?: boolean;
  onRetryMessage?: () => void;
  onClearChat: () => void;
  isLoading: boolean;
  selectedNote: Note | null;
  selectedFolder: Folder | null;
  width?: number;
  isResizing?: boolean;
  onResizeStart?: (e: React.MouseEvent) => void;
  // Edit mode props
  isEditMode?: boolean;
  onToggleEditMode?: (editMode: boolean) => void;
  onSendEditRequest?: (instruction: string, currentContent: string, noteId: string, selection?: EditorSelection | null) => void;
  getCurrentEditorContent?: () => string;
  subscribeToEditorSelectionChange?: (callback: () => void) => () => void;
  getCurrentEditorSelection?: () => EditorSelection | null;
}

// useSyncExternalStore 用のフォールバック（subscribeToEditorSelectionChange が未指定の場合）
const noopSubscribe = () => () => {};
const noSelection = () => null;

/**
 * AIチャット・AI Edit パネル。
 * - チャットモード: scope に応じたノート内容をコンテキストとして送信し、AI 応答を表示する。
 * - AI Edit モード: エディタの現在テキストと選択範囲を送信し、AI が返した編集提案を
 *   DiffView で表示。承認・拒否の操作は親 (AuthenticatedWorkspace) に移譲する。
 * ノート・フォルダ切り替え時は scope を自動リセットする（render-phase state update）。
 */
export const AIChatPanel = memo(function AIChatPanel({
  isOpen,
  onClose,
  messages,
  onSendMessage,
  chatError,
  canRetryMessage,
  onRetryMessage,
  onClearChat,
  isLoading,
  selectedNote,
  selectedFolder,
  width,
  isResizing,
  onResizeStart,
  isEditMode = false,
  onToggleEditMode,
  onSendEditRequest,
  getCurrentEditorContent,
  subscribeToEditorSelectionChange,
  getCurrentEditorSelection,
}: AIChatPanelProps) {
  const { t } = useTranslation();
  const [input, setInput] = useState("");
  const [scope, setScope] = useState<ChatScope>("note");
  const scrollRef = useRef<HTMLDivElement>(null);
  const [prevNoteId, setPrevNoteId] = useState(selectedNote?.id);
  const [prevFolderId, setPrevFolderId] = useState(selectedFolder?.id);

  // エディタの選択テキストを外部ストア経由で購読し、スコープ "selection" の送信内容に使用する
  const selection = useSyncExternalStore(
    subscribeToEditorSelectionChange ?? noopSubscribe,
    getCurrentEditorSelection ?? noSelection,
    noSelection
  );
  const selectedText = selection?.text ?? "";

  const noteId = selectedNote?.id;
  const folderId = selectedFolder?.id;
  const needsNote = !noteId && (isEditMode || scope === "note");
  const visibleMessages = messages.filter(({ editProposal }) =>
    editProposal?.status !== "pending" || editProposal.noteId === noteId
  );

  // ノート/フォルダが変わった場合、scope を適切な初期値にリセットする（render 中に state 更新）
  if (noteId !== prevNoteId || folderId !== prevFolderId) {
    setPrevNoteId(noteId);
    setPrevFolderId(folderId);
    if (noteId) {
      setScope("note");
    } else if (folderId) {
      setScope("folder");
    } else {
      setScope("all");
    }
  }

  useEffect(() => {
    if (scrollRef.current) {
      const scrollContainer = scrollRef.current.querySelector('[data-radix-scroll-area-viewport]');
      if (scrollContainer) {
        scrollContainer.scrollTop = scrollContainer.scrollHeight;
      }
    }
  }, [messages, chatError, noteId]);

  /**
   * 送信ボタン / Enter キー押下時の処理。
   * AI Edit モードでは現在のエディタ内容と選択範囲を添えて onSendEditRequest を呼ぶ。
   * チャットモードでは scope に応じて onSendMessage を呼ぶ。
   */
  const handleSend = () => {
    const message = input.trim();
    if (!message || isLoading || needsNote) return;

    if (isEditMode) {
      if (!noteId || !onSendEditRequest) return;
      onSendEditRequest(
        message,
        getCurrentEditorContent?.() ?? "",
        noteId,
        getCurrentEditorSelection?.()
      );
    } else {
      onSendMessage(
        message,
        scope,
        scope === "note" ? noteId : null,
        scope === "folder" ? (folderId || selectedNote?.folder_id) : null,
        scope === "selection" ? selectedText : undefined
      );
    }
    setInput("");
  };

  if (!isOpen) {
    return (
      <div className="border-l border-border/50 flex flex-col items-center py-4 bg-card/30 w-12 hidden md:flex">
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 text-muted-foreground"
          onClick={onClose}
          title={t("ai.openAIChat")}
        >
          <ChevronLeftIcon className="h-4 w-4" />
        </Button>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex h-full md:w-[var(--chat-width)] md:max-w-full md:shrink-0",
        !isResizing && "md:transition-[width] md:duration-300 md:ease-in-out"
      )}
      style={{ "--chat-width": `${width ?? 320}px` } as CSSProperties}
    >
      {/* Resize Handle - only on desktop */}
      {onResizeStart && (
        <div
          className="hidden md:block w-1 bg-border/30 hover:bg-primary/50 active:bg-primary/70 transition-colors cursor-col-resize flex-shrink-0"
          onMouseDown={onResizeStart}
        />
      )}
      <div
        className={cn(
          "border-l border-border/50 flex flex-1 min-w-0 flex-col h-full overflow-hidden",
          // Desktop: resizable width, subtle background
          "md:bg-card/50",
          // Mobile: full screen overlay, solid background
          "fixed md:relative inset-0 md:inset-auto w-full z-40 md:z-auto bg-background md:bg-transparent pb-14 md:pb-0"
        )}
        data-testid="ai-chat-panel"
      >
      {/* Header */}
      <div className="p-4 border-b border-border/50">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <SparklesIcon className="h-4 w-4 text-primary" />
            <h3 className="font-semibold text-sm">{t("ai.title")}</h3>
          </div>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-destructive"
              onClick={onClearChat}
              title={t("ai.clearChat")}
            >
              <Trash2Icon className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={onClose}
              aria-label={t("ai.closeAIChat")}
            >
              <ChevronRightIcon className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Mode Toggle */}
        {onToggleEditMode && (
          <div className="flex rounded-lg border border-border/50 p-0.5 mb-3" data-testid="mode-toggle">
            <button
              className={cn(
                "flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors",
                !isEditMode
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
              onClick={() => onToggleEditMode(false)}
              data-testid="mode-toggle-chat"
            >
              <MessageSquareIcon className="h-3 w-3" />
              {t("ai.chat")}
            </button>
            <button
              className={cn(
                "flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors",
                isEditMode
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
              onClick={() => onToggleEditMode(true)}
              data-testid="mode-toggle-edit"
            >
              <PencilIcon className="h-3 w-3" />
              {t("aiEdit.edit")}
            </button>
          </div>
        )}

        {/* Scope Selector - hidden in edit mode */}
        {!isEditMode && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">
                {t("ai.chatContext")}
              </label>
            </div>
            <Select value={scope} onValueChange={(v) => setScope(v as ChatScope)}>
              <SelectTrigger className="w-full h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="note">
                  <div className="flex items-center gap-2">
                    <FileTextIcon className="h-3 w-3" />
                    <span>{t("ai.currentNote")}</span>
                  </div>
                </SelectItem>
                <SelectItem value="folder">
                  <div className="flex items-center gap-2">
                    <FolderIcon className="h-3 w-3" />
                    <span>{t("ai.currentFolder")}</span>
                  </div>
                </SelectItem>
                <SelectItem value="all">
                  <div className="flex items-center gap-2">
                    <GlobeIcon className="h-3 w-3" />
                    <span>{t("ai.allNotes")}</span>
                  </div>
                </SelectItem>
                {selectedText && (
                  <SelectItem value="selection">
                    <div className="flex items-center gap-2">
                      <SparklesIcon className="h-3 w-3" />
                      <span>{t("ai.selection")}</span>
                    </div>
                  </SelectItem>
                )}
              </SelectContent>
            </Select>

            {/* Context indicator */}
            <div className="text-[11px] text-muted-foreground truncate px-1">
              {scope === "note" && selectedNote && (selectedNote.title || t("ai.untitled"))}
              {scope === "folder" && (selectedFolder?.name || t("ai.noFolderSelected"))}
              {scope === "all" && t("ai.allNotesAndFolders")}
              {scope === "selection" && (selectedText
                ? t("ai.selectedLines").replace("{{count}}", String(selectedText.split("\n").length))
                : t("ai.noTextSelected"))}
            </div>
          </div>
        )}

        {/* Edit mode context */}
        {isEditMode && (
          <div className="text-[11px] text-muted-foreground truncate px-1">
            {selectedNote
              ? (selectedText
                  ? t("ai.selectedLines").replace("{{count}}", String(selectedText.split("\n").length))
                  : (selectedNote.title || t("ai.untitled")))
              : t("aiEdit.noNoteForEdit")}
          </div>
        )}
      </div>

      {/* Chat messages */}
      <ScrollArea className="flex-1 min-h-0 p-4" ref={scrollRef}>
        <div className="space-y-4">
          {/* Edit mode: no note selected warning */}
          {isEditMode && !selectedNote && (
            <div className="text-center py-8 px-4">
              <p className="text-sm text-muted-foreground">
                {t("aiEdit.noNoteForEdit")}
              </p>
            </div>
          )}

          {visibleMessages.length === 0 && (!isEditMode || selectedNote) ? (
            <div className="text-center py-12 px-4">
              <div className="bg-primary/10 w-12 h-12 rounded-full flex items-center justify-center mx-auto mb-4">
                {isEditMode ? (
                  <PencilIcon className="h-6 w-6 text-primary" />
                ) : (
                  <SparklesIcon className="h-6 w-6 text-primary" />
                )}
              </div>
              <p className="text-sm font-medium mb-1">
                {isEditMode ? t("aiEdit.edit") : t("ai.howCanIHelp")}
              </p>
              <p className="text-xs text-muted-foreground">
                {isEditMode
                  ? t("aiEdit.editPlaceholder")
                  : scope === "all" ? t("ai.askAboutNotes") : scope === "folder" ? t("ai.askAboutFolder") : scope === "selection" ? t("ai.askAboutSelection") : t("ai.askAboutNote")}
              </p>
            </div>
          ) : (
            visibleMessages.map((msg, idx) => (
              <div
                key={idx}
                className={cn(
                  "flex",
                  msg.role === "user" ? "justify-end" : "justify-start"
                )}
              >
                <div
                  className={cn(
                    "max-w-[90%] rounded-2xl px-4 py-2 text-sm shadow-sm overflow-hidden",
                    msg.role === "user"
                      ? "bg-primary text-primary-foreground rounded-tr-none"
                      : "bg-muted rounded-tl-none border border-border/50"
                  )}
                >
                  {msg.role === "user" ? (
                    <p data-testid="user-message-content" className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                  ) : msg.editProposal ? (
                    <div>
                      {msg.content && (
                        <p className="text-sm mb-2">{msg.content}</p>
                      )}
                      {/* pending: エディタ側の大きな DiffView に誘導するインジケーターを表示 */}
                      {msg.editProposal.status === "pending" ? (
                        <div
                          className="text-xs px-3 py-2 rounded-md mt-2 bg-primary/10 text-primary border border-primary/20"
                          data-testid="diff-pending-indicator"
                        >
                          {t(msg.editProposal.isStale ? "aiEdit.contentChanged" : "aiEdit.reviewInEditor")}
                        </div>
                      ) : (
                        <DiffView
                          originalContent={msg.editProposal.originalContent}
                          editedContent={msg.editProposal.editedContent}
                          onAccept={() => {}}
                          onReject={() => {}}
                          isApplied={
                            msg.editProposal.status === "accepted"
                              ? "accepted"
                              : msg.editProposal.status === "rejected"
                                ? "rejected"
                                : null
                          }
                        />
                      )}
                    </div>
                  ) : (
                    <div data-testid="ai-message-content" className="prose prose-sm dark:prose-invert max-w-none break-words">
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          // Text styling
                          p: ({...props}) => <p className="mb-2 last:mb-0 leading-relaxed" {...props} />,
                          a: ({...props}) => <a className="text-primary hover:underline font-medium" target="_blank" rel="noopener noreferrer" {...props} />,
                          strong: ({...props}) => <strong className="font-semibold" {...props} />,
                          em: ({...props}) => <em className="italic" {...props} />,

                          // Headings
                          h1: ({...props}) => <h1 className="text-lg font-bold mt-4 mb-2 first:mt-0" {...props} />,
                          h2: ({...props}) => <h2 className="text-base font-bold mt-3 mb-2" {...props} />,
                          h3: ({...props}) => <h3 className="text-sm font-semibold mt-3 mb-1" {...props} />,

                          // Lists
                          ul: ({...props}) => <ul className="list-disc pl-4 mb-2 space-y-1" {...props} />,
                          ol: ({...props}) => <ol className="list-decimal pl-4 mb-2 space-y-1" {...props} />,
                          li: ({...props}) => <li className="pl-1" {...props} />,

                          // Code blocks
                          code: ({className, children, ...props}) => {
                            const match = /language-(\w+)/.exec(className || '')
                            const isInline = !match && !String(children).includes('\n')
                            return isInline ? (
                              <code className="bg-muted-foreground/20 rounded px-1 py-0.5 font-mono text-xs" {...props}>
                                {children}
                              </code>
                            ) : (
                              <div className="relative my-2 rounded-md bg-muted-foreground/10 p-2 overflow-x-auto">
                                <code className={cn("font-mono text-xs block", className)} {...props}>
                                  {children}
                                </code>
                              </div>
                            )
                          },
                          pre: ({...props}) => <pre className="my-0 bg-transparent p-0 overflow-visible" {...props} />,

                          // Other elements
                          blockquote: ({...props}) => <blockquote className="border-l-2 border-primary/50 pl-4 italic text-muted-foreground my-2" {...props} />,
                          hr: ({...props}) => <hr className="my-4 border-border" {...props} />,
                          table: ({...props}) => <div className="overflow-x-auto my-2"><table className="w-full text-left text-xs border-collapse" {...props} /></div>,
                          th: ({...props}) => <th className="border border-border px-2 py-1 font-semibold bg-muted/50" {...props} />,
                          td: ({...props}) => <td className="border border-border px-2 py-1" {...props} />,
                        }}
                      >
                        {msg.content}
                      </ReactMarkdown>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
          {chatError && (
            <div className="rounded-md border border-border/50 bg-muted p-3 text-sm">
              <p role="alert">{chatError}</p>
              {canRetryMessage && (
                <Button
                  className="mt-2"
                  variant="outline"
                  size="sm"
                  onClick={onRetryMessage}
                  disabled={isLoading || !onRetryMessage}
                >
                  {t("ai.retryMessage")}
                </Button>
              )}
            </div>
          )}
          {isLoading && (
            <div className="flex justify-start">
              <div className="bg-muted rounded-2xl rounded-tl-none px-4 py-3 border border-border/50 shadow-sm">
                <div className="flex gap-1" data-testid="ai-loading">
                  <span className="w-1.5 h-1.5 bg-foreground/20 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                  <span className="w-1.5 h-1.5 bg-foreground/20 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                  <span className="w-1.5 h-1.5 bg-foreground/20 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                </div>
              </div>
            </div>
          )}
        </div>
      </ScrollArea>

      {/* Input */}
      <div className="p-4 border-t border-border/50 bg-background/50 backdrop-blur-sm">
        {!isEditMode && needsNote && (
          <p className="mb-2 text-xs text-muted-foreground">{t("ai.noteContextRequired")}</p>
        )}
        <div className="flex gap-2 items-end bg-background rounded-xl border border-border p-2 focus-within:border-primary/50 transition-colors shadow-sm">
          <Textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              isEditMode
                ? t("aiEdit.editPlaceholder")
                : scope === "note" ? t("ai.askAboutCurrentNote") :
                  scope === "folder" ? t("ai.askAboutThisFolder") :
                  scope === "selection" ? t("ai.askAboutCurrentSelection") :
                  t("ai.askAboutAllNotes")
            }
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            disabled={isLoading || (isEditMode && !selectedNote)}
            className="flex-1 min-w-0 min-h-[40px] max-h-[200px] border-none shadow-none focus-visible:ring-0 px-2 py-1 resize-none text-sm"
            rows={1}
          />
          <Button
            size="icon"
            className="h-8 w-8 rounded-lg"
            onClick={handleSend}
            disabled={!input.trim() || isLoading || needsNote}
            aria-label={t("ai.send")}
            data-testid="ai-chat-send-button"
          >
            {isLoading ? (
              <Loader2Icon className="h-4 w-4 animate-spin" />
            ) : (
              <SendIcon className="h-4 w-4" />
            )}
          </Button>
        </div>
      </div>
      </div>
    </div>
  );
});
