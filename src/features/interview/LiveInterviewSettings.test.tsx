// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INTERVIEW_FRAGMENT_PAUSE_MS, INTERVIEW_QUESTION_PAUSE_MS } from "../../services/liveInterview";
import { LiveCaptionControls, useLiveInterview } from "./LiveInterviewSettings";
import { liveInterviewRepository as repo, type CaptionEvent } from "../../repositories/liveInterviewRepository";

const { eventListeners } = vi.hoisted(() => ({
  eventListeners: new Map<string, () => void>(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, callback: () => void) => {
    eventListeners.set(name, callback);
    return () => { eventListeners.delete(name); };
  }),
}));

vi.mock("../../repositories/liveInterviewRepository", () => ({
  liveInterviewRepository: {
    start: vi.fn(),
    stop: vi.fn(),
    match: vi.fn(),
    present: vi.fn(),
    presentTeleprompter: vi.fn(),
    stream: vi.fn(),
    cancelAnswer: vi.fn(),
    getSetup: vi.fn(),
  },
}));

function Controls() {
  return <LiveCaptionControls controls={useLiveInterview()} />;
}

let emit: (event: CaptionEvent) => void;

async function afterPause(callback: () => void, duration = INTERVIEW_QUESTION_PAUSE_MS) {
  vi.useFakeTimers();
  try {
    await act(async () => {
      callback();
      await vi.advanceTimersByTimeAsync(duration);
    });
  } finally {
    vi.useRealTimers();
  }
}

beforeEach(() => {
  vi.resetAllMocks();
  eventListeners.clear();
  vi.mocked(repo.start).mockImplementation(async (_locale, _project, _consent, _microphoneTest, callback) => {
    emit = (event) => { callback(event); };
    callback({ kind: "running", text: "" });
  });
  vi.mocked(repo.stop).mockResolvedValue();
  vi.mocked(repo.cancelAnswer).mockResolvedValue();
  vi.mocked(repo.present).mockResolvedValue();
  vi.mocked(repo.presentTeleprompter).mockResolvedValue(true);
  vi.mocked(repo.getSetup).mockResolvedValue({
    projectId: "demo-project",
    audioConsent: true,
    geminiConsent: false,
  });
});

afterEach(cleanup);

