import { expect, it } from "vitest";
import { isCaptionOnly, parseRecallFlowFinals } from "./liveInterview";

it("imports accepted RecallFlow finals and preserves speech repeated in a distinct segment", () => {
  const rows = [
    { event_type: "stt_interim", transcript: "途中" },
    { event_type: "stt_final_dropped", transcript: "除外" },
    { event_type: "stt_final", segment_id: 1, transcript: " 質問です。" },
    { event_type: "stt_final", segment_id: 1, transcript: "質問です。" },
    { event_type: "stt_final", segment_id: 2, transcript: "質問です。" },
    { event_type: "stt_final", segment_id: 3, transcript: " " },
  ];
  expect(parseRecallFlowFinals(rows.map((row) => JSON.stringify(row)).join("\r\n")))
    .toEqual(["質問です。", "質問です。"]);
  expect(() => parseRecallFlowFinals("\n{broken")).toThrow("line 2");
});

it("filters standalone greetings and connection checks while keeping the question after a greeting", () => {
  for (const text of ["もしもし", "もしもし、もしもし！", "もしもし、音声は聞こえますか？", "Hello, can you hear me?", "喂，能听见吗？"]) {
    expect(isCaptionOnly(text)).toBe(true);
  }
  for (const text of ["もしもし、転職理由を教えてください", "志望動機", "Hello, what was your role?"]) {
    expect(isCaptionOnly(text)).toBe(false);
  }
});
