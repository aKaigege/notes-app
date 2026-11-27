// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const native = vi.hoisted(() => ({ isAlwaysOnTop: vi.fn(), setAlwaysOnTop: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => native }));
vi.mock("../../i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
import { StickyTopButton } from "./StickyTopButton";
beforeEach(() => { vi.resetAllMocks(); native.isAlwaysOnTop.mockResolvedValue(false); native.setAlwaysOnTop.mockResolvedValue(undefined); });
afterEach(cleanup);
describe("Sticky window level control", () => {
  it("lets users pin and unpin with visible pressed feedback", async () => {
    render(<StickyTopButton />);
    const button = screen.getByRole("button", { name: "stickyKeepOnTop" });
    await waitFor(() => expect(button).toBeEnabled());
    expect(button).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAttribute("aria-pressed", "true"));
    expect(native.setAlwaysOnTop).toHaveBeenLastCalledWith(true);
    native.isAlwaysOnTop.mockResolvedValue(true);
    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAttribute("aria-pressed", "false"));
    expect(native.setAlwaysOnTop).toHaveBeenLastCalledWith(false);
  });
  it("reads the actual level of an already open window", async () => {
    native.isAlwaysOnTop.mockResolvedValue(true);
    render(<StickyTopButton />);
    await waitFor(() => expect(screen.getByRole("button")).toHaveAttribute("aria-pressed", "true"));
  });
  it("reports native failures without falsely showing a pinned state", async () => {
    native.setAlwaysOnTop.mockRejectedValue(new Error("denied"));
    render(<StickyTopButton />);
    const button = screen.getByRole("button");
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent("stickyTopError");
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(button).toBeEnabled();
  });
});
