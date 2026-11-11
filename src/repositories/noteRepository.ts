import { invoke } from "@tauri-apps/api/core";
import type { Bootstrap, Folder, Note, NotePatch, NoteQuery } from "../types/notes";

export interface NoteRepository {
  bootstrap(): Promise<Bootstrap>; list(query:NoteQuery):Promise<Note[]>; getById(id:string):Promise<Note|null>;
  create(folderId?:string):Promise<Note>; update(id:string,patch:NotePatch):Promise<Note>;
  moveToTrash(id:string):Promise<void>; restore(id:string):Promise<void>; deletePermanently(id:string):Promise<void>;
  createFolder(name:string):Promise<Folder>; renameFolder(id:string,name:string):Promise<void>; deleteFolder(id:string):Promise<void>;
}
export const tauriNoteRepository: NoteRepository = {
  bootstrap:()=>invoke("bootstrap"), list:(query)=>invoke("list_notes",{query}), getById:(id)=>invoke("get_note",{id}),
  create:(folderId)=>invoke("create_note",{folderId}), update:(id,patch)=>invoke("update_note",{id,patch}),
  moveToTrash:(id)=>invoke("trash_note",{id}), restore:(id)=>invoke("restore_note",{id}), deletePermanently:(id)=>invoke("delete_note_permanently",{id}),
  createFolder:(name)=>invoke("create_folder",{name}), renameFolder:(id,name)=>invoke("rename_folder",{id,name}), deleteFolder:(id)=>invoke("delete_folder",{id}),
};
