import { invoke } from "@tauri-apps/api/core";
import type { Bootstrap, Folder, Note, NotePatch, NoteQuery } from "../types/notes";

type StickyDropPosition = { x: number; y: number };
export type TeleprompterOptions = { fontSize:number; lineHeight:number; windowScale:number; alignment:"left"|"center"|"justify"; speed:number; voiceFollow:boolean; speechLocale:string; hoverPause:boolean; autoClose:boolean };

export interface NoteRepository {
  bootstrap(): Promise<Bootstrap>; list(query:NoteQuery):Promise<Note[]>; getById(id:string):Promise<Note|null>;
  create(folderId?:string):Promise<Note>; update(id:string,patch:NotePatch):Promise<Note>;
  moveToTrash(id:string):Promise<void>; restore(id:string):Promise<void>; deletePermanently(id:string):Promise<void>;
  createFolder(name:string):Promise<Folder>; renameFolder(id:string,name:string):Promise<void>; deleteFolder(id:string):Promise<void>;
  openSticky(id:string,atCursor?:boolean):Promise<void>;
  prepareSticky(id:string):Promise<void>;
  captureStickyDrop():Promise<StickyDropPosition|null>;
  dropSticky(id:string,position:StickyDropPosition):Promise<void>;
  openTeleprompter(id:string,options?:TeleprompterOptions):Promise<void>;
}
export const tauriNoteRepository: NoteRepository = {
  bootstrap:()=>invoke("bootstrap"), list:(query)=>invoke("list_notes",{query}), getById:(id)=>invoke("get_note",{id}),
  create:(folderId)=>invoke("create_note",{folderId}), update:(id,patch)=>invoke("update_note",{id,patch}),
  moveToTrash:(id)=>invoke("trash_note",{id}), restore:(id)=>invoke("restore_note",{id}), deletePermanently:(id)=>invoke("delete_note_permanently",{id}),
  createFolder:(name)=>invoke("create_folder",{name}), renameFolder:(id,name)=>invoke("rename_folder",{id,name}), deleteFolder:(id)=>invoke("delete_folder",{id}),
  openSticky:(id,atCursor=false)=>invoke("open_sticky",{noteId:id,atCursor}),
  prepareSticky:(id)=>invoke("prepare_sticky",{noteId:id}),
  captureStickyDrop:()=>invoke("capture_sticky_drop"),
  dropSticky:(id,position)=>invoke("drop_sticky",{noteId:id,x:position.x,y:position.y}),
  openTeleprompter:(id,options)=>invoke("open_teleprompter",{noteId:id,...options}),
};
