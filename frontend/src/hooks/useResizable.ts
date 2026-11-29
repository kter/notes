"use client";

/**
 * ドラッグ操作でパネル幅をリサイズし、localStorage に幅を永続化するフック。
 * 左右どちら方向への展開かを direction オプションで制御できる。
 *
 * 主なエクスポート:
 * - useResizable: width / isResizing / handleMouseDown を返すフック
 *
 * 呼び出し関係: ThreeColumnLayout のパネル幅管理から使用される。
 */

import { useState, useCallback, useEffect, useRef } from "react";

interface UseResizableOptions {
  storageKey: string;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  /** Temporary display limit, which can fall below minWidth on compact layouts. */
  widthLimit?: number;
  /** 'left' = expand by dragging right, 'right' = expand by dragging left */
  direction?: 'left' | 'right';
}

/**
 * storageKey に紐づく localStorage から幅を復元し、ドラッグで変更・保存する。
 * direction='right' の場合はデルタを反転して「左にドラッグすると拡大」に対応する。
 */
export function useResizable({
  storageKey,
  defaultWidth,
  minWidth,
  maxWidth,
  widthLimit = maxWidth,
  direction = 'left',
}: UseResizableOptions) {
  const [preferredWidth, setWidth] = useState(defaultWidth);
  const dragMaxWidth = Math.min(maxWidth, widthLimit);
  const width = Math.min(preferredWidth, dragMaxWidth);
  const [isResizing, setIsResizing] = useState(false);
  const widthRef = useRef(width);
  const dragMaxWidthRef = useRef(dragMaxWidth);

  // Keep ref in sync with state
  useEffect(() => {
    widthRef.current = width;
    dragMaxWidthRef.current = dragMaxWidth;
  }, [width, dragMaxWidth]);

  // Load saved width from localStorage
  useEffect(() => {
    const saved = localStorage.getItem(storageKey);
    if (saved) {
      const parsed = parseInt(saved, 10);
      if (!isNaN(parsed) && parsed >= minWidth && parsed <= maxWidth) {
        // eslint-disable-next-line
        setWidth(parsed);
      }
    }
  }, [storageKey, minWidth, maxWidth]);

  // Save width to localStorage
  const saveWidth = useCallback(
    (newWidth: number) => {
      localStorage.setItem(storageKey, String(newWidth));
    },
    [storageKey]
  );

  const handleMouseDown = useCallback(
    (e: Pick<MouseEvent, "clientX" | "preventDefault">) => {
      e.preventDefault();
      setIsResizing(true);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";

      const startX = e.clientX;
      const startWidth = widthRef.current;
      let resizedWidth: number | undefined;

      const handleMouseMove = (moveEvent: MouseEvent) => {
        const delta = moveEvent.clientX - startX;
        // For right-side panels, invert the delta (drag left = expand)
        const adjustedDelta = direction === 'right' ? -delta : delta;
        const newWidth = Math.min(dragMaxWidthRef.current, Math.max(minWidth, startWidth + adjustedDelta));
        if (newWidth < minWidth || newWidth === widthRef.current) return;
        resizedWidth = newWidth;
        setWidth(newWidth);
        widthRef.current = newWidth;
      };

      const handleMouseUp = () => {
        setIsResizing(false);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        if (resizedWidth !== undefined) saveWidth(resizedWidth);
        document.removeEventListener("mousemove", handleMouseMove);
        document.removeEventListener("mouseup", handleMouseUp);
      };

      document.addEventListener("mousemove", handleMouseMove);
      document.addEventListener("mouseup", handleMouseUp);
    },
    [minWidth, saveWidth, direction]
  );

  return {
    width,
    isResizing,
    handleMouseDown,
  };
}
