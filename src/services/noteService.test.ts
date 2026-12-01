import { describe,expect,it,vi } from "vitest";
import { noteTitle, NoteService, applySavedNote } from "./noteService";
import type { Note } from "../types/notes";

describe("note service",()=>{
 it("derives the title from the first non-empty line",()=>expect(noteTitle("\n  Project plan\nDetails")).toBe("Project plan"));
 it("falls back for an empty note",()=>expect(noteTitle("  \n")).toBe("Untitled"));
 it("sends a versioned patch through the repository",async()=>{const note={id:"1",folderId:null,title:"Old",contentJson:"{}",plainText:"",isPinned:false,createdAt:"",updatedAt:"",deletedAt:null,version:3} satisfies Note;const update=vi.fn().mockResolvedValue({...note,version:4});const service=new NoteService({update} as never);await service.save(note,{type:"doc"},"New title");expect(update).toHaveBeenCalledWith("1",expect.objectContaining({title:"New title",version:3}));});
});

describe("folder move refresh", () => {
 const note: Note = {id:"n",folderId:"from",title:"Title",contentJson:"{}",plainText:"Body",isPinned:false,createdAt:"",updatedAt:"",deletedAt:null,version:3};
 it("immediately removes moved notes from their old folder", () => {
  const moved = {...note,folderId:"to",version:4};
  expect(applySavedNote([note],moved,{folderId:"from"})).toEqual([]);
  expect(applySavedNote([note],moved,{})).toEqual([moved]);
  expect(applySavedNote([note],moved,{folderId:"to"})).toEqual([moved]);
 });
 it("keeps content edits and ignores stale save callbacks", () => {
  const edited = {...note,plainText:"New text",version:4};
  expect(applySavedNote([note],edited,{folderId:"from"})).toEqual([edited]);
  expect(applySavedNote([edited],note,{folderId:"from"})).toEqual([edited]);
 });
 it("supports explicitly moving a note out of a folder", async () => {
  const update=vi.fn().mockResolvedValue({...note,folderId:null,version:4});
  await new NoteService({update} as never).save(note,{type:"doc"},"Title",{folderId:null});
  expect(update).toHaveBeenCalledWith("n",expect.objectContaining({folderId:null,version:3}));
 });
});
