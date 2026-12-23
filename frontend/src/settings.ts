export type ThemePresetId =
  | "system"
  | "monokai"
  | "dark"
  | "dracula"
  | "nord"
  | "tokyo-night"
  | "solarized-light"
  | "catppuccin-latte"
  | "light";

export interface ThemePalette {
  isDark: boolean;
  bgCanvas: string;
  bgSurface: string;
  bgSubtle: string;
  bgEditor: string;
  textPrimary: string;
  textMuted: string;
  border: string;
  accent: string;
  accentText: string;
  ok: string;
  warn: string;
  err: string;
}

export interface CustomColorOverrides {
  bgCanvas: string;
  bgSurface: string;
  bgEditor: string;
  textPrimary: string;
  border: string;
  accent: string;
}

export interface AppSettings {
  language: string;
  themePreset: ThemePresetId;
  uiFontSize: number;
  uiFontFamily: string;
  editorFontSize: number;
  editorFontFamily: string;
  useCustomColors: boolean;
  customColors: CustomColorOverrides;
}

export interface ThemePresetDefinition {
  id: ThemePresetId;
  label: string;
  palette: ThemePalette;
}

const STORAGE_KEY = "bm.settings.v1";

export const DEFAULT_UI_FONT =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
export const DEFAULT_EDITOR_FONT =
  'ui-monospace, "Cascadia Code", "JetBrains Mono", "Fira Code", Menlo, Consolas, monospace';

const LIGHT_PALETTE: ThemePalette = {
  isDark: false,
  bgCanvas: "#f5f7fb",
  bgSurface: "#ffffff",
  bgSubtle: "#eef1f7",
  bgEditor: "#fbfcfe",
  textPrimary: "#14171f",
  textMuted: "#5a6478",
  border: "#d7deea",
  accent: "#1d5bd6",
  accentText: "#ffffff",
  ok: "#0d6535",
  warn: "#8a4b00",
  err: "#a8211d",
};

const DARK_PALETTE: ThemePalette = {
  isDark: true,
  bgCanvas: "#111318",
  bgSurface: "#181b22",
  bgSubtle: "#20242e",
  bgEditor: "#0e1015",
  textPrimary: "#e8ecf4",
  textMuted: "#8e99ad",
  border: "#2a303d",
  accent: "#63a4ff",
  accentText: "#071426",
  ok: "#4ad289",
  warn: "#f2b14b",
  err: "#ff7b72",
};

// Dropdown order matches ThemePresetId above.
export const THEME_PRESETS: ThemePresetDefinition[] = [
  { id: "system", label: "Auto (System)", palette: DARK_PALETTE },
  {
    id: "monokai",
    label: "Monokai",
    palette: {
      isDark: true,
      bgCanvas: "#1e1f1c",
      bgSurface: "#272822",
      bgSubtle: "#34352f",
      bgEditor: "#1b1c18",
      textPrimary: "#f8f8f2",
      textMuted: "#a59f85",
      border: "#49483e",
      accent: "#a6e22e",
      accentText: "#181915",
      ok: "#a6e22e",
      warn: "#fd971f",
      err: "#f92672",
    },
  },
  { id: "dark", label: "Midnight Dark", palette: DARK_PALETTE },
  {
    id: "dracula",
    label: "Dracula",
    palette: {
      isDark: true,
      bgCanvas: "#21222c",
      bgSurface: "#282a36",
      bgSubtle: "#343746",
      bgEditor: "#1e1f29",
      textPrimary: "#f8f8f2",
      textMuted: "#9ea4c4",
      border: "#44475a",
      accent: "#bd93f9",
      accentText: "#191a21",
      ok: "#50fa7b",
      warn: "#ffb86c",
      err: "#ff5555",
    },
  },
  {
    id: "nord",
    label: "Nord",
    palette: {
      isDark: true,
      bgCanvas: "#2e3440",
      bgSurface: "#3b4252",
      bgSubtle: "#434c5e",
      bgEditor: "#272c36",
      textPrimary: "#eceff4",
      textMuted: "#a5b1c2",
      border: "#4c566a",
      accent: "#88c0d0",
      accentText: "#1b222c",
      ok: "#a3be8c",
      warn: "#ebcb8b",
      err: "#bf616a",
    },
  },
  {
    id: "tokyo-night",
    label: "Tokyo Night",
    palette: {
      isDark: true,
      bgCanvas: "#16161e",
      bgSurface: "#1a1b26",
      bgSubtle: "#24283b",
      bgEditor: "#13141c",
      textPrimary: "#c0caf5",
      textMuted: "#7982a9",
      border: "#2f3549",
      accent: "#7aa2f7",
      accentText: "#0e121f",
      ok: "#9ece6a",
      warn: "#e0af68",
      err: "#f7768e",
    },
  },
  {
    id: "solarized-light",
    label: "Solarized Light",
    palette: {
      isDark: false,
      bgCanvas: "#eee8d5",
      bgSurface: "#fdf6e3",
      bgSubtle: "#e6dfc8",
      bgEditor: "#fdf6e3",
      textPrimary: "#073642",
      textMuted: "#586e75",
      border: "#d3cbb7",
      accent: "#268bd2",
      accentText: "#ffffff",
      ok: "#116b63",
      warn: "#8c6200",
      err: "#b8201e",
    },
  },
  {
    id: "catppuccin-latte",
    label: "Catppuccin Latte",
    palette: {
      isDark: false,
      bgCanvas: "#eff1f5",
      bgSurface: "#ffffff",
      bgSubtle: "#e6e9ef",
      bgEditor: "#fafbfd",
      textPrimary: "#4c4f69",
      textMuted: "#6c6f85",
      border: "#ccd0da",
      accent: "#1e66f5",
      accentText: "#ffffff",
      ok: "#2c7a1b",
      warn: "#a35e00",
      err: "#b80b30",
    },
  },
  { id: "light", label: "Clean Light", palette: LIGHT_PALETTE },
];

