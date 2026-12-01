// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppearancePanel } from "./AppearancePanel";
import { useLiveInterview } from "../interview/LiveInterviewSettings";
import { useUIStore } from "../../stores/uiStore";

const { emitMock, invokeMock, getSetupMock } = vi.hoisted(() => ({
  emitMock: vi.fn(),
  invokeMock: vi.fn(),
  getSetupMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  emit: emitMock,
  listen: vi.fn(async () => () => {}),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));
vi.mock("../../repositories/liveInterviewRepository", () => ({
  liveInterviewRepository: {
    start: vi.fn(),
    stop: vi.fn(),
    match: vi.fn(),
    present: vi.fn(),
    stream: vi.fn(),
    cancelAnswer: vi.fn(),
    getSetup: getSetupMock,
  },
}));

function PanelHarness() {
  const liveInterview = useLiveInterview();
  return <AppearancePanel liveInterview={liveInterview} onClose={() => {}} />;
}

beforeEach(() => {
  vi.resetAllMocks();
  emitMock.mockResolvedValue(undefined);
  invokeMock.mockResolvedValue(undefined);
  useUIStore.getState().resetAppearance();
});

afterEach(cleanup);

describe("AppearancePanel live captions settings", () => {
  it("shows only text size, language, Start/Test, and a hint when AI setup is incomplete", async () => {
    getSetupMock.mockResolvedValue({ projectId: null, audioConsent: false, geminiConsent: false });
    render(<PanelHarness />);
    expect(screen.getByText("Live captions")).toBeInTheDocument();
    expect(await screen.findByText(/Configure Google Cloud project ID/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Google Cloud project ID" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Replay RecallFlow finals/)).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Caption language" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Start meeting captions" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Use microphone to test" })).toBeDisabled();
  });

  it("enables live caption controls when AI setup is complete and updates caption text size", async () => {
    getSetupMock.mockResolvedValue({ projectId: "persisted-gcp-id", audioConsent: true, geminiConsent: false });
    render(<PanelHarness />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Start meeting captions" })).toBeEnabled());
    expect(screen.getByRole("button", { name: "Use microphone to test" })).toBeEnabled();
    expect(screen.getByRole("combobox", { name: "Caption language" })).toBeEnabled();
    expect(screen.queryByText(/Configure Google Cloud project ID/)).not.toBeInTheDocument();

    const fieldset = screen.getByText("Live captions").closest("fieldset")!;
    const largeButton = fieldset.querySelectorAll(".three-choices button")[2] as HTMLButtonElement;
    fireEvent.click(largeButton);

    expect(useUIStore.getState().liveCaptionFontSize).toBe(24);
    expect(emitMock).toHaveBeenCalledWith("appearance:live-caption-font-size", 24);
  });
});
