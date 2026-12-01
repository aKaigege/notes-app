import { Channel, invoke } from "@tauri-apps/api/core";
import type { TeleprompterOptions } from "./noteRepository";

export type CaptionEvent = { kind: "running" | "interim" | "final" | "error"; text: string };
export type InterviewCandidate = { id: string; title: string; preview: string; score: number };

export type InterviewOverlayData = {
  caption: { final: string; interim: string; empty: string };
  choices: { candidates: InterviewCandidate[]; expiresAt: number };
  script: { title: string; text: string };
};

export const liveInterviewRepository = {
  present: <View extends keyof InterviewOverlayData>(view: View, data: InterviewOverlayData[View] | null) =>
    invoke<void>("present_interview_overlay", { view, data }),
  overlay: <View extends keyof InterviewOverlayData>() =>
    invoke<InterviewOverlayData[View] | null>("get_interview_overlay"),
  choose: (id: string, options: TeleprompterOptions) => invoke<void>("choose_interview_answer", { id, options }),
  start(locale: string, projectId: string, audioConsent: boolean, microphoneTest: boolean, onEvent: (event: CaptionEvent) => void) {
    const onCaption = new Channel<CaptionEvent>();
    onCaption.onmessage = onEvent;
    return invoke<void>("start_live_interview_capture", { locale, projectId, audioConsent, microphoneTest, onCaption });
  },
  stop: () => invoke<void>("stop_live_interview_capture"),
  cancelAnswer: () => invoke<void>("cancel_live_interview_answer"),
  match: (transcript: string) =>
    invoke<{ candidates: InterviewCandidate[]; matched: boolean }>("match_live_interview", { transcript }),
  stream(transcript: string, cloudConsent: boolean, append: (text: string) => void) {
    const onDelta = new Channel<string>();
    onDelta.onmessage = append;
    return invoke<boolean>("stream_live_interview_answer", { transcript, cloudConsent, onDelta });
  },
};
