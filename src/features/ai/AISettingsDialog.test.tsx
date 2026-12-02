// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const repo = vi.hoisted(() => ({ listModels: vi.fn(), getSettings: vi.fn(), saveSettings: vi.fn(), removeKey: vi.fn() }));
const liveRepo = vi.hoisted(() => ({ getProjectId: vi.fn(), saveProjectId: vi.fn(), removeProjectId: vi.fn() }));
vi.mock("../../repositories/aiRepository", () => ({ aiRepository: repo }));
vi.mock("../../repositories/liveInterviewRepository", () => ({ liveInterviewRepository: liveRepo }));
vi.mock("../search/SemanticIndexPanel", () => ({ SemanticIndexPanel: ({ consentPending, allowed, onSaveConsent }: { consentPending: boolean; allowed: boolean; onSaveConsent: () => void }) => <>{consentPending && <button type="button" onClick={onSaveConsent}>Save Embedding consent</button>}{allowed && <span>Embedding ready</span>}</> }));
import { AISettingsDialog } from "./AISettingsDialog";
const config = { provider: "apple", googleModel: "gemini", openaiModel: "gpt" };
const settings = { config, activePrompt: "Fixed retrieval prompt", googleKeySaved: false, openaiKeySaved: false, apple: { available: true, reason: "" } };
beforeEach(() => {
  vi.resetAllMocks(); repo.getSettings.mockResolvedValue(settings); repo.saveSettings.mockResolvedValue(settings);
  liveRepo.getProjectId.mockResolvedValue(null);
  liveRepo.saveProjectId.mockImplementation(async (id: string) => id);
  liveRepo.removeProjectId.mockResolvedValue(undefined);
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value: function(this: HTMLDialogElement) { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value: function(this: HTMLDialogElement) { this.open = false; } });
});
afterEach(cleanup);
describe("AI settings", () => {
  it("saves consent per provider and supports revocation", async () => {
    render(<AISettingsDialog onClose={() => {}} />);
    const provider = await screen.findByLabelText("Provider");
    fireEvent.change(provider, { target: { value: "google" } });
    expect(screen.getByRole("checkbox", { name: /Metadata generation/ })).not.toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: /Metadata generation/ }));
    fireEvent.change(provider, { target: { value: "openai" } });
    expect(screen.getByRole("checkbox", { name: /Metadata generation/ })).not.toBeChecked();
    fireEvent.change(provider, { target: { value: "google" } });
    expect(screen.getByRole("checkbox", { name: /Metadata generation/ })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(repo.saveSettings).toHaveBeenCalledWith({ ...config, provider: "google", cloudConsentProviders: ["google"] }, undefined));
  });
  it("saves selected career folders and independent sharing consent", async () => {
    render(<AISettingsDialog onClose={() => {}} folders={[{ id: "project-folder", name: "EasyBI", sortOrder: 0 }]} />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "EasyBI" }));
    const consent = screen.getByRole("checkbox", { name: /sending up to two relevant note excerpts/ });
    expect(consent).not.toBeChecked();
    fireEvent.click(consent);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(repo.saveSettings).toHaveBeenCalledWith({
      ...config, careerFolderIds: ["project-folder"], careerGeminiConsent: true,
    }, undefined));
  });
  it("shows the actual prompt read-only", async () => {
    render(<AISettingsDialog onClose={() => {}} />);
    await screen.findByLabelText("Provider");
    expect(screen.getByLabelText("Metadata prompt")).toHaveValue("Fixed retrieval prompt");
    expect(screen.getByLabelText("Metadata prompt")).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: "Restore default prompt" })).not.toBeInTheDocument();
  });
  it("submits a password separately from ordinary configuration", async () => {
    const close = vi.fn(); render(<AISettingsDialog onClose={close} />);
    fireEvent.change(await screen.findByLabelText("Provider"), { target: { value: "google" } });
    const input = screen.getByLabelText("API Key"); expect(input).toHaveAttribute("type", "password");
    fireEvent.change(input, { target: { value: "test-only-key" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(repo.saveSettings).toHaveBeenCalledWith({ ...config, provider: "google" }, "test-only-key");
  });
  it("lets users choose a model instead of typing a model ID", async () => {
    const close = vi.fn(); render(<AISettingsDialog onClose={close} />);
    fireEvent.change(await screen.findByLabelText("Provider"), { target: { value: "google" } });
    expect(screen.queryByRole("combobox", { name: "Model" })).not.toBeInTheDocument();
    repo.listModels.mockResolvedValue([{ id: "gemini-3.8-flash", label: "Gemini" }]);
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: "test-key" } });
    fireEvent.click(screen.getByRole("button", { name: "Refresh online" }));
    await screen.findByRole("option", { name: "Gemini" });
    const model = screen.getByRole("combobox", { name: "Model" });
    expect(screen.queryByRole("textbox", { name: "Model" })).not.toBeInTheDocument();
    fireEvent.change(model, { target: { value: "gemini-3.8-flash" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(repo.saveSettings).toHaveBeenCalledWith({ ...config, provider: "google", googleModel: "gemini-3.8-flash" }, "test-key"));
  });
  it.each(["claude", "deepseek", "kimi"])("supports %s with separate credentials and online model selection", async (provider) => {
    repo.listModels.mockResolvedValue([{ id: "online-model", label: "Account Model" }]);
    render(<AISettingsDialog onClose={() => {}} />);
    fireEvent.change(await screen.findByLabelText("Provider"), { target: { value: provider } });
    expect(screen.queryByRole("combobox", { name: "Model" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: "test-key" } });
    fireEvent.click(screen.getByRole("button", { name: "Refresh online" }));
    await screen.findByRole("option", { name: "Account Model" });
    fireEvent.change(screen.getByRole("combobox", { name: "Model" }), { target: { value: "online-model" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(repo.saveSettings).toHaveBeenCalledWith({ ...config, provider, [`${provider}Model`]: "online-model" }, "test-key"));
  });
  it("clears an unsaved key when switching providers", async () => {
    render(<AISettingsDialog onClose={() => {}} />);
    const provider = await screen.findByLabelText("Provider");
    fireEvent.change(provider, { target: { value: "google" } });
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: "google-key" } });
    fireEvent.change(provider, { target: { value: "openai" } });
    expect(screen.getByLabelText("API Key")).toHaveValue("");
  });
});

