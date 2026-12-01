import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { LoaderCircle } from "lucide-react";
import { semanticRepository as repository, type SemanticStatus, type SemanticHit, type SemanticProgress } from "../../repositories/semanticRepository";
import { useI18n } from "../../i18n";
export function SemanticIndexPanel({ allowed, hasGoogleKey, consentPending = false, onSaveConsent }: { allowed:boolean; hasGoogleKey:boolean; consentPending?:boolean; onSaveConsent?:()=>void }) {
 const { t }=useI18n();
 const [status,setStatus]=useState<SemanticStatus|null>(null),[progress,setProgress]=useState<SemanticProgress|null>(null);
 const [busy,setBusy]=useState(false),[searching,setSearching]=useState(false),[query,setQuery]=useState("");
 const [hits,setHits]=useState<SemanticHit[]|null>(null),[error,setError]=useState("");
 const active=useRef(true),request=useRef(0);
 const ready = allowed && hasGoogleKey;
 const refresh=()=>repository.status().then(s=>{if(active.current)setStatus(s);}).catch(e=>{if(active.current)setError(String(e));});
 useEffect(()=>{
  active.current=true;void refresh();let stop:(()=>void)|undefined;
  void listen<SemanticProgress>("semantic:progress",({payload})=>{if(active.current)setProgress(payload);}).then(fn=>{if(active.current)stop=fn;else fn();}).catch(e=>{if(active.current)setError(String(e));});
  return()=>{active.current=false;++request.current;stop?.();};
 },[]);
 const rebuild=async()=>{setBusy(true);setError("");setProgress(null);setHits(null);try{const s=await repository.rebuild();if(active.current)setStatus(s);}catch(e){if(active.current)setError(String(e));}finally{if(active.current){setBusy(false);void refresh();}}};
 const search=async()=>{if(!query.trim())return;const revision=++request.current;setSearching(true);setError("");setHits(null);try{const result=await repository.search(query.trim());if(active.current&&revision===request.current)setHits(result);}catch(e){if(active.current&&revision===request.current)setError(String(e));}finally{if(active.current&&revision===request.current)setSearching(false);}};
 return <section className="semantic-panel" aria-label={t("semanticTitle")}>
  <h3>{t("semanticTitle")}</h3><small>{t("semanticDescription")}</small>
  {status&&<p>{status.model} · {status.dimensions}D · {t("semanticIndexed",{count:status.indexed,total:status.eligible})} · {t("semanticStale",{count:status.stale})}</p>}
  {!status&&!error&&<p role="status">{t("loading")}</p>}
  <div className="ai-generate-actions"><button type="button" disabled={!ready||busy||searching||Boolean(status?.busy)} onClick={()=>void rebuild()}>{busy&&<LoaderCircle className="ai-generation-spinner" aria-hidden="true"/>}{busy?t("semanticBuilding"):t("semanticBuild")}</button>
  <button type="button" disabled={busy||searching} onClick={()=>void refresh()}>{t("semanticRefresh")}</button>
  {(busy||status?.busy)&&<button type="button" onClick={()=>void repository.cancel().catch(e=>setError(String(e)))}>{t("semanticCancel")}</button>}</div>
  {progress&&<p role="status">{progress.cancelled?t("semanticCancelled"):t("semanticProgress",{count:progress.done,total:progress.total,failed:progress.failed})}</p>}
  {progress?.error&&<p role="alert" className="metadata-error">{progress.error}</p>}
  <p className="metadata-hint">{hasGoogleKey ? t("semanticKeySaved") : t("semanticKeyMissing")}</p>
  {hasGoogleKey && !allowed && <p>{t(consentPending ? "semanticConsentUnsaved" : "semanticConsentNeeded")}</p>}
  {hasGoogleKey && consentPending && onSaveConsent && <button type="button" className="primary" onClick={onSaveConsent}>{t("semanticSaveConsent")}</button>}
  <label>{t("semanticQuestion")}<input type="text" placeholder={t("semanticQuestionPlaceholder")} maxLength={2000} value={query} onChange={e=>{setQuery(e.target.value);++request.current;setSearching(false);setHits(null);}} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();if(!searching&&ready&&!busy)void search();}}}/></label>
  <button type="button" disabled={!ready||busy||searching||!query.trim()||!status?.indexed} onClick={()=>void search()}>{searching?t("semanticSearching"):t("semanticSearch")}</button>
  {hits&&<><small>{t("semanticScoreHint")}</small>{hits.length===0?<p>{t("semanticEmpty")}</p>:<ol className="semantic-hits">{hits.map(hit=><li key={hit.noteId}><strong>{hit.title}</strong><small>{t("semanticSimilarity")}: {hit.score.toFixed(3)}</small><p>{hit.matchedText}</p><details><summary>{t("semanticAnswer")}</summary><p>{hit.preview}</p></details></li>)}</ol>}</>}
  {error&&<p role="alert" className="metadata-error">{error}</p>}
 </section>;
}
