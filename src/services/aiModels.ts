import { aiRepository } from "../repositories/aiRepository";
import type { AIModelOption, CloudAIProvider } from "../types/ai";
export async function loadModels(provider: CloudAIProvider, apiKey?: string): Promise<AIModelOption[]> {
  const models = await aiRepository.listModels(provider, apiKey?.trim() || undefined);
  if (!models.length) throw new Error("No suitable models returned");
  return [...new Map(models.map((model) => [model.id, model])).values()];
}
