import { act, fireEvent, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useResizable } from "./useResizable";

const storageKey = "test-panel-width";
const options = { storageKey, defaultWidth: 320, minWidth: 280, maxWidth: 600 };

describe("useResizable widthLimit", () => {
  beforeEach(() => localStorage.removeItem(storageKey));

  it("clamps the displayed width and restores the saved preference when the limit grows", () => {
    localStorage.setItem(storageKey, "600");
    const { result, rerender } = renderHook(
      (widthLimit) => useResizable({ ...options, widthLimit }),
      { initialProps: 380 }
    );

    expect(result.current.width).toBe(380);
    expect(localStorage.getItem(storageKey)).toBe("600");

    rerender(640);
    expect(result.current.width).toBe(600);
  });

  it("limits dragging and persists the width set by the drag", () => {
    const { result } = renderHook(() => useResizable({ ...options, widthLimit: 400 }));

    act(() => {
      result.current.handleMouseDown(new MouseEvent("mousedown", { clientX: 100 }));
    });
    fireEvent.mouseMove(document, { clientX: 300 });
    fireEvent.mouseUp(document);

    expect(result.current.width).toBe(400);
    expect(localStorage.getItem(storageKey)).toBe("400");
  });

  it("keeps the preference when the responsive limit prevents resizing", () => {
    localStorage.setItem(storageKey, "600");
    const { result } = renderHook(() => useResizable({ ...options, widthLimit: 224 }));

    act(() => {
      result.current.handleMouseDown(new MouseEvent("mousedown", { clientX: 100 }));
    });
    fireEvent.mouseMove(document, { clientX: 300 });
    fireEvent.mouseUp(document);

    expect(result.current.width).toBe(224);
    expect(localStorage.getItem(storageKey)).toBe("600");
  });
});
