export type Folder = { id: string; name: string; sortOrder: number };
export type Note = { id:string; folderId:string|null; title:string; contentJson:string; plainText:string; isPinned:boolean; createdAt:string; updatedAt:string; deletedAt:string|null; version:number };
export type NoteQuery = { folderId?:string; search?:string; trash?:boolean; sort?:"updated"|"created"|"title"|"manual" };
export type NotePatch = Pick<Note,"title"|"contentJson"|"plainText"|"folderId"|"isPinned"|"version">;
export type Bootstrap = { folders: Folder[]; notes: Note[] };
export type SaveState = "saved"|"dirty"|"saving"|"error";
