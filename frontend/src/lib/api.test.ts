import { expect, it, vi } from "vitest";

import { createApiClient } from "./api";

it("rejects a stalled API request after 30 seconds", async () => {
  vi.useFakeTimers();
  const timeoutError = new DOMException("Request timed out", "TimeoutError");
  // The native AbortSignal.timeout timer is outside Vitest's fake clock.
  const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation((delay) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(timeoutError), delay);
    return controller.signal;
  });
  let didAbort = false;
  vi.stubGlobal("fetch", vi.fn((_url: string, options: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      options.signal?.addEventListener("abort", () => {
        didAbort = true;
        reject(options.signal?.reason);
      });
    })
  ));

  try {
    const request = createApiClient(null).getWorkspaceSnapshot();
    expect(timeout).toHaveBeenCalledWith(30_000);
    const rejected = expect(request).rejects.toBe(timeoutError);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(didAbort).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await rejected;
  } finally {
    timeout.mockRestore();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
