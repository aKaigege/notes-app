// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AIModelOption } from "../../types/ai";
const repo = vi.hoisted(() => ({ listModels: vi.fn() }));
vi.mock("../../repositories/aiRepository", () => ({ aiRepository: repo }));
import { AIModelSelect } from "./AIModelSelect";
beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);
describe("model selection", () => {
  it("hides models when no key exists", () => {
    render(<AIModelSelect provider="openai" value="old-model" onChange={() => {}} hasSavedKey={false} apiKey="" />);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(repo.listModels).not.toHaveBeenCalled();
  });
  it("fetches with an entered key only on Refresh and lets the user select the result", async () => {
    repo.listModels.mockResolvedValue([{ id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen" }]);
    const change = vi.fn();
    render(<AIModelSelect provider="google" value="gemini-3.5-flash-lite" onChange={change} hasSavedKey={false} apiKey="draft-key" />);
    expect(repo.listModels).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Refresh online" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Online model list"));
    expect(repo.listModels).toHaveBeenCalledWith("google", "draft-key");
    expect(screen.getByRole("combobox")).toHaveValue("");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "gemini-4-hydrogen" } });
    expect(change).toHaveBeenCalledWith("gemini-4-hydrogen");
  });
  it("shows an error without local models when a saved key cannot fetch online", async () => {
    repo.listModels.mockRejectedValue(new Error("HTTP 401"));
    render(<AIModelSelect provider="openai" value="gpt-6-luna" onChange={() => {}} hasSavedKey apiKey="" />);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Unable to fetch models"));
    expect(screen.getByRole("combobox")).toBeDisabled();
    expect(screen.getAllByRole("option")).toHaveLength(1);
  });
  it("hides models again when a draft key is cleared", () => {
    const { rerender } = render(<AIModelSelect provider="kimi" value="" onChange={() => {}} hasSavedKey={false} apiKey="draft-key" />);
    expect(screen.getByRole("combobox")).toBeInTheDocument();
    rerender(<AIModelSelect provider="kimi" value="" onChange={() => {}} hasSavedKey={false} apiKey="" />);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(repo.listModels).not.toHaveBeenCalled();
  });
  it("ignores responses for a previous provider", async () => {
    let finish!: (models: AIModelOption[]) => void;
    repo.listModels.mockImplementationOnce(() => new Promise<AIModelOption[]>((resolve) => { finish = resolve; }))
      .mockResolvedValue([{ id: "gpt-6-luna", label: "GPT-6 Luna" }]);
    const { rerender } = render(<AIModelSelect key="google" provider="google" value="gemini-3.8-flash" onChange={() => {}} hasSavedKey apiKey="" />);
    rerender(<AIModelSelect key="openai" provider="openai" value="gpt-6-luna" onChange={() => {}} hasSavedKey apiKey="" />);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Online model list"));
    await act(async () => { finish([{ id: "gemini-4-hydrogen", label: "Old Google response" }]); });
    expect(screen.queryByRole("option", { name: "Old Google response" })).not.toBeInTheDocument();
  });
});