describe("live interview teleprompter", () => {
  it("disables controls with a setup hint until configured in AI settings", async () => {
    vi.mocked(repo.getSetup).mockResolvedValue({
      projectId: null,
      audioConsent: false,
      geminiConsent: false,
    });
    render(<Controls />);
    expect(await screen.findByText(/Configure Google Cloud project ID/)).toBeTruthy();
    expect((screen.getByRole("combobox", { name: "Caption language" }) as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Start meeting captions" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Use microphone to test" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("renders interim captions, searches once on final, and waits for a candidate selection", async () => {
    vi.mocked(repo.match).mockResolvedValue({
      matched: true,
      candidates: [
        { id: "1", title: "First answer", preview: "First excerpt", score: 0.95 },
        { id: "2", title: "Second answer", preview: "Second excerpt", score: 0.85 },
        { id: "3", title: "Third answer", preview: "Third excerpt", score: 0.72 },
      ],
    });
    render(<Controls />);
    const start = screen.getByRole("button", { name: "Start meeting captions" }) as HTMLButtonElement;
    await waitFor(() => expect(start.disabled).toBe(false));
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

    await afterPause(() => emit({ kind: "final", text: "What was your role?" }));
    await waitFor(() => expect(repo.present).toHaveBeenCalledWith("choices", {
      expiresAt: expect.any(Number),
      pending: null,
      candidates: [
        { id: "1", title: "First answer", preview: "First excerpt", score: 0.95 },
        { id: "2", title: "Second answer", preview: "Second excerpt", score: 0.85 },
        { id: "3", title: "Third answer", preview: "Third excerpt", score: 0.72 },
      ],
    }));
    expect(screen.queryByRole("button", { name: "First answer" })).toBeNull();
    expect(repo.match).toHaveBeenCalledTimes(1);
    expect(repo.stream).not.toHaveBeenCalled();
  });

  it("streams a low-match answer when Gemini consent is enabled in AI settings and ignores deltas after Stop", async () => {
    vi.mocked(repo.match).mockResolvedValue({ matched: false, candidates: [] });
    let delta: (text: string) => void = () => {};
    let complete: () => void = () => {};
    vi.mocked(repo.stream).mockImplementation((_text, _consent, callback) => {
      delta = callback;
      return new Promise((resolve) => { complete = () => resolve(true); });
    });
    render(<Controls />);
    const start = screen.getByRole("button", { name: "Start meeting captions" }) as HTMLButtonElement;
    await waitFor(() => expect(start.disabled).toBe(false));
    fireEvent.click(start);
    await screen.findByText("Listening to the meeting app");

    await afterPause(() => emit({ kind: "final", text: "What is a closure?" }));
    await screen.findByText("No strong local match");
    expect(repo.stream).not.toHaveBeenCalled();

    vi.mocked(repo.getSetup).mockResolvedValue({
      projectId: "demo-project",
      audioConsent: true,
      geminiConsent: true,
    });
    act(() => { dispatchEvent(new Event("ai:settings-changed")); });
    await waitFor(() => expect(repo.getSetup).toHaveBeenCalledTimes(2));

    await afterPause(() => emit({ kind: "final", text: "What is dependency injection?" }));
    await waitFor(() => expect(repo.present).toHaveBeenCalledWith("choices", {
      candidates: [],
      expiresAt: null,
      pending: { status: "Checking whether this is an interview question…", streaming: true },
    }));
    await waitFor(() => expect(repo.stream).toHaveBeenCalledWith("What is dependency injection?", true, expect.any(Function), expect.any(Function), expect.any(Function)));
    act(() => delta("A dependency is supplied"));
    expect(repo.present).toHaveBeenCalledWith("choices", {
      candidates: [],
      expiresAt: null,
      pending: { status: "Generating with Gemini…", title: "Gemini draft", text: "A dependency is supplied", streaming: true },
    });
    expect(repo.presentTeleprompter).not.toHaveBeenCalled();

    // Once the user clicks the top-center card, remaining deltas stream into the teleprompter.
    act(() => { eventListeners.get("live-interview:gemini-opened")?.(); });
    await waitFor(() => expect(repo.presentTeleprompter).toHaveBeenCalledWith("Gemini draft", "A dependency is supplied", expect.any(Object), false, false));

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await act(async () => { delta(" unexpectedly."); complete(); });
    expect(repo.presentTeleprompter).not.toHaveBeenCalledWith("Gemini draft", expect.stringContaining("unexpectedly"), expect.any(Object), expect.any(Boolean), expect.any(Boolean));
    expect(repo.stop).toHaveBeenCalledTimes(1);
  });

  it("starts a microphone-only test and stops when consent is withdrawn or caption window closes", async () => {
    render(<Controls />);
    const microphone = screen.getByRole("button", { name: "Use microphone to test" }) as HTMLButtonElement;
    await waitFor(() => expect(microphone.disabled).toBe(false));
    fireEvent.click(microphone);
    await screen.findByText("Listening to your microphone");
    expect(repo.start).toHaveBeenCalledWith("ja-JP", "demo-project", true, true, expect.any(Function));
    expect(screen.queryByRole("button", { name: "Start meeting captions" })).toBeNull();

    vi.mocked(repo.getSetup).mockResolvedValue({
      projectId: "demo-project",
      audioConsent: false,
      geminiConsent: false,
    });
    act(() => { dispatchEvent(new Event("ai:settings-changed")); });
    await waitFor(() => expect(repo.stop).toHaveBeenCalledOnce());
    expect(await screen.findByText(/Configure Google Cloud project ID/)).toBeTruthy();

    vi.mocked(repo.getSetup).mockResolvedValue({
      projectId: "demo-project",
      audioConsent: true,
      geminiConsent: false,
    });
    act(() => { dispatchEvent(new Event("ai:settings-changed")); });
    const startAgain = screen.getByRole("button", { name: "Start meeting captions" }) as HTMLButtonElement;
    await waitFor(() => expect(startAgain.disabled).toBe(false));
    fireEvent.click(startAgain);
    await screen.findByText("Listening to the meeting app");

    act(() => { eventListeners.get("live-interview:stopped")?.(); });
    await screen.findByRole("button", { name: "Start meeting captions" });
  });

  it("keeps background and incomplete finals out of retrieval and Gemini", async () => {
    vi.mocked(repo.getSetup).mockResolvedValue({
      projectId: "demo-project",
      audioConsent: true,
      geminiConsent: true,
    });
    vi.mocked(repo.match).mockResolvedValue({ matched: false, candidates: [] });
    vi.mocked(repo.stream).mockResolvedValue(false);
    render(<Controls />);
    const start = screen.getByRole("button", { name: "Start meeting captions" }) as HTMLButtonElement;
    await waitFor(() => expect(start.disabled).toBe(false));
    fireEvent.click(start);
    await screen.findByText("Listening to the meeting app");
    await afterPause(() => emit({ kind: "final", text: "Our team works across three cities." }), INTERVIEW_FRAGMENT_PAUSE_MS);
    expect(repo.match).not.toHaveBeenCalled();
    expect(repo.stream).not.toHaveBeenCalled();
    expect(repo.presentTeleprompter).not.toHaveBeenCalled();
  });

  it("also streams a Gemini answer into the teleprompter when the top local match score is below 0.80", async () => {
    vi.mocked(repo.getSetup).mockResolvedValue({
      projectId: "demo-project",
      audioConsent: true,
      geminiConsent: true,
    });
    vi.mocked(repo.match).mockResolvedValue({
      matched: true,
      fallback: true,
      candidates: [
        { id: "1", title: "Moderate match", preview: "Preview text", score: 0.62 },
      ],
    });
    vi.mocked(repo.stream).mockImplementation(async (_text, _consent, callback) => {
      callback("Generated fallback answer");
      return true;
    });
    render(<Controls />);
    const start = screen.getByRole("button", { name: "Start meeting captions" }) as HTMLButtonElement;
    await waitFor(() => expect(start.disabled).toBe(false));
    fireEvent.click(start);
    await screen.findByText("Listening to the meeting app");

    await afterPause(() => emit({ kind: "final", text: "How do you handle technical debt?" }));
    await waitFor(() => expect(repo.present).toHaveBeenCalledWith("choices", {
      expiresAt: expect.any(Number),
      pending: { status: "Checking whether this is an interview question…", streaming: true },
      candidates: [{ id: "1", title: "Moderate match", preview: "Preview text", score: 0.62 }],
    }));
    await waitFor(() => expect(repo.stream).toHaveBeenCalledWith("How do you handle technical debt?", true, expect.any(Function), expect.any(Function), expect.any(Function)));
    await waitFor(() => expect(repo.present).toHaveBeenCalledWith("choices", {
      expiresAt: expect.any(Number),
      pending: { status: "Generating with Gemini…", title: "Gemini draft", text: "Generated fallback answer", streaming: true },
      candidates: [{ id: "1", title: "Moderate match", preview: "Preview text", score: 0.62 }],
    }));
    await waitFor(() => expect(repo.present).toHaveBeenCalledWith("choices", {
      expiresAt: expect.any(Number),
      pending: { status: "", title: "Gemini draft", text: "Generated fallback answer", streaming: false },
      candidates: [{ id: "1", title: "Moderate match", preview: "Preview text", score: 0.62 }],
    }));
    expect(repo.presentTeleprompter).not.toHaveBeenCalled();
  });
  it("merges a split DI question and waits for the outstanding interim to become final", async () => {
    vi.mocked(repo.match).mockResolvedValue({ matched: false, candidates: [] });
    render(<Controls />);
    const start = screen.getByRole("button", { name: "Start meeting captions" }) as HTMLButtonElement;
    await waitFor(() => expect(start.disabled).toBe(false));
    fireEvent.click(start);
    await screen.findByText("Listening to the meeting app");

    await afterPause(() => emit({ kind: "final", text: "DIを利用するメリットって。" }), 1000);
    expect(repo.match).not.toHaveBeenCalled();
    await afterPause(() => emit({ kind: "interim", text: "何があり" }), 900);
    expect(repo.match).not.toHaveBeenCalled();
    await afterPause(() => emit({ kind: "final", text: "何がありますか？" }));
    expect(repo.match).toHaveBeenCalledExactlyOnceWith("DIを利用するメリットって。 何がありますか？");
  });

  it("replaces a low-score candidate with the normalized-question match even without a Gemini answer", async () => {
    vi.mocked(repo.getSetup).mockResolvedValue({ projectId: "demo-project", audioConsent: true, geminiConsent: true });
    vi.mocked(repo.match).mockResolvedValue({ matched: false, candidates: [] });
    const found = {
      id: "coding", title: "AI coding tools", preview: "I check the generated code.", score: 0.93,
      question: "How do you use AI coding tools?",
    };
    vi.mocked(repo.stream).mockImplementation(async (_text, _allowed, _delta, _sources, onCandidates) => {
      onCandidates([found]);
      return false;
    });
    render(<Controls />);
    const start = screen.getByRole("button", { name: "Start meeting captions" }) as HTMLButtonElement;
    await waitFor(() => expect(start.disabled).toBe(false));
    fireEvent.click(start);
    await screen.findByText("Listening to the meeting app");

    await afterPause(() => emit({ kind: "final", text: "How do you use the AI agent?" }));
    await waitFor(() => expect(repo.present).toHaveBeenCalledWith("choices", {
      candidates: [found], expiresAt: expect.any(Number), pending: null,
    }));
    expect(repo.presentTeleprompter).not.toHaveBeenCalled();
  });

});
