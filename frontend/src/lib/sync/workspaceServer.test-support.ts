import { expect, vi } from "vitest";

import { ApiError } from "@/lib/api";
import type {
  Note,
  WorkspaceAppliedChange,
  WorkspaceChangeRequest,
  WorkspaceChangesRequest,
  WorkspaceChangesResponse,
} from "@/types";

export function mockWorkspaceServer(initialNotes: Note[]) {
  const notes = new Map(initialNotes.map((note) => [note.id, note]));
  const applied = new Map<string, { request: WorkspaceChangeRequest; result: WorkspaceAppliedChange }>();
  const conflicts = vi.fn();
  const snapshot = () => ({
    notes: [...notes.values()],
    folders: [],
    cursor: `cursor-${applied.size}`,
    server_time: "2024-01-01T00:00:00.000Z",
  });

  const apply = ({ changes }: WorkspaceChangesRequest): WorkspaceChangesResponse => {
    const results = changes.map((change): WorkspaceAppliedChange => {
      const id = change.client_mutation_id!;
      const cached = applied.get(id);
      if (cached) {
        expect(change).toEqual(cached.request);
        return cached.result;
      }

      const existing = notes.get(change.entity_id ?? "");
      if (change.operation === "update" && change.expected_version !== existing?.version) {
        conflicts();
        throw new ApiError(409, "Conflict", {});
      }
      const now = snapshot().server_time;
      const note = {
        id: `created-${notes.size + 1}`,
        title: "",
        content: "",
        user_id: "user-1",
        folder_id: null,
        created_at: now,
        updated_at: now,
        deleted_at: null,
        ...existing,
        ...change.payload,
        version: (existing?.version ?? 0) + 1,
      };
      notes.set(note.id, note);
      const result = {
        entity: change.entity,
        operation: change.operation,
        entity_id: note.id,
        client_mutation_id: id,
        folder: null,
        note,
      };
      applied.set(id, { request: change, result });
      return result;
    });
    return { applied: results, snapshot: snapshot() };
  };

  return {
    notes,
    applied,
    conflicts,
    apply,
    applyWorkspaceChanges: vi.fn(async (request: WorkspaceChangesRequest) => apply(request)),
    getWorkspaceSnapshot: vi.fn(async () => snapshot()),
  };
}
