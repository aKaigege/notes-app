import { describe, expect, it, vi } from "vitest";
import { buildSemanticDocument, normalizeMetadata, NoteMetadataService } from "./noteMetadataService";
import type { NoteMetadata } from "../types/metadata";
import type { Note } from "../types/notes";
const metadata: NoteMetadata = { noteId: "n", fields: { keywords: ["React"], triggerQuestions: ["転職理由は？"], tags: ["Career"], searchEnabled: true }, version: 3, updatedAt: null };
const note: Note = { id: "n", title: "Career", plainText: "My answer", contentJson: "{}", folderId: "folder", isPinned: false, version: 8, createdAt: "", updatedAt: "", deletedAt: null };
describe("metadata service", () => {
  it("normalizes lists while preserving question punctuation and language", () => {
    expect(normalizeMetadata({ ...metadata.fields, keywords: [" React ", "", "React"] })).toEqual(metadata.fields);
    expect(() => normalizeMetadata({ ...metadata.fields, tags: ["x".repeat(81)] })).toThrow();
    expect(() => normalizeMetadata({ ...metadata.fields, triggerQuestions: Array.from({length:51}, (_, i) => `Question ${i}`) })).toThrow();
  });
  it("writes metadata with its own version, without sending note content", async () => {
    const updateMetadata = vi.fn().mockResolvedValue(metadata);
    const service = new NoteMetadataService({ getMetadata: vi.fn(), updateMetadata });
    await service.save(metadata, metadata.fields);
    expect(updateMetadata).toHaveBeenCalledWith("n", metadata.fields, 3);
  });
  it("builds versioned local index input with questions and filters excluded or deleted notes", () => {
    const document = buildSemanticDocument(note, metadata)!;
    expect(document.text).toContain("転職理由は？");
    expect(document.text).toContain("My answer");
    expect(document.sourceVersion).toEqual({ note: 8, metadata: 3 });
    expect(buildSemanticDocument(note, { ...metadata, fields: { ...metadata.fields, searchEnabled: false } })).toBeNull();
    expect(buildSemanticDocument({ ...note, deletedAt: "now" }, metadata)).toBeNull();
    expect(() => buildSemanticDocument({ ...note, id: "different" }, metadata)).toThrow();
  });
});
