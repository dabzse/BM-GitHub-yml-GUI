import * as monaco from "monaco-editor/editor/editor.api";
import type { Diagnostic, QuickFix } from "../bindings/bm-github-yml-gui/internal/checker/models";
import EditorWorker from "monaco-editor/editor/editor.worker?worker&inline";
import JsonWorker from "monaco-editor/languages/features/json/json.worker?worker&inline";

// Core editor widget + essential UX contributions (folding, find, bracket matching, hover, markers).
import "monaco-editor/editor/browser/coreCommands";
import "monaco-editor/editor/browser/widget/codeEditor/codeEditorWidget";
import "monaco-editor/editor/contrib/bracketMatching/browser/bracketMatching";
import "monaco-editor/editor/contrib/clipboard/browser/clipboard";
import "monaco-editor/editor/contrib/comment/browser/comment";
import "monaco-editor/editor/contrib/contextmenu/browser/contextmenu";
import "monaco-editor/editor/contrib/cursorUndo/browser/cursorUndo";
import "monaco-editor/editor/contrib/find/browser/findController";
import "monaco-editor/editor/contrib/folding/browser/folding";
import "monaco-editor/editor/contrib/gotoError/browser/gotoError";
import "monaco-editor/editor/contrib/hover/browser/hoverContribution";
import "monaco-editor/editor/contrib/indentation/browser/indentation";
import "monaco-editor/editor/contrib/lineSelection/browser/lineSelection";
import "monaco-editor/editor/contrib/linesOperations/browser/linesOperations";
import "monaco-editor/editor/contrib/multicursor/browser/multicursor";
import "monaco-editor/editor/contrib/wordHighlighter/browser/wordHighlighter";

// Languages: YAML (workflows) + common project context languages.
import "monaco-editor/languages/definitions/yaml/register";
import "monaco-editor/languages/definitions/go/register";
import "monaco-editor/languages/definitions/cpp/register";
import "monaco-editor/languages/definitions/rust/register";
import "monaco-editor/languages/definitions/python/register";
import "monaco-editor/languages/definitions/typescript/register";
import "monaco-editor/languages/definitions/javascript/register";
import "monaco-editor/languages/definitions/shell/register";
import "monaco-editor/languages/definitions/dockerfile/register";
import "monaco-editor/languages/definitions/markdown/register";
import "monaco-editor/languages/definitions/ini/register";
import "monaco-editor/languages/definitions/xml/register";
import "monaco-editor/languages/features/json/register";

declare global {
  interface Window {
    MonacoEnvironment?: monaco.Environment;
  }
}

self.MonacoEnvironment = {
  getWorker(_workerId: string, label: string) {
    if (label === "json") {
      return new JsonWorker();
    }
    return new EditorWorker();
  },
};

export interface MonacoHost {
  setDocument: (key: string, value: string, language: string, readOnly: boolean) => void;
  detachDocument: (key: string) => void;
  getValue: () => string;
  revealLine: (line: number) => void;
  setYamlDiagnostic: (key: string, message?: string) => void;
  setCheckDiagnostics: (key: string, diagnostics: Diagnostic[]) => void;
  updateAppearance: (fontSize: number, fontFamily: string) => void;
  layout: () => void;
}

export interface MonacoThemePalette {
  isDark: boolean;
  bgEditor: string;
  bgSurface: string;
  textPrimary: string;
  textMuted: string;
  border: string;
  accent: string;
}

export function applyMonacoAppearance(
  palette: MonacoThemePalette,
  useCustomTheme: boolean,
  fontSize: number,
  fontFamily: string,
  hosts: MonacoHost[]
) {
  if (useCustomTheme) {
    monaco.editor.defineTheme("bm-custom", {
      base: palette.isDark ? "vs-dark" : "vs",
      inherit: true,
      rules: [],
      colors: {
        "editor.background": palette.bgEditor,
        "editor.foreground": palette.textPrimary,
        "editorLineNumber.foreground": palette.textMuted,
        "editorCursor.foreground": palette.accent,
        "editor.selectionBackground": `${palette.accent}33`,
        "editorWidget.background": palette.bgSurface,
        "editorWidget.border": palette.border,
      },
    });
    monaco.editor.setTheme("bm-custom");
  } else {
    monaco.editor.setTheme(currentMonacoTheme());
  }

  for (const host of hosts) {
    host.updateAppearance(fontSize, fontFamily);
  }
}

export function disposeSharedModel(key: string) {
  const model = monaco.editor.getModel(modelUriForKey(key));
  if (model) {
    model.dispose();
  }
}

