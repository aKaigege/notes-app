import { aiRepository, type AIRepository } from "../repositories/aiRepository";
import { normalizeMetadata } from "./noteMetadataService";
import type { AIProvider, AISettings, AISource } from "../types/ai";
export const providerName = (provider: AIProvider) => ({ apple: "Apple Intelligence", google: "Google Gemini", openai: "OpenAI", claude: "Claude", deepseek: "DeepSeek", kimi: "Kimi" })[provider];
export const modelField = (provider: Exclude<AIProvider, "apple">) => ({ google: "googleModel", openai: "openaiModel", claude: "claudeModel", deepseek: "deepseekModel", kimi: "kimiModel" } as const)[provider];
export const selectedModel = (config: AISettings["config"], provider: Exclude<AIProvider, "apple">) => config[modelField(provider)] || "";
export const savedKey = (settings: AISettings, provider: AIProvider) => provider === "apple" ? false : settings[({ google: "googleKeySaved", openai: "openaiKeySaved", claude: "claudeKeySaved", deepseek: "deepseekKeySaved", kimi: "kimiKeySaved" } as const)[provider]];
export const hasCloudConsent = (config: AISettings["config"]) => config.provider !== "apple" && Boolean(config.cloudConsentProviders?.includes(config.provider));
export function canGenerate(settings: AISettings): boolean {
  const provider = settings.config.provider;
  if (provider === "apple") return settings.apple.available;
  return Boolean(savedKey(settings, provider) && selectedModel(settings.config, provider) && hasCloudConsent(settings.config));
}
export class AIService {
  constructor(private repository: AIRepository = aiRepository) {}
  getSettings() { return this.repository.getSettings(); }
  async generate(noteId: string, source: AISource, settings: AISettings) {
    if (!canGenerate(settings)) throw new Error("Configure this AI provider and confirm cloud sharing before generating.");
    if (!source.text.trim()) throw new Error("Write some note content first.");
    const generated = await this.repository.generate(noteId, source, settings.config.provider);
    const { tags, keywords, triggerQuestions } = normalizeMetadata({ ...generated, searchEnabled: true });
    return { tags, keywords, triggerQuestions };
  }
}
export const aiService = new AIService();
