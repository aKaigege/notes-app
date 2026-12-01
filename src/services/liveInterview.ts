import type { CaptionEvent } from "../repositories/liveInterviewRepository";

export function parseRecallFlowFinals(source: string): string[] {
  const finals: string[] = [];
  const seen = new Set<number>();
  for (const [index, line] of source.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      if (row?.event_type !== "stt_final" || typeof row.transcript !== "string") continue;
      const text = row.transcript.trim();
      if (!text || seen.has(row.segment_id)) continue;
      if (typeof row.segment_id === "number") seen.add(row.segment_id);
      finals.push(text);
    } catch {
      throw new Error(`Invalid RecallFlow JSONL at line ${index + 1}`);
    }
  }
  return finals;
}

type LiveCaption = { final: string; interim: string };
export function updateCaption(previous: LiveCaption, event: CaptionEvent): LiveCaption {
  if (event.kind === "interim") return { ...previous, interim: event.text };
  if (event.kind === "final" && event.text.trim()) return { final: event.text.trim(), interim: "" };
  return previous;
}

const connectionCheck = /^(?:もしもし|もしもーし|こんにちは|こんばんは|おはようございます|聞こえますか|聞こえてますか|聞こえていますか|音声聞こえますか|音声は聞こえますか|声が聞こえますか|はい|hello|hi|hey|canyouhearme|你好|您好|喂|听得到吗|能听见吗|能听到吗)+$/u;

export function isCaptionOnly(text: string) {
  const normalized = text.normalize("NFKC").toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, "");
  return normalized.length === 0 || (normalized.length <= 120 && connectionCheck.test(normalized));
}
