import { useEffect, useRef } from "react";
import { emit } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { RotateCcw, X } from "lucide-react";
import { LiveCaptionControls, type useLiveInterview } from "../interview/LiveInterviewSettings";
import { useUIStore, type PrompterAlignment, type StickyColor } from "../../stores/uiStore";
import { useI18n } from "../../i18n";
import "./appearance.css";

const colors: StickyColor[] = ["yellow", "blue", "green", "pink", "purple", "gray"];
type Choice = { label: string; value: number };
const closest = (value: number, choices: Choice[]) => choices.reduce((best, item) => Math.abs(item.value - value) < Math.abs(best.value - value) ? item : best).value;
function ThreeChoices({ value, choices, onChange, label }: { value: number; choices: Choice[]; onChange: (value: number) => void; label: string }) {
  const selected = closest(value, choices);
  return <div className="three-choices" role="group" aria-label={label}>{choices.map((choice) => <button type="button" key={choice.value} className={choice.value === selected ? "selected" : ""} onClick={() => onChange(choice.value)} aria-pressed={choice.value === selected}>{choice.label}</button>)}</div>;
}
function OpacitySlider({ value, onChange, label }: { value: number; onChange: (value: number) => void; label: string }) {
  return <div className="opacity-control">
    <input type="range" min="0.5" max="1" step="0.01" value={value} onChange={(event) => onChange(Number(event.target.value))} aria-label={label} />
    <output>{Math.round(value * 100)}%</output>
  </div>;
}
function AlignmentChoices({ value, onChange, labels }: { value: PrompterAlignment; onChange: (value: PrompterAlignment) => void; labels: Record<PrompterAlignment, string> }) {
  return <div className="three-choices" role="group">{(["left", "center", "justify"] as const).map((item) => <button type="button" key={item} className={item === value ? "selected" : ""} onClick={() => onChange(item)} aria-pressed={item === value}>{labels[item]}</button>)}</div>;
}

