import { create } from "zustand";
import type { TeleprompterOptions } from "../repositories/noteRepository";

export type Theme = "system" | "light" | "dark";
export type MotionPreference = "system" | "reduce" | "full";
export type StickyColor = "yellow" | "blue" | "green" | "pink" | "purple" | "gray";
export type PrompterAlignment = "left" | "center" | "justify";
export type AppLanguage = "system" | "zh-CN" | "zh-TW" | "ja" | "en";
export type PrompterScrollMode = "fixed" | "voice";
export type SpeechLanguage = "app" | "zh-CN" | "zh-TW" | "ja" | "en";

const stickyColors: StickyColor[] = ["yellow", "blue", "green", "pink", "purple", "gray"];
export const readSavedStickyNoteColor = (noteId: string): StickyColor | null => {
  const saved = localStorage.getItem(`sticky.color.${noteId}`) as StickyColor | null;
  return saved && stickyColors.includes(saved) ? saved : null;
};
export const readStickyNoteColor = (noteId: string, fallback: StickyColor): StickyColor => {
  return readSavedStickyNoteColor(noteId) ?? fallback;
};
export const saveStickyNoteColor = (noteId: string, color: StickyColor) => {
  localStorage.setItem(`sticky.color.${noteId}`, color);
};

type UI = {
  theme: Theme;
  language: AppLanguage;
  motion: MotionPreference;
  sidebarWidth: number;
  listWidth: number;
  fontSize: number;
  lineHeight: number;
  noteOpacity: number;
  stickyColor: StickyColor;
  stickyOpacity: number;
  prompterFontSize: number;
  prompterLineHeight: number;
  prompterWindowScale: number;
  prompterOpacity: number;
  prompterAlignment: PrompterAlignment;
  prompterSpeed: number;
  prompterScrollMode: PrompterScrollMode;
  prompterSpeechLanguage: SpeechLanguage;
  prompterHoverPause: boolean;
  prompterAutoClose: boolean;
  liveCaptionFontSize: number;
  protectMainCapture: boolean;
  protectStickyCapture: boolean;
  protectPrompterCapture: boolean;
  setTheme: (value: Theme) => void;
  setLanguage: (value: AppLanguage) => void;
  setMotion: (value: MotionPreference) => void;
  setSidebarWidth: (value: number) => void;
  setListWidth: (value: number) => void;
  setFontSize: (value: number) => void;
  setLineHeight: (value: number) => void;
  setNoteOpacity: (value: number) => void;
  setStickyColor: (value: StickyColor) => void;
  setStickyOpacity: (value: number) => void;
  setPrompterFontSize: (value: number) => void;
  setPrompterLineHeight: (value: number) => void;
  setPrompterWindowScale: (value: number) => void;
  setPrompterOpacity: (value: number) => void;
  setPrompterAlignment: (value: PrompterAlignment) => void;
  setPrompterSpeed: (value: number) => void;
  setPrompterScrollMode: (value: PrompterScrollMode) => void;
  setPrompterSpeechLanguage: (value: SpeechLanguage) => void;
  setPrompterHoverPause: (value: boolean) => void;
  setPrompterAutoClose: (value: boolean) => void;
  setLiveCaptionFontSize: (value: number) => void;
  setProtectMainCapture: (value: boolean) => void;
  setProtectStickyCapture: (value: boolean) => void;
  setProtectPrompterCapture: (value: boolean) => void;
  resetAppearance: () => void;
};

const read = (key: string) => localStorage.getItem(`notes.${key}`);
const number = (key: string, fallback: number) => Number(read(key)) || fallback;
const boolean = (key: string, fallback: boolean) => {
  const value = read(key);
  return value === null ? fallback : value === "true";
};
const save = (key: string, value: string | number | boolean) =>
  localStorage.setItem(`notes.${key}`, String(value));

