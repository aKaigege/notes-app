// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DeleteNoteDialog } from "./DeleteNoteDialog";
import type { Note } from "../types/notes";
const note = {
  id: "n1",
  folderId: null,
  title: "Draft",
  contentJson: "{}",
  plainText: "",
  isPinned: false,
  createdAt: "",
  updatedAt: "",
  deletedAt: "2026-01-01",
  version: 1,
} satisfies Note;
describe("DeleteNoteDialog", () => {
  it("requires explicit permanent-delete confirmation", () => {
    const confirm = vi.fn();
    render(
      <DeleteNoteDialog
        note={note}
        busy={false}
        onClose={() => {}}
        onConfirm={confirm}
      />,
    );
    expect(screen.getByText(/cannot be undone/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete Permanently" }));
    expect(confirm).toHaveBeenCalledOnce();
  });
});
