import { useEffect, useRef, useState } from "react";
import { liveInterviewRepository as repo, type CaptionEvent } from "../../repositories/liveInterviewRepository";
import { isCaptionOnly, parseRecallFlowFinals, updateCaption } from "../../services/liveInterview";
import { useI18n } from "../../i18n";

export function useLiveInterview() {
  const { t } = useI18n();
  const [project, setProject] = useState("");
  const [audioConsent, setAudioConsent] = useState(false);
  const [locale, setLocale] = useState("ja-JP");
  const [capture, setCapture] = useState<"idle" | "starting" | "running">("idle");
  const [replaying, setReplaying] = useState(false);
  const [microphoneTest, setMicrophoneTest] = useState(false);
  const caption = useRef({ final: "", interim: "" });
  const [consent, setConsent] = useState(false);
  const cloudAllowed = useRef(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [replay, setReplay] = useState<string[]>([]);
  const [next, setNext] = useState(0);
  const session = useRef(0);
  const turn = useRef(0);
  const choicesTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => {
    session.current++;
    turn.current++;
    clearTimeout(choicesTimer.current);
  }, []);

  function showCaption() {
    return repo.present("caption", { ...caption.current, empty: t("liveWaiting") });
  }

  function showError(reason: unknown) { setError(String(reason)); }

  async function processFinal(text: string) {
    const current = ++turn.current;
    setError("");
    setStatus(t("liveSearching"));
    try {
      await repo.cancelAnswer();
      if (current !== turn.current) return;
      const result = await repo.match(text);
      if (current !== turn.current) return;
      if (result.matched) {
        clearTimeout(choicesTimer.current);
        const expiresAt = Date.now() + 5000;
        choicesTimer.current = setTimeout(() => {
          if (current === turn.current) setStatus("");
          void repo.present("choices", null).catch(showError);
        }, 5000);
        await repo.present("choices", { candidates: result.candidates, expiresAt });
        if (current === turn.current) setStatus(t("liveChoose"));
        return;
      }
      if (!cloudAllowed.current) {
        setStatus(t("liveNoLocal"));
        return;
      }

      setStatus(t("liveClassifying"));
      const title = t("liveGeminiAnswer");
      // Keep the previous script visible until the first usable delta arrives.
      let generated = "";
      const answered = await repo.stream(text, cloudAllowed.current, (delta) => {
        if (current !== turn.current || !cloudAllowed.current) return;
        generated += delta;
        if (generated.trim()) {
          setStatus(t("liveGenerating"));
          void repo.present("script", { title, text: generated }).catch(showError);
        }
      });
      if (current === turn.current) setStatus(answered ? "" : t("liveNoRequest"));
    } catch (reason) {
      if (current === turn.current) {
        setStatus("");
        if (cloudAllowed.current || !String(reason).includes("generation was stopped")) {
          setError(String(reason));
        }
      }
    }
  }

  function receive(event: CaptionEvent) {
    if (event.kind === "running") {
      setCapture("running");
    } else if (event.kind === "error") {
      setCapture("idle");
      setError(event.text);
      void repo.present("caption", null).catch(showError);
    } else {
      caption.current = updateCaption(caption.current, event);
      void showCaption().catch(showError);
      if (event.kind === "final" && !isCaptionOnly(event.text)) void processFinal(event.text.trim());
    }
  }

  async function start(useMicrophone: boolean) {
    const current = ++session.current;
    turn.current++;
    clearTimeout(choicesTimer.current);
    setError("");
    setStatus("");
    setReplaying(false);
    setMicrophoneTest(useMicrophone);
    setCapture("starting");
    caption.current = { final: "", interim: "" };
    try {
      await Promise.all([showCaption(), repo.present("choices", null)]);
      if (session.current !== current) return;
      await repo.start(locale, project.trim(), audioConsent, useMicrophone, (event) => {
        if (session.current === current) receive(event);
      });
    } catch (reason) {
      if (session.current === current) receive({ kind: "error", text: String(reason) });
    }
  }

  async function stop() {
    session.current++;
    turn.current++;
    clearTimeout(choicesTimer.current);
    setCapture("idle");
    setReplaying(false);
    setStatus("");
    caption.current = { final: "", interim: "" };
    try {
      await Promise.all([repo.stop(), repo.present("caption", null), repo.present("choices", null), repo.present("script", null)]);
    } catch (reason) {
      setError(String(reason));
    }
  }

  async function loadReplay(file: File) {
    setError("");
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error(t("liveReplayTooLarge"));
      const finals = parseRecallFlowFinals(await file.text());
      setReplay(finals);
      setNext(0);
      if (!finals.length) setError(t("liveReplayEmpty"));
    } catch (reason) {
      setReplay([]);
      setNext(0);
      setError(String(reason));
    }
  }

  return {
    project, setProject, audioConsent, setAudioConsent, locale, setLocale, capture,
    microphoneTest, consent, status, error, replay, next, replaying, start, stop, loadReplay,
    setGeminiConsent(value: boolean) {
      cloudAllowed.current = value;
      setConsent(value);
      if (!value) void repo.cancelAnswer().catch(showError);
    },
    replayNext() {
      const text = replay[next];
      if (text) {
        setReplaying(true);
        receive({ kind: "final", text });
        setNext(next + 1);
      }
    },
  };
}

