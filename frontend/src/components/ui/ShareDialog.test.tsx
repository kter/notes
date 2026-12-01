import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ShareDialog } from "./ShareDialog";

// Mock useTranslation
const mockT = vi.fn((key: string) => {
  const translations: Record<string, string> = {
    "common.confirm": "Confirm",
    "common.cancel": "Cancel",
    "common.retry": "Retry",
    "common.close": "Close",
    "share.title": "Share Note",
    "share.description": "Anyone with the link can view this note",
    "share.copied": "Link copied to clipboard!",
    "share.copyLink": "Copy share link",
    "share.copyError": "Couldn’t copy the share link. Select the URL above and copy it manually.",
    "share.viewOnlyNotice": "This link provides read-only access",
    "share.revokeShare": "Revoke",
    "share.noShare": "This note is not shared yet",
    "share.createShare": "Create Share Link",
    "share.revokeConfirm": "Are you sure you want to revoke this share link?",
  };
  return translations[key] || key;
});

vi.mock("@/hooks/useTranslation", () => ({
  useTranslation: () => ({
    t: mockT,
  }),
}));

// Mock clipboard API
const mockClipboard = {
  writeText: vi.fn().mockResolvedValue(undefined),
};
Object.defineProperty(navigator, "clipboard", {
  value: mockClipboard,
  configurable: true,
  writable: true,
});


describe("ShareDialog", () => {
  const defaultProps = {
    isOpen: true,
    onClose: vi.fn(),
    shareUrl: null,
    isLoading: false,
    onRetryShareStatus: vi.fn(),
    onCreateShare: vi.fn(),
    onRevokeShare: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Loading state", () => {
    it("shows loading spinner when isLoading is true", () => {
      render(<ShareDialog {...defaultProps} isLoading={true} />);
      
      expect(screen.getByTestId("share-dialog")).toBeInTheDocument();
      // Loading spinner should be visible (Loader2Icon with animate-spin class)
      const spinner = document.querySelector(".animate-spin");
      expect(spinner).toBeInTheDocument();
    });
  });

  describe("No share state", () => {
    it("shows create share button when shareUrl is null", () => {
      render(<ShareDialog {...defaultProps} shareUrl={null} />);
      
      expect(screen.getByText("This note is not shared yet")).toBeInTheDocument();
      expect(screen.getByTestId("share-create-button")).toBeInTheDocument();
    });

    it("calls onCreateShare when create button is clicked", () => {
      render(<ShareDialog {...defaultProps} shareUrl={null} />);
      
      fireEvent.click(screen.getByTestId("share-create-button"));
      
      expect(defaultProps.onCreateShare).toHaveBeenCalledTimes(1);
    });
  });

  describe("Share exists state", () => {
    const propsWithUrl = {
      ...defaultProps,
      shareUrl: "https://example.com/shared?token=abc123",
    };

    it("displays the share URL in an input field", () => {
      render(<ShareDialog {...propsWithUrl} />);
      
      const input = screen.getByTestId("share-url-input") as HTMLInputElement;
      expect(input).toBeInTheDocument();
      expect(input.value).toBe("https://example.com/shared?token=abc123");
      expect(input).toHaveAttribute("readOnly");
    });

    it("gives the copy button an accessible name", () => {
      render(<ShareDialog {...propsWithUrl} />);
      
      expect(screen.getByRole("button", { name: "Copy share link" })).toBeInTheDocument();
    });

    it("copies URL to clipboard when copy button is clicked", async () => {
      render(<ShareDialog {...propsWithUrl} />);
      
      fireEvent.click(screen.getByTestId("share-copy-button"));
      
      expect(mockClipboard.writeText).toHaveBeenCalledWith(
        "https://example.com/shared?token=abc123"
      );
      
      // Should show "copied" message
      await waitFor(() => {
        expect(screen.getByText("Link copied to clipboard!")).toBeInTheDocument();
      });
    });

    it("keeps the URL available for manual copying after clipboard rejection", async () => {
      mockClipboard.writeText.mockRejectedValueOnce(new DOMException("Clipboard denied", "NotAllowedError"));
      render(<ShareDialog {...propsWithUrl} />);

      const copyButton = screen.getByRole("button", { name: "Copy share link" });
      fireEvent.click(copyButton);

      expect(await screen.findByRole("alert")).toHaveTextContent("copy it manually");
      expect(screen.getByTestId("share-url-input")).toHaveValue(propsWithUrl.shareUrl);

      fireEvent.click(copyButton);
      expect(await screen.findByText("Link copied to clipboard!")).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("keeps the latest copy result when an earlier attempt fails late", async () => {
      const firstCopy = Promise.withResolvers<void>();
      mockClipboard.writeText.mockReturnValueOnce(firstCopy.promise);
      render(<ShareDialog {...propsWithUrl} />);

      const copyButton = screen.getByRole("button", { name: "Copy share link" });
      fireEvent.click(copyButton);
      fireEvent.click(copyButton);
      await screen.findByText("Link copied to clipboard!");

      await act(async () => {
        firstCopy.reject(new DOMException("Clipboard denied", "NotAllowedError"));
      });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByText("Link copied to clipboard!")).toBeInTheDocument();
    });

    it("shows revoke button", () => {
      render(<ShareDialog {...propsWithUrl} />);
      
      expect(screen.getByTestId("share-revoke-button")).toBeInTheDocument();
      expect(screen.getByText("Revoke")).toBeInTheDocument();
    });

    it("calls onRevokeShare when revoke is confirmed", () => {
      render(<ShareDialog {...propsWithUrl} />);

      fireEvent.click(screen.getByTestId("share-revoke-button"));

      const confirmButton = screen.getByRole("button", { name: "Confirm" });
      fireEvent.click(confirmButton);

      expect(propsWithUrl.onRevokeShare).toHaveBeenCalledTimes(1);
    });

    it("does not call onRevokeShare when revoke is cancelled", () => {
      render(<ShareDialog {...propsWithUrl} />);

      fireEvent.click(screen.getByTestId("share-revoke-button"));

      const cancelButton = screen.getByRole("button", { name: "Cancel" });
      fireEvent.click(cancelButton);

      expect(propsWithUrl.onRevokeShare).not.toHaveBeenCalled();
    });

    it("shows read-only notice", () => {
      render(<ShareDialog {...propsWithUrl} />);
      
      expect(screen.getByText("This link provides read-only access")).toBeInTheDocument();
    });
  });

  describe("Dialog behavior", () => {
    it("renders dialog title and description", () => {
      render(<ShareDialog {...defaultProps} shareUrl={null} />);
      
      expect(screen.getByText("Share Note")).toBeInTheDocument();
      expect(screen.getByText("Anyone with the link can view this note")).toBeInTheDocument();
    });
  });
});
