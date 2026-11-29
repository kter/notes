import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useNoteFilter } from "@/hooks/useNoteFilter";
import { en, ja } from "@/locales";
import type { Note } from "@/types";
import { NoteList } from "./NoteList";

let effectiveLanguage: "en" | "ja" = "en";

vi.mock("@/hooks", async () => ({
  useTranslation: (await import("@/hooks/useTranslation")).useTranslation,
}));

vi.mock("@/contexts/LanguageContext", () => ({
  useLanguage: () => ({
    effectiveLanguage,
    translations: effectiveLanguage === "ja" ? ja : en,
  }),
}));

function FilteredNoteList({ source, query }: { source: Note[]; query: string }) {
  const notes = useNoteFilter(source, null, query);
  return (
    <NoteList
      notes={notes}
      searchQuery={query}
      selectedNoteId={null}
      onSelectNote={vi.fn()}
      onCreateNote={vi.fn()}
    />
  );
}

function makeNote(content: string): Note {
  const updatedAt = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  return {
    id: "note-1",
    title: "Example",
    content,
    snippet: content.slice(0, 80),
    folder_id: null,
    user_id: "user-1",
    version: 1,
    created_at: updatedAt,
    updated_at: updatedAt,
    deleted_at: null,
  };
}

describe("NoteList", () => {
  beforeEach(() => {
    effectiveLanguage = "en";
  });

  it("shows a highlighted body match with surrounding text beyond the original preview", () => {
    const note = makeNote(`${"Intro text. ".repeat(10)}before [Needle] after`);
    render(<FilteredNoteList source={[note]} query="[needle]" />);

    const match = screen.getByText("[Needle]");
    expect(match).toHaveClass("search-highlight");
    expect(match.parentElement).toHaveTextContent("before [Needle] after");
  });

  it("uses the selected language for the search empty state", () => {
    const query = "$&";
    const { rerender } = render(<FilteredNoteList source={[]} query={query} />);
    expect(screen.getByText('No results found for "$&"')).toBeInTheDocument();

    effectiveLanguage = "ja";
    rerender(<FilteredNoteList source={[]} query={query} />);
    expect(screen.getByText("「$&」に一致するノートが見つかりませんでした")).toBeInTheDocument();
  });

  it("uses the selected locale for relative dates", () => {
    const source = [makeNote("Body")];
    const { rerender } = render(<FilteredNoteList source={source} query="" />);
    expect(screen.getByText("2 minutes ago")).toBeInTheDocument();

    effectiveLanguage = "ja";
    rerender(<FilteredNoteList source={source} query="" />);
    expect(screen.getByText("2分前")).toBeInTheDocument();
  });
});
