/**
 * Markdown コンテンツをリアルタイムでプレビュー表示するコンポーネント。
 * GFM 拡張・フロントマター表示・チェックボックスのソース位置追跡プラグインを適用する。
 * deferredContent を受け取ることで、エディタの入力と描画コストを分離しタイピングの遅延を防ぐ。
 *
 * 主なエクスポート:
 * - EditorMarkdownPreview: Markdown プレビューペインコンポーネント
 *
 * 呼び出し関係: EditorPanel から使用される。
 */
"use client";

import { createContext, memo, useContext, useMemo } from "react";
import ReactMarkdown, { type Components, type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import { remarkMetadata } from "@/lib/remark-frontmatter";
import { remarkSourceLine } from "@/lib/remark-source-line";
import { cn } from "@/lib/utils";

// プラグイン配列を毎レンダーで再生成しないよう定数として外部に定義する
const REMARK_PLUGINS = [remarkGfm, remarkMetadata, remarkSourceLine];

interface CheckboxControls {
  source: string;
  onToggle: (source: string, offset: number, checked: boolean) => void;
}

const CheckboxContext = createContext<CheckboxControls | null>(null);

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- The AST node is not a DOM prop.
function MarkdownInput({ node: _node, ...props }: React.ComponentProps<"input"> & ExtraProps) {
  const controls = useContext(CheckboxContext);
  if (props.type !== "checkbox" || !controls) return <input {...props} />;

  return (
    <input
      {...props}
      disabled={false}
      onChange={(event) => {
        const input = event.currentTarget;
        const offset = input.closest("li")?.getAttribute("data-task-marker-offset");
        if (offset != null) controls.onToggle(controls.source, Number(offset), input.checked);
      }}
      style={{ cursor: "pointer" }}
    />
  );
}

const MARKDOWN_COMPONENTS: Components = { input: MarkdownInput };

interface EditorMarkdownPreviewProps {
  deferredContent: string;
  onToggleCheckbox?: CheckboxControls["onToggle"];
  previewContainerRef: React.RefObject<HTMLDivElement | null>;
  onPreviewScroll: (() => void) | undefined;
  isDesktopViewport: boolean;
  previewPlaceholder: string;
}

/**
 * Markdown プレビューペイン本体。
 * デスクトップでは flex-1 で残余領域を占有し、モバイルでは w-full で全幅表示する。
 * previewContainerRef / onPreviewScroll はエディタとの双方向スクロール同期に使用される。
 */
export const EditorMarkdownPreview = memo(function EditorMarkdownPreview({
  deferredContent,
  onToggleCheckbox,
  previewContainerRef,
  onPreviewScroll,
  isDesktopViewport,
  previewPlaceholder,
}: EditorMarkdownPreviewProps) {
  const checkboxControls = useMemo(
    () => onToggleCheckbox ? { source: deferredContent, onToggle: onToggleCheckbox } : null,
    [deferredContent, onToggleCheckbox]
  );
  return (
    <div
      className={cn("min-w-0 overflow-y-auto", isDesktopViewport ? "flex-1" : "w-full")}
      ref={previewContainerRef}
      onScroll={onPreviewScroll}
      data-testid="editor-preview-pane"
    >
      <div className="markdown-preview prose prose-sm dark:prose-invert max-w-none">
        <CheckboxContext.Provider value={checkboxControls}>
          <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
            {deferredContent || `*${previewPlaceholder}*`}
          </ReactMarkdown>
        </CheckboxContext.Provider>
      </div>
    </div>
  );
});
