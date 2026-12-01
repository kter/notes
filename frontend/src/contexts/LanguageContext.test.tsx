import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getApiMock = vi.fn();
const useAuthMock = vi.fn();

vi.mock("@/hooks", () => ({
  useApi: () => ({
    getApi: getApiMock,
  }),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => useAuthMock(),
}));

import { LanguageProvider, useLanguage } from "./LanguageContext";

function LanguageConsumer() {
  const { isLoading, language, effectiveLanguage } = useLanguage();

  return (
    <>
      <span data-testid="loading">{String(isLoading)}</span>
      <span data-testid="language">{language}</span>
      <span data-testid="effective-language">{effectiveLanguage}</span>
    </>
  );
}

describe("LanguageProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.documentElement.lang = "en";
  });

  it("skips loading settings while unauthenticated", async () => {
    useAuthMock.mockReturnValue({
      isAuthenticated: false,
      isLoading: false,
    });

    render(
      <LanguageProvider>
        <LanguageConsumer />
      </LanguageProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("loading")).toHaveTextContent("false");
    });

    expect(screen.getByTestId("language")).toHaveTextContent("auto");
    expect(getApiMock).not.toHaveBeenCalled();
  });

  it.each([
    { preferred: ["ja-JP", "en-US"], expected: "ja" },
    { preferred: ["fr-FR", "ja-JP"], expected: "ja" },
    { preferred: ["en-US", "ja-JP"], expected: "en" },
    { preferred: ["fr-FR"], expected: "en" },
  ])("sets the page language from browser preferences $preferred", ({ preferred, expected }) => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(preferred);
    vi.spyOn(navigator, "language", "get").mockReturnValue("en-US");
    useAuthMock.mockReturnValue({ isAuthenticated: false, isLoading: false });

    render(<LanguageProvider><LanguageConsumer /></LanguageProvider>);

    expect(screen.getByTestId("effective-language")).toHaveTextContent(expected);
    expect(document.documentElement).toHaveAttribute("lang", expected);
  });

  it("uses navigator.language when the preference list is empty", () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue([]);
    vi.spyOn(navigator, "language", "get").mockReturnValue("ja-JP");
    useAuthMock.mockReturnValue({ isAuthenticated: false, isLoading: false });

    render(<LanguageProvider><LanguageConsumer /></LanguageProvider>);

    expect(document.documentElement).toHaveAttribute("lang", "ja");
  });

  it("prefers the persisted language over the browser after authentication is ready", async () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-US"]);
    const getSettingsMock = vi.fn().mockResolvedValue({
      settings: {
        language: "ja",
      },
    });

    useAuthMock.mockReturnValue({
      isAuthenticated: true,
      isLoading: false,
    });
    getApiMock.mockResolvedValue({
      getSettings: getSettingsMock,
    });

    render(
      <LanguageProvider>
        <LanguageConsumer />
      </LanguageProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("language")).toHaveTextContent("ja");
      expect(screen.getByTestId("loading")).toHaveTextContent("false");
      expect(document.documentElement).toHaveAttribute("lang", "ja");
    });

    expect(getApiMock).toHaveBeenCalledTimes(1);
    expect(getSettingsMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    { browser: ["en-US"], afterLogout: "en" },
    { browser: ["ja-JP"], afterLogout: "ja" },
  ])("sets lang from the saved setting while signed in and from the browser ($browser) after sign-out", async ({ browser, afterLogout }) => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(browser);
    vi.spyOn(navigator, "language", "get").mockReturnValue(browser[0]);
    getApiMock.mockResolvedValue({
      getSettings: vi.fn().mockResolvedValue({ settings: { language: "ja" } }),
    });
    useAuthMock.mockReturnValue({ isAuthenticated: true, isLoading: false });

    const { rerender } = render(
      <LanguageProvider>
        <LanguageConsumer />
      </LanguageProvider>
    );

    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute("lang", "ja");
    });

    useAuthMock.mockReturnValue({ isAuthenticated: false, isLoading: false });
    rerender(
      <LanguageProvider>
        <LanguageConsumer />
      </LanguageProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("language")).toHaveTextContent("auto");
    });
    expect(document.documentElement).toHaveAttribute("lang", afterLogout);
  });
});
