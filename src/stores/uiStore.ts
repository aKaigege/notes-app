import { create } from "zustand";

export type Theme = "system" | "light" | "dark";
export type MotionPreference = "system" | "reduce" | "full";
export type StickyColor = "yellow" | "blue" | "green" | "pink" | "purple" | "gray";
export type PrompterAlignment = "left" | "center" | "justify";
export type AppLanguage = "system" | "zh-CN" | "zh-TW" | "ja" | "en";
export type PrompterScrollMode = "fixed" | "voice";
export type SpeechLanguage = "app" | "zh-CN" | "zh-TW" | "ja" | "en";

type UI = {
  theme: Theme;
  language: AppLanguage;
  motion: MotionPreference;
  sidebarWidth: number;
  listWidth: number;
  fontSize: number;
  lineHeight: number;
  stickyColor: StickyColor;
  prompterFontSize: number;
  prompterLineHeight: number;
  prompterWindowScale: number;
  prompterAlignment: PrompterAlignment;
  prompterSpeed: number;
  prompterScrollMode: PrompterScrollMode;
  prompterSpeechLanguage: SpeechLanguage;
  prompterHoverPause: boolean;
  prompterAutoClose: boolean;
  setTheme: (value: Theme) => void;
  setLanguage: (value: AppLanguage) => void;
  setMotion: (value: MotionPreference) => void;
  setSidebarWidth: (value: number) => void;
  setListWidth: (value: number) => void;
  setFontSize: (value: number) => void;
  setLineHeight: (value: number) => void;
  setStickyColor: (value: StickyColor) => void;
  setPrompterFontSize: (value: number) => void;
  setPrompterLineHeight: (value: number) => void;
  setPrompterWindowScale: (value: number) => void;
  setPrompterAlignment: (value: PrompterAlignment) => void;
  setPrompterSpeed: (value: number) => void;
  setPrompterScrollMode: (value: PrompterScrollMode) => void;
  setPrompterSpeechLanguage: (value: SpeechLanguage) => void;
  setPrompterHoverPause: (value: boolean) => void;
  setPrompterAutoClose: (value: boolean) => void;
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
  stickyColor: "yellow" as StickyColor,
  prompterFontSize: 25,
  prompterLineHeight: 1.3,
  prompterWindowScale: 1,
  prompterAlignment: "left" as PrompterAlignment,
  prompterSpeed: 32,
  prompterScrollMode: "fixed" as PrompterScrollMode,
  prompterSpeechLanguage: "app" as SpeechLanguage,
  prompterHoverPause: true,
  prompterAutoClose: true,
};

export const useUIStore = create<UI>((set) => ({
  theme: (read("theme") as Theme) || defaults.theme,
  language: (read("language") as AppLanguage) || defaults.language,
  motion: (read("motion") as MotionPreference) || defaults.motion,
  sidebarWidth: 220,
  listWidth: 320,
  fontSize: number("fontSize", defaults.fontSize),
  lineHeight: number("lineHeight", defaults.lineHeight),
  stickyColor: (read("stickyColor") as StickyColor) || defaults.stickyColor,
  prompterFontSize: number("prompterFontSize", defaults.prompterFontSize),
  prompterLineHeight: number("prompterLineHeight", defaults.prompterLineHeight),
  prompterWindowScale: number("prompterWindowScale", defaults.prompterWindowScale),
  prompterAlignment: (read("prompterAlignment") as PrompterAlignment) || defaults.prompterAlignment,
  prompterSpeed: number("prompterSpeed", defaults.prompterSpeed),
  prompterScrollMode: (read("prompterScrollMode") as PrompterScrollMode) || defaults.prompterScrollMode,
  prompterSpeechLanguage: (read("prompterSpeechLanguage") as SpeechLanguage) || defaults.prompterSpeechLanguage,
  prompterHoverPause: boolean("prompterHoverPause", defaults.prompterHoverPause),
  prompterAutoClose: boolean("prompterAutoClose", defaults.prompterAutoClose),
  setTheme: (theme) => { save("theme", theme); set({ theme }); },
  setLanguage: (language) => { save("language", language); set({ language }); },
  setMotion: (motion) => { save("motion", motion); set({ motion }); },
  setSidebarWidth: (sidebarWidth) => set({ sidebarWidth }),
  setListWidth: (listWidth) => set({ listWidth }),
  setFontSize: (fontSize) => { save("fontSize", fontSize); set({ fontSize }); },
  setLineHeight: (lineHeight) => { save("lineHeight", lineHeight); set({ lineHeight }); },
  setStickyColor: (stickyColor) => { save("stickyColor", stickyColor); set({ stickyColor }); },
  setPrompterFontSize: (prompterFontSize) => { save("prompterFontSize", prompterFontSize); set({ prompterFontSize }); },
  setPrompterLineHeight: (prompterLineHeight) => { save("prompterLineHeight", prompterLineHeight); set({ prompterLineHeight }); },
  setPrompterWindowScale: (prompterWindowScale) => { save("prompterWindowScale", prompterWindowScale); set({ prompterWindowScale }); },
  setPrompterAlignment: (prompterAlignment) => { save("prompterAlignment", prompterAlignment); set({ prompterAlignment }); },
  setPrompterSpeed: (prompterSpeed) => { save("prompterSpeed", prompterSpeed); set({ prompterSpeed }); },
  setPrompterScrollMode: (prompterScrollMode) => { save("prompterScrollMode", prompterScrollMode); set({ prompterScrollMode }); },
  setPrompterSpeechLanguage: (prompterSpeechLanguage) => { save("prompterSpeechLanguage", prompterSpeechLanguage); set({ prompterSpeechLanguage }); },
  setPrompterHoverPause: (prompterHoverPause) => { save("prompterHoverPause", prompterHoverPause); set({ prompterHoverPause }); },
  setPrompterAutoClose: (prompterAutoClose) => { save("prompterAutoClose", prompterAutoClose); set({ prompterAutoClose }); },
  resetAppearance: () => {
    Object.entries(defaults).forEach(([key, value]) => save(key, value));
    set(defaults);
  },
}));