it("saves embedding consent without closing settings",async()=>{
 const close=vi.fn();repo.saveSettings.mockResolvedValue({ ...settings, config: { ...config, googleEmbeddingConsent: true } });
 render(<AISettingsDialog onClose={close}/>);await screen.findByLabelText("Provider");
 fireEvent.click(screen.getByRole("checkbox",{name:/Allow Google Embedding/}));
 fireEvent.click(screen.getByRole("button",{name:"Save Embedding consent"}));
 await screen.findByText("Embedding ready");expect(close).not.toHaveBeenCalled();
 expect(repo.saveSettings).toHaveBeenCalledWith({ ...config, googleEmbeddingConsent: true },undefined);
});

it("saves and removes the Google Cloud project ID and live caption consents in AI settings", async () => {
  liveRepo.getProjectId.mockResolvedValue("saved-project");
  const close = vi.fn();
  render(<AISettingsDialog onClose={close} />);
  const projectInput = await screen.findByDisplayValue("saved-project");
  expect(screen.getByText(/Project ID saved securely/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Remove saved project ID" }));
  await waitFor(() => expect(liveRepo.removeProjectId).toHaveBeenCalledOnce());
  expect(projectInput).toHaveValue("");

  fireEvent.change(projectInput, { target: { value: "fresh-project-1" } });
  fireEvent.click(screen.getByRole("checkbox", { name: /Allow sending the selected app audio/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /send low-match final transcripts to Gemini/ }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(liveRepo.saveProjectId).toHaveBeenCalledWith("fresh-project-1");
  expect(repo.saveSettings).toHaveBeenCalledWith({ ...config, liveSttConsent: true, liveGeminiConsent: true }, undefined);
});
