import type { MetadataFields, NoteMetadata } from "../types/metadata";
import { invoke } from "@tauri-apps/api/core";
import type { Bootstrap, Folder, Note, NotePatch, NoteQuery } from "../types/notes";

type StickyDropPosition = { x: number; y: number };
export type TeleprompterOptions = { fontSize:number; lineHeight:number; windowScale:number; opacity:number; alignment:"left"|"center"|"justify"; speed:number; voiceFollow:boolean; speechLocale:string; hoverPause:boolean; autoClose:boolean };

export interface NoteRepository {
  getMetadata(id:string):Promise<NoteMetadata>;
  updateMetadata(id:string,fields:MetadataFields,version:number):Promise<NoteMetadata>;
  bootstrap(): Promise<Bootstrap>; list(query:NoteQuery):Promise<Note[]>; getById(id:string):Promise<Note|null>;
  create(folderId?:string):Promise<Note>; update(id:string,patch:NotePatch):Promise<Note>;
  reorderFolders(folderIds:string[]):Promise<void>;
  reorderNotes(folderId:string,noteIds:string[]):Promise<void>;
  moveToTrash(id:string):Promise<void>; restore(id:string):Promise<void>; deletePermanently(id:string):Promise<void>;
  createFolder(name:string):Promise<Folder>; renameFolder(id:string,name:string):Promise<void>; deleteFolder(id:string):Promise<void>;
  openSticky(id:string,atCursor?:boolean):Promise<void>;
  resizeStickyGroup(height:number):Promise<void>;
  openStickyGroup(folderId:string,noteIds:string[]):Promise<void>;
  setStickyGroupMode(folderId:string,noteIds:string[],mode:"mini"|"expanded"|"collapse"|"show"):Promise<void>;
  layoutStickyGroup(folderId:string,noteIds:string[],scrollOffset:number,mini:boolean):Promise<void>;
  reconcileStickyGroup(noteId:string,currentGroup:string|null):Promise<string|null>;
  closeStickyGroup(folderId:string,noteIds:string[]):Promise<void>;
  prepareSticky(id:string):Promise<void>;
  captureStickyDrop():Promise<StickyDropPosition|null>;
  dropSticky(id:string,position:StickyDropPosition):Promise<void>;
  openTeleprompter(id:string,options?:TeleprompterOptions):Promise<void>;
}
export const tauriNoteRepository: NoteRepository = {
  getMetadata:(id)=>invoke("get_note_metadata",{id}),
  updateMetadata:(id,fields,version)=>invoke("update_note_metadata",{id,fields,version}),
  bootstrap:()=>invoke("bootstrap"), list:(query)=>invoke("list_notes",{query}), getById:(id)=>invoke("get_note",{id}),
  create:(folderId)=>invoke("create_note",{folderId}), update:(id,patch)=>invoke("update_note",{id,patch}),
  reorderFolders:(folderIds)=>invoke("reorder_folders",{folderIds}),
  reorderNotes:(folderId,noteIds)=>invoke("reorder_notes",{folderId,noteIds}),
  moveToTrash:(id)=>invoke("trash_note",{id}), restore:(id)=>invoke("restore_note",{id}), deletePermanently:(id)=>invoke("delete_note_permanently",{id}),
  createFolder:(name)=>invoke("create_folder",{name}), renameFolder:(id,name)=>invoke("rename_folder",{id,name}), deleteFolder:(id)=>invoke("delete_folder",{id}),
  openSticky:(id,atCursor=false)=>invoke("open_sticky",{noteId:id,atCursor}),
  resizeStickyGroup:(height)=>invoke("resize_sticky_group",{height}),
  openStickyGroup:(folderId,noteIds)=>invoke("open_sticky_group",{folderId,noteIds}),
  setStickyGroupMode:(folderId,noteIds,mode)=>invoke("set_sticky_group_mode",{folderId,noteIds,mode}),
  layoutStickyGroup:(folderId,noteIds,scrollOffset,mini)=>invoke("layout_sticky_group",{folderId,noteIds,scrollOffset,mini}),
  reconcileStickyGroup:(noteId,currentGroup)=>invoke("reconcile_sticky_group",{noteId,currentGroup}),
  closeStickyGroup:(folderId,noteIds)=>invoke("close_sticky_group",{folderId,noteIds}),
  prepareSticky:(id)=>invoke("prepare_sticky",{noteId:id}),
  captureStickyDrop:()=>invoke("capture_sticky_drop"),
  dropSticky:(id,position)=>invoke("drop_sticky",{noteId:id,x:position.x,y:position.y}),
  openTeleprompter:(id,options)=>invoke("open_teleprompter",{noteId:id,...options}),
};
