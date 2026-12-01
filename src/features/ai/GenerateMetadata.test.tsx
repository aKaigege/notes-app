// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GenerateMetadata } from "./GenerateMetadata";
import { AIService } from "../../services/aiService";
import type { AISettings } from "../../types/ai";
afterEach(cleanup);
const settings: AISettings = { config: { provider: "google", cloudConsentProviders: ["google"], googleModel: "gemini", openaiModel: "gpt" }, googleKeySaved: true, openaiKeySaved: false, apple: { available: false, reason: "disabled" } };
const fields = { keywords: ["Travel"], triggerQuestions: ["Where to go?"], tags: [] };
const setup = () => {
  const repo = { listModels: vi.fn(), getSettings: vi.fn().mockResolvedValue(settings), saveSettings: vi.fn(), removeKey: vi.fn(), generate: vi.fn().mockResolvedValue(fields) };
  const apply = vi.fn(), busy = vi.fn();
  render(<GenerateMetadata noteId="n" getSource={() => ({ title: "T", text: "Body" })} onGenerated={apply} onBusy={busy} service={new AIService(repo)} />);
  fireEvent.click(screen.getByRole("button", { name: "Auto-generate Metadata" }));
  return { repo, apply, busy };
};
describe("Metadata AI draft workflow", () => {
  it("uses saved cloud consent without asking again and only fills a draft", async () => {
    const { repo, apply, busy } = setup();
    const generate = await screen.findByRole("button", { name: "Generate draft" });
    expect(generate).toBeEnabled();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    fireEvent.click(generate);
    expect(screen.getByRole("button", { name: "Generating…" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Generating…");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Draft filled in"));
    expect(screen.getByRole("button", { name: "Generate draft" })).toHaveAttribute("aria-busy", "false");
    expect(apply).toHaveBeenCalledWith(fields);
    expect(repo.saveSettings).not.toHaveBeenCalled();
    expect(busy).toHaveBeenLastCalledWith(false);
  });
  it("keeps existing fields unchanged when the provider fails", async () => {
    const { repo, apply } = setup(); repo.generate.mockRejectedValue(new Error("HTTP 401"));
    const generate = await screen.findByRole("button", { name: "Generate draft" });
    fireEvent.click(generate);
    expect(await screen.findByRole("alert")).toHaveTextContent("HTTP 401");
    expect(apply).not.toHaveBeenCalled();
  });
  it("stops generating after saved sharing consent is revoked", async () => {
    const { repo } = setup(); await screen.findByRole("button", { name: "Generate draft" });
    repo.getSettings.mockResolvedValue({ ...settings, config: { ...settings.config, cloudConsentProviders: [] } });
    fireEvent(window, new Event("ai:settings-changed"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Generate draft" })).toBeDisabled());
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});
