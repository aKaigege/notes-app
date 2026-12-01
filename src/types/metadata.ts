export type MetadataFields = {
  keywords: string[];
  triggerQuestions: string[];
  tags: string[];
  searchEnabled: boolean;
};
export type NoteMetadata = { noteId: string; fields: MetadataFields; version: number; updatedAt: string | null };

export type GeneratedMetadata = Pick<MetadataFields, "tags" | "keywords" | "triggerQuestions">;
