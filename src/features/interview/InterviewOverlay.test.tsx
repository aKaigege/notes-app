// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { InterviewOverlay } from "./InterviewOverlay";
import { liveInterviewRepository as repo } from "../../repositories/liveInterviewRepository";

const { startResizeDragging, eventListeners } = vi.hoisted(() => ({
  startResizeDragging: vi.fn(),
  eventListeners: new Map<string, (event: { payload: unknown }) => void>(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, callback: (event: { payload: unknown }) => void) => {
    eventListeners.set(name, callback);
    return () => { eventListeners.delete(name); };
  }),
}));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ listen: async () => () => {} }),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ close: vi.fn(), startResizeDragging }),
}));
vi.mock("../../repositories/liveInterviewRepository", () => ({
  liveInterviewRepository: {
    overlay: vi.fn(),
    choose: vi.fn(),
    closeCaption: vi.fn(),
    cancelFromOverlay: vi.fn(),
    openGeminiTeleprompter: vi.fn(),
  },
}));

beforeEach(() => {
  vi.resetAllMocks();
  eventListeners.clear();
  startResizeDragging.mockResolvedValue(undefined);
  localStorage.removeItem("notes.liveCaptionFontSize");
  localStorage.removeItem("notes.liveCaptionWidth");
  localStorage.removeItem("notes.liveCaptionHeight");
});
afterEach(cleanup);

it("renders transcript text with a close button and resize handle in the caption window", async () => {
  history.replaceState(null, "", "?kind=caption");
  vi.mocked(repo.overlay).mockResolvedValue({ final: "Final transcript", interim: "", empty: "Waiting" });
  vi.mocked(repo.closeCaption).mockResolvedValue();
  const { container } = render(<InterviewOverlay />);
  expect(await screen.findByText("Final transcript")).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull();

  const close = screen.getByRole("button", { name: "Close" });
  fireEvent.click(close);
  expect(repo.closeCaption).toHaveBeenCalledOnce();

  const resize = container.querySelector(".live-caption-resize");
  expect(resize).toBeTruthy();
  fireEvent.mouseDown(resize!, { button: 0 });
  expect(startResizeDragging).toHaveBeenCalledWith("SouthEast");

  const shell = container.querySelector(".live-caption-shell") as HTMLElement;
  expect(shell.style.getPropertyValue("--live-caption-font-size")).toBe("19px");
  act(() => {
    eventListeners.get("appearance:live-caption-font-size")?.({ payload: 24 });
  });
  expect(shell.style.getPropertyValue("--live-caption-font-size")).toBe("24px");
});

it("presents three expanded stickers with previews and hides them after ten seconds", async () => {
  history.replaceState(null, "", "?kind=choices");
  vi.useFakeTimers();
  try {
    vi.mocked(repo.overlay).mockResolvedValue({
      candidates: [
        { id: "a", title: "First match", preview: "First excerpt", score: 0.92 },
        { id: "b", title: "Second match", preview: "Second excerpt", score: 0.8 },
        { id: "c", title: "Third match", preview: "Third excerpt", score: 0.7 },
      ],
      expiresAt: Date.now() + 10_000,
    });
    vi.mocked(repo.choose).mockResolvedValue();
    await act(async () => { render(<InterviewOverlay />); });
    const choice = screen.getByRole("button", { name: "Second match" });
    expect(screen.getAllByRole("button")).toHaveLength(3);
    expect(choice.classList.contains("sticky-shell")).toBe(true);
    expect(screen.getByText("Second excerpt")).toBeTruthy();
    expect(screen.getAllByText("10s")).toHaveLength(3);
    localStorage.setItem("notes.prompterFontSize", "32");
    localStorage.setItem("notes.prompterScrollMode", "voice");
    localStorage.setItem("notes.prompterSpeechLanguage", "ja");
    fireEvent.click(choice);
    expect(repo.choose).toHaveBeenCalledWith("b", expect.objectContaining({ fontSize: 32, voiceFollow: true, speechLocale: "ja" }));

    act(() => vi.advanceTimersByTime(9000));
    expect(screen.getAllByText("1s")).toHaveLength(3);
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.queryByRole("button")).toBeNull();
  } finally {
    localStorage.removeItem("notes.prompterFontSize");
    localStorage.removeItem("notes.prompterScrollMode");
    localStorage.removeItem("notes.prompterSpeechLanguage");
    vi.useRealTimers();
  }
});

it("shows the Gemini classifying card with a Cancel button in the top-center choices overlay", async () => {
  history.replaceState(null, "", "?kind=choices");
  vi.mocked(repo.overlay).mockResolvedValue({
    candidates: [],
    expiresAt: null,
    pending: { status: "Checking whether this is an interview question…", streaming: true },
  });
  vi.mocked(repo.cancelFromOverlay).mockResolvedValue();
  render(<InterviewOverlay />);
  expect(await screen.findByText("Checking whether this is an interview question…")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(repo.cancelFromOverlay).toHaveBeenCalledOnce();
});

it("streams Gemini reply text above local candidates and opens the teleprompter on click", async () => {
  history.replaceState(null, "", "?kind=choices");
  vi.mocked(repo.overlay).mockResolvedValue({
    candidates: [{ id: "a", title: "Local answer", preview: "Local excerpt", score: 0.62 }],
    expiresAt: Date.now() + 10_000,
    pending: { status: "Generating with Gemini…", title: "Gemini draft", text: "Direct answer first.", streaming: true },
  });
  vi.mocked(repo.openGeminiTeleprompter).mockResolvedValue();
  const { container } = render(<InterviewOverlay />);
  expect(await screen.findByText("Direct answer first.")).toBeTruthy();
  const listChildren = Array.from(container.querySelector(".live-choice-list")!.children);
  expect(listChildren[0].classList.contains("live-pending")).toBe(true);
  expect(listChildren[1].classList.contains("live-choice")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Gemini draft" }));
  expect(repo.openGeminiTeleprompter).toHaveBeenCalledWith(expect.objectContaining({ fontSize: expect.any(Number) }));
});
