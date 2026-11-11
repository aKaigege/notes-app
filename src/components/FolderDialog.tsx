import { useEffect, useRef, useState } from "react";
import type { Folder } from "../types/notes";

export type FolderDialogState={kind:"create"}|{kind:"rename"|"delete";folder:Folder};
type Props={state:FolderDialogState|null;busy:boolean;onClose:()=>void;onSubmit:(name?:string)=>void};
export function FolderDialog({state,busy,onClose,onSubmit}:Props){
 const [name,setName]=useState("");const input=useRef<HTMLInputElement>(null);
 useEffect(()=>{setName(state&&state.kind!=="create"?state.folder.name:"");setTimeout(()=>input.current?.focus(),0)},[state]);
 if(!state)return null;const deleting=state.kind==="delete";
 return <div className="dialog-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><section className="dialog" role="dialog" aria-modal="true" aria-labelledby="folder-dialog-title">
  <h2 id="folder-dialog-title">{state.kind==="create"?"New Folder":state.kind==="rename"?"Rename Folder":"Delete Folder?"}</h2>
  {deleting?<p>“{state.folder.name}” and its notes will move to Recently Deleted. You can restore individual notes later.</p>:<form onSubmit={e=>{e.preventDefault();if(name.trim())onSubmit(name.trim())}}><label>Folder name<input ref={input} value={name} maxLength={80} onChange={e=>setName(e.target.value)} /></label></form>}
  <div className="dialog-actions"><button onClick={onClose} disabled={busy}>Cancel</button><button className={deleting?"destructive":"primary"} disabled={busy||(!deleting&&!name.trim())} onClick={()=>onSubmit(deleting?undefined:name.trim())}>{busy?"Working…":deleting?"Delete":"Save"}</button></div>
 </section></div>;
}
