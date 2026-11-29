/**
 * フォルダサイドバー・ノート一覧・エディタの 3 カラムレイアウトを構築するコンポーネント。
 * デスクトップでは各カラムをドラッグリサイズ可能にし、モバイルではタブナビゲーションで切り替える。
 *
 * 主なエクスポート:
 * - ThreeColumnLayout: 3 カラムレイアウトコンポーネント
 * - MobileView: モバイル表示切り替えタブの型定義
 *
 * 呼び出し関係: AuthenticatedWorkspace から使用される。
 */
"use client";

import { ReactNode, memo, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ChevronRightIcon, FolderIcon, FileTextIcon, PenSquareIcon, MessageSquareIcon } from "lucide-react";
import { useTranslation, useResizable } from "@/hooks";

export type MobileView = "folders" | "notes" | "editor" | "chat";

const DESKTOP_MIN_WIDTH = 768; // Tailwind's md breakpoint
const EDITOR_MIN_WIDTH = 280;
const SIDEBAR_MIN_WIDTH = 180;
const NOTE_LIST_MIN_WIDTH = 200;
const CHAT_MIN_WIDTH = 280;
const COLLAPSED_PANEL_WIDTH = 48;
const RESIZE_HANDLE_WIDTH = 4;

function subscribeToViewportWidth(onResize: () => void) {
  window.addEventListener("resize", onResize);
  return () => window.removeEventListener("resize", onResize);
}

const getViewportWidth = () => document.documentElement.clientWidth;
const getServerViewportWidth = () => Infinity;

interface ThreeColumnLayoutProps {
  sidebar: ReactNode;
  noteList: ReactNode;
  editor: (chatResize: ReturnType<typeof useResizable>) => ReactNode;
  isSidebarOpen: boolean;
  onToggleSidebar: () => void;
  isNoteListOpen: boolean;
  onToggleNoteList: () => void;
  isChatOpen: boolean;
  mobileView: MobileView;
  onMobileViewChange: (view: MobileView) => void;
}

/**
 * 3 カラムレイアウト本体。
 * デスクトップでは useResizable フックを使ってサイドバーとノート一覧の幅をドラッグで変更できる。
 * モバイルでは固定ボトムナビで各ビュー（folders / notes / editor / chat）を切り替える。
 */
