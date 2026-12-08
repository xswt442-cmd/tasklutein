import { useEffect, useState } from "react";

export type ThemeId = "sage" | "slate" | "sand" | "pine";

export const THEME_STORAGE_KEY = "tasklutein-theme";
export const DEFAULT_THEME: ThemeId = "sage";
const THEME_CHANGE_EVENT = "tasklutein-theme-change";

export type ThemeDefinition = {
  id: ThemeId;
  name: string;
  subtitle: string;
  isDark: boolean;
  themeColor: string;
  swatches: readonly [string, string, string, string];
};

export const THEMES: readonly ThemeDefinition[] = [
  {
    id: "sage",
    name: "鼠尾草",
    subtitle: "浅草纸 · 森林绿（默认）",
    isDark: false,
    themeColor: "#f4f7f1",
    swatches: ["#f4f7f1", "#ffffff", "#0b7a5e", "#163326"],
  },
  {
    id: "slate",
    name: "冷岩",
    subtitle: "建筑灰蓝 · 深钴蓝",
    isDark: false,
    themeColor: "#f3f5f8",
    swatches: ["#f3f5f8", "#ffffff", "#1d5d8f", "#172433"],
  },
  {
    id: "sand",
    name: "暖砚",
    subtitle: "素纸陶墨 · 陶赭",
    isDark: false,
    themeColor: "#f7f4ee",
    swatches: ["#f7f4ee", "#fffdfa", "#9a4a2b", "#2b211b"],
  },
  {
    id: "pine",
    name: "深松",
    subtitle: "暗色模式 · 深苔翡翠",
    isDark: true,
    themeColor: "#0f1714",
    swatches: ["#0f1714", "#16221d", "#2ea67d", "#e8f0eb"],
  },
];

const THEME_MAP = new Map<ThemeId, ThemeDefinition>(THEMES.map((item) => [item.id, item]));

export function isValidTheme(value: unknown): value is ThemeId {
  return typeof value === "string" && THEME_MAP.has(value as ThemeId);
}

export function getStoredTheme(): ThemeId {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isValidTheme(raw) ? raw : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

export function getActiveTheme(): ThemeId {
  const attr = document.documentElement.dataset.theme;
  if (isValidTheme(attr)) return attr;
  return getStoredTheme();
}

export function applyTheme(theme: ThemeId, options?: { persist?: boolean }): void {
  const resolved = isValidTheme(theme) ? theme : DEFAULT_THEME;
  const def = THEME_MAP.get(resolved)!;
  document.documentElement.dataset.theme = resolved;

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", def.themeColor);
  }

  if (options?.persist) {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, resolved);
    } catch {
      // Ignore storage quota or privacy-mode failures.
    }
  }

  window.dispatchEvent(new CustomEvent<ThemeId>(THEME_CHANGE_EVENT, { detail: resolved }));
}

export function initTheme(): ThemeId {
  const stored = getStoredTheme();
  applyTheme(stored, { persist: false });
  return stored;
}

export function useTheme() {
  const [theme, setThemeState] = useState<ThemeId>(() => getActiveTheme());

  useEffect(() => {
    function syncTheme() {
      setThemeState(getActiveTheme());
    }
    function handleStorage(event: StorageEvent) {
      if (event.key !== null && event.key !== THEME_STORAGE_KEY) return;
      const next = isValidTheme(event.newValue) ? event.newValue : getStoredTheme();
      applyTheme(next, { persist: false });
      setThemeState(next);
    }
    window.addEventListener(THEME_CHANGE_EVENT, syncTheme);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, syncTheme);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  function setTheme(next: ThemeId) {
    applyTheme(next, { persist: true });
    setThemeState(next);
  }

  return { theme, setTheme };
}
