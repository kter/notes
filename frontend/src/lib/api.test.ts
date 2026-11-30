import { expect, it, vi } from "vitest";

import { createApiClient } from "./api";

it.each([
  {
    name: "workspace changes",
    timeoutMs: 30_000,
    call: () => createApiClient(null).applyWorkspaceChanges({ changes: [] }),
  },
  {
    name: "the workspace snapshot",
    timeoutMs: 120_000,
    call: () => createApiClient(null).getWorkspaceSnapshot(),
  },
])("rejects a stalled request for $name after its timeout", async ({ timeoutMs, call }) => {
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
    const request = call();
    expect(timeout).toHaveBeenCalledWith(timeoutMs);
    const rejected = expect(request).rejects.toBe(timeoutError);
    await vi.advanceTimersByTimeAsync(timeoutMs - 1);
    expect(didAbort).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await rejected;
  } finally {
    timeout.mockRestore();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
