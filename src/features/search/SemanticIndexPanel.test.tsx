// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
const repo=vi.hoisted(()=>({status:vi.fn(),search:vi.fn(),rebuild:vi.fn(),cancel:vi.fn()}));
vi.mock("../../repositories/semanticRepository",()=>({semanticRepository:repo}));
vi.mock("@tauri-apps/api/event",()=>({listen:() => Promise.resolve(() => {})}));
import {SemanticIndexPanel} from "./SemanticIndexPanel";
beforeEach(()=>{vi.resetAllMocks();repo.status.mockResolvedValue({model:"gemini-embedding-2",dimensions:768,eligible:10,indexed:8,entries:50,stale:2,busy:false});});
afterEach(cleanup);
it("requires saved embedding consent and does not send an unauthorized query",async()=>{
 render(<SemanticIndexPanel allowed={false} hasGoogleKey/>);await screen.findByText(/Indexed 8\/10/);
 fireEvent.change(screen.getByLabelText("Question to match"),{target:{value:"Why this company?"}});
 expect(screen.getByRole("button",{name:"Find prepared answers"})).toBeDisabled();expect(repo.search).not.toHaveBeenCalled();
});
it("shows candidates and similarity without presenting it as confidence",async()=>{
 repo.search.mockResolvedValue([{noteId:"n",title:"Motivation",preview:"My answer",matchedText:"Why us?",score:0.8}]);
 render(<SemanticIndexPanel allowed hasGoogleKey/>);await screen.findByText(/Indexed 8\/10/);
 fireEvent.change(screen.getByLabelText("Question to match"),{target:{value:"Why this company?"}});
 fireEvent.click(screen.getByRole("button",{name:"Find prepared answers"}));
 await screen.findByText("Motivation");expect(repo.search).toHaveBeenCalledWith("Why this company?");expect(screen.getByText(/not a probability/)).toBeInTheDocument();
});
it("surfaces build errors and permits retry",async()=>{
 repo.rebuild.mockRejectedValue(new Error("Google Embedding HTTP 429"));render(<SemanticIndexPanel allowed hasGoogleKey/>);
 await screen.findByText(/Indexed 8\/10/);fireEvent.click(screen.getByRole("button",{name:"Update index"}));
 expect(await screen.findByRole("alert")).toHaveTextContent("429");await waitFor(()=>expect(screen.getByRole("button",{name:"Update index"})).toBeEnabled());
});

it("distinguishes saved key, unsaved consent and missing key",async()=>{
 const {rerender}=render(<SemanticIndexPanel allowed={false} hasGoogleKey consentPending/>);
 await screen.findByText(/Google Key saved/);expect(screen.getByText(/checked but not saved/)).toBeInTheDocument();
 rerender(<SemanticIndexPanel allowed hasGoogleKey={false}/>);
 expect(screen.getByText(/No saved Google Key/)).toBeInTheDocument();expect(screen.getByRole("button",{name:"Update index"})).toBeDisabled();
});

it("enables search immediately after consent is saved, keeping the typed question",async()=>{
 const save=vi.fn();const {rerender}=render(<SemanticIndexPanel allowed={false} hasGoogleKey consentPending onSaveConsent={save}/>);
 await screen.findByText(/Indexed 8\/10/);
 fireEvent.change(screen.getByLabelText("Question to match"),{target:{value:"転職活動を行っている理由"}});
 expect(screen.getByRole("button",{name:"Find prepared answers"})).toBeDisabled();
 fireEvent.click(screen.getByRole("button",{name:"Save consent and enable"}));expect(save).toHaveBeenCalledOnce();
 rerender(<SemanticIndexPanel allowed hasGoogleKey onSaveConsent={save}/>);
 expect(screen.getByLabelText("Question to match")).toHaveValue("転職活動を行っている理由");
 expect(screen.getByRole("button",{name:"Find prepared answers"})).toBeEnabled();
 expect(screen.queryByRole("button",{name:"Save consent and enable"})).not.toBeInTheDocument();
});