export const ThreeColumnLayout = memo(function ThreeColumnLayout({
  sidebar,
  noteList,
  editor,
  isSidebarOpen,
  onToggleSidebar,
  isNoteListOpen,
  onToggleNoteList,
  isChatOpen,
  mobileView,
  onMobileViewChange,
}: ThreeColumnLayoutProps) {
  const { t } = useTranslation();
  const viewportWidth = useSyncExternalStore(
    subscribeToViewportWidth,
    getViewportWidth,
    getServerViewportWidth
  );
  const panelWidthBudget = viewportWidth < DESKTOP_MIN_WIDTH
    ? Infinity
    : viewportWidth - EDITOR_MIN_WIDTH
      - (isSidebarOpen ? RESIZE_HANDLE_WIDTH : COLLAPSED_PANEL_WIDTH)
      - (isNoteListOpen ? RESIZE_HANDLE_WIDTH : COLLAPSED_PANEL_WIDTH)
      - (isChatOpen ? RESIZE_HANDLE_WIDTH : COLLAPSED_PANEL_WIDTH);
  const sidebarMin = isSidebarOpen ? SIDEBAR_MIN_WIDTH : 0;
  const noteListMin = isNoteListOpen ? NOTE_LIST_MIN_WIDTH : 0;
  const openPanelMin = sidebarMin + noteListMin + (isChatOpen ? CHAT_MIN_WIDTH : 0);
  // If the open panels cannot fit at their usual minima, share the reduction
  // proportionally to keep all three panels visible and reserve the full editor width.
  const scale = panelWidthBudget < openPanelMin ? panelWidthBudget / openPanelMin : 1;
  const sidebarReservedWidth = Math.floor(sidebarMin * scale);
  const noteListReservedWidth = Math.floor(noteListMin * scale);

  const chatResize = useResizable({
    storageKey: "notes-chat-width",
    defaultWidth: 320,
    minWidth: CHAT_MIN_WIDTH,
    maxWidth: 600,
    widthLimit: panelWidthBudget - sidebarReservedWidth - noteListReservedWidth,
    direction: "right",
  });
  const listWidthBudget = panelWidthBudget - (isChatOpen ? chatResize.width : 0);

  // Resizable sidebar
  const sidebarResize = useResizable({
    storageKey: "notes-sidebar-width",
    defaultWidth: 240,
    minWidth: SIDEBAR_MIN_WIDTH,
    maxWidth: 400,
    widthLimit: listWidthBudget - noteListReservedWidth,
  });

  // Resizable note list
  const noteListResize = useResizable({
    storageKey: "notes-notelist-width",
    defaultWidth: 288,
    minWidth: NOTE_LIST_MIN_WIDTH,
    maxWidth: 500,
    widthLimit: listWidthBudget - (isSidebarOpen ? sidebarResize.width : 0),
  });
  const editorContent = editor(chatResize);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background md:flex-row">
      {/* Desktop: Resizable Layout */}
      <div className="hidden md:flex w-full h-full" data-testid="desktop-layout">
        {/* Left sidebar - Folders */}
        {isSidebarOpen ? (
          <>
            <aside
              className="flex-shrink-0 border-r border-border/50 bg-sidebar h-full"
              style={{ width: sidebarResize.width }}
            >
              <div className="h-full w-full">
                {sidebar}
              </div>
            </aside>
            {/* Resize Handle */}
            <div
              className="w-1 bg-border/30 hover:bg-primary/50 active:bg-primary/70 transition-colors cursor-col-resize flex-shrink-0"
              onMouseDown={sidebarResize.handleMouseDown}
              data-testid="sidebar-resize-handle"
            />
          </>
        ) : (
          <aside className="flex-shrink-0 w-12 border-r border-border/50 bg-sidebar relative h-full">
            <div className="absolute inset-0 flex flex-col items-center pt-4">
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-muted-foreground hover:text-foreground"
                onClick={onToggleSidebar}
                title={t("sidebar.expandSidebar")}
                data-testid="sidebar-expand-button"
              >
                <ChevronRightIcon className="h-4 w-4" />
              </Button>
            </div>
          </aside>
        )}

        {/* Middle column - Note list */}
        {isNoteListOpen ? (
          <>
            <div
              className="flex-shrink-0 border-r border-border/50 bg-card/50 h-full flex flex-col"
              style={{ width: noteListResize.width }}
            >
              {noteList}
            </div>
            {/* Resize Handle */}
            <div
              className="w-1 bg-border/30 hover:bg-primary/50 active:bg-primary/70 transition-colors cursor-col-resize flex-shrink-0"
              onMouseDown={noteListResize.handleMouseDown}
              data-testid="note-list-resize-handle"
            />
          </>
        ) : (
          <aside className="flex-shrink-0 w-12 border-r border-border/50 bg-card/50 relative h-full">
            <div className="absolute inset-0 flex flex-col items-center pt-4">
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-muted-foreground hover:text-foreground"
                onClick={onToggleNoteList}
                title={t("noteList.expandNoteList")}
                data-testid="note-list-expand-button"
              >
                <ChevronRightIcon className="h-4 w-4" />
              </Button>
            </div>
          </aside>
        )}

        {/* Right column - Editor and AI panel */}
        <main className="flex-1 min-w-0 flex flex-col bg-background h-full">
          {editorContent}
        </main>
      </div>

      {/* Mobile: Traditional Layout with Tab Navigation */}
      {/* Left sidebar - Folders */}
      <aside 
        className={cn(
          "md:hidden flex-1 min-h-0 border-r border-border/50 bg-sidebar",
          mobileView === "folders" ? "block w-full" : "hidden"
        )}
        data-testid="mobile-layout-folders"
      >
        <div className="h-full w-full">
          {sidebar}
        </div>
      </aside>

      {/* Middle column - Note list */}
      <div className={cn(
        "md:hidden flex-1 min-h-0 border-r border-border/50 bg-card/50 flex-col",
        mobileView === "notes" ? "flex w-full" : "hidden"
      )} data-testid="mobile-layout-notes">
        {noteList}
      </div>

      {/* Right column - Editor and AI panel */}
      <main className={cn(
        "md:hidden flex-1 min-h-0 min-w-0 flex-col bg-background",
        (mobileView === "editor" || mobileView === "chat") ? "flex w-full" : "hidden"
      )} data-testid="mobile-layout-editor">
        {editorContent}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="relative z-50 shrink-0 border-t border-border/50 bg-background pb-[env(safe-area-inset-bottom)] md:hidden">
        <div className="flex items-center justify-around h-14">
          <Button
            variant="ghost"
            size="sm"
            className={cn(
              "flex-1 h-full flex flex-col items-center justify-center gap-1 rounded-none",
              mobileView === "folders" && "text-primary bg-primary/10"
            )}
            onClick={() => onMobileViewChange("folders")}
            aria-label={t("nav.viewFolders")}
            data-testid="mobile-nav-folders"
          >
            <FolderIcon className="h-5 w-5" />
            <span className="text-xs">{t("nav.folders")}</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className={cn(
              "flex-1 h-full flex flex-col items-center justify-center gap-1 rounded-none",
              mobileView === "notes" && "text-primary bg-primary/10"
            )}
            onClick={() => onMobileViewChange("notes")}
            aria-label={t("nav.viewNotes")}
            data-testid="mobile-nav-notes"
          >
            <FileTextIcon className="h-5 w-5" />
            <span className="text-xs">{t("nav.notes")}</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className={cn(
              "flex-1 h-full flex flex-col items-center justify-center gap-1 rounded-none",
              mobileView === "editor" && "text-primary bg-primary/10"
            )}
            onClick={() => onMobileViewChange("editor")}
            aria-label={t("nav.viewEditor")}
            data-testid="mobile-nav-editor"
          >
            <PenSquareIcon className="h-5 w-5" />
            <span className="text-xs">{t("nav.editor")}</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className={cn(
              "flex-1 h-full flex flex-col items-center justify-center gap-1 rounded-none",
              mobileView === "chat" && "text-primary bg-primary/10"
            )}
            onClick={() => onMobileViewChange("chat")}
            aria-label={t("nav.viewChat")}
            data-testid="mobile-nav-chat"
          >
            <MessageSquareIcon className="h-5 w-5" />
            <span className="text-xs">{t("nav.chat")}</span>
          </Button>
        </div>
      </nav>
    </div>
  );
});