export function LiveInterviewSettings({ controls }: { controls: ReturnType<typeof useLiveInterview> }) {
  const { t } = useI18n();
  const { project, setProject, audioConsent, setAudioConsent, locale, setLocale, capture,
    microphoneTest, consent, status, error, replay, next, replaying, start, stop, loadReplay, setGeminiConsent, replayNext } = controls;
  return <section className="live-settings" aria-label={t("liveCaption")}>
    <h3>{t("liveCaption")}</h3>
    <p className="metadata-hint">{t("liveVectorHint")}</p>
    <div className="live-controls">
      <label>{t("liveSttProject")}
        <input value={project} disabled={capture !== "idle"} maxLength={63} spellCheck={false}
          onChange={(event) => setProject(event.target.value)} />
      </label>
      <label>{t("liveLanguage")}<select value={locale} disabled={capture !== "idle"} onChange={(event) => setLocale(event.target.value)}>
        <option value="ja-JP">日本語</option>
        <option value="en-US">English</option>
        <option value="cmn-Hans-CN">简体中文</option>
      </select></label>
      {capture === "idle" ? <>
        <button type="button" disabled={!project.trim() || !audioConsent} onClick={() => void start(false)}>
          {t("liveStart")}
        </button>
        <button type="button" disabled={!project.trim() || !audioConsent} onClick={() => void start(true)}>
          {t("liveMicTest")}
        </button>
      </> : null}
      {(capture !== "idle" || replaying) && <button type="button" onClick={() => void stop()}>{t("liveStop")}</button>}
      <span role="status">{capture !== "idle" && t(capture === "starting" ? "liveStarting" :
        microphoneTest ? "liveMicListening" : "liveListening")}</span>
    </div>
    <label className="ai-consent"><input type="checkbox" checked={audioConsent} onChange={(event) => {
      setAudioConsent(event.target.checked);
      if (!event.target.checked && capture !== "idle") void stop();
    }} />{t("liveSttConsent")}</label>
    <label className="ai-consent"><input type="checkbox" checked={consent}
      onChange={(event) => setGeminiConsent(event.target.checked)} />{t("liveConsent")}</label>
    {status && <div role="status" className="live-status">{status}</div>}
    {error && <div role="alert" className="live-error">{error}</div>}
    <details className="live-replay">
      <summary>{t("liveReplay")}</summary>
      <label>RecallFlow <code>events.jsonl</code> <input type="file" accept=".jsonl" disabled={capture !== "idle"} onChange={(event) => {
        const file = event.target.files?.[0];
        if (file) void loadReplay(file);
        event.target.value = "";
      }} /></label>
      <button type="button" disabled={capture !== "idle" || next >= replay.length}
        onClick={replayNext}>
        {t("liveReplayNext")} {replay.length > 0 && `(${next}/${replay.length})`}
      </button>
    </details>
  </section>;
}
