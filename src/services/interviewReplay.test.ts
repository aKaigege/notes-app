import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {decision,parseReplay,ReplaySession,type ReplayRecord} from "./interviewReplay";
import type {AnalysisReport,InterviewRepository} from "../repositories/interviewRepository";
const report=(question="担当した役割は？",state:AnalysisReport["analysis"]["state"]="request"):AnalysisReport=>({model:"test",analysisMs:100,promptTokens:10,outputTokens:5,thinkingTokens:0,totalTokens:15,analysis:{state,isCorrection:false,intents:state==="request"?[{question,evidence:"役割"}]:[],reason:"short evidence summary"}});
const search={hits:[],embeddingMs:10,localMs:1,totalMs:11,validEntries:5};
beforeEach(()=>vi.useFakeTimers());afterEach(()=>vi.useRealTimers());
function setup(frames= parseReplay("0 | final | 役割を教えてください。")){
 const records:ReplayRecord[]=[];const repository={analyze:vi.fn().mockResolvedValue(report()),search:vi.fn().mockResolvedValue(search)} satisfies InterviewRepository;
 const session=new ReplaySession(frames,{model:"test",context:"",consent:true,embeddingAllowed:true,speed:1,onFrame:vi.fn(),onRecord:r=>records.push(r),onBusy:vi.fn(),onDone:vi.fn()},repository);
 return{session,repository,records};
}
describe("transcript replay gating",()=>{
 it("parses replacement snapshots and rejects invalid timing",()=>{
  expect(parseReplay("0 | partial | 背景\n1000 | pause:700 | 役割は？")[1].pauseMs).toBe(700);
  expect(()=>parseReplay("10 | final | a\n0 | final | b")).toThrow();expect(()=>parseReplay("0 | unknown | a")).toThrow();
 });
 it("requires both a complete request and a final/pause signal",()=>{
  const partial=parseReplay("0 | partial | 役割は？")[0];expect(decision(report(),partial)).toBe("provisional");
  expect(decision(report(),{...partial,pauseMs:700})).toBe("retrieve");expect(decision(report(),{...partial,isFinal:true})).toBe("retrieve");
  expect(decision(report("","background"),{...partial,isFinal:true})).toBe("wait");expect(decision(report("","ambiguous"),{...partial,isFinal:true})).toBe("wait");
 });
 it("does not retrieve for background or unfinished turns",async()=>{
  const x=setup(parseReplay("0 | partial | 役割は？\n10 | final | 会社の背景です。"));x.session.next();await vi.advanceTimersByTimeAsync(0);expect(x.records[0].action).toBe("provisional");
  x.repository.analyze.mockResolvedValue(report("","background"));x.session.next();await vi.advanceTimersByTimeAsync(0);expect(x.repository.search).not.toHaveBeenCalled();
 });
 it("discards an old analysis after a later correction arrives",async()=>{
  const x=setup(parseReplay("0 | partial | 転職理由は\n10 | final | というより今の会社で実現できないのは？"));let finish!:(value:AnalysisReport)=>void;
  x.repository.analyze.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;})).mockResolvedValue(report("今の会社で実現できない理由は？"));
  x.session.start();await vi.advanceTimersByTimeAsync(11);finish(report("転職理由は？"));await vi.advanceTimersByTimeAsync(0);
  expect(x.records[0].action).toBe("superseded");expect(x.repository.search).toHaveBeenCalledExactlyOnceWith("今の会社で実現できない理由は？");
 });
 it("reuses a repeated normalized question",async()=>{
  const x=setup(parseReplay("0 | final | 役割は？\n10 | final | 役割は？"));x.session.next();await vi.advanceTimersByTimeAsync(0);x.session.next();await vi.advanceTimersByTimeAsync(0);
  expect(x.repository.search).toHaveBeenCalledTimes(1);expect(x.records[1].action).toBe("duplicate");
 });
 it("does not count human waiting between manual steps as model backlog",async()=>{
  const x=setup();await vi.advanceTimersByTimeAsync(10000);x.session.next();await vi.advanceTimersByTimeAsync(0);expect(x.records[0].lagMs).toBe(0);
 });
 it("stopping prevents a pending result from starting retrieval",async()=>{
  const x=setup();let finish!:(value:AnalysisReport)=>void;x.repository.analyze.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  x.session.next();x.session.stop();finish(report());await vi.advanceTimersByTimeAsync(0);expect(x.records).toHaveLength(0);expect(x.repository.search).not.toHaveBeenCalled();
 });
});
