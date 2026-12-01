import { describe, expect, it, vi } from "vitest";
import { AIService } from "./aiService";
import type { AISettings } from "../types/ai";
const settings: AISettings = { config: { provider: "google", cloudConsentProviders: ["google"], googleModel: "gemini-3.5-flash-lite", openaiModel: "gpt-5.4-mini" }, googleKeySaved: true, openaiKeySaved: false, apple: { available: false, reason: "disabled" } };
const fields = { keywords: [" Travel ", "Travel"], triggerQuestions: ["去哪旅行？"], tags: [], searchEnabled: true };
function setup() { const repo = { listModels: vi.fn(), getSettings: vi.fn(), saveSettings: vi.fn(), removeKey: vi.fn(), generate: vi.fn().mockResolvedValue(fields) }; return { repo, service: new AIService(repo) }; }
describe("AI generation consent and validation", () => {
  it("never calls a cloud provider without explicit consent or a saved key", async () => {
    const { repo, service } = setup();
    await expect(service.generate("n", { title: "T", text: "Body" }, { ...settings, config: { ...settings.config, cloudConsentProviders: [] } })).rejects.toThrow();
    await expect(service.generate("n", { title: "T", text: "Body" }, { ...settings, googleKeySaved: false })).rejects.toThrow();
    expect(repo.generate).not.toHaveBeenCalled();
  });
  it("uses the selected provider and current editor snapshot, returning a normalized draft", async () => {
    const { repo, service } = setup();
    const source = { title: "Current title", text: "Unsaved current editor text" };
    expect((await service.generate("n", source, settings)).keywords).toEqual(["Travel"]);
    expect(repo.generate).toHaveBeenCalledWith("n", source, "google");
  });
  it("requires Apple availability and rejects blank notes before invoking native generation", async () => {
    const { repo, service } = setup();
    const apple = { ...settings, config: { ...settings.config, provider: "apple" as const } };
    await expect(service.generate("n", { title: "T", text: "Body" }, apple)).rejects.toThrow();
    await expect(service.generate("n", { title: "T", text: " " }, { ...apple, apple: { available: true, reason: "" } })).rejects.toThrow();
    expect(repo.generate).not.toHaveBeenCalled();
  });
});
