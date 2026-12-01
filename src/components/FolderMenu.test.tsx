// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FolderMenu } from "./FolderMenu";
afterEach(cleanup);
it("escapes the scroll container and supports keyboard actions", () => {
  const close = vi.fn();
  render(<div className="folder-row"><button className="row-menu">Options</button><FolderMenu onClose={close}><button role="menuitem">Open</button><button role="menuitem">Rename</button></FolderMenu></div>);
  const popup = screen.getByRole("menu");
  expect(popup.parentElement).toBe(document.body);
  expect(screen.getByRole("menuitem", { name: "Open" })).toHaveFocus();
  fireEvent.keyDown(popup, { key: "ArrowDown" });
  expect(screen.getByRole("menuitem", { name: "Rename" })).toHaveFocus();
  fireEvent.keyDown(popup, { key: "Escape" });
  expect(screen.getByRole("button", { name: "Options" })).toHaveFocus();
  expect(close).toHaveBeenCalledOnce();
});
it("dismisses when the folder list scrolls or clicking outside", () => {
  const close = vi.fn();
  render(<div><button>Outside</button><div className="folder-row"><FolderMenu onClose={close}><button role="menuitem">Rename</button></FolderMenu></div></div>);
  fireEvent.scroll(window);
  expect(close).toHaveBeenCalledTimes(1);
  fireEvent.pointerDown(screen.getByRole("button", { name: "Outside" }));
  expect(close).toHaveBeenCalledTimes(2);
});