const defaults = {
  theme: "system" as Theme,
  language: "system" as AppLanguage,
  motion: "system" as MotionPreference,
  fontSize: 17,
  lineHeight: 1.55,
  noteOpacity: 1,
  stickyColor: "yellow" as StickyColor,
  stickyOpacity: 1,
  prompterFontSize: 25,
  prompterLineHeight: 1.3,
  prompterWindowScale: 1,
  prompterOpacity: 0.86,
  prompterAlignment: "left" as PrompterAlignment,
  prompterSpeed: 32,
  prompterScrollMode: "fixed" as PrompterScrollMode,
  prompterSpeechLanguage: "app" as SpeechLanguage,
  prompterHoverPause: true,
  prompterAutoClose: true,
  liveCaptionFontSize: 19,
  protectMainCapture: false,
  protectStickyCapture: true,
  protectPrompterCapture: true,
};

export const readLiveCaptionFontSize = () =>
  number("liveCaptionFontSize", defaults.liveCaptionFontSize);

export const readLiveCaptionSize = (): { width: number; height: number } | null => {
  const width = Number(read("liveCaptionWidth"));
  const height = Number(read("liveCaptionHeight"));
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 260 || height < 56) {
    return null;
  }
  return { width: Math.round(width), height: Math.round(height) };
};

export const saveLiveCaptionSize = (width: number, height: number) => {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 260 || height < 56) return;
  save("liveCaptionWidth", Math.round(width));
  save("liveCaptionHeight", Math.round(height));
};

export const clearLiveCaptionSize = () => {
  localStorage.removeItem("notes.liveCaptionWidth");
  localStorage.removeItem("notes.liveCaptionHeight");
};

/** Read on each launch so an already-open Tauri window cannot use stale settings. */
export const readPrompterPreferences = () => ({
  fontSize: number("prompterFontSize", defaults.prompterFontSize),
  lineHeight: number("prompterLineHeight", defaults.prompterLineHeight),
  windowScale: number("prompterWindowScale", defaults.prompterWindowScale),
  opacity: number("prompterOpacity", defaults.prompterOpacity),
  alignment: (read("prompterAlignment") as PrompterAlignment) || defaults.prompterAlignment,
  speed: number("prompterSpeed", defaults.prompterSpeed),
  scrollMode: (read("prompterScrollMode") as PrompterScrollMode) || defaults.prompterScrollMode,
  speechLanguage: (read("prompterSpeechLanguage") as SpeechLanguage) || defaults.prompterSpeechLanguage,
  hoverPause: boolean("prompterHoverPause", defaults.prompterHoverPause),
  autoClose: boolean("prompterAutoClose", defaults.prompterAutoClose),
});

export function readTeleprompterOptions(locale: Exclude<AppLanguage, "system">): TeleprompterOptions {
  const { scrollMode, speechLanguage, ...options } = readPrompterPreferences();
  return { ...options, voiceFollow: scrollMode === "voice", speechLocale: speechLanguage === "app" ? locale : speechLanguage };
}

