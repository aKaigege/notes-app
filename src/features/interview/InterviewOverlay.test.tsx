// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { InterviewOverlay } from "./InterviewOverlay";
import { liveInterviewRepository as repo } from "../../repositories/liveInterviewRepository";

vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ listen: async () => () => {} }),
}));
vi.mock("../../repositories/liveInterviewRepository", () => ({
  liveInterviewRepository: { overlay: vi.fn(), choose: vi.fn() },
}));

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

it("renders only transcript text in the caption window", async () => {
  history.replaceState(null, "", "?kind=caption");
  vi.mocked(repo.overlay).mockResolvedValue({ final: "Final transcript", interim: "", empty: "Waiting" });
  render(<InterviewOverlay />);
  expect(await screen.findByText("Final transcript")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
});

it("presents three expanded stickers with previews and hides them after five seconds", async () => {
  history.replaceState(null, "", "?kind=choices");
  vi.useFakeTimers();
  try {
    vi.mocked(repo.overlay).mockResolvedValue({
      candidates: [
        { id: "a", title: "First match", preview: "First excerpt", score: 0.92 },
        { id: "b", title: "Second match", preview: "Second excerpt", score: 0.8 },
        { id: "c", title: "Third match", preview: "Third excerpt", score: 0.7 },
      ],
      expiresAt: Date.now() + 5000,
    });
    vi.mocked(repo.choose).mockResolvedValue();
    await act(async () => { render(<InterviewOverlay />); });
    const choice = screen.getByRole("button", { name: "Second match" });
    expect(screen.getAllByRole("button")).toHaveLength(3);
    expect(choice.classList.contains("sticky-shell")).toBe(true);
    expect(screen.getByText("Second excerpt")).toBeTruthy();
    expect(screen.getAllByText("5s")).toHaveLength(3);
    localStorage.setItem("notes.prompterFontSize", "32");
    localStorage.setItem("notes.prompterScrollMode", "voice");
    localStorage.setItem("notes.prompterSpeechLanguage", "ja");
    fireEvent.click(choice);
    expect(repo.choose).toHaveBeenCalledWith("b", expect.objectContaining({ fontSize: 32, voiceFollow: true, speechLocale: "ja" }));

    act(() => vi.advanceTimersByTime(4000));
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
