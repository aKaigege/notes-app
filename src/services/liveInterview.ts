import type { CaptionEvent } from "../repositories/liveInterviewRepository";

export const INTERVIEW_CHOICES_TIMEOUT_MS = 10_000;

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

export const INTERVIEW_QUESTION_PAUSE_MS = 900;
export const INTERVIEW_FRAGMENT_PAUSE_MS = 2400;

// Require a recognizable question/request before sending live speech downstream.
// Punctuation alone is insufficient for a short, context-dependent follow-up.
export function isInterviewQuestion(text: string): boolean {
  const value = text.normalize("NFKC").trim().replace(/[。．.!！?？\s]+$/u, "");
  if (value.length < 8 || isCaptionOnly(value)) return false;
  const last = value.split(/[。．.!！?？]/u).pop()?.trim() ?? "";
  const continuation = /^(?:それ|そのとき|その時|その場合|何|なぜ|どう|どんなこと|どれくらい)(?:は|が|を)?[\s、,]*(?:ありますか|ありましたか|でしたか|ですか|しますか|なのですか|なぜですか|ください)?$/u;
  if (!last || /(?:\.{2,}|…|[、，,:：])$/.test(text.trim()) || (last.length <= 18 && continuation.test(last) && last === value)) return false;
  const japaneseRequest = /(?:教えてください|説明してください|聞かせてください|お願いします|お話しください|伺えますか|でしょうか|ですか|ますか|ましたか|のか)$/u;
  if (japaneseRequest.test(last)) return true;
  if (/[?？]$/.test(text.trim()) && /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(last) && /(?:は|について)$/.test(last)) return true;
  if (/^(?:who|what|which|when|where|why|how|is|are|was|were|would|could|can|do|does|did|have|has|please|tell|describe|explain|walk me through)\b/i.test(last)) {
    return /\?$/.test(text.trim()) || /^(?:please|tell|describe|explain|walk me through)\b/i.test(last);
  }
  return /[\p{Script=Han}]/u.test(last)
    && /[吗呢麼么]|哪些|什么|怎[么麼]|如何|为什么|能否|请.{0,8}(?:介绍|说明|分享|讲)|有没有|是否/u.test(last)
    && !/[、，,：:]$/u.test(last);
}
