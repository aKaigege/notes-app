import { invoke } from "@tauri-apps/api/core";
import type { AIConfig, AIProvider, AISettings, AISource, AIModelOption, CloudAIProvider } from "../types/ai";
import type { GeneratedMetadata } from "../types/metadata";
export interface AIRepository {
  listModels(provider: CloudAIProvider, apiKey?: string): Promise<AIModelOption[]>;
  getSettings(): Promise<AISettings>;
  saveSettings(config: AIConfig, apiKey?: string): Promise<AISettings>;
  removeKey(provider: AIProvider): Promise<void>;
  generate(noteId: string, source: AISource, expectedProvider: AIProvider): Promise<GeneratedMetadata>;
}
export const aiRepository: AIRepository = {
  listModels: (provider, apiKey) => invoke("list_ai_models", { provider, apiKey: apiKey || null }),
  getSettings: () => invoke("get_ai_settings"),
  saveSettings: (config, apiKey) => invoke("save_ai_settings", { config, apiKey: apiKey || null }),
  removeKey: (provider) => invoke("remove_ai_key", { provider }),
  generate: (noteId, source, expectedProvider) => invoke("generate_note_metadata", { noteId, ...source, expectedProvider }),
};