export const DEFAULT_SETTINGS: AppSettings = {
  language: "en",
  themePreset: "system",
  uiFontSize: 13,
  uiFontFamily: DEFAULT_UI_FONT,
  editorFontSize: 13,
  editorFontFamily: DEFAULT_EDITOR_FONT,
  useCustomColors: false,
  customColors: {
    bgCanvas: DARK_PALETTE.bgCanvas,
    bgSurface: DARK_PALETTE.bgSurface,
    bgEditor: DARK_PALETTE.bgEditor,
    textPrimary: DARK_PALETTE.textPrimary,
    border: DARK_PALETTE.border,
    accent: DARK_PALETTE.accent,
  },
};

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function sanitizeHexColor(val: unknown, fallback: string): string {
  if (typeof val !== "string") return fallback;
  const trimmed = val.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toLowerCase() : fallback;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.startsWith("#") ? hex.slice(1) : hex;
  if (clean.length !== 6) return [18, 20, 26];
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexRgb(hex).map((ch) => {
    const s = ch / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function mixHex(hexA: string, hexB: string, weightB: number): string {
  const [r1, g1, b1] = parseHexRgb(hexA);
  const [r2, g2, b2] = parseHexRgb(hexB);
  const mix = (a: number, b: number) =>
    Math.round(a * (1 - weightB) + b * weightB)
      .toString(16)
      .padStart(2, "0");
  return `#${mix(r1, r2)}${mix(g1, g2)}${mix(b1, b2)}`;
}

export function getPresetPalette(presetId: ThemePresetId): ThemePalette {
  if (presetId === "system") {
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    return prefersDark ? DARK_PALETTE : LIGHT_PALETTE;
  }
  const found = THEME_PRESETS.find((p) => p.id === presetId);
  return found ? found.palette : DARK_PALETTE;
}

export function resolvePalette(settings: AppSettings): ThemePalette {
  const base = getPresetPalette(settings.themePreset);
  if (!settings.useCustomColors) {
    return base;
  }
  const c = settings.customColors;
  const editorLum = relativeLuminance(c.bgEditor);
  const surfaceLum = relativeLuminance(c.bgSurface);
  const isEditorDark = editorLum < 0.35;
  const isUiDark = surfaceLum < 0.35;
  const accentLum = relativeLuminance(c.accent);
  const accentText = accentLum > 0.4 ? "#111318" : "#ffffff";
  const bgSubtle = mixHex(c.bgSurface, isUiDark ? "#ffffff" : "#000000", 0.06);
  const textMuted = mixHex(c.textPrimary, c.bgSurface, 0.38);
  const statusBase = isUiDark ? DARK_PALETTE : LIGHT_PALETTE;

  return {
    isDark: isEditorDark,
    bgCanvas: c.bgCanvas,
    bgSurface: c.bgSurface,
    bgSubtle,
    bgEditor: c.bgEditor,
    textPrimary: c.textPrimary,
    textMuted,
    border: c.border,
    accent: c.accent,
    accentText,
    ok: statusBase.ok,
    warn: statusBase.warn,
    err: statusBase.err,
  };
}

export function loadSettings(): AppSettings {
  const fallbackBase = getPresetPalette("system");
  const defaults: AppSettings = {
    ...DEFAULT_SETTINGS,
    customColors: {
      bgCanvas: fallbackBase.bgCanvas,
      bgSurface: fallbackBase.bgSurface,
      bgEditor: fallbackBase.bgEditor,
      textPrimary: fallbackBase.textPrimary,
      border: fallbackBase.border,
      accent: fallbackBase.accent,
    },
  };

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const validPreset = THEME_PRESETS.some((p) => p.id === parsed.themePreset)
      ? (parsed.themePreset as ThemePresetId)
      : defaults.themePreset;
    const custom = parsed.customColors;
    return {
      language:
        typeof parsed.language === "string" && parsed.language.trim()
          ? parsed.language.trim()
          : defaults.language,
      themePreset: validPreset,
      uiFontSize: clampInt(parsed.uiFontSize, 11, 18, defaults.uiFontSize),
      uiFontFamily:
        typeof parsed.uiFontFamily === "string" && parsed.uiFontFamily.trim()
          ? parsed.uiFontFamily.trim()
          : defaults.uiFontFamily,
      editorFontSize: clampInt(parsed.editorFontSize, 10, 26, defaults.editorFontSize),
      editorFontFamily:
        typeof parsed.editorFontFamily === "string" && parsed.editorFontFamily.trim()
          ? parsed.editorFontFamily.trim()
          : defaults.editorFontFamily,
      useCustomColors: Boolean(parsed.useCustomColors),
      customColors: {
        bgCanvas: sanitizeHexColor(custom?.bgCanvas, defaults.customColors.bgCanvas),
        bgSurface: sanitizeHexColor(custom?.bgSurface, defaults.customColors.bgSurface),
        bgEditor: sanitizeHexColor(custom?.bgEditor, defaults.customColors.bgEditor),
        textPrimary: sanitizeHexColor(custom?.textPrimary, defaults.customColors.textPrimary),
        border: sanitizeHexColor(custom?.border, defaults.customColors.border),
        accent: sanitizeHexColor(custom?.accent, defaults.customColors.accent),
      },
    };
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: AppSettings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / privacy-mode errors.
  }
}

const COLOR_VAR_NAMES = [
  "--bg-canvas",
  "--bg-surface",
  "--bg-subtle",
  "--bg-editor",
  "--text-primary",
  "--text-muted",
  "--border",
  "--accent",
  "--accent-text",
  "--ok",
  "--warn",
  "--err",
] as const;

export function applyCssAppearance(settings: AppSettings, palette: ThemePalette) {
  const root = document.documentElement;
  root.style.setProperty("--ui-font-size", `${settings.uiFontSize}px`);
  root.style.setProperty("--font-sans", settings.uiFontFamily || DEFAULT_UI_FONT);
  root.style.setProperty("--font-mono", settings.editorFontFamily || DEFAULT_EDITOR_FONT);

  const uiScheme = palette.isDark ? "dark" : "light";
  root.style.colorScheme = uiScheme;
  const schemeMeta = document.querySelector('meta[name="color-scheme"]');
  if (schemeMeta) {
    schemeMeta.setAttribute("content", uiScheme);
  }

  if (settings.themePreset === "system" && !settings.useCustomColors) {
    for (const prop of COLOR_VAR_NAMES) {
      root.style.removeProperty(prop);
    }
    return;
  }

  root.style.setProperty("--bg-canvas", palette.bgCanvas);
  root.style.setProperty("--bg-surface", palette.bgSurface);
  root.style.setProperty("--bg-subtle", palette.bgSubtle);
  root.style.setProperty("--bg-editor", palette.bgEditor);
  root.style.setProperty("--text-primary", palette.textPrimary);
  root.style.setProperty("--text-muted", palette.textMuted);
  root.style.setProperty("--border", palette.border);
  root.style.setProperty("--accent", palette.accent);
  root.style.setProperty("--accent-text", palette.accentText);
  root.style.setProperty("--ok", palette.ok);
  root.style.setProperty("--warn", palette.warn);
  root.style.setProperty("--err", palette.err);
}
