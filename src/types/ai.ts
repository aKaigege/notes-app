export type AIProvider = "apple" | "google" | "openai" | "claude" | "deepseek" | "kimi";
export type AIConfig = { provider: AIProvider; cloudConsentProviders?: CloudAIProvider[]; googleEmbeddingConsent?: boolean; liveSttConsent?: boolean; liveGeminiConsent?: boolean; careerFolderIds?: string[]; careerGeminiConsent?: boolean; googleModel: string; openaiModel: string; claudeModel?: string; deepseekModel?: string; kimiModel?: string };
export type AISettings = { config: AIConfig; activePrompt?: string; googleKeySaved: boolean; openaiKeySaved: boolean; claudeKeySaved?: boolean; deepseekKeySaved?: boolean; kimiKeySaved?: boolean; apple: { available: boolean; reason: string } };
export type AISource = { title: string; text: string };

export type AIModelOption = { id: string; label: string };
export type CloudAIProvider = Exclude<AIProvider, "apple">;
