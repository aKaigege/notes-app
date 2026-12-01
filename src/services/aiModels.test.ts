import { beforeEach, describe, expect, it, vi } from "vitest";
const repo = vi.hoisted(() => ({ listModels: vi.fn() }));
vi.mock("../repositories/aiRepository", () => ({ aiRepository: repo }));
import { loadModels } from "./aiModels";
beforeEach(() => vi.resetAllMocks());
describe("online model lists", () => {
  it("uses only account models and removes duplicates", async () => {
    repo.listModels.mockResolvedValue([{ id: "model-a", label: "A" }, { id: "model-a", label: "A" }]);
    expect(await loadModels("claude", " test-key ")).toEqual([{ id: "model-a", label: "A" }]);
    expect(repo.listModels).toHaveBeenCalledWith("claude", "test-key");
  });
  it("does not substitute local models on errors or empty results", async () => {
    repo.listModels.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([]);
    await expect(loadModels("deepseek")).rejects.toThrow("offline");
    await expect(loadModels("kimi")).rejects.toThrow("No suitable models");
  });
});
