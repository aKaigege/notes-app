// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Note } from "./types/notes";
const mocks = vi.hoisted(() => ({
  bootstrap: vi.fn(), list: vi.fn(), reorderNotes: vi.fn(), reorderFolders: vi.fn(),
  prepareSticky: vi.fn(), captureStickyDrop: vi.fn(), dropSticky: vi.fn(),
}));
vi.mock("./repositories/noteRepository", () => ({ tauriNoteRepository: mocks }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => {}) }));
vi.mock("./features/editor/NoteEditor", () => ({ NoteEditor: () => null }));
vi.mock("./features/settings/AppearancePanel", () => ({ AppearancePanel: () => null }));
import App from "./App";
const notes = ["Alpha", "Beta"].map((title, i) => ({
  id: String(i), title, folderId: null, contentJson: "{}", plainText: title,
  isPinned: false, createdAt: "2026-11-15T00:00:00Z", updatedAt: "2026-11-15T00:00:00Z", deletedAt: null, version: 1,
} satisfies Note));
const transfer = () => ({ setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: "", dropEffect: "" });
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  mocks.bootstrap.mockResolvedValue({ folders: [{ id: "f1", name: "Work", sortOrder: 0 }, { id: "f2", name: "Home", sortOrder: 1 }], notes });
  mocks.list.mockResolvedValue(notes);
  mocks.reorderNotes.mockResolvedValue(undefined);
  mocks.reorderFolders.mockResolvedValue(undefined);
  mocks.prepareSticky.mockResolvedValue(undefined);
  // An accepted internal drop must suppress Sticky creation even if native coordinates are stale.
  mocks.captureStickyDrop.mockResolvedValue({ x: 2000, y: 100 });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const ready = async () => { render(<App />); await screen.findByRole("button", { name: /Alpha/ }); };
describe("Notes drag routing", () => {
  it("saves an internal note reorder and never creates a Sticky", async () => {
    await ready();
    const source = screen.getByRole("button", { name: /Beta/ });
    const target = screen.getByRole("button", { name: /Alpha/ });
    const dataTransfer = transfer();
    fireEvent.dragStart(source, { dataTransfer });
    fireEvent.dragOver(target, { dataTransfer, clientY: 0 });
    fireEvent.drop(target, { dataTransfer, clientY: 0 });
    fireEvent.dragEnd(source, { dataTransfer });
    await waitFor(() => expect(mocks.reorderNotes).toHaveBeenCalledWith("", ["1", "0"]));
    await waitFor(() => expect(mocks.captureStickyDrop).toHaveBeenCalled());
    expect(mocks.dropSticky).not.toHaveBeenCalled();
  });
  it("persists folder drag order", async () => {
    await ready();
    const source = screen.getByRole("button", { name: "Home" });
    const target = screen.getByRole("button", { name: "Work" });
    const dataTransfer = transfer();
    fireEvent.dragStart(source, { dataTransfer });
    fireEvent.drop(target, { dataTransfer, clientY: 0 });
    fireEvent.dragEnd(source, { dataTransfer });
    await waitFor(() => expect(mocks.reorderFolders).toHaveBeenCalledWith(["f2", "f1"]));
  });
  it("ignores a drop on blank space inside Notes", async () => {
    await ready();
    const source = screen.getByRole("button", { name: /Alpha/ });
    const dataTransfer = transfer();
    fireEvent.dragStart(source, { dataTransfer });
    fireEvent.drop(screen.getByRole("main"), { dataTransfer });
    fireEvent.dragEnd(source, { dataTransfer });
    await waitFor(() => expect(mocks.captureStickyDrop).toHaveBeenCalled());
    expect(mocks.dropSticky).not.toHaveBeenCalled();
    expect(mocks.reorderNotes).not.toHaveBeenCalled();
  });
  it("does not create a Sticky when the native release is inside the window", async () => {
    mocks.captureStickyDrop.mockResolvedValue(null);
    await ready();
    const source = screen.getByRole("button", { name: /Alpha/ });
    const dataTransfer = transfer();
    fireEvent.dragStart(source, { dataTransfer });
    fireEvent.dragEnd(source, { dataTransfer });
    await waitFor(() => expect(mocks.captureStickyDrop).toHaveBeenCalled());
    expect(mocks.dropSticky).not.toHaveBeenCalled();
  });
  it("creates a Sticky only for a release outside the main window", async () => {
    await ready();
    const source = screen.getByRole("button", { name: /Alpha/ });
    const dataTransfer = transfer();
    fireEvent.dragStart(source, { dataTransfer });
    fireEvent.dragEnd(source, { dataTransfer });
    await waitFor(() => expect(mocks.dropSticky).toHaveBeenCalledWith("0", { x: 2000, y: 100 }));
  });
});
