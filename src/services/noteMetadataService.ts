import type { MetadataFields, NoteMetadata } from "../types/metadata";
import type { Note } from "../types/notes";
import type { NoteRepository } from "../repositories/noteRepository";

const list = (items: string[], count: number, length: number) => {
  const normalized = [...new Set(items.map((item) => item.trim()).filter(Boolean))];
  if (normalized.length > count || normalized.some((item) => [...item].length > length)) {
    throw new Error(`Use at most ${count} entries, each at most ${length} characters.`);
  }
  return normalized;
};
export function normalizeMetadata(fields: MetadataFields): MetadataFields {
  return { ...fields, keywords: list(fields.keywords, 50, 200), triggerQuestions: list(fields.triggerQuestions, 50, 500), tags: list(fields.tags, 30, 80) };
}
export class NoteMetadataService {
  constructor(private repository: Pick<NoteRepository, "getMetadata" | "updateMetadata">) {}
  get(id: string) { return this.repository.getMetadata(id); }
  save(metadata: NoteMetadata, fields: MetadataFields) {
    return this.repository.updateMetadata(metadata.noteId, normalizeMetadata(fields), metadata.version);
  }
}
/** Input contract for a future local index. No embeddings or index are created here. */
export function buildSemanticDocument(note: Note, metadata: NoteMetadata) {
  if (note.id !== metadata.noteId) throw new Error("Metadata belongs to another note");
  if (note.deletedAt || !metadata.fields.searchEnabled) return null;
  const fields = normalizeMetadata(metadata.fields);
  return {
    schemaVersion: 1 as const,
    noteId: note.id, folderId: note.folderId, 
    sourceVersion: { note: note.version, metadata: metadata.version },
    text: [note.title, ...fields.triggerQuestions, ...fields.keywords, ...fields.tags, note.plainText].filter(Boolean).join("\n"),
  };
}
