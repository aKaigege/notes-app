// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent,render,screen } from "@testing-library/react";
import { describe,expect,it,vi } from "vitest";
import { FolderDialog } from "./FolderDialog";

describe("FolderDialog",()=>{
 it("submits a trimmed new folder name",()=>{const submit=vi.fn();render(<FolderDialog state={{kind:"create"}} busy={false} onClose={()=>{}} onSubmit={submit}/>);fireEvent.change(screen.getByLabelText("Folder name"),{target:{value:"  Projects  "}});fireEvent.click(screen.getByRole("button",{name:"Save"}));expect(submit).toHaveBeenCalledWith("Projects")});
 it("explains that folder notes move to recently deleted",()=>{const submit=vi.fn();render(<FolderDialog state={{kind:"delete",folder:{id:"1",name:"Work",sortOrder:1}}} busy={false} onClose={()=>{}} onSubmit={submit}/>);expect(screen.getByText(/Recently Deleted/)).toBeInTheDocument();fireEvent.click(screen.getByRole("button",{name:"Delete"}));expect(submit).toHaveBeenCalledOnce()});
});