export function AppearancePanel({ onClose, liveInterview }: { onClose: () => void; liveInterview?: ReturnType<typeof useLiveInterview> }) {
  const settings = useUIStore();
  const { t } = useI18n();
  const isMac = /Macintosh|Mac OS X/.test(navigator.userAgent);
  const textSizes = [{ label: t("small"), value: 15 }, { label: t("normal"), value: 17 }, { label: t("large"), value: 20 }];
  const noteLines = [{ label: t("compact"), value: 1.35 }, { label: t("normal"), value: 1.55 }, { label: t("relaxed"), value: 1.8 }];
  const prompterSizes = [{ label: t("small"), value: 21 }, { label: t("normal"), value: 25 }, { label: t("large"), value: 31 }];
  const prompterLines = [{ label: t("compact"), value: 1.15 }, { label: t("normal"), value: 1.3 }, { label: t("relaxed"), value: 1.5 }];
  const prompterWindows = [{ label: t("small"), value: 0.84 }, { label: t("normal"), value: 1 }, { label: t("large"), value: 1.22 }];
  const captionSizes = [{ label: t("small"), value: 16 }, { label: t("normal"), value: 19 }, { label: t("large"), value: 24 }];
  const speeds = [{ label: t("slow"), value: 18 }, { label: t("normal"), value: 32 }, { label: t("fast"), value: 52 }];
  const preview = useRef<HTMLDivElement>(null);
  const hovered = useRef(false);
  const previewOffset = useRef(0);
  const setProtection = (target: "main" | "sticky" | "prompter", enabled: boolean) => {
    void invoke("set_capture_protection", { target, protected: enabled });
  };

  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);

  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const element = preview.current;
      if (element && !hovered.current) {
        previewOffset.current += ((now - last) * settings.prompterSpeed) / 1000;
        if (previewOffset.current >= element.scrollHeight / 2) previewOffset.current = 0;
        element.scrollTop = previewOffset.current;
      }
      last = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [settings.prompterSpeed]);

  return (
    <div className="appearance-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="appearance-panel" role="dialog" aria-modal="true" aria-labelledby="appearance-title" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <div><h2 id="appearance-title">{t("appearance")}</h2><p>{t("appearanceSubtitle")}</p></div>
          <button onClick={onClose} aria-label={t("closeSettings")}><X /></button>
        </header>

        <div className="appearance-content">
          <fieldset><legend>{t("general")}</legend>
            <label><span>{t("language")}</span><select value={settings.language} onChange={(event) => settings.setLanguage(event.target.value as typeof settings.language)}><option value="system">{t("system")}</option><option value="zh-CN">简体中文</option><option value="zh-TW">繁體中文</option><option value="ja">日本語</option><option value="en">English</option></select></label>
            <label><span>{t("theme")}</span><select value={settings.theme} onChange={(event) => settings.setTheme(event.target.value as typeof settings.theme)}><option value="system">{t("system")}</option><option value="light">{t("light")}</option><option value="dark">{t("dark")}</option></select></label>
            <label><span>{t("motion")}</span><select value={settings.motion} onChange={(event) => settings.setMotion(event.target.value as typeof settings.motion)}><option value="system">{t("system")}</option><option value="reduce">{t("reduced")}</option><option value="full">{t("full")}</option></select></label>
          </fieldset>

          <fieldset><legend>{t("notesStickies")}</legend>
            <label><span>{t("textSize")}</span><ThreeChoices label={t("textSize")} value={settings.fontSize} choices={textSizes} onChange={settings.setFontSize} /></label>
            <label><span>{t("lineHeight")}</span><ThreeChoices label={t("lineHeight")} value={settings.lineHeight} choices={noteLines} onChange={settings.setLineHeight} /></label>
            <label><span>{t("noteOpacity")}</span><OpacitySlider label={t("noteOpacity")} value={settings.noteOpacity} onChange={settings.setNoteOpacity} /></label>
            <div className="appearance-row"><span>{t("stickyColor")}</span><div className="color-options">{colors.map((color) => <button key={color} className={color === settings.stickyColor ? "selected" : ""} data-color={color} onClick={() => {
              settings.setStickyColor(color);
              void emit("appearance:sticky-color", color);
            }} aria-label={color} aria-pressed={color === settings.stickyColor} title={color} />)}</div></div>
            <label><span>{t("stickyOpacity")}</span><OpacitySlider label={t("stickyOpacity")} value={settings.stickyOpacity} onChange={(value) => {
              settings.setStickyOpacity(value);
              void emit("appearance:sticky-opacity", value);
            }} /></label>
          </fieldset>

          <fieldset><legend>{t("captureProtection")}</legend>
            <label className="switch-row"><span>{t("protectMainCapture")}</span><input type="checkbox" checked={settings.protectMainCapture} onChange={(event) => { settings.setProtectMainCapture(event.target.checked); setProtection("main", event.target.checked); }} /></label>
            <label className="switch-row"><span>{t("protectStickyCapture")}</span><input type="checkbox" checked={settings.protectStickyCapture} onChange={(event) => { settings.setProtectStickyCapture(event.target.checked); setProtection("sticky", event.target.checked); }} /></label>
            <label className="switch-row"><span>{t("protectPrompterCapture")}</span><input type="checkbox" checked={settings.protectPrompterCapture} onChange={(event) => { settings.setProtectPrompterCapture(event.target.checked); setProtection("prompter", event.target.checked); }} /></label>
            <p className="appearance-hint">{t("captureProtectionHint")}</p>
          </fieldset>

          <fieldset><legend>{t("teleprompter")}</legend>
            <div className="speed-preview" ref={preview} style={{ background: `rgba(5, 5, 6, ${settings.prompterOpacity})` }} onMouseEnter={() => { hovered.current = true; }} onMouseLeave={() => { hovered.current = false; }}>
              <div style={{ fontSize: settings.prompterFontSize, lineHeight: settings.prompterLineHeight, textAlign: settings.prompterAlignment, textAlignLast: "left" }}>
                <p>Keep your eyes near the camera.</p><p>The preview uses the real scrolling speed.</p><p>Hover here to pause playback.</p>
                <p>Keep your eyes near the camera.</p><p>The preview uses the real scrolling speed.</p><p>Hover here to pause playback.</p>
              </div>
            </div>
            <label><span>{t("textSize")}</span><ThreeChoices label={t("textSize")} value={settings.prompterFontSize} choices={prompterSizes} onChange={settings.setPrompterFontSize} /></label>
            <label><span>{t("lineHeight")}</span><ThreeChoices label={t("lineHeight")} value={settings.prompterLineHeight} choices={prompterLines} onChange={settings.setPrompterLineHeight} /></label>
            <label><span>{t("windowSize")}</span><ThreeChoices label={t("windowSize")} value={settings.prompterWindowScale} choices={prompterWindows} onChange={settings.setPrompterWindowScale} /></label>
            <label><span>{t("opacity")}</span><OpacitySlider label={t("opacity")} value={settings.prompterOpacity} onChange={settings.setPrompterOpacity} /></label>
            <label><span>{t("textAlignment")}</span><AlignmentChoices value={settings.prompterAlignment} onChange={settings.setPrompterAlignment} labels={{left:t("left"),center:t("center"),justify:t("justified")}} /></label>
            <label><span>{t("scrollMode")}</span><select value={isMac ? settings.prompterScrollMode : "fixed"} onChange={(event) => settings.setPrompterScrollMode(event.target.value as typeof settings.prompterScrollMode)}><option value="fixed">{t("fixedSpeed")}</option>{isMac && <option value="voice">{t("voiceFollow")}</option>}</select></label>
            {isMac && settings.prompterScrollMode === "voice" && <label><span>{t("speechLanguage")}</span><select value={settings.prompterSpeechLanguage} onChange={(event) => settings.setPrompterSpeechLanguage(event.target.value as typeof settings.prompterSpeechLanguage)}><option value="app">{t("followAppLanguage")}</option><option value="zh-CN">简体中文</option><option value="zh-TW">繁體中文</option><option value="ja">日本語</option><option value="en">English</option></select></label>}
            {(!isMac || settings.prompterScrollMode === "fixed") && <label><span>{t("scrollSpeed")}</span><ThreeChoices label={t("scrollSpeed")} value={settings.prompterSpeed} choices={speeds} onChange={settings.setPrompterSpeed} /></label>}
            <label className="switch-row"><span>{t("pauseHover")}</span><input type="checkbox" checked={settings.prompterHoverPause} onChange={(event) => settings.setPrompterHoverPause(event.target.checked)} /></label>
            <label className="switch-row"><span>{t("closeFinished")}</span><input type="checkbox" checked={settings.prompterAutoClose} onChange={(event) => settings.setPrompterAutoClose(event.target.checked)} /></label>
          </fieldset>

          <fieldset className="live-appearance-fieldset"><legend>{t("liveCaption")}</legend>
            <label><span>{t("textSize")}</span><ThreeChoices label={t("textSize")} value={settings.liveCaptionFontSize} choices={captionSizes} onChange={(value) => {
              settings.setLiveCaptionFontSize(value);
              void emit("appearance:live-caption-font-size", value);
            }} /></label>
            {liveInterview && <LiveCaptionControls controls={liveInterview} />}
          </fieldset>
        </div>
        <footer><button onClick={() => {
          settings.resetAppearance();
          void emit("appearance:sticky-opacity", 1);
          void emit("appearance:sticky-color", "yellow");
          void emit("appearance:live-caption-font-size", 19);
          setProtection("main", false);
          setProtection("sticky", true);
          setProtection("prompter", true);
        }}><RotateCcw /> {t("restoreDefaults")}</button><button className="done" onClick={onClose}>{t("done")}</button></footer>
      </section>
    </div>
  );
}
