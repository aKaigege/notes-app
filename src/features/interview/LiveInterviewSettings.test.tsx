// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveInterviewSettings, useLiveInterview } from "./LiveInterviewSettings";
import { liveInterviewRepository as repo, type CaptionEvent } from "../../repositories/liveInterviewRepository";

vi.mock("../../repositories/liveInterviewRepository", () => ({
  liveInterviewRepository: {
    start: vi.fn(),
    stop: vi.fn(),
    match: vi.fn(),
    present: vi.fn(),
    stream: vi.fn(),
    cancelAnswer: vi.fn(),
  },
}));

function Settings() {
  return <LiveInterviewSettings controls={useLiveInterview()} />;
}

let emit: (event: CaptionEvent) => void;

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(repo.start).mockImplementation(async (_locale, _project, _consent, _microphoneTest, callback) => {
    emit = (event) => { callback(event); };
    callback({ kind: "running", text: "" });
  });
  vi.mocked(repo.cancelAnswer).mockResolvedValue();
  vi.mocked(repo.present).mockResolvedValue();
});

afterEach(cleanup);

describe("live interview teleprompter", () => {
  it("renders interim captions, searches once on final, and waits for a candidate selection", async () => {
    vi.mocked(repo.match).mockResolvedValue({
      matched: true,
      candidates: [
        { id: "1", title: "First answer", preview: "First excerpt", score: 0.95 },
        { id: "2", title: "Second answer", preview: "Second excerpt", score: 0.85 },
        { id: "3", title: "Third answer", preview: "Third excerpt", score: 0.72 },
      ],
    });
    render(<Settings />);
    const start = screen.getByRole("button", { name: "Start meeting captions" }) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Google Cloud project ID" }), { target: { value: "demo-project" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Allow sending the selected app audio/ }));
    fireEvent.click(start);
    await screen.findByText("Listening to the meeting app");
    expect(repo.start).toHaveBeenCalledWith("ja-JP", "demo-project", true, false, expect.any(Function));
    act(() => emit({ kind: "interim", text: "What was…" }));
    expect(repo.present).toHaveBeenCalledWith("caption", expect.objectContaining({ interim: "What was…" }));
    expect(repo.match).not.toHaveBeenCalled();

    act(() => emit({ kind: "final", text: "もしもし、聞こえますか？" }));
    expect(repo.present).toHaveBeenCalledWith("caption", expect.objectContaining({ final: "もしもし、聞こえますか？" }));
    expect(repo.match).not.toHaveBeenCalled();
    expect(repo.stream).not.toHaveBeenCalled();

    act(() => emit({ kind: "final", text: "What was your role?" }));
    await waitFor(() => expect(repo.present).toHaveBeenCalledWith("choices", { expiresAt: expect.any(Number), candidates: [
      { id: "1", title: "First answer", preview: "First excerpt", score: 0.95 },
      { id: "2", title: "Second answer", preview: "Second excerpt", score: 0.85 },
      { id: "3", title: "Third answer", preview: "Third excerpt", score: 0.72 },
    ] }));
    expect(screen.queryByRole("button", { name: "First answer" })).toBeNull();
    expect(repo.match).toHaveBeenCalledTimes(1);
    expect(repo.stream).not.toHaveBeenCalled();
  });

  it("streams a low-match answer after consent and ignores deltas after Stop", async () => {
    vi.mocked(repo.match).mockResolvedValue({ matched: false, candidates: [] });
    vi.mocked(repo.stop).mockResolvedValue();
    let delta: (text: string) => void = () => {};
    let complete: () => void = () => {};
    vi.mocked(repo.stream).mockImplementation((_text, _consent, callback) => {
      delta = callback;
      return new Promise((resolve) => { complete = () => resolve(true); });
    });
    render(<Settings />);
    const start = screen.getByRole("button", { name: "Start meeting captions" }) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Google Cloud project ID" }), { target: { value: "demo-project" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Allow sending the selected app audio/ }));
    fireEvent.click(start);
    await screen.findByText("Listening to the meeting app");
    act(() => emit({ kind: "final", text: "What is a closure?" }));
    await screen.findByText("No strong local match");
    expect(repo.stream).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("checkbox", { name: /send low-match final transcripts to Gemini/ }));
    act(() => emit({ kind: "final", text: "What is dependency injection?" }));
    await waitFor(() => expect(repo.stream).toHaveBeenCalledWith("What is dependency injection?", true, expect.any(Function)));
    act(() => delta("A dependency is supplied"));
    expect(repo.present).toHaveBeenCalledWith("script", { title: "Gemini draft", text: "A dependency is supplied" });

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await act(async () => { delta(" unexpectedly."); complete(); });
    expect(repo.present).not.toHaveBeenCalledWith("script", expect.objectContaining({ text: expect.stringContaining("unexpectedly") }));
    expect(repo.stop).toHaveBeenCalledTimes(1);
  });
  it("starts a microphone-only test and stops it when audio consent is withdrawn", async () => {
    vi.mocked(repo.stop).mockResolvedValue();
    render(<Settings />);
    const microphone = screen.getByRole("button", { name: "Use microphone to test" }) as HTMLButtonElement;
    expect(microphone.disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Google Cloud project ID" }), { target: { value: "demo-project" } });
    const consent = screen.getByRole("checkbox", { name: /Allow sending the selected app audio/ });
    fireEvent.click(consent);
    fireEvent.click(microphone);
    await screen.findByText("Listening to your microphone");
    expect(repo.start).toHaveBeenCalledWith("ja-JP", "demo-project", true, true, expect.any(Function));
    expect(screen.queryByRole("button", { name: "Start meeting captions" })).toBeNull();
    fireEvent.click(consent);
    expect(repo.stop).toHaveBeenCalledOnce();
  });
  it("shows no new script when Gemini classifies the final as background", async () => {
    vi.mocked(repo.match).mockResolvedValue({ matched: false, candidates: [] });
    vi.mocked(repo.stream).mockResolvedValue(false);
    render(<Settings />);
    fireEvent.change(screen.getByRole("textbox", { name: "Google Cloud project ID" }), { target: { value: "demo-project" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Allow sending the selected app audio/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /send low-match final transcripts to Gemini/ }));
    fireEvent.click(screen.getByRole("button", { name: "Start meeting captions" }));
    await screen.findByText("Listening to the meeting app");
    act(() => emit({ kind: "final", text: "Our team works across three cities." }));
    expect(await screen.findByText("No clear request detected")).toBeTruthy();
    expect(repo.present).not.toHaveBeenCalledWith("script", expect.any(Object));
  });

});
