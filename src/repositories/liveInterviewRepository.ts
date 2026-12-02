import { Channel, invoke } from "@tauri-apps/api/core";
import type { TeleprompterOptions } from "./noteRepository";

export type CaptionEvent = { kind: "running" | "interim" | "final" | "error"; text: string };
export type InterviewCandidate = { id: string; title: string; preview: string; score: number; question?: string };
export type LiveInterviewSetup = { projectId: string | null; audioConsent: boolean; geminiConsent: boolean };
export type LivePendingAnswer = { status: string; title?: string; text?: string; streaming?: boolean; sources?: string[] };

export type InterviewOverlayData = {
  caption: { final: string; interim: string; empty: string; width?: number; height?: number };
  choices: { candidates: InterviewCandidate[]; expiresAt: number | null; pending?: LivePendingAnswer | null };
  script: { title: string; text: string };
};

export const liveInterviewRepository = {
  present: <View extends keyof InterviewOverlayData>(view: View, data: InterviewOverlayData[View] | null) =>
    invoke<void>("present_interview_overlay", { view, data }),
  overlay: <View extends keyof InterviewOverlayData>() =>
    invoke<InterviewOverlayData[View] | null>("get_interview_overlay"),
  closeCaption: () => invoke<void>("close_live_caption"),
  cancelFromOverlay: () => invoke<void>("cancel_live_interview_from_overlay"),
  openGeminiTeleprompter: (options: TeleprompterOptions) =>
    invoke<void>("open_gemini_teleprompter", { options }),
  presentTeleprompter: (title: string, text: string, options: TeleprompterOptions, open: boolean, done: boolean) =>
    invoke<boolean>("present_live_teleprompter", { title, text, options, open, done }),
  getSetup: () => invoke<LiveInterviewSetup>("get_live_interview_setup"),
  getProjectId: () => invoke<string | null>("get_live_interview_project_id"),
  saveProjectId: (projectId: string) => invoke<string>("save_live_interview_project_id", { projectId }),
  removeProjectId: () => invoke<void>("remove_live_interview_project_id"),
  choose: (id: string, options: TeleprompterOptions) => invoke<void>("choose_interview_answer", { id, options }),
  start(locale: string, projectId: string, audioConsent: boolean, microphoneTest: boolean, onEvent: (event: CaptionEvent) => void) {
    const onCaption = new Channel<CaptionEvent>();
    onCaption.onmessage = onEvent;
    return invoke<void>("start_live_interview_capture", { locale, projectId, audioConsent, microphoneTest, onCaption });
  },
  stop: () => invoke<void>("stop_live_interview_capture"),
  cancelAnswer: () => invoke<void>("cancel_live_interview_answer"),
  match: (transcript: string) =>
    invoke<{ candidates: InterviewCandidate[]; matched: boolean; fallback?: boolean }>("match_live_interview", { transcript }),
  stream(transcript: string, cloudConsent: boolean, append: (text: string) => void, setSources: (sources: string[]) => void, setCandidates: (candidates: InterviewCandidate[]) => void) {
    const onDelta = new Channel<string>();
    onDelta.onmessage = append;
    const onSources = new Channel<string[]>();
    onSources.onmessage = setSources;
    const onCandidates = new Channel<InterviewCandidate[]>();
    onCandidates.onmessage = setCandidates;
    return invoke<boolean>("stream_live_interview_answer", { transcript, cloudConsent, onDelta, onSources, onCandidates });
  },
};
