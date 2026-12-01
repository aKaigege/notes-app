// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
vi.mock("../../repositories/aiRepository",()=>({aiRepository:{listModels:vi.fn().mockResolvedValue([{id:"gemini-3.5-flash-lite",label:"Flash Lite"},{id:"gemini-4-carbon",label:"Carbon"},{id:"gemini-4-hydrogen",label:"Hydrogen"}])}}));
import {InterviewReplay} from "./InterviewReplay";
afterEach(cleanup);
it("shows online models, examples and requires consent before replay",async()=>{
 const {container}=render(<InterviewReplay hasGoogleKey embeddingAllowed defaultModel="gemini-4-carbon"/>);
 const details=container.querySelector("details")!;details.open=true;fireEvent(details,new Event("toggle"));
 expect(await screen.findByLabelText("Intent model (online list)")).toHaveValue("gemini-3.5-flash-lite");
 expect(screen.getByRole("button",{name:"Auto replay"})).toBeDisabled();
 fireEvent.click(screen.getByRole("checkbox"));expect(screen.getByRole("button",{name:"Auto replay"})).toBeEnabled();
 expect(screen.getByText(/no audio or ASR latency/)).toBeInTheDocument();
});
