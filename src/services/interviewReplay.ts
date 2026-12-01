import {interviewRepository,type InterviewRepository,type AnalysisReport,type SearchReport} from "../repositories/interviewRepository";
export type ReplayFrame={atMs:number;text:string;isFinal:boolean;pauseMs:number};
export type ReplayRecord={index:number;frame:ReplayFrame;action:"wait"|"provisional"|"retrieve"|"duplicate"|"superseded"|"error";report?:AnalysisReport;searches?:{question:string;result:SearchReport}[];error?:string;wallMs:number;lagMs:number};
export function parseReplay(text:string):ReplayFrame[]{
 const lines=text.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 if(!lines.length||lines.length>20)throw new Error("Use 1–20 transcript snapshots.");
 let previous=-1;
 return lines.map(line=>{const parts=line.split("|");const atMs=Number(parts.shift()?.trim());const kind=parts.shift()?.trim();const body=parts.join("|").trim();
  if(!Number.isFinite(atMs)||atMs<0||atMs<previous||atMs>120000||!body||body.length>8000||!(kind==="partial"||kind==="final"||/^pause:\d+$/.test(kind??"")))throw new Error("Format: milliseconds | partial / final / pause:700 | complete transcript at that time. Times must increase (0–120000).");
  previous=atMs;return{atMs,text:body,isFinal:kind==="final",pauseMs:kind?.startsWith("pause:")?Number(kind.slice(6)):0};
 });
}
export function decision(report:AnalysisReport,frame:ReplayFrame):"wait"|"provisional"|"retrieve"{
 if(report.analysis.state!=="request"||!report.analysis.intents.length)return"wait";
 return frame.isFinal||frame.pauseMs>=700?"retrieve":"provisional";
}
export class ReplaySession {
 private automatic=false;private stopped=false;private timers:ReturnType<typeof setTimeout>[]=[];private nextIndex=0;private latest=-1;private pending:number|null=null;private processing=false;private started=performance.now();private lastKey="";private previousQuestion="";private cached:{question:string;result:SearchReport}[]=[];
 constructor(private frames:ReplayFrame[],private options:{model:string;context:string;consent:boolean;embeddingAllowed:boolean;speed:number;onFrame:(index:number,frame:ReplayFrame)=>void;onRecord:(record:ReplayRecord)=>void;onBusy:(busy:boolean)=>void;onDone:()=>void},private repository:InterviewRepository=interviewRepository){}
 start(){this.automatic=true;this.started=performance.now();for(let i=0;i<this.frames.length;i++)this.timers.push(setTimeout(()=>this.accept(i),this.frames[i].atMs/this.options.speed));}
 next(){if(this.nextIndex<this.frames.length)this.accept(this.nextIndex);}
 stop(){this.stopped=true;this.pending=null;this.timers.forEach(clearTimeout);this.options.onBusy(false);}
 private accept(index:number){if(this.stopped)return;this.latest=index;this.nextIndex=index+1;this.options.onFrame(index,this.frames[index]);
  if(this.pending!==null){const old=this.pending;this.options.onRecord({index:old,frame:this.frames[old],action:"superseded",wallMs:0,lagMs:0});}
  this.pending=index;if(!this.processing)void this.drain();
 }
 private async drain(){this.processing=true;this.options.onBusy(true);
  while(this.pending!==null&&!this.stopped){const index=this.pending;this.pending=null;const frame=this.frames[index];const start=performance.now();const lagMs=this.automatic?Math.max(0,start-this.started-frame.atMs/this.options.speed):0;
   let record:ReplayRecord={index,frame,action:"wait",wallMs:0,lagMs};
   try{
    const report=await this.repository.analyze({model:this.options.model,transcript:frame.text,context:this.options.context,previousQuestion:this.previousQuestion,cloudConsent:this.options.consent});
    record.report=report;
    if(index!==this.latest){record.action="superseded";}
    else{
     record.action=decision(report,frame);
     if(record.action==="retrieve"){
      const questions=report.analysis.intents.map(i=>i.question);const key=JSON.stringify(questions.map(q=>q.normalize("NFKC").trim()));
      if(key===this.lastKey){record.action="duplicate";record.searches=this.cached;}
      else if(this.options.embeddingAllowed){
       const searches=[];for(const question of questions){if(this.stopped||index!==this.latest)break;searches.push({question,result:await this.repository.search(question)});}
       if(index!==this.latest)record.action="superseded";
       else if(!this.stopped){record.searches=searches;this.cached=searches;this.lastKey=key;this.previousQuestion=questions.join(" / ");}
      }
     }
    }
   }catch(error){record.action="error";record.error=String(error);}
   record.wallMs=performance.now()-start;
   if(!this.stopped)this.options.onRecord(record);
  }
  this.processing=false;if(!this.stopped){this.options.onBusy(false);if(this.nextIndex>=this.frames.length)this.options.onDone();}
 }
}
export const replayExamples: {key:"context"|"correction"|"background"|"multiple"|"reference";context:string;frames:string}[] = [
 {key:"context",context:"面接官: 生成AIを使ったシステム開発の経験がありますか？\n候補者: はい、以前のプロジェクトで経験があります。",frames:"0 | partial | 弊社でも生成AIの活用を進めています。\n1500 | partial | 弊社でも生成AIの活用を進めています。先ほど開発経験があるとおっしゃいましたが、\n3500 | final | 弊社でも生成AIの活用を進めています。先ほど開発経験があるとおっしゃいましたが、そのときはどのような役割だったんですか？"},
 {key:"correction",context:"",frames:"0 | partial | 転職理由を教えて\n1400 | partial | 転職理由を教えて、というより、\n3300 | final | 転職理由を教えて、というより、なぜ今の会社ではやりたいことを実現できないのでしょうか？"},
 {key:"background",context:"",frames:"0 | partial | 弊社はモバイル事業に力を入れています。\n1800 | final | 弊社はモバイル事業に力を入れています。生成AIも活用しています。"},
 {key:"multiple",context:"",frames:"0 | partial | 自己紹介をお願いします。それから、\n2300 | final | 自己紹介をお願いします。それから、今回転職しようと思った理由も教えてください。"},
 {key:"reference",context:"面接官: 当社に興味を持った理由を教えてください。\n候補者: 大きく2つあります。1つ目はモバイル事業のシステム開発に経験を活かせることです。",frames:"0 | final | もう一つの理由についても聞かせてください。"},
];