export const useUIStore = create<UI>((set) => ({
  theme: (read("theme") as Theme) || defaults.theme,
  language: (read("language") as AppLanguage) || defaults.language,
  motion: (read("motion") as MotionPreference) || defaults.motion,
  sidebarWidth: 220,
  listWidth: 320,
  fontSize: number("fontSize", defaults.fontSize),
  lineHeight: number("lineHeight", defaults.lineHeight),
  noteOpacity: number("noteOpacity", defaults.noteOpacity),
  stickyColor: (read("stickyColor") as StickyColor) || defaults.stickyColor,
  stickyOpacity: number("stickyOpacity", defaults.stickyOpacity),
  prompterFontSize: number("prompterFontSize", defaults.prompterFontSize),
  prompterLineHeight: number("prompterLineHeight", defaults.prompterLineHeight),
  prompterWindowScale: number("prompterWindowScale", defaults.prompterWindowScale),
  prompterOpacity: number("prompterOpacity", defaults.prompterOpacity),
  prompterAlignment: (read("prompterAlignment") as PrompterAlignment) || defaults.prompterAlignment,
  prompterSpeed: number("prompterSpeed", defaults.prompterSpeed),
  prompterScrollMode: (read("prompterScrollMode") as PrompterScrollMode) || defaults.prompterScrollMode,
  prompterSpeechLanguage: (read("prompterSpeechLanguage") as SpeechLanguage) || defaults.prompterSpeechLanguage,
  prompterHoverPause: boolean("prompterHoverPause", defaults.prompterHoverPause),
  prompterAutoClose: boolean("prompterAutoClose", defaults.prompterAutoClose),
  liveCaptionFontSize: number("liveCaptionFontSize", defaults.liveCaptionFontSize),
  protectMainCapture: boolean("protectMainCapture", defaults.protectMainCapture),
  protectStickyCapture: boolean("protectStickyCapture", defaults.protectStickyCapture),
  protectPrompterCapture: boolean("protectPrompterCapture", defaults.protectPrompterCapture),
  setTheme: (theme) => { save("theme", theme); set({ theme }); },
  setLanguage: (language) => { save("language", language); set({ language }); },
  setMotion: (motion) => { save("motion", motion); set({ motion }); },
  setSidebarWidth: (sidebarWidth) => set({ sidebarWidth }),
  setListWidth: (listWidth) => set({ listWidth }),
  setFontSize: (fontSize) => { save("fontSize", fontSize); set({ fontSize }); },
  setLineHeight: (lineHeight) => { save("lineHeight", lineHeight); set({ lineHeight }); },
  setNoteOpacity: (noteOpacity) => { save("noteOpacity", noteOpacity); set({ noteOpacity }); },
  setStickyColor: (stickyColor) => { save("stickyColor", stickyColor); set({ stickyColor }); },
  setStickyOpacity: (stickyOpacity) => { save("stickyOpacity", stickyOpacity); set({ stickyOpacity }); },
  setPrompterFontSize: (prompterFontSize) => { save("prompterFontSize", prompterFontSize); set({ prompterFontSize }); },
  setPrompterLineHeight: (prompterLineHeight) => { save("prompterLineHeight", prompterLineHeight); set({ prompterLineHeight }); },
  setPrompterWindowScale: (prompterWindowScale) => { save("prompterWindowScale", prompterWindowScale); set({ prompterWindowScale }); },
  setPrompterOpacity: (prompterOpacity) => { save("prompterOpacity", prompterOpacity); set({ prompterOpacity }); },
  setPrompterAlignment: (prompterAlignment) => { save("prompterAlignment", prompterAlignment); set({ prompterAlignment }); },
  setPrompterSpeed: (prompterSpeed) => { save("prompterSpeed", prompterSpeed); set({ prompterSpeed }); },
  setPrompterScrollMode: (prompterScrollMode) => { save("prompterScrollMode", prompterScrollMode); set({ prompterScrollMode }); },
  setPrompterSpeechLanguage: (prompterSpeechLanguage) => { save("prompterSpeechLanguage", prompterSpeechLanguage); set({ prompterSpeechLanguage }); },
  setPrompterHoverPause: (prompterHoverPause) => { save("prompterHoverPause", prompterHoverPause); set({ prompterHoverPause }); },
  setPrompterAutoClose: (prompterAutoClose) => { save("prompterAutoClose", prompterAutoClose); set({ prompterAutoClose }); },
  setLiveCaptionFontSize: (liveCaptionFontSize) => { save("liveCaptionFontSize", liveCaptionFontSize); set({ liveCaptionFontSize }); },
  setProtectMainCapture: (protectMainCapture) => { save("protectMainCapture", protectMainCapture); set({ protectMainCapture }); },
  setProtectStickyCapture: (protectStickyCapture) => { save("protectStickyCapture", protectStickyCapture); set({ protectStickyCapture }); },
  setProtectPrompterCapture: (protectPrompterCapture) => { save("protectPrompterCapture", protectPrompterCapture); set({ protectPrompterCapture }); },
  resetAppearance: () => {
    Object.entries(defaults).forEach(([key, value]) => save(key, value));
    clearLiveCaptionSize();
    set(defaults);
  },
}));
