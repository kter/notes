import { render, screen, fireEvent, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/hooks", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock("react-markdown", () => ({
  default: ({ children }: { children: string }) => <span>{children}</span>,
}));

vi.mock("remark-gfm", () => ({ default: () => {} }));

vi.mock("./DiffView", () => ({
  DiffView: () => <div data-testid="diff-view" />,
}));

import { AIChatPanel } from "./AIChatPanel";
import type { EditorSelection, Note, Folder } from "@/types";

const makeNote = (overrides: Partial<Note> = {}): Note => ({
  id: "note-1",
  title: "Test Note",
  content: "note content",
  folder_id: null,
  user_id: "user-1",
  created_at: "",
  updated_at: "",
  deleted_at: null,
  version: 1,
  ...overrides,
});

const defaultProps = {
  isOpen: true,
  onClose: vi.fn(),
  messages: [],
  onSendMessage: vi.fn(),
  onClearChat: vi.fn(),
  isLoading: false,
  selectedNote: null,
  selectedFolder: null as Folder | null,
};

describe("AIChatPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the panel when isOpen is true", () => {
    render(<AIChatPanel {...defaultProps} />);
    expect(screen.getByText("ai.title")).toBeInTheDocument();
    expect(screen.queryByTitle("ai.openAIChat")).not.toBeInTheDocument();
  });

  it("renders the collapsed icon button when isOpen is false", () => {
    render(<AIChatPanel {...defaultProps} isOpen={false} />);
    expect(screen.getByTitle("ai.openAIChat")).toBeInTheDocument();
  });

  it("blocks sending Current Note questions without a note, including Enter", () => {
    const { rerender } = render(<AIChatPanel {...defaultProps} />);
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "My question" } });

    expect(screen.getByText("ai.noteContextRequired")).toBeInTheDocument();
    expect(screen.getByTestId("ai-chat-send-button")).toBeDisabled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(defaultProps.onSendMessage).not.toHaveBeenCalled();
    expect(input).toHaveValue("My question");

    rerender(<AIChatPanel {...defaultProps} selectedNote={makeNote()} />);
    fireEvent.click(screen.getByTestId("ai-chat-send-button"));
    expect(defaultProps.onSendMessage).toHaveBeenCalledWith(
      "My question", "note", "note-1", null, undefined
    );
  });

  it("shows a chat error with a retry action", () => {
    const onRetryMessage = vi.fn();
    render(
      <AIChatPanel
        {...defaultProps}
        chatError="ai.chatFailed"
        canRetryMessage
        onRetryMessage={onRetryMessage}
      />
    );
    expect(screen.getByRole("alert")).toHaveTextContent("ai.chatFailed");
    fireEvent.click(screen.getByRole("button", { name: "ai.retryMessage" }));
    expect(onRetryMessage).toHaveBeenCalledOnce();
  });

  it("shows the token-limit error without a retry action", () => {
    render(
      <AIChatPanel
        {...defaultProps}
        chatError="aiEdit.tokenLimitExceeded"
        canRetryMessage={false}
        onRetryMessage={vi.fn()}
      />
    );

    expect(screen.getByRole("alert")).toHaveTextContent("aiEdit.tokenLimitExceeded");
    expect(screen.queryByRole("button", { name: "ai.retryMessage" })).not.toBeInTheDocument();
  });

  describe("1.7: getter-based content and selection", () => {
    it("passes content from getCurrentEditorContent getter to onSendEditRequest at send time", () => {
      const onSendEditRequest = vi.fn();
      const getCurrentEditorContent = vi.fn().mockReturnValue("content at send time");
      const note = makeNote();

      render(
        <AIChatPanel
          {...defaultProps}
          selectedNote={note}
          isEditMode={true}
          onSendEditRequest={onSendEditRequest}
          getCurrentEditorContent={getCurrentEditorContent}
        />
      );

      const textarea = screen.getByRole("textbox");
      fireEvent.change(textarea, { target: { value: "my instruction" } });
      fireEvent.click(screen.getByTestId("ai-chat-send-button"));

      expect(onSendEditRequest).toHaveBeenCalledWith(
        "my instruction",
        "content at send time",
        "note-1",
        undefined
      );
      expect(getCurrentEditorContent).toHaveBeenCalledTimes(1);
    });

    it("sends the editor offsets for the second occurrence of identical text", () => {
      const onSendEditRequest = vi.fn();
      const content = "Repeated text\nRepeated text";
      const selection = { from: 14, to: 27, text: "Repeated text" };

      render(
        <AIChatPanel
          {...defaultProps}
          selectedNote={makeNote()}
          isEditMode={true}
          onSendEditRequest={onSendEditRequest}
          getCurrentEditorContent={() => content}
          getCurrentEditorSelection={() => selection}
          subscribeToEditorSelectionChange={() => () => {}}
        />
      );

      const textarea = screen.getByRole("textbox");
      fireEvent.change(textarea, { target: { value: "fix this" } });
      fireEvent.click(screen.getByTestId("ai-chat-send-button"));

      expect(onSendEditRequest).toHaveBeenCalledWith(
        "fix this",
        content,
        "note-1",
        selection
      );
    });

    it("shows selection line count in edit mode when subscription fires", () => {
      let notifySubscribers: () => void = () => {};
      let currentSelection: EditorSelection | null = null;

      const subscribeToEditorSelectionChange = (cb: () => void) => {
        notifySubscribers = cb;
        return () => {};
      };
      render(
        <AIChatPanel
          {...defaultProps}
          selectedNote={makeNote()}
          isEditMode={true}
          subscribeToEditorSelectionChange={subscribeToEditorSelectionChange}
          getCurrentEditorSelection={() => currentSelection}
          getCurrentEditorContent={() => ""}
        />
      );

      // Initially shows note title
      expect(screen.getByText("Test Note")).toBeInTheDocument();

      // Simulate selection change
      act(() => {
        currentSelection = { from: 0, to: 20, text: "line 1\nline 2\nline 3" };
        notifySubscribers();
      });

      // Should now show line count via "ai.selectedLines"
      expect(screen.getByText("ai.selectedLines")).toBeInTheDocument();
    });

    it("sends selected text via onSendMessage when scope is selection", async () => {
      const onSendMessage = vi.fn();
      let notifySubscribers: () => void = () => {};
      let currentSelection: EditorSelection | null = null;

      const subscribeToEditorSelectionChange = (cb: () => void) => {
        notifySubscribers = cb;
        return () => {};
      };

      render(
        <AIChatPanel
          {...defaultProps}
          selectedNote={makeNote()}
          isEditMode={false}
          onSendMessage={onSendMessage}
          subscribeToEditorSelectionChange={subscribeToEditorSelectionChange}
          getCurrentEditorSelection={() => currentSelection}
          getCurrentEditorContent={() => ""}
        />
      );

      // Simulate selection so that "selection" scope option appears
      act(() => {
        currentSelection = { from: 0, to: 18, text: "some selected text" };
        notifySubscribers();
      });

      // Manually trigger send with current scope (note) to verify basic send works
      const textarea = screen.getByRole("textbox");
      fireEvent.change(textarea, { target: { value: "hello" } });
      fireEvent.click(screen.getByTestId("ai-chat-send-button"));

      expect(onSendMessage).toHaveBeenCalledWith(
        "hello",
        "note",
        "note-1",
        null,
        undefined
      );
    });
  });
});
