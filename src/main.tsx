import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { InterviewOverlay } from "./features/interview/InterviewOverlay";
import { StickyApp } from "./features/stickies/StickyApp";
import { TeleprompterApp } from "./features/teleprompter/TeleprompterApp";
import { StickyGroupApp } from "./features/stickies/StickyGroupApp";

const view=new URLSearchParams(window.location.search).get("view");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {view==="interview-overlay"?<InterviewOverlay/>:view==="sticky"?<StickyApp/>:view==="sticky-group"?<StickyGroupApp/>:view==="teleprompter"?<TeleprompterApp/>:<App />}
  </React.StrictMode>,
);
