import { invoke } from "@tauri-apps/api/core";
export type SemanticStatus = { model:string; dimensions:number; eligible:number; indexed:number; entries:number; stale:number; busy:boolean };
export type SemanticHit = { noteId:string; title:string; preview:string; score:number; matchedText:string };
export type SemanticProgress = { done:number; total:number; failed:number; cancelled:boolean; error?:string|null };
export const semanticRepository = {
 status: () => invoke<SemanticStatus>("get_semantic_index_status"),
 rebuild: () => invoke<SemanticStatus>("rebuild_semantic_index"),
 cancel: () => invoke<void>("cancel_semantic_index"),
 search: (query:string) => invoke<SemanticHit[]>("search_semantic_index", { query }),
};
