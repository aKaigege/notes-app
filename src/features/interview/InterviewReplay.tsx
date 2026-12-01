import {useEffect,useRef,useState} from "react";
import {LoaderCircle} from "lucide-react";
import {aiRepository} from "../../repositories/aiRepository";
import {parseReplay,ReplaySession,replayExamples,type ReplayRecord,type ReplayFrame} from "../../services/interviewReplay";
import {useI18n} from "../../i18n";
export function InterviewReplay({hasGoogleKey,embeddingAllowed,defaultModel}:{hasGoogleKey:boolean;embeddingAllowed:boolean;defaultModel:string}){
 const {t}=useI18n();const [open,setOpen]=useState(false);
 return <details className="replay-panel" onToggle={event=>setOpen(event.currentTarget.open)}><summary>{t("replayTitle")}</summary>{open&&<ReplayTool hasGoogleKey={hasGoogleKey} embeddingAllowed={embeddingAllowed} defaultModel={defaultModel}/>}</details>;
}
function ReplayTool({hasGoogleKey,embeddingAllowed,defaultModel}:{hasGoogleKey:boolean;embeddingAllowed:boolean;defaultModel:string}){
 const {t}=useI18n();const [models,setModels]=useState<{id:string;label:string}[]>([]),[model,setModel]=useState("");
 const [example,setExample]=useState("context"),[context,setContext]=useState(replayExamples[0].context),[script,setScript]=useState(replayExamples[0].frames);
 const [consent,setConsent]=useState(false),[speed,setSpeed]=useState(1),[expected,setExpected]=useState("");
 const [records,setRecords]=useState<ReplayRecord[]>([]),[current,setCurrent]=useState<{index:number;frame:ReplayFrame}|null>(null);
 const [busy,setBusy]=useState(false),[running,setRunning]=useState(false),[started,setStarted]=useState(false),[done,setDone]=useState(false),[error,setError]=useState("");
 const [retry,setRetry]=useState(0);const session=useRef<ReplaySession|null>(null),active=useRef(true),mode=useRef<"step"|"auto">("step");
 useEffect(()=>{active.current=true;return()=>{active.current=false;session.current?.stop();};},[]);
 useEffect(()=>{let valid=true;setModels([]);setModel("");if(hasGoogleKey)void aiRepository.listModels("google").then(list=>{if(valid){setModels(list);setModel(list.find(m=>m.id==="gemini-3.5-flash-lite")?.id??list.find(m=>m.id==="gemini-4-hydrogen")?.id??list.find(m=>m.id===defaultModel)?.id??list[0]?.id??"");}}).catch(e=>{if(valid)setError(String(e));});return()=>{valid=false;};},[hasGoogleKey,defaultModel,retry]);
 const reset=()=>{session.current?.stop();session.current=null;setBusy(false);setRunning(false);setStarted(false);setDone(false);setRecords([]);setCurrent(null);setError("");};
 const create=()=>{const frames=parseReplay(script);const runner=new ReplaySession(frames,{model,context,consent,embeddingAllowed,speed,onFrame:(index,frame)=>{if(active.current)setCurrent({index,frame});},onRecord:record=>{if(active.current)setRecords(v=>[...v,record]);},onBusy:value=>{if(active.current)setBusy(value);},onDone:()=>{if(active.current){setRunning(false);setDone(true);}}});session.current=runner;setStarted(true);return runner;};
 const start=(auto:boolean)=>{setError("");try{mode.current=auto?"auto":"step";const runner=session.current??create();if(auto){setRunning(true);runner.start();}else runner.next();}catch(e){setError(String(e));}};
 const stop=()=>{session.current?.stop();session.current=null;setRunning(false);setBusy(false);setStarted(false);setDone(true);};
 const valid=hasGoogleKey&&consent&&Boolean(model);const tokens=records.reduce((sum,r)=>sum+(r.report?.totalTokens??0),0);
 const thinkingLevel=["gemini-4-hydrogen","gemini-4-neon"].includes(model)?"LOW":"Google default";
 const raw={model,provider:"Google",thinkingLevel,timingGate:{finalOrPauseMs:700},context,script,speed,expectedTitle:expected,records};
 return <div>
  <p>{t("replayDescription")}</p><p className="metadata-hint">{t("replayLimit")}</p>
  {!hasGoogleKey&&<p>{t("semanticKeyMissing")}</p>}
  <fieldset disabled={started||busy||running||done}>
   <label>{t("replayModel")}<select value={model} onChange={e=>setModel(e.target.value)}><option value="" disabled>{t("aiChooseModel")}</option>{models.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
   <small>Google API · thinking: {thinkingLevel}</small>
   <button type="button" disabled={!hasGoogleKey} onClick={()=>setRetry(v=>v+1)}>{t("aiModelsRefresh")}</button>
   <label>{t("replayExample")}<select value={example} onChange={e=>{const value=replayExamples.find(x=>x.key===e.target.value)!;setExample(value.key);setContext(value.context);setScript(value.frames);}}>{replayExamples.map(e=><option key={e.key} value={e.key}>{t(({context:"replayExampleContext",correction:"replayExampleCorrection",background:"replayExampleBackground",multiple:"replayExampleMultiple",reference:"replayExampleReference"} as const)[e.key])}</option>)}</select></label>
   <label>{t("replayContext")}<textarea rows={3} maxLength={6000} value={context} onChange={e=>setContext(e.target.value)}/></label>
   <label>{t("replayScript")}<textarea rows={6} maxLength={40000} value={script} onChange={e=>setScript(e.target.value)}/></label><small>{t("replayFormat")}</small>
   <label>{t("replaySpeed")}<select value={speed} onChange={e=>setSpeed(Number(e.target.value))}><option value={1}>1×</option><option value={2}>2×</option><option value={4}>4×</option></select></label>
   <label>{t("replayExpected")}<input type="text" maxLength={200} value={expected} onChange={e=>setExpected(e.target.value)}/></label>
   <label className="ai-consent"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>{t("replayConsent")}</label>
  </fieldset>
  {!embeddingAllowed&&<p>{t("replayNoRetrieval")}</p>}
  <div className="ai-generate-actions"><button type="button" disabled={!valid||started||busy||done} onClick={()=>start(true)}>{t("replayPlay")}</button><button type="button" disabled={!valid||busy||running||done||(started&&mode.current==="auto")} onClick={()=>start(false)}>{t("replayStep")}</button><button type="button" disabled={!started} onClick={stop}>{t("replayStop")}</button><button type="button" onClick={reset}>{t("replayReset")}</button></div>
  <p role="status">{busy?<><LoaderCircle className="ai-generation-spinner" aria-hidden="true"/> {t("replayAnalyzing")}</>:done?t("replayDone"):t("replayIdle")} · tokens: {tokens}</p>
  {current&&<div className="replay-current"><strong>#{current.index+1} · {current.frame.atMs} ms · {current.frame.isFinal?"final":`partial / pause ${current.frame.pauseMs} ms`}</strong><p>{current.frame.text}</p></div>}
  {error&&<p role="alert" className="metadata-error">{error}</p>}
  <ol className="replay-records">{records.map((record,i)=>{
   const searches=record.searches??[];const embedMs=record.action==="duplicate"?0:searches.reduce((v,s)=>v+s.result.embeddingMs,0),localMs=record.action==="duplicate"?0:searches.reduce((v,s)=>v+s.result.localMs,0);
   const expectedRank=expected.trim()?searches.map(s=>s.result.hits.findIndex(h=>h.title.normalize("NFKC").trim()===expected.normalize("NFKC").trim())).filter(rank=>rank>=0).map(rank=>rank+1):[];
   return <li key={i}><strong>#{record.index+1} · {t(({wait:"replayWait",provisional:"replayProvisional",retrieve:"replayRetrieve",duplicate:"replayDuplicate",superseded:"replaySuperseded",error:"replayError"} as const)[record.action])}</strong>
    <small>{t("replayTimes")} — intent: {record.report?.analysisMs.toFixed(0)??"—"} ms · embedding: {embedMs.toFixed(0)} ms · local: {localMs.toFixed(1)} ms · {t("replayProcessing")}: {record.wallMs.toFixed(0)} ms · {t("replayLag")}: {record.lagMs.toFixed(0)} ms · {t("replayVisibleLatency")}: {(record.wallMs+record.lagMs).toFixed(0)} ms</small>
    {record.report&&<><p>state: {record.report.analysis.state} · correction: {String(record.report.analysis.isCorrection)} · tokens: {record.report.totalTokens} ({record.report.promptTokens}/{record.report.outputTokens}/{record.report.thinkingTokens})</p><p>{record.report.analysis.reason}</p>{record.report.analysis.intents.map((intent,j)=><blockquote key={j}><strong>{intent.question}</strong><p>{t("replayEvidence")}: {intent.evidence}</p></blockquote>)}</>}
    {record.error&&<p className="metadata-error">{record.error}</p>}
    {searches.map((search,j)=><div key={j}><strong>{search.question}</strong><small>{t("replayVectorCount")}: {search.result.validEntries} · top1−top2: {search.result.hits.length>1?(search.result.hits[0].score-search.result.hits[1].score).toFixed(3):"—"}</small><ol>{search.result.hits.map(hit=><li key={hit.noteId}><strong>{hit.title} · {hit.score.toFixed(3)}</strong><p>{hit.matchedText}</p><details><summary>{t("semanticAnswer")}</summary><p>{hit.preview}</p></details></li>)}</ol></div>)}
    {expected&&searches.length>0&&<p>{t("replayExpectedRank")}: {expectedRank.length?Math.min(...expectedRank):t("replayNotFound")}</p>}
   </li>;
  })}</ol>
  {records.length>0&&<><p className="metadata-hint">{t("replayScoreHint")}</p><details><summary>{t("replayJson")}</summary><textarea readOnly rows={10} aria-label={t("replayJson")} value={JSON.stringify(raw,null,2)}/></details></>}
 </div>;
}
