// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const ai = vi.hoisted(() => ({ getSettings: vi.fn(), generate: vi.fn(), saveSettings: vi.fn(), removeKey: vi.fn() }));
vi.mock("../../repositories/aiRepository", () => ({ aiRepository: ai }));
import { MetadataDialog } from "./MetadataDialog";
import { NoteMetadataService } from "../../services/noteMetadataService";
import type { NoteMetadata } from "../../types/metadata";
const metadata: NoteMetadata = { noteId: "n", fields: { keywords: [], triggerQuestions: [], tags: [], searchEnabled: true }, version: 0, updatedAt: null };
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: vi.fn(function (this: HTMLDialogElement) { this.open = true; }) });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: vi.fn(function (this: HTMLDialogElement) { this.open = false; }) });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function setup() {
  const repository = { getMetadata: vi.fn().mockResolvedValue(metadata), updateMetadata: vi.fn().mockResolvedValue({ ...metadata, version: 1 }) };
  const close = vi.fn();
  const service = new NoteMetadataService(repository);
  return { repository, close, service };
}
describe("Metadata dialog", () => {
  it("loads empty metadata, accepts fields and saves separately from content", async () => {
    const { repository, close, service } = setup();
    render(<MetadataDialog noteId="n" title="My note" onClose={close} service={service} />);
    const keywords = await screen.findByLabelText("Keywords");
    expect(screen.queryByLabelText("Content language")).not.toBeInTheDocument();
    fireEvent.change(keywords, { target: { value: "React, React\nDify" } });
    fireEvent.change(screen.getByLabelText("Trigger questions"), { target: { value: "Why change jobs?\n転職理由は？" } });
    fireEvent.click(screen.getByLabelText("Include in future semantic search"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(repository.updateMetadata).toHaveBeenCalledWith("n", expect.objectContaining({ keywords: ["React", "Dify"], triggerQuestions: ["Why change jobs?", "転職理由は？"], searchEnabled: false }), 0);
  });
  it("requires Save after generation and preserves the user's search exclusion", async () => {
    const { repository, close, service } = setup();
    repository.getMetadata.mockResolvedValue({ ...metadata, fields: { ...metadata.fields, searchEnabled: false } });
    ai.getSettings.mockResolvedValue({ config: { provider: "apple", googleModel: "gemini", openaiModel: "gpt" }, googleKeySaved: false, openaiKeySaved: false, apple: { available: true, reason: "" } });
    ai.generate.mockResolvedValue({ keywords: ["Travel"], triggerQuestions: ["Where to go?"], tags: ["Life"], searchEnabled: true });
    render(<MetadataDialog noteId="n" title="My note" onClose={close} service={service} getSource={() => ({ title: "Current title", text: "Unsaved editor content" })} />);
    await screen.findByLabelText("Keywords");
    fireEvent.click(screen.getByRole("button", { name: "Auto-generate Metadata" }));
    fireEvent.click(await screen.findByRole("button", { name: "Generate draft" }));
    await screen.findByText("Draft filled in. Review it, then click Save.");
    expect(screen.getByLabelText("Keywords")).toHaveValue("Travel");
    expect(screen.getByLabelText("Include in future semantic search")).not.toBeChecked();
    expect(repository.updateMetadata).not.toHaveBeenCalled();
    expect(ai.generate).toHaveBeenCalledWith("n", { title: "Current title", text: "Unsaved editor content" }, "apple");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(repository.updateMetadata).toHaveBeenCalledWith("n", expect.objectContaining({ keywords: ["Travel"], searchEnabled: false }), 0));
  });
  it("keeps a draft visible after a conflict", async () => {
    const { repository, close, service } = setup();
    repository.updateMetadata.mockRejectedValue(new Error("Metadata changed in another window"));
    render(<MetadataDialog noteId="n" title="My note" onClose={close} service={service} />);
    fireEvent.change(await screen.findByLabelText("Keywords"), { target: { value: "My draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("another window");
    expect(screen.getByLabelText("Keywords")).toHaveValue("My draft");
    expect(close).not.toHaveBeenCalled();
  });
  it("shows a retryable loading failure and supports Escape without saving", async () => {
    const { repository, close, service } = setup();
    repository.getMetadata.mockRejectedValueOnce(new Error("Database unavailable"));
    render(<MetadataDialog noteId="n" title="My note" onClose={close} service={service} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Database unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Reload saved metadata" }));
    await screen.findByLabelText("Keywords");
    fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
    expect(close).toHaveBeenCalledOnce();
    expect(repository.updateMetadata).not.toHaveBeenCalled();
  });
});
