import { create } from "zustand";
export type Theme="system"|"light"|"dark";
type UI={theme:Theme;sidebarWidth:number;listWidth:number;lineHeight:number;setTheme:(t:Theme)=>void;setSidebarWidth:(n:number)=>void;setListWidth:(n:number)=>void;setLineHeight:(n:number)=>void};
const stored=()=>localStorage.getItem("notes.theme") as Theme||"system";
export const useUIStore=create<UI>((set)=>({theme:stored(),sidebarWidth:220,listWidth:320,lineHeight:Number(localStorage.getItem("notes.lineHeight"))||1.55,setTheme:(theme)=>{localStorage.setItem("notes.theme",theme);set({theme})},setSidebarWidth:(sidebarWidth)=>set({sidebarWidth}),setListWidth:(listWidth)=>set({listWidth}),setLineHeight:(lineHeight)=>{localStorage.setItem("notes.lineHeight",String(lineHeight));set({lineHeight})}}));
