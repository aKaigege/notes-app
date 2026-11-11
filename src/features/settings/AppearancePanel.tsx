import { useEffect, useRef } from "react";
import { RotateCcw, X } from "lucide-react";
import { useUIStore, type PrompterAlignment, type StickyColor } from "../../stores/uiStore";
import "./appearance.css";

const colors: StickyColor[] = ["yellow", "blue", "green", "pink", "purple", "gray"];
type Choice = { label: string; value: number };
const closest = (value: number, choices: Choice[]) => choices.reduce((best, item) => Math.abs(item.value - value) < Math.abs(best.value - value) ? item : best).value;
function ThreeChoices({ value, choices, onChange, label }: { value: number; choices: Choice[]; onChange: (value: number) => void; label: string }) {
  const selected = closest(value, choices);
  return <div className="three-choices" role="group" aria-label={label}>{choices.map((choice) => <button type="button" key={choice.value} className={choice.value === selected ? "selected" : ""} onClick={() => onChange(choice.value)} aria-pressed={choice.value === selected}>{choice.label}</button>)}</div>;
}
function AlignmentChoices({ value, onChange }: { value: PrompterAlignment; onChange: (value: PrompterAlignment) => void }) {
  return <div className="three-choices" role="group" aria-label="Teleprompter text alignment">{(["left", "center", "justify"] as const).map((item) => <button type="button" key={item} className={item === value ? "selected" : ""} onClick={() => onChange(item)} aria-pressed={item === value}>{item === "justify" ? "Justified" : item === "center" ? "Center" : "Left"}</button>)}</div>;
}

const textSizes = [{ label: "Small", value: 15 }, { label: "Default", value: 17 }, { label: "Large", value: 20 }];
const noteLines = [{ label: "Compact", value: 1.35 }, { label: "Default", value: 1.55 }, { label: "Relaxed", value: 1.8 }];
const prompterSizes = [{ label: "Small", value: 21 }, { label: "Default", value: 25 }, { label: "Large", value: 31 }];
const prompterLines = [{ label: "Compact", value: 1.1 }, { label: "Default", value: 1.3 }, { label: "Relaxed", value: 1.55 }];
const prompterWindows = [{ label: "Small", value: 0.84 }, { label: "Default", value: 1 }, { label: "Large", value: 1.22 }];
const speeds = [{ label: "Slow", value: 18 }, { label: "Default", value: 32 }, { label: "Fast", value: 52 }];

export function AppearancePanel({ onClose }: { onClose: () => void }) {
  const settings = useUIStore();
  const preview = useRef<HTMLDivElement>(null);
  const hovered = useRef(false);
  const previewOffset = useRef(0);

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
          <div><h2 id="appearance-title">Appearance</h2><p>Notes, Stickies, and Teleprompter</p></div>
          <button onClick={onClose} aria-label="Close settings"><X /></button>
        </header>

        <div className="appearance-content">
          <fieldset><legend>General</legend>
            <label><span>Theme</span><select value={settings.theme} onChange={(event) => settings.setTheme(event.target.value as typeof settings.theme)}><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select></label>
            <label><span>Motion</span><select value={settings.motion} onChange={(event) => settings.setMotion(event.target.value as typeof settings.motion)}><option value="system">System</option><option value="reduce">Reduced</option><option value="full">Full</option></select></label>
          </fieldset>

          <fieldset><legend>Notes & Stickies</legend>
            <label><span>Text size</span><ThreeChoices label="Text size" value={settings.fontSize} choices={textSizes} onChange={settings.setFontSize} /></label>
            <label><span>Line height</span><ThreeChoices label="Line height" value={settings.lineHeight} choices={noteLines} onChange={settings.setLineHeight} /></label>
            <div className="appearance-row"><span>Sticky color</span><div className="color-options">{colors.map((color) => <button key={color} className={color === settings.stickyColor ? "selected" : ""} data-color={color} onClick={() => settings.setStickyColor(color)} aria-label={`${color} sticky`} />)}</div></div>
          </fieldset>

          <fieldset><legend>Teleprompter</legend>
            <div className="speed-preview" ref={preview} onMouseEnter={() => { hovered.current = true; }} onMouseLeave={() => { hovered.current = false; }}>
              <div style={{ fontSize: settings.prompterFontSize, lineHeight: settings.prompterLineHeight, textAlign: settings.prompterAlignment, textAlignLast: "left" }}>
                <p>Keep your eyes near the camera.</p><p>The preview uses the real scrolling speed.</p><p>Hover here to pause playback.</p>
                <p>Keep your eyes near the camera.</p><p>The preview uses the real scrolling speed.</p><p>Hover here to pause playback.</p>
              </div>
            </div>
            <label><span>Text size</span><ThreeChoices label="Teleprompter text size" value={settings.prompterFontSize} choices={prompterSizes} onChange={settings.setPrompterFontSize} /></label>
            <label><span>Line height</span><ThreeChoices label="Teleprompter line height" value={settings.prompterLineHeight} choices={prompterLines} onChange={settings.setPrompterLineHeight} /></label>
            <label><span>Window size</span><ThreeChoices label="Teleprompter window size" value={settings.prompterWindowScale} choices={prompterWindows} onChange={settings.setPrompterWindowScale} /></label>
            <label><span>Text alignment</span><AlignmentChoices value={settings.prompterAlignment} onChange={settings.setPrompterAlignment} /></label>
            <label><span>Scroll speed</span><ThreeChoices label="Scroll speed" value={settings.prompterSpeed} choices={speeds} onChange={settings.setPrompterSpeed} /></label>
            <label className="switch-row"><span>Pause on hover</span><input type="checkbox" checked={settings.prompterHoverPause} onChange={(event) => settings.setPrompterHoverPause(event.target.checked)} /></label>
            <label className="switch-row"><span>Close when finished</span><input type="checkbox" checked={settings.prompterAutoClose} onChange={(event) => settings.setPrompterAutoClose(event.target.checked)} /></label>
          </fieldset>
        </div>
        <footer><button onClick={settings.resetAppearance}><RotateCcw /> Restore Defaults</button><button className="done" onClick={onClose}>Done</button></footer>
      </section>
    </div>
  );
}
