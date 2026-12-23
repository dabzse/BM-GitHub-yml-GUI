interface LangMeta {
  code: string;
  name: string;
}

type RawLangModule = Record<string, unknown> & {
  _meta?: Partial<LangMeta>;
  default?: Record<string, unknown> & { _meta?: Partial<LangMeta> };
};

export interface LanguageOption {
  code: string;
  name: string;
}

const rawModules = import.meta.glob<RawLangModule>("../../langs/*.json", { eager: true });

const catalogs = new Map<string, Record<string, string>>();
export const AVAILABLE_LANGUAGES: LanguageOption[] = [];

for (const [filePath, rawMod] of Object.entries(rawModules)) {
  const mod = (rawMod.default && typeof rawMod.default === "object" ? rawMod.default : rawMod) as Record<string, unknown> & {
    _meta?: Partial<LangMeta>;
  };
  const fileCode = filePath.split("/").pop()?.replace(/\.json$/i, "") || "en";
  const metaCode = typeof mod._meta?.code === "string" && mod._meta.code.trim()
    ? mod._meta.code.trim()
    : fileCode;
  const metaName = typeof mod._meta?.name === "string" && mod._meta.name.trim()
    ? mod._meta.name.trim()
    : metaCode.toUpperCase();

  const dict: Record<string, string> = {};
  for (const [k, v] of Object.entries(mod)) {
    if (k !== "_meta" && typeof v === "string") {
      dict[k] = v;
    }
  }
  catalogs.set(metaCode, dict);
  AVAILABLE_LANGUAGES.push({ code: metaCode, name: metaName });
}

AVAILABLE_LANGUAGES.sort((a, b) => {
  if (a.code === "en") return -1;
  if (b.code === "en") return 1;
  return a.name.localeCompare(b.name);
});

let currentLang = "en";

export function isSupportedLanguage(code: unknown): code is string {
  return typeof code === "string" && catalogs.has(code);
}

export function getCurrentLanguage(): string {
  return currentLang;
}

export function setCurrentLanguage(code: string) {
  currentLang = catalogs.has(code) ? code : "en";
}

export function t(key: string, vars?: Record<string, string | number>): string {
  const activeDict = catalogs.get(currentLang);
  const fallbackDict = catalogs.get("en");
  let text = activeDict?.[key] ?? fallbackDict?.[key] ?? key;
  if (vars) {
    for (const [varName, val] of Object.entries(vars)) {
      text = text.replaceAll(`{${varName}}`, String(val));
    }
  }
  return text;
}

export function applyStaticTranslations(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
    const key = el.dataset.i18n;
    if (key) {
      el.textContent = t(key);
    }
  });
  root.querySelectorAll<HTMLElement>("[data-i18n-title]").forEach((el) => {
    const key = el.dataset.i18nTitle;
    if (key) {
      el.title = t(key);
    }
  });
  root.querySelectorAll<HTMLInputElement>("[data-i18n-placeholder]").forEach((el) => {
    const key = el.dataset.i18nPlaceholder;
    if (key) {
      el.placeholder = t(key);
    }
  });
  root.querySelectorAll<HTMLElement>("[data-i18n-aria-label]").forEach((el) => {
    const key = el.dataset.i18nAriaLabel;
    if (key) {
      el.setAttribute("aria-label", t(key));
    }
  });
}