function applyReplaceLineToken(model: monaco.editor.ITextModel, fix: QuickFix): boolean {
  if (!fix.oldText) return false;
  const lineCount = model.getLineCount();
  const startLine = Math.max(1, Math.min(fix.line || 1, lineCount));
  const endSearch = Math.min(lineCount, startLine + 15);
  for (let ln = startLine; ln <= endSearch; ln++) {
    const colIdx = model.getLineContent(ln).indexOf(fix.oldText);
    if (colIdx >= 0) {
      const range = new monaco.Range(ln, colIdx + 1, ln, colIdx + 1 + fix.oldText.length);
      model.pushEditOperations([], [{ range, text: fix.newText }], () => null);
      return true;
    }
  }
  return false;
}

function applyInsertBeforeJobs(model: monaco.editor.ITextModel, text: string): boolean {
  const lineCount = model.getLineCount();
  let targetLine = 1;
  for (let ln = 1; ln <= lineCount; ln++) {
    if (/^jobs\s*:/.test(model.getLineContent(ln))) {
      targetLine = ln;
      break;
    }
  }
  const range = new monaco.Range(targetLine, 1, targetLine, 1);
  model.pushEditOperations([], [{ range, text }], () => null);
  return true;
}

function findStepWithLine(model: monaco.editor.ITextModel, usesLine: number, propIndentLen: number): { line: number; indent: string } | null {
  const lineCount = model.getLineCount();
  for (let ln = usesLine + 1; ln <= Math.min(lineCount, usesLine + 8); ln++) {
    const cur = model.getLineContent(ln);
    const trimmed = cur.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const curIndent = /^(\s*)/.exec(cur)?.[1] ?? "";
    if (curIndent.length < propIndentLen || trimmed.startsWith("- ")) {
      return null;
    }
    if (/^with\s*:/.test(trimmed)) {
      return { line: ln, indent: curIndent };
    }
  }
  return null;
}

function applyAddCheckoutFetchDepth(model: monaco.editor.ITextModel, fixLine: number): boolean {
  const usesLine = Math.max(1, Math.min(fixLine || 1, model.getLineCount()));
  const usesText = model.getLineContent(usesLine);
  const baseIndent = /^(\s*)(?:-\s*)?/.exec(usesText)?.[1] ?? "";
  const propIndent = usesText.trimStart().startsWith("-") ? `${baseIndent}  ` : baseIndent;

  const existingWith = findStepWithLine(model, usesLine, propIndent.length);
  if (existingWith) {
    const col = model.getLineContent(existingWith.line).length + 1;
    const range = new monaco.Range(existingWith.line, col, existingWith.line, col);
    model.pushEditOperations([], [{ range, text: `\n${existingWith.indent}  fetch-depth: 0` }], () => null);
    return true;
  }

  const col = usesText.length + 1;
  const range = new monaco.Range(usesLine, col, usesLine, col);
  model.pushEditOperations([], [{ range, text: `\n${propIndent}with:\n${propIndent}  fetch-depth: 0` }], () => null);
  return true;
}

export function applyQuickFixToKey(key: string, fix: QuickFix): boolean {
  const model = monaco.editor.getModel(modelUriForKey(key));
  if (!model) return false;

  switch (fix.kind) {
    case "replace-line-token":
      return applyReplaceLineToken(model, fix);
    case "insert-before-jobs":
      return applyInsertBeforeJobs(model, fix.newText);
    case "add-checkout-fetch-depth":
      return applyAddCheckoutFetchDepth(model, fix.line);
    default:
      return false;
  }
}

function currentMonacoTheme(): "vs-dark" | "vs" {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "vs-dark" : "vs";
}

function modelUriForKey(key: string): monaco.Uri {
  return monaco.Uri.parse(`bm://workspace/${encodeURIComponent(key)}`);
}

export function detectLanguageForPath(relPath: string): string {
  const lower = relPath.toLowerCase();
  const base = lower.split("/").pop() || lower;
  if (base === "dockerfile" || base.startsWith("dockerfile.")) return "dockerfile";
  if (base === "go.mod" || base === "go.sum") return "ini";

  const ext = base.includes(".") ? base.split(".").pop() || "" : "";
  switch (ext) {
    case "yml":
    case "yaml":
      return "yaml";
    case "json":
      return "json";
    case "go":
      return "go";
    case "c":
    case "h":
    case "cc":
    case "cpp":
    case "cxx":
    case "hpp":
    case "hh":
      return "cpp";
    case "rs":
      return "rust";
    case "py":
      return "python";
    case "ts":
    case "tsx":
      return "typescript";
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
      return "javascript";
    case "sh":
    case "bash":
    case "zsh":
      return "shell";
    case "md":
    case "markdown":
      return "markdown";
    case "xml":
    case "svg":
      return "xml";
    case "toml":
    case "ini":
    case "cfg":
    case "conf":
      return "ini";
    default:
      return "plaintext";
  }
}

