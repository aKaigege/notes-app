import { describe,expect,it,vi } from "vitest";
import { noteTitle, NoteService } from "./noteService";
import type { Note } from "../types/notes";

describe("note service",()=>{
 it("derives the title from the first non-empty line",()=>expect(noteTitle("\n  Project plan\nDetails")).toBe("Project plan"));
 it("falls back for an empty note",()=>expect(noteTitle("  \n")).toBe("Untitled"));
 it("sends a versioned patch through the repository",async()=>{const note={id:"1",folderId:null,title:"Old",contentJson:"{}",plainText:"",isPinned:false,createdAt:"",updatedAt:"",deletedAt:null,version:3} satisfies Note;const update=vi.fn().mockResolvedValue({...note,version:4});const service=new NoteService({update} as never);await service.save(note,{type:"doc"},"New title");expect(update).toHaveBeenCalledWith("1",expect.objectContaining({title:"New title",version:3}));});
});
