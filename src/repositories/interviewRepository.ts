import { invoke } from "@tauri-apps/api/core";
import type { SemanticHit } from "./semanticRepository";
export type IntentAnalysis = {state:"background"|"incomplete"|"ambiguous"|"request";isCorrection:boolean;intents:{question:string;evidence:string}[];reason:string};
export type AnalysisReport = {analysis:IntentAnalysis;model:string;analysisMs:number;promptTokens:number;outputTokens:number;thinkingTokens:number;totalTokens:number};
export type SearchReport = {hits:SemanticHit[];embeddingMs:number;localMs:number;totalMs:number;validEntries:number};
export const interviewRepository = {
 analyze:(input:{model:string;transcript:string;context:string;previousQuestion:string;cloudConsent:boolean})=>invoke<AnalysisReport>("analyze_interview_turn",input),
 search:(query:string)=>invoke<SearchReport>("search_semantic_index_detailed",{query}),
};
export type InterviewRepository = typeof interviewRepository;
