import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { liveInterviewRepository as repo, type CaptionEvent, type LivePendingAnswer } from "../../repositories/liveInterviewRepository";
import { INTERVIEW_CHOICES_TIMEOUT_MS, INTERVIEW_FRAGMENT_PAUSE_MS, INTERVIEW_QUESTION_PAUSE_MS, isCaptionOnly, isInterviewQuestion, parseRecallFlowFinals, updateCaption } from "../../services/liveInterview";
import { readLiveCaptionSize, readTeleprompterOptions } from "../../stores/uiStore";
import { useI18n } from "../../i18n";

export function useLiveInterview() {
  const { t, locale: appLocale } = useI18n();
  const [savedProject, setSavedProject] = useState<string | null>(null);
  const [audioConsent, setAudioConsent] = useState(false);
  const [consent, setConsent] = useState(false);
  const cloudAllowed = useRef(false);
  const setupLoaded = useRef(false);
  const [locale, setLocale] = useState("ja-JP");
  const [capture, setCapture] = useState<"idle" | "starting" | "running">("idle");
  const captureRef = useRef<"idle" | "starting" | "running">("idle");
  const [replaying, setReplaying] = useState(false);
  const [microphoneTest, setMicrophoneTest] = useState(false);
  const caption = useRef({ final: "", interim: "" });
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [replay, setReplay] = useState<string[]>([]);
  const [next, setNext] = useState(0);
  const session = useRef(0);
  const turn = useRef(0);
  const choicesTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const questionTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const fragments = useRef("");
  const awaitingFinal = useRef(false);
  const resetQuestion = useCallback(() => {
    clearTimeout(questionTimer.current);
    fragments.current = "";
    awaitingFinal.current = false;
  }, []);
  const onGeminiOpened = useRef<(() => void) | null>(null);

  const setCaptureState = useCallback((nextState: "idle" | "starting" | "running") => {
    captureRef.current = nextState;
    setCapture(nextState);
  }, []);

  useEffect(() => () => {
    session.current++;
    turn.current++;
    clearTimeout(choicesTimer.current);
    resetQuestion();
  }, [resetQuestion]);

  const stop = useCallback(async () => {
    session.current++;
    turn.current++;
    clearTimeout(choicesTimer.current);
    resetQuestion();
    setCaptureState("idle");
    setReplaying(false);
    setStatus("");
    caption.current = { final: "", interim: "" };
    try {
      await Promise.all([
        repo.stop(),
        repo.present("caption", null),
        repo.present("choices", null),
        repo.present("script", null),
      ]);
    } catch (reason) {
      setError(String(reason));
    }
  }, [resetQuestion, setCaptureState]);

  const refreshSetup = useCallback(async () => {
    try {
      const setup = await repo.getSetup();
      const nextProject = setup.projectId?.trim() || null;
      setSavedProject(nextProject);
      setAudioConsent(setup.audioConsent);
      cloudAllowed.current = setup.geminiConsent;
      setConsent(setup.geminiConsent);
      if (!setup.geminiConsent) {
        void repo.cancelAnswer().catch(() => {});
      }
      if (captureRef.current !== "idle" && (!nextProject || !setup.audioConsent)) {
        void stop();
      }
    } catch {
      setupLoaded.current = false;
    }
  }, [stop]);

  const loadSetup = useCallback(async () => {
    if (setupLoaded.current) return;
    setupLoaded.current = true;
    await refreshSetup();
  }, [refreshSetup]);

  useEffect(() => {
    const onChanged = () => {
      setupLoaded.current = true;
      void refreshSetup();
    };
    addEventListener("ai:settings-changed", onChanged);
    return () => removeEventListener("ai:settings-changed", onChanged);
  }, [refreshSetup]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen("live-interview:stopped", () => {
      if (disposed) return;
      session.current++;
      turn.current++;
      clearTimeout(choicesTimer.current);
      resetQuestion();
      setCaptureState("idle");
      setReplaying(false);
      setStatus("");
      caption.current = { final: "", interim: "" };
      void Promise.all([
        repo.present("caption", null),
        repo.present("choices", null),
        repo.present("script", null),
      ]).catch(() => {});
    }).then((stopListener) => {
      if (disposed) stopListener();
      else unlisten = stopListener;
    }).catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [resetQuestion, setCaptureState]);

  useEffect(() => {
    let disposed = false;
    let stopCancel: (() => void) | undefined;
    let stopOpened: (() => void) | undefined;
    void listen("live-interview:answer-cancelled", () => {
      if (disposed) return;
      turn.current++;
      onGeminiOpened.current = null;
      setStatus("");
    }).then((unlisten) => {
      if (disposed) unlisten();
      else stopCancel = unlisten;
    }).catch(() => {});
    void listen("live-interview:gemini-opened", () => {
      if (disposed) return;
      onGeminiOpened.current?.();
    }).then((unlisten) => {
      if (disposed) unlisten();
      else stopOpened = unlisten;
    }).catch(() => {});
    return () => {
      disposed = true;
      stopCancel?.();
      stopOpened?.();
    };
  }, []);

  function showCaption() {
    const size = readLiveCaptionSize();
    return repo.present("caption", { ...caption.current, empty: t("liveWaiting"), ...(size ?? {}) });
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
      const topScore = result.candidates[0]?.score ?? 0;
      const shouldFallback = result.fallback ?? (!result.matched || topScore < 0.8);
      const willUseGemini = shouldFallback && cloudAllowed.current;
      const title = t("liveGeminiAnswer");
      let activeCandidates = result.matched ? result.candidates : [];
      let choicesExpiresAt: number | null = result.matched ? Date.now() + INTERVIEW_CHOICES_TIMEOUT_MS : null;
      let pendingAnswer: LivePendingAnswer | null = willUseGemini
        ? { status: t("liveClassifying"), streaming: true }
        : null;

      let choicesFlushing = false;
      let choicesDirty = false;
      const syncChoices = () => {
        const hasActiveCandidates = activeCandidates.length > 0 && choicesExpiresAt !== null && choicesExpiresAt > Date.now();
        if (!hasActiveCandidates && !pendingAnswer) {
          return repo.present("choices", null);
        }
        return repo.present("choices", {
          candidates: hasActiveCandidates ? activeCandidates : [],
          expiresAt: hasActiveCandidates ? choicesExpiresAt : null,
          pending: pendingAnswer,
        });
      };

      const flushChoices = async () => {
        if (choicesFlushing) return;
        choicesFlushing = true;
        try {
          while (choicesDirty && current === turn.current) {
            choicesDirty = false;
            await syncChoices();
          }
        } catch (reason) {
          showError(reason);
        } finally {
          choicesFlushing = false;
        }
      };

      function scheduleChoicesExpiry() {
        clearTimeout(choicesTimer.current);
        choicesTimer.current = setTimeout(() => {
          activeCandidates = [];
          choicesExpiresAt = null;
          if (current === turn.current) {
            setStatus((currentStatus) => (currentStatus === t("liveChoose") ? "" : currentStatus));
            choicesDirty = true;
            void flushChoices();
          } else {
            void repo.present("choices", null).catch(showError);
          }
        }, INTERVIEW_CHOICES_TIMEOUT_MS);
      }

      if (result.matched) {
        scheduleChoicesExpiry();
        await syncChoices();
        if (current !== turn.current) return;
        if (!willUseGemini) {
          setStatus(t("liveChoose"));
          return;
        }
      } else if (!willUseGemini) {
        clearTimeout(choicesTimer.current);
        await syncChoices();
        if (current === turn.current) setStatus(t("liveNoLocal"));
        return;
      } else {
        clearTimeout(choicesTimer.current);
        await syncChoices();
        if (current !== turn.current) return;
      }

      setStatus(t("liveClassifying"));
      const prompterOptions = readTeleprompterOptions(appLocale);
      let generated = "";
      let sourceTitles: string[] = [];
      let openedPrompter = false;
      let prompterClosed = false;
      let flushing = false;
      let dirty = false;

      const flushPrompter = async () => {
        if (flushing || prompterClosed || !openedPrompter) return;
        flushing = true;
        try {
          while (dirty && !prompterClosed && current === turn.current && cloudAllowed.current) {
            dirty = false;
            const alive = await repo.presentTeleprompter(title, generated, prompterOptions, false, false);
            if (!alive) {
              prompterClosed = true;
              break;
            }
          }
        } catch (reason) {
          showError(reason);
        } finally {
          flushing = false;
        }
      };

      onGeminiOpened.current = () => {
        if (current !== turn.current) return;
        openedPrompter = true;
        pendingAnswer = null;
        if (generated.trim()) {
          dirty = true;
          void flushPrompter();
        }
      };

      try {
        const answered = await repo.stream(text, cloudAllowed.current, (delta) => {
          if (current !== turn.current || !cloudAllowed.current || prompterClosed) return;
          generated += delta;
          if (generated.trim()) {
            setStatus(t("liveGenerating"));
            if (openedPrompter) {
              dirty = true;
              void flushPrompter();
            } else {
              pendingAnswer = { status: t("liveGenerating"), title, text: generated, streaming: true, ...(sourceTitles.length ? { sources: sourceTitles } : {}) };
              choicesDirty = true;
              void flushChoices();
            }
          }
        }, (sources) => {
          if (current !== turn.current || !cloudAllowed.current) return;
          sourceTitles = sources;
          if (sources.length && pendingAnswer?.text) {
            pendingAnswer = { ...pendingAnswer, sources };
            choicesDirty = true;
            void flushChoices();
          }
        }, (candidates) => {
          if (current !== turn.current || !cloudAllowed.current) return;
          activeCandidates = candidates;
          clearTimeout(choicesTimer.current);
          choicesExpiresAt = candidates.length ? Date.now() + INTERVIEW_CHOICES_TIMEOUT_MS : null;
          if (candidates.length) scheduleChoicesExpiry();
          choicesDirty = true;
          void flushChoices();
        });
        if (current === turn.current) {
          onGeminiOpened.current = null;
          if (openedPrompter) {
            if (!prompterClosed) {
              await flushPrompter();
              void repo.presentTeleprompter(title, generated, prompterOptions, false, true).catch(showError);
            }
          } else if (answered && generated.trim()) {
            pendingAnswer = { status: "", title, text: generated, streaming: false, ...(sourceTitles.length ? { sources: sourceTitles } : {}) };
            choicesDirty = true;
            await flushChoices();
          } else if (pendingAnswer !== null) {
            pendingAnswer = null;
            choicesDirty = true;
            await flushChoices();
          }
          setStatus(answered ? "" : activeCandidates.length ? t("liveChoose") : t("liveNoRequest"));
        }
      } catch (streamError) {
        if (current === turn.current) {
          onGeminiOpened.current = null;
          if (pendingAnswer !== null) {
            pendingAnswer = null;
            choicesDirty = true;
            void flushChoices();
          }
          if (openedPrompter && !prompterClosed) {
            void repo.presentTeleprompter(title, generated, prompterOptions, false, true).catch(() => {});
          }
        }
        throw streamError;
      }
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
      setCaptureState("running");
    } else if (event.kind === "error") {
      resetQuestion();
      setCaptureState("idle");
      setError(event.text);
      void repo.present("caption", null).catch(showError);
    } else {
      caption.current = updateCaption(caption.current, event);
      void showCaption().catch(showError);
      if (event.kind === "interim") {
        if (!event.text.trim() || !fragments.current) return;
        awaitingFinal.current = true;
      } else {
        awaitingFinal.current = false;
        if (isCaptionOnly(event.text)) return;
        fragments.current = [fragments.current, event.text.trim()].filter(Boolean).join(" ");
        if (fragments.current.length > 2000) fragments.current = event.text.trim().slice(0, 2000);
      }
      clearTimeout(questionTimer.current);
      const ready = !awaitingFinal.current && isInterviewQuestion(fragments.current);
      questionTimer.current = setTimeout(() => {
        const question = fragments.current;
        const complete = !awaitingFinal.current && isInterviewQuestion(question);
        resetQuestion();
        if (complete) void processFinal(question);
      }, ready ? INTERVIEW_QUESTION_PAUSE_MS : INTERVIEW_FRAGMENT_PAUSE_MS);
    }
  }

  async function start(useMicrophone: boolean) {
    if (!savedProject || !audioConsent) return;
    const current = ++session.current;
    turn.current++;
    clearTimeout(choicesTimer.current);
    resetQuestion();
    setError("");
    setStatus("");
    setReplaying(false);
    setMicrophoneTest(useMicrophone);
    setCaptureState("starting");
    caption.current = { final: "", interim: "" };
    try {
      await Promise.all([showCaption(), repo.present("choices", null)]);
      if (session.current !== current) return;
      await repo.start(locale, savedProject, audioConsent, useMicrophone, (event) => {
        if (session.current === current) receive(event);
      });
    } catch (reason) {
      if (session.current === current) receive({ kind: "error", text: String(reason) });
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

  const isReady = Boolean(savedProject && audioConsent);

  return {
    savedProject, audioConsent, consent, isReady, loadSetup, refreshSetup,
    locale, setLocale, capture, microphoneTest, status, error, replay, next, replaying,
    start, stop, loadReplay,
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

export function LiveCaptionControls({ controls }: { controls: ReturnType<typeof useLiveInterview> }) {
  const { t } = useI18n();
  const {
    isReady, loadSetup, locale, setLocale, capture, microphoneTest,
    status, error, replaying, start, stop,
  } = controls;

  useEffect(() => {
    void loadSetup();
  }, [loadSetup]);

  return <>
    <label>
      <span>{t("liveLanguage")}</span>
      <select value={locale} disabled={!isReady || capture !== "idle"} onChange={(event) => setLocale(event.target.value)}>
        <option value="ja-JP">日本語</option>
        <option value="en-US">English</option>
        <option value="cmn-Hans-CN">简体中文</option>
      </select>
    </label>
    <div className="live-appearance-actions">
      {capture === "idle" ? <>
        <button type="button" className="live-btn primary" disabled={!isReady} onClick={() => void start(false)}>
          {t("liveStart")}
        </button>
        <button type="button" className="live-btn" disabled={!isReady} onClick={() => void start(true)}>
          {t("liveMicTest")}
        </button>
      </> : null}
      {(capture !== "idle" || replaying) && <button type="button" className="live-btn danger" onClick={() => void stop()}>{t("liveStop")}</button>}
      {capture !== "idle" && <span role="status" className="live-capture-status">{t(capture === "starting" ? "liveStarting" :
        microphoneTest ? "liveMicListening" : "liveListening")}</span>}
    </div>
    {!isReady && <p className="appearance-hint">{t("liveSetupRequired")}</p>}
    {status && <div role="status" className="live-status">{status}</div>}
    {error && <div role="alert" className="live-error">{error}</div>}
  </>;
}
