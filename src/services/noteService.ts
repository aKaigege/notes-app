import type { JSONContent } from "@tiptap/react";
import type { Note, NotePatch } from "../types/notes";
import type { NoteRepository } from "../repositories/noteRepository";

export const documentJson = (note:Note):JSONContent => { try{return JSON.parse(note.contentJson)}catch{return {type:"doc",content:[{type:"paragraph"}]}} };
export const noteTitle = (text:string) => text.split("\n").map(s=>s.trim()).find(Boolean)?.slice(0,120) || "Untitled";
export class NoteService {
  constructor(private repository:NoteRepository){}
  save(note:Note,json:JSONContent,text:string,overrides:Partial<Pick<Note,"folderId"|"isPinned">>={}):Promise<Note>{
    const patch:NotePatch={title:noteTitle(text),contentJson:JSON.stringify(json),plainText:text.trim(),folderId:overrides.folderId??note.folderId,isPinned:overrides.isPinned??note.isPinned,version:note.version};
    return this.repository.update(note.id,patch);
  }
}