export function createMonacoHost(
  container: HTMLElement,
  onContentChange: (value: string) => void,
  onSaveShortcut: () => void,
  onFocus?: () => void
): MonacoHost {
  const viewStates = new Map<string, monaco.editor.ICodeEditorViewState | null>();
  let activeKey = "";
  let suppressChangeEvent = false;

  const instance = monaco.editor.create(container, {
    value: "",
    language: "yaml",
    theme: currentMonacoTheme(),
    automaticLayout: true,
    minimap: { enabled: false },
    fontSize: 13,
    lineHeight: 20,
    tabSize: 2,
    insertSpaces: true,
    scrollBeyondLastLine: false,
    renderWhitespace: "selection",
    bracketPairColorization: { enabled: true },
    guides: { indentation: true },
    wordWrap: "off",
    padding: { top: 10, bottom: 10 },
  });

  instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
    onSaveShortcut();
  });

  instance.onDidFocusEditorWidget(() => {
    onFocus?.();
  });

  instance.onDidChangeModelContent(() => {
    if (suppressChangeEvent) return;
    onContentChange(instance.getValue());
  });

  return {
    setDocument(key: string, value: string, language: string, readOnly: boolean) {
      if (activeKey && activeKey !== key) {
        viewStates.set(activeKey, instance.saveViewState());
      }

      const uri = modelUriForKey(key);
      let model = monaco.editor.getModel(uri);
      if (!model) {
        model = monaco.editor.createModel(value, language, uri);
      } else {
        if (model.getLanguageId() !== language) {
          monaco.editor.setModelLanguage(model, language);
        }
        if (model.getValue() !== value) {
          suppressChangeEvent = true;
          model.setValue(value);
          suppressChangeEvent = false;
        }
      }

      activeKey = key;
      if (instance.getModel() !== model) {
        suppressChangeEvent = true;
        instance.setModel(model);
        suppressChangeEvent = false;
      }
      instance.updateOptions({ readOnly });

      const savedState = viewStates.get(key);
      if (savedState) {
        instance.restoreViewState(savedState);
      }
      instance.layout();
      requestAnimationFrame(() => instance.layout());
    },

    detachDocument(key: string) {
      viewStates.delete(key);
      const model = monaco.editor.getModel(modelUriForKey(key));
      if (model && instance.getModel() === model) {
        instance.setModel(null);
      }
      if (activeKey === key) {
        activeKey = "";
      }
    },

    getValue() {
      return instance.getValue();
    },

    revealLine(line: number) {
      const model = instance.getModel();
      if (!model) return;
      const clamped = Math.max(1, Math.min(line, model.getLineCount()));
      const maxCol = model.getLineMaxColumn(clamped);
      instance.revealLineInCenter(clamped);
      instance.setSelection(new monaco.Range(clamped, 1, clamped, maxCol));
      instance.focus();
    },

    setYamlDiagnostic(key: string, message?: string) {
      const model = monaco.editor.getModel(modelUriForKey(key));
      if (!model) return;
      if (!message) {
        monaco.editor.setModelMarkers(model, "yaml-parser", []);
        return;
      }
      const lineMatch = new RegExp(/line\s+(\d+)/i).exec(message);
      const line = lineMatch ? Math.max(1, Math.min(Number(lineMatch[1]), model.getLineCount())) : 1;
      monaco.editor.setModelMarkers(model, "yaml-parser", [
        {
          severity: monaco.MarkerSeverity.Error,
          message,
          startLineNumber: line,
          startColumn: 1,
          endLineNumber: line,
          endColumn: model.getLineMaxColumn(line),
        },
      ]);
    },

    setCheckDiagnostics(key: string, diagnostics: Diagnostic[]) {
      const model = monaco.editor.getModel(modelUriForKey(key));
      if (!model) return;
      const lineCount = model.getLineCount();
      const markers: monaco.editor.IMarkerData[] = diagnostics.map((d) => {
        const line = Math.max(1, Math.min(d.line || 1, lineCount));
        const maxCol = model.getLineMaxColumn(line);
        const startCol = Math.max(1, Math.min(d.column || 1, maxCol));
        const endCol = d.endColumn && d.endColumn > startCol ? Math.min(d.endColumn, maxCol) : maxCol;
        let severity = monaco.MarkerSeverity.Info;
        if (d.severity === "error") severity = monaco.MarkerSeverity.Error;
        else if (d.severity === "warning") severity = monaco.MarkerSeverity.Warning;
        const msg = d.suggestion ? `${d.message}\nSuggestion: ${d.suggestion}` : d.message;
        return {
          severity,
          source: d.source,
          message: msg,
          startLineNumber: line,
          startColumn: startCol,
          endLineNumber: line,
          endColumn: endCol,
        };
      });
      monaco.editor.setModelMarkers(model, "workflow-checker", markers);
    },

    updateAppearance(fontSize: number, fontFamily: string) {
      instance.updateOptions({
        fontSize,
        lineHeight: Math.round(fontSize * 1.54),
        fontFamily,
      });
    },

    layout() {
      instance.layout();
    },
  };
}
